#!/usr/bin/env bash
set -euo pipefail

OUT_DIR="data/places"
mkdir -p "$OUT_DIR"

echo "1/4 Downloading Geofabrik Nigeria extract..."
if [ ! -f "$OUT_DIR/nigeria-latest.osm.pbf" ]; then
  curl -L --fail \
    -o "$OUT_DIR/nigeria-latest.osm.pbf" \
    "https://download.geofabrik.de/africa/nigeria-latest.osm.pbf"
fi

echo "2/4 Filtering named features & street addresses..."
osmium tags-filter --overwrite \
  "$OUT_DIR/nigeria-latest.osm.pbf" \
  nwr/name nwr/addr:street \
  -o "$OUT_DIR/nigeria-named.osm.pbf"

echo "3/4 Slicing LOS, ABV, and PHC bounding boxes..."
osmium extract --overwrite -b 2.85,6.36,4.15,6.80 "$OUT_DIR/nigeria-named.osm.pbf" -o "$OUT_DIR/los.osm.pbf"
osmium extract --overwrite -b 6.95,8.75,7.75,9.32 "$OUT_DIR/nigeria-named.osm.pbf" -o "$OUT_DIR/abv.osm.pbf"
osmium extract --overwrite -b 6.78,4.64,7.28,5.10 "$OUT_DIR/nigeria-named.osm.pbf" -o "$OUT_DIR/phc.osm.pbf"

echo "4/4 Exporting compact GeoJSONSeq streams..."
for city in los abv phc; do
  osmium export --overwrite \
    --config=scripts/places/osmium-export.config.json \
    --add-unique-id=type_id \
    -f geojsonseq \
    "$OUT_DIR/${city}.osm.pbf" \
    -o "$OUT_DIR/${city}.geojsonseq"
done

ls -lh "$OUT_DIR"/*.geojsonseq
echo "Done! Next: run import-places.ts"