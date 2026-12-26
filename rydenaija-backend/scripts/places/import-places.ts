import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { Pool } from "pg";
import {
  buildSearchText,
  detectCityCode,
  normalizeAddressQuery,
  type CityCode,
} from "../../src/modules/places/places.util.js";

type OsmPlaceKind =
  | "street"
  | "estate"
  | "neighbourhood"
  | "bus_stop"
  | "address"
  | "building"
  | "landmark";

interface Args {
  dryRun: boolean;
  truncate: boolean;
  skipOverture: boolean;
  skipOsm: boolean;
  minConfidence: number;
  onlyCity: CityCode | null;
}

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const getVal = (prefix: string) =>
    argv.find((a) => a.startsWith(prefix))?.slice(prefix.length) ?? null;

  const cityArg = getVal("--city=")?.toUpperCase();
  const onlyCity: CityCode | null =
    cityArg === "LOS" || cityArg === "ABV" || cityArg === "PHC" ? cityArg : null;

  const confArg = getVal("--min-confidence=");
  const minConfidence = confArg ? Math.max(0, Math.min(1, Number(confArg))) : 0.55;

  return {
    dryRun: argv.includes("--dry-run"),
    truncate: argv.includes("--truncate"),
    skipOverture: argv.includes("--skip-overture"),
    skipOsm: argv.includes("--skip-osm"),
    minConfidence: Number.isFinite(minConfidence) ? minConfidence : 0.55,
    onlyCity,
  };
}

/** Minimal RFC-4180 single-line CSV parser (handles quoted commas & escaped quotes). */
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function extractRepresentativePoint(
  geometry: any
): { lat: number; lng: number } | null {
  if (!geometry || !geometry.type || !geometry.coordinates) return null;

  const isPair = (p: any): p is [number, number] =>
    Array.isArray(p) &&
    p.length >= 2 &&
    typeof p[0] === "number" &&
    typeof p[1] === "number";

  if (geometry.type === "Point" && isPair(geometry.coordinates)) {
    return { lng: geometry.coordinates[0], lat: geometry.coordinates[1] };
  }

  if (geometry.type === "LineString" && Array.isArray(geometry.coordinates)) {
    const coords = geometry.coordinates.filter(isPair);
    if (!coords.length) return null;
    const mid = coords[Math.floor(coords.length / 2)];
    return { lng: mid[0], lat: mid[1] };
  }

  if (
    geometry.type === "MultiLineString" &&
    Array.isArray(geometry.coordinates)
  ) {
    const longest = geometry.coordinates
      .filter((c: any) => Array.isArray(c) && c.length > 0)
      .sort((a: any[], b: any[]) => b.length - a.length)[0];
    if (!longest?.length) return null;
    const mid = longest[Math.floor(longest.length / 2)];
    return isPair(mid) ? { lng: mid[0], lat: mid[1] } : null;
  }

  if (geometry.type === "Polygon" && Array.isArray(geometry.coordinates)) {
    const ring = (geometry.coordinates[0] ?? []).filter(isPair);
    if (!ring.length) return null;
    // Average ring vertices excluding closing duplicate vertex
    const n = ring.length > 1 ? ring.length - 1 : ring.length;
    let sumLng = 0;
    let sumLat = 0;
    for (let i = 0; i < n; i++) {
      sumLng += ring[i][0];
      sumLat += ring[i][1];
    }
    return { lng: sumLng / n, lat: sumLat / n };
  }

  if (geometry.type === "MultiPolygon" && Array.isArray(geometry.coordinates)) {
    const firstRing = (geometry.coordinates[0]?.[0] ?? []).filter(isPair);
    if (!firstRing.length) return null;
    const n = firstRing.length > 1 ? firstRing.length - 1 : firstRing.length;
    let sumLng = 0;
    let sumLat = 0;
    for (let i = 0; i < n; i++) {
      sumLng += firstRing[i][0];
      sumLat += firstRing[i][1];
    }
    return { lng: sumLng / n, lat: sumLat / n };
  }

  return null;
}

const ESTATE_REGEX =
  /\b(estate|gardens?|court|ville|quarters|qtrs|phase\s+\d|layout|gra|terrace|homes|residence|residences)\b/i;

function classifyOsmFeature(
  props: Record<string, string | undefined>
): { kind: OsmPlaceKind; displayName: string } | null {
  const houseNo = props["addr:housenumber"]?.trim();
  const street = props["addr:street"]?.trim();
  const rawName = (props.name || props["name:en"] || "").trim();

  // Numbered street address (even if building has no business name)
  if (houseNo && street) {
    const displayName = rawName
      ? `${rawName}, ${houseNo} ${street}`
      : `${houseNo} ${street}`;
    return { kind: "address", displayName };
  }

  if (rawName.length < 2) return null;

  // Bus stops / transit hubs
  if (
    props.highway === "bus_stop" ||
    props.public_transport ||
    props.amenity === "bus_station" ||
    props.railway === "station" ||
    props.aeroway === "aerodrome"
  ) {
    return { kind: "bus_stop", displayName: rawName };
  }

  // Named residential estates (huge in Lekki, Ajah, Gwarinpa, Lugbe, Woji)
  if (
    props.landuse === "residential" ||
    props.residential ||
    (props.place === "neighbourhood" && ESTATE_REGEX.test(rawName))
  ) {
    return { kind: "estate", displayName: rawName };
  }

  // Neighbourhoods, suburbs, districts, towns, villages
  if (props.place) {
    return { kind: "neighbourhood", displayName: rawName };
  }

  // Named roads / streets (skip footways/service alleys/tracks with no useful name)
  if (props.highway) {
    const skip = new Set(["footway", "path", "steps", "cycleway", "corridor"]);
    if (skip.has(props.highway)) return null;
    return { kind: "street", displayName: rawName };
  }

  // Key landmarks & amenities
  if (
    props.amenity ||
    props.shop ||
    props.healthcare ||
    props.office ||
    props.tourism ||
    props.aeroway
  ) {
    return { kind: "landmark", displayName: rawName };
  }

  // Named buildings (plazas, towers, apartments, churches, mosques, schools)
  if (props.building) {
    if (ESTATE_REGEX.test(rawName)) {
      return { kind: "estate", displayName: rawName };
    }
    return { kind: "building", displayName: rawName };
  }

  return null;
}

async function flushOvertureBatch(pool: Pool, rows: any[][]) {
  if (!rows.length) return;
  const cols = 11;
  const values: any[] = [];
  const placeholders = rows.map((row, idx) => {
    values.push(...row);
    const o = idx * cols;
    return `($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7},$${o + 8},$${o + 9},$${o + 10},$${o + 11})`;
  });

  await pool.query(
    `INSERT INTO overture_places
      (id, city_code, name, street_hint, area, category, basic_category, confidence, search_text, lat, lng)
     VALUES ${placeholders.join(",")}
     ON CONFLICT (id) DO UPDATE SET
       city_code = EXCLUDED.city_code,
       name = EXCLUDED.name,
       street_hint = EXCLUDED.street_hint,
       area = EXCLUDED.area,
       category = EXCLUDED.category,
       basic_category = EXCLUDED.basic_category,
       confidence = EXCLUDED.confidence,
       search_text = EXCLUDED.search_text,
       lat = EXCLUDED.lat,
       lng = EXCLUDED.lng`,
    values
  );
}

async function flushOsmBatch(pool: Pool, rows: any[][]) {
  if (!rows.length) return;
  const cols = 8;
  const values: any[] = [];
  const placeholders = rows.map((row, idx) => {
    values.push(...row);
    const o = idx * cols;
    return `($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7},$${o + 8})`;
  });

  await pool.query(
    `INSERT INTO osm_places
      (id, city_code, name, place_kind, area, search_text, lat, lng)
     VALUES ${placeholders.join(",")}
     ON CONFLICT (id) DO UPDATE SET
       city_code = EXCLUDED.city_code,
       name = EXCLUDED.name,
       place_kind = EXCLUDED.place_kind,
       area = EXCLUDED.area,
       search_text = EXCLUDED.search_text,
       lat = EXCLUDED.lat,
       lng = EXCLUDED.lng`,
    values
  );
}

async function importOverture(pool: Pool, csvPath: string, args: Args) {
  if (!fs.existsSync(csvPath)) {
    console.warn(`[overture] Missing file: ${csvPath} — skipping.`);
    return;
  }

  const rl = readline.createInterface({
    input: fs.createReadStream(csvPath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  const BATCH_SIZE = 500;
  let batch: any[][] = [];
  let lineNo = 0;
  let imported = 0;
  let skipped = 0;

  for await (const line of rl) {
    lineNo++;
    if (lineNo === 1 || !line.trim()) continue; // skip header

    const cols = parseCsvLine(line);
    if (cols.length < 10) {
      skipped++;
      continue;
    }

    const [
      id,
      rawCity,
      rawName,
      rawStreetHint,
      rawArea,
      rawCategory,
      rawBasicCategory,
      rawConfidence,
      rawLat,
      rawLng,
    ] = cols;

    const cityCode = rawCity as CityCode;
    if (cityCode !== "LOS" && cityCode !== "ABV" && cityCode !== "PHC") {
      skipped++;
      continue;
    }
    if (args.onlyCity && cityCode !== args.onlyCity) continue;

    const confidence = Number(rawConfidence);
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    const name = rawName.trim();

    if (
      !id ||
      name.length < 2 ||
      !Number.isFinite(confidence) ||
      confidence < args.minConfidence ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      skipped++;
      continue;
    }

    const streetHint = rawStreetHint.trim() || null;
    const area = rawArea.trim() || null;
    const searchText = buildSearchText(cityCode, [name, streetHint, area]);
    if (!searchText) {
      skipped++;
      continue;
    }

    batch.push([
      id,
      cityCode,
      name.slice(0, 160),
      streetHint ? streetHint.slice(0, 180) : null,
      area ? area.slice(0, 100) : null,
      rawCategory.trim() || null,
      rawBasicCategory.trim() || null,
      confidence,
      searchText,
      lat,
      lng,
    ]);
    imported++;

    if (!args.dryRun && batch.length >= BATCH_SIZE) {
      await flushOvertureBatch(pool, batch);
      batch = [];
      if (imported % 10000 === 0) {
        console.log(`[overture] Imported ${imported.toLocaleString()} rows...`);
      }
    } else if (args.dryRun && batch.length >= BATCH_SIZE) {
      batch = [];
    }
  }

  if (!args.dryRun && batch.length) {
    await flushOvertureBatch(pool, batch);
  }
  console.log(
    `[overture] Done — kept: ${imported.toLocaleString()}, skipped: ${skipped.toLocaleString()}`
  );
}

async function importOsmCity(pool: Pool, cityCode: CityCode, filePath: string, args: Args) {
  if (!fs.existsSync(filePath)) {
    console.warn(`[osm:${cityCode}] Missing file: ${filePath} — skipping.`);
    return;
  }

  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  const BATCH_SIZE = 500;
  const dedupe = new Set<string>();
  let batch: any[][] = [];
  let imported = 0;
  let skipped = 0;
  let parseErrors = 0;

  for await (const rawLine of rl) {
    const cleaned = rawLine.replace(/^\x1e/, "").trim();
    if (!cleaned) continue;

    let feat: any;
    try {
      feat = JSON.parse(cleaned);
    } catch {
      parseErrors++;
      continue;
    }

    const id = feat?.id ? String(feat.id) : null;
    const props = (feat?.properties ?? {}) as Record<string, string | undefined>;
    const pt = extractRepresentativePoint(feat?.geometry);
    if (!id || !pt) {
      skipped++;
      continue;
    }

    const detected = detectCityCode(pt.lat, pt.lng);
    if (detected !== cityCode) {
      skipped++;
      continue;
    }

    const classified = classifyOsmFeature(props);
    if (!classified) {
      skipped++;
      continue;
    }

    const normName = normalizeAddressQuery(classified.displayName, cityCode);
    if (normName.length < 2) {
      skipped++;
      continue;
    }

    // Long roads deduplicate per ~1.5 km grid; other features per ~150 m grid
    const gridScale = classified.kind === "street" ? 70 : 650;
    const dedupeKey = `${classified.kind}:${normName}:${Math.round(pt.lat * gridScale)}:${Math.round(pt.lng * gridScale)}`;
    if (dedupe.has(dedupeKey)) {
      skipped++;
      continue;
    }
    dedupe.add(dedupeKey);

    const area =
      (
        props["addr:suburb"] ||
        props["addr:district"] ||
        props["addr:city"] ||
        props["addr:county"] ||
        props.is_in ||
        ""
      )
        .split(",")[0]
        .trim() || null;

    const searchText = buildSearchText(cityCode, [classified.displayName, area]);
    if (!searchText) {
      skipped++;
      continue;
    }

    batch.push([
      id,
      cityCode,
      classified.displayName.slice(0, 160),
      classified.kind,
      area ? area.slice(0, 100) : null,
      searchText,
      Number(pt.lat.toFixed(6)),
      Number(pt.lng.toFixed(6)),
    ]);
    imported++;

    if (!args.dryRun && batch.length >= BATCH_SIZE) {
      await flushOsmBatch(pool, batch);
      batch = [];
      if (imported % 10000 === 0) {
        console.log(`[osm:${cityCode}] Imported ${imported.toLocaleString()} rows...`);
      }
    } else if (args.dryRun && batch.length >= BATCH_SIZE) {
      batch = [];
    }
  }

  if (!args.dryRun && batch.length) {
    await flushOsmBatch(pool, batch);
  }
  console.log(
    `[osm:${cityCode}] Done — kept: ${imported.toLocaleString()}, skipped/deduped: ${skipped.toLocaleString()}, malformed lines skipped: ${parseErrors}`
  );
}

async function main() {
  const args = parseArgs();
  if (!process.env.DATABASE_URL && !args.dryRun) {
    throw new Error("Set DATABASE_URL (Supabase direct or session pooler URI).");
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const baseDir = path.resolve(process.cwd(), "data/places");

  try {
    if (args.truncate && !args.dryRun) {
      console.log("Truncating overture_places and osm_places...");
      if (!args.skipOverture) await pool.query("TRUNCATE TABLE overture_places;");
      if (!args.skipOsm) await pool.query("TRUNCATE TABLE osm_places;");
    }

    if (!args.skipOverture) {
      await importOverture(pool, path.join(baseDir, "overture_launch_cities.csv"), args);
    }

    if (!args.skipOsm) {
      const cities: CityCode[] = args.onlyCity ? [args.onlyCity] : ["LOS", "ABV", "PHC"];
      for (const c of cities) {
        await importOsmCity(pool, c, path.join(baseDir, `${c.toLowerCase()}.geojsonseq`), args);
      }
    }

    if (!args.dryRun) {
      const counts = await pool.query(`
        SELECT 'overture_places' AS tbl, city_code, COUNT(*)::int AS rows FROM overture_places GROUP BY city_code
        UNION ALL
        SELECT 'osm_places' AS tbl, city_code, COUNT(*)::int AS rows FROM osm_places GROUP BY city_code
        ORDER BY tbl, city_code;
      `);
      console.table(counts.rows);

      const sizes = await pool.query(`
        SELECT
          relname AS table_name,
          pg_size_pretty(pg_total_relation_size(oid)) AS total_size
        FROM pg_class
        WHERE relname IN ('overture_places', 'osm_places', 'senddly_places')
        ORDER BY pg_total_relation_size(oid) DESC;
      `);
      console.table(sizes.rows);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[import-places] Fatal:", err);
  process.exit(1);
});