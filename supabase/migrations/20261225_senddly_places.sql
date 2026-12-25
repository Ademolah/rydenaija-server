CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. Overture Maps Places (CDLA-Permissive-2.0 / Apache-2.0 / CC0-1.0; zero OSM data)
CREATE TABLE IF NOT EXISTS overture_places (
  id TEXT PRIMARY KEY,
  city_code TEXT NOT NULL CHECK (city_code IN ('LOS', 'ABV', 'PHC')),
  name TEXT NOT NULL,
  street_hint TEXT,
  area TEXT,
  category TEXT,
  basic_category TEXT,
  confidence REAL NOT NULL DEFAULT 0.6,
  search_text TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL
);

-- 2. OpenStreetMap streets, estates, bus stops, addresses & landmarks (ODbL — isolated)
CREATE TABLE IF NOT EXISTS osm_places (
  id TEXT PRIMARY KEY,
  city_code TEXT NOT NULL CHECK (city_code IN ('LOS', 'ABV', 'PHC')),
  name TEXT NOT NULL,
  place_kind TEXT NOT NULL CHECK (
    place_kind IN (
      'street',
      'estate',
      'neighbourhood',
      'bus_stop',
      'address',
      'building',
      'landmark'
    )
  ),
  area TEXT,
  search_text TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL
);

-- 3. 100% Proprietary Senddly flywheel (pin drops, saved stops, rider-verified gates)
CREATE TABLE IF NOT EXISTS senddly_places (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city_code TEXT NOT NULL CHECK (city_code IN ('LOS', 'ABV', 'PHC')),
  name TEXT NOT NULL,
  area TEXT,
  landmark_note TEXT,
  plus_code TEXT,
  digital_postcode TEXT, -- Optional slot for NIPOST 11-char code later
  search_text TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  usage_count INTEGER NOT NULL DEFAULT 1,
  verified_by_rider BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Per-city partial trigram indexes (keeps RAM/disk tight on Supabase)
CREATE INDEX IF NOT EXISTS idx_overture_los_trgm ON overture_places USING GIN (search_text gin_trgm_ops) WHERE city_code = 'LOS';
CREATE INDEX IF NOT EXISTS idx_overture_abv_trgm ON overture_places USING GIN (search_text gin_trgm_ops) WHERE city_code = 'ABV';
CREATE INDEX IF NOT EXISTS idx_overture_phc_trgm ON overture_places USING GIN (search_text gin_trgm_ops) WHERE city_code = 'PHC';

CREATE INDEX IF NOT EXISTS idx_osm_los_trgm ON osm_places USING GIN (search_text gin_trgm_ops) WHERE city_code = 'LOS';
CREATE INDEX IF NOT EXISTS idx_osm_abv_trgm ON osm_places USING GIN (search_text gin_trgm_ops) WHERE city_code = 'ABV';
CREATE INDEX IF NOT EXISTS idx_osm_phc_trgm ON osm_places USING GIN (search_text gin_trgm_ops) WHERE city_code = 'PHC';

CREATE INDEX IF NOT EXISTS idx_senddly_los_trgm ON senddly_places USING GIN (search_text gin_trgm_ops) WHERE city_code = 'LOS';
CREATE INDEX IF NOT EXISTS idx_senddly_abv_trgm ON senddly_places USING GIN (search_text gin_trgm_ops) WHERE city_code = 'ABV';
CREATE INDEX IF NOT EXISTS idx_senddly_phc_trgm ON senddly_places USING GIN (search_text gin_trgm_ops) WHERE city_code = 'PHC';

-- Prefix-friendly B-tree indexes for instant "LIKE 'lekk%'" lookups
CREATE INDEX IF NOT EXISTS idx_overture_city_prefix ON overture_places (city_code, search_text text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_osm_city_prefix      ON osm_places      (city_code, search_text text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_senddly_city_prefix  ON senddly_places  (city_code, search_text text_pattern_ops);

-- Lock tables to backend service role / direct Postgres only (no anon client writes)
ALTER TABLE overture_places ENABLE ROW LEVEL SECURITY;
ALTER TABLE osm_places      ENABLE ROW LEVEL SECURITY;
ALTER TABLE senddly_places  ENABLE ROW LEVEL SECURITY;