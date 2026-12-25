-- 1. Fast city-scoped autocomplete across senddly_places, overture_places, and osm_places
CREATE OR REPLACE FUNCTION public.search_senddly_places(
  p_city_code TEXT,
  p_query TEXT,
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL,
  p_limit INTEGER DEFAULT 10
)
RETURNS TABLE (
  place_id TEXT,
  source TEXT,
  city_code TEXT,
  name TEXT,
  subtitle TEXT,
  category TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  plus_code TEXT,
  verified_by_rider BOOLEAN,
  usage_count INTEGER,
  distance_km DOUBLE PRECISION,
  score DOUBLE PRECISION
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
DECLARE
  v_q TEXT;
  v_q_esc TEXT;
  v_limit INTEGER;
  v_has_coords BOOLEAN;
BEGIN
  IF p_city_code NOT IN ('LOS', 'ABV', 'PHC') THEN
    RETURN;
  END IF;

  v_q := btrim(lower(COALESCE(p_query, '')));
  IF length(v_q) < 2 THEN
    RETURN;
  END IF;

  v_limit := LEAST(GREATEST(COALESCE(p_limit, 10), 1), 20);
  v_q_esc := replace(replace(replace(v_q, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_');
  v_has_coords := (p_lat IS NOT NULL AND p_lng IS NOT NULL);

  RETURN QUERY
  WITH raw_candidates AS (
    -- Layer 1: 100% Proprietary Senddly flywheel (highest priority)
    (
      SELECT
        s.id::TEXT AS c_id,
        'senddly'::TEXT AS c_source,
        s.city_code::TEXT AS c_city_code,
        s.name::TEXT AS c_name,
        NULLIF(
          concat_ws(' · ', NULLIF(s.landmark_note, ''), NULLIF(s.area, '')),
          ''
        )::TEXT AS c_subtitle,
        'saved_pin'::TEXT AS c_category,
        s.lat::DOUBLE PRECISION AS c_lat,
        s.lng::DOUBLE PRECISION AS c_lng,
        s.plus_code::TEXT AS c_plus_code,
        s.verified_by_rider::BOOLEAN AS c_verified,
        s.usage_count::INTEGER AS c_usage,
        s.search_text AS c_search_text,
        (
          0.35
          + CASE WHEN s.verified_by_rider THEN 0.20 ELSE 0.0 END
          + LEAST(0.25, ln(1 + GREATEST(s.usage_count, 0)) * 0.08)
        )::DOUBLE PRECISION AS c_base_boost
      FROM senddly_places s
      WHERE s.city_code = p_city_code
        AND (
          s.search_text LIKE v_q_esc || '%' ESCAPE '\'
          OR (length(v_q) >= 3 AND s.search_text LIKE '%' || v_q_esc || '%' ESCAPE '\')
          OR (length(v_q) >= 4 AND (s.search_text % v_q OR v_q <% s.search_text))
        )
      LIMIT 40
    )

    UNION ALL

    -- Layer 2: Overture Maps POIs (CDLA-Permissive / Apache 2.0)
    (
      SELECT
        o.id::TEXT AS c_id,
        'overture'::TEXT AS c_source,
        o.city_code::TEXT AS c_city_code,
        o.name::TEXT AS c_name,
        CASE
          WHEN NULLIF(btrim(o.street_hint), '') IS NOT NULL
           AND lower(btrim(o.street_hint)) <> lower(btrim(COALESCE(o.area, '')))
            THEN concat_ws(', ', NULLIF(btrim(o.street_hint), ''), NULLIF(btrim(o.area), ''))
          ELSE NULLIF(btrim(COALESCE(o.area, o.street_hint)), '')
        END::TEXT AS c_subtitle,
        COALESCE(NULLIF(o.basic_category, ''), NULLIF(o.category, ''), 'place')::TEXT AS c_category,
        o.lat::DOUBLE PRECISION AS c_lat,
        o.lng::DOUBLE PRECISION AS c_lng,
        NULL::TEXT AS c_plus_code,
        FALSE::BOOLEAN AS c_verified,
        0::INTEGER AS c_usage,
        o.search_text AS c_search_text,
        (COALESCE(o.confidence, 0.5)::DOUBLE PRECISION * 0.10) AS c_base_boost
      FROM overture_places o
      WHERE o.city_code = p_city_code
        AND (
          o.search_text LIKE v_q_esc || '%' ESCAPE '\'
          OR (length(v_q) >= 3 AND o.search_text LIKE '%' || v_q_esc || '%' ESCAPE '\')
          OR (length(v_q) >= 4 AND (o.search_text % v_q OR v_q <% o.search_text))
        )
      LIMIT 60
    )

    UNION ALL

    -- Layer 3: OpenStreetMap streets, estates, bus stops & addresses (ODbL — isolated)
    (
      SELECT
        m.id::TEXT AS c_id,
        'osm'::TEXT AS c_source,
        m.city_code::TEXT AS c_city_code,
        m.name::TEXT AS c_name,
        NULLIF(
          concat_ws(' · ', NULLIF(m.area, ''), initcap(replace(m.place_kind, '_', ' '))),
          ''
        )::TEXT AS c_subtitle,
        m.place_kind::TEXT AS c_category,
        m.lat::DOUBLE PRECISION AS c_lat,
        m.lng::DOUBLE PRECISION AS c_lng,
        NULL::TEXT AS c_plus_code,
        FALSE::BOOLEAN AS c_verified,
        0::INTEGER AS c_usage,
        m.search_text AS c_search_text,
        (
          CASE
            WHEN m.place_kind IN ('estate', 'neighbourhood', 'bus_stop', 'address') THEN 0.08
            ELSE 0.04
          END
        )::DOUBLE PRECISION AS c_base_boost
      FROM osm_places m
      WHERE m.city_code = p_city_code
        AND (
          m.search_text LIKE v_q_esc || '%' ESCAPE '\'
          OR (length(v_q) >= 3 AND m.search_text LIKE '%' || v_q_esc || '%' ESCAPE '\')
          OR (length(v_q) >= 4 AND (m.search_text % v_q OR v_q <% m.search_text))
        )
      LIMIT 60
    )
  ),
  scored AS (
    SELECT
      r.*,
      CASE
        WHEN v_has_coords THEN
          6371.0 * 2.0 * asin(
            least(
              1.0,
              sqrt(
                power(sin(radians(r.c_lat - p_lat) / 2.0), 2)
                + cos(radians(p_lat))
                * cos(radians(r.c_lat))
                * power(sin(radians(r.c_lng - p_lng) / 2.0), 2)
              )
            )
          )
        ELSE NULL::DOUBLE PRECISION
      END AS dist_km
    FROM raw_candidates r
  )
  SELECT
    s.c_id,
    s.c_source,
    s.c_city_code,
    s.c_name,
    s.c_subtitle,
    s.c_category,
    s.c_lat,
    s.c_lng,
    s.c_plus_code,
    s.c_verified,
    s.c_usage,
    CASE WHEN s.dist_km IS NOT NULL THEN round(s.dist_km::NUMERIC, 2)::DOUBLE PRECISION ELSE NULL END,
    (
      s.c_base_boost
      + CASE WHEN s.c_search_text LIKE v_q_esc || '%' ESCAPE '\' THEN 0.40 ELSE 0.0 END
      + CASE WHEN s.c_search_text LIKE '%' || v_q_esc || '%' ESCAPE '\' THEN 0.20 ELSE 0.0 END
      + (word_similarity(v_q, s.c_search_text)::DOUBLE PRECISION * 0.45)
      + (similarity(s.c_search_text, v_q)::DOUBLE PRECISION * 0.25)
      + CASE
          WHEN s.dist_km IS NOT NULL THEN greatest(0.0, 0.25 - (s.dist_km * 0.015))
          ELSE 0.0
        END
    )::DOUBLE PRECISION AS final_score
  FROM scored s
  ORDER BY final_score DESC, s.dist_km ASC NULLS LAST, s.c_name ASC
  LIMIT v_limit;
END;
$$;

-- 2. Atomic Drop-Pin insert/dedupe (merges identical names within ~50 meters)
CREATE OR REPLACE FUNCTION public.upsert_senddly_place(
  p_city_code TEXT,
  p_name TEXT,
  p_area TEXT,
  p_landmark_note TEXT,
  p_plus_code TEXT,
  p_search_text TEXT,
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION
)
RETURNS TABLE (
  id UUID,
  city_code TEXT,
  name TEXT,
  area TEXT,
  landmark_note TEXT,
  plus_code TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  usage_count INTEGER,
  verified_by_rider BOOLEAN,
  created BOOLEAN
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_existing_id UUID;
BEGIN
  SELECT sp.id
    INTO v_existing_id
  FROM senddly_places sp
  WHERE sp.city_code = p_city_code
    AND (lower(sp.name) = lower(p_name) OR sp.search_text = p_search_text)
    AND abs(sp.lat - p_lat) < 0.00045
    AND abs(sp.lng - p_lng) < 0.00045
  ORDER BY sp.usage_count DESC
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN QUERY
    UPDATE senddly_places sp
    SET
      usage_count = sp.usage_count + 1,
      area = COALESCE(NULLIF(sp.area, ''), NULLIF(p_area, '')),
      landmark_note = COALESCE(NULLIF(p_landmark_note, ''), sp.landmark_note),
      updated_at = now()
    WHERE sp.id = v_existing_id
    RETURNING
      sp.id, sp.city_code, sp.name, sp.area, sp.landmark_note, sp.plus_code,
      sp.lat, sp.lng, sp.usage_count, sp.verified_by_rider, FALSE;
    RETURN;
  END IF;

  RETURN QUERY
  INSERT INTO senddly_places (
    city_code, name, area, landmark_note, plus_code, search_text, lat, lng
  )
  VALUES (
    p_city_code, p_name, NULLIF(p_area, ''), NULLIF(p_landmark_note, ''),
    p_plus_code, p_search_text, p_lat, p_lng
  )
  RETURNING
    senddly_places.id, senddly_places.city_code, senddly_places.name,
    senddly_places.area, senddly_places.landmark_note, senddly_places.plus_code,
    senddly_places.lat, senddly_places.lng, senddly_places.usage_count,
    senddly_places.verified_by_rider, TRUE;
END;
$$;

-- 3. Increment usage count & mark rider-verified gate confirmations
CREATE OR REPLACE FUNCTION public.record_senddly_place_use(
  p_id UUID,
  p_verified_by_rider BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  id UUID,
  city_code TEXT,
  usage_count INTEGER,
  verified_by_rider BOOLEAN
)
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  UPDATE senddly_places
  SET
    usage_count = usage_count + 1,
    verified_by_rider = verified_by_rider OR COALESCE(p_verified_by_rider, FALSE),
    updated_at = now()
  WHERE id = p_id
  RETURNING id, city_code, usage_count, verified_by_rider;
$$;

-- Lock all 3 RPCs strictly to backend service_role
REVOKE EXECUTE ON FUNCTION public.search_senddly_places(TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.upsert_senddly_place(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.record_senddly_place_use(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.search_senddly_places(TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.upsert_senddly_place(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_senddly_place_use(UUID, BOOLEAN) TO service_role;