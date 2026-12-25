INSTALL httpfs;
LOAD httpfs;

CREATE OR REPLACE SECRET overture_s3 (
  TYPE s3,
  REGION 'us-west-2'
);

SET preserve_insertion_order = false;

-- Pass 1: Pure AND bbox filter (no OR, no COALESCE, no geometry column)
-- so DuckDB prunes non-Nigeria Parquet row groups remotely.
CREATE TEMP TABLE raw_ng AS
SELECT
  id,
  bbox.xmin AS lng,
  bbox.ymin AS lat,
  names.primary AS raw_name,
  addresses[1].freeform AS raw_street_hint,
  addresses[1].locality AS raw_area,
  taxonomy.primary AS raw_category,
  basic_category AS raw_basic_category,
  confidence,
  operating_status
FROM read_parquet(
  's3://overturemaps-us-west-2/release/2026-12-16.0/theme=places/type=place/*'
)
WHERE bbox.xmin >= 2.85
  AND bbox.xmax <= 7.75
  AND bbox.ymin >= 4.64
  AND bbox.ymax <= 9.32;

-- Pass 2: Local in-memory filter into exact LOS / ABV / PHC boxes -> CSV
COPY (
  SELECT
    id,
    CASE
      WHEN lng BETWEEN 2.85 AND 4.15 AND lat BETWEEN 6.36 AND 6.80 THEN 'LOS'
      WHEN lng BETWEEN 6.95 AND 7.75 AND lat BETWEEN 8.75 AND 9.32 THEN 'ABV'
      WHEN lng BETWEEN 6.78 AND 7.28 AND lat BETWEEN 4.64 AND 5.10 THEN 'PHC'
    END AS city_code,
    regexp_replace(raw_name, '[\r\n]+', ' ', 'g') AS name,
    regexp_replace(COALESCE(raw_street_hint, ''), '[\r\n]+', ' ', 'g') AS street_hint,
    regexp_replace(COALESCE(raw_area, ''), '[\r\n]+', ' ', 'g') AS area,
    COALESCE(raw_category, '') AS category,
    COALESCE(raw_basic_category, '') AS basic_category,
    ROUND(COALESCE(confidence, 0.5), 3) AS confidence,
    ROUND(lat, 6) AS lat,
    ROUND(lng, 6) AS lng
  FROM raw_ng
  WHERE raw_name IS NOT NULL
    AND (operating_status IS NULL OR operating_status != 'permanently_closed')
    AND confidence >= 0.55
    AND (
      (lng BETWEEN 2.85 AND 4.15 AND lat BETWEEN 6.36 AND 6.80)
      OR (lng BETWEEN 6.95 AND 7.75 AND lat BETWEEN 8.75 AND 9.32)
      OR (lng BETWEEN 6.78 AND 7.28 AND lat BETWEEN 4.64 AND 5.10)
    )
) TO 'data/places/overture_launch_cities.csv' (HEADER, DELIMITER ',');