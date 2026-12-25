export type CityCode = "LOS" | "ABV" | "PHC";

export const CITY_BOUNDS: Record<
  CityCode,
  { minLng: number; maxLng: number; minLat: number; maxLat: number }
> = {
  LOS: { minLng: 2.85, maxLng: 4.15, minLat: 6.36, maxLat: 6.80 },
  ABV: { minLng: 6.95, maxLng: 7.75, minLat: 8.75, maxLat: 9.32 },
  PHC: { minLng: 6.78, maxLng: 7.28, minLat: 4.64, maxLat: 5.10 },
};

const COMMON_ABBR: Record<string, string> = {
  p1: "phase 1",
  p2: "phase 2",
  p3: "phase 3",
  ph1: "phase 1",
  ph2: "phase 2",
  ph3: "phase 3",
  rd: "road",
  st: "street",
  ave: "avenue",
  cl: "close",
  cr: "crescent",
  cres: "crescent",
  dr: "drive",
  blvd: "boulevard",
  exp: "expressway",
  expwy: "expressway",
  jct: "junction",
  est: "estate",
  ext: "extension",
  opp: "opposite",
  qtrs: "quarters",
  bstp: "bus stop",
  sch: "school",
  hosp: "hospital",
  mkt: "market",
  govt: "government",
  no: "",
  plt: "plot",
  blk: "block",
};

const CITY_ABBR: Record<CityCode, Record<string, string>> = {
  LOS: {
    vi: "victoria island",
    ph: "phase",
    ikj: "ikeja",
    lg: "lagos",
    ikd: "ikorodu",
    lek: "lekki",
  },
  ABV: {
    ph: "phase",
    cbd: "central business district",
    fct: "abuja",
    maraba: "mararaba",
    gwags: "gwagwalada",
    gwarimpa: "gwarinpa",
  },
  PHC: {
    ph: "port harcourt",
    phc: "port harcourt",
    rmk: "rumuokwuta",
    transamadi: "trans amadi",
  },
};

export function detectCityCode(lat?: number, lng?: number): CityCode | null {
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  for (const [code, b] of Object.entries(CITY_BOUNDS) as Array<
    [CityCode, (typeof CITY_BOUNDS)[CityCode]]
  >) {
    if (
      lng >= b.minLng &&
      lng <= b.maxLng &&
      lat >= b.minLat &&
      lat <= b.maxLat
    ) {
      return code;
    }
  }
  return null;
}

export function normalizeAddressQuery(
  raw: string,
  cityCode?: CityCode | null
): string {
  const cityMap = cityCode ? CITY_ABBR[cityCode] : {};
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => {
      if (tok in cityMap) return cityMap[tok];
      if (tok in COMMON_ABBR) return COMMON_ABBR[tok];
      return tok;
    })
    .filter(Boolean)
    .join(" ");
}

/** Builds a deduplicated, length-capped search_text string for GIN indexing. */
export function buildSearchText(
  cityCode: CityCode,
  parts: Array<string | null | undefined>,
  maxLen = 220
): string {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    const norm = normalizeAddressQuery(part, cityCode);
    for (const tok of norm.split(" ")) {
      if (!tok || seen.has(tok)) continue;
      seen.add(tok);
      tokens.push(tok);
    }
  }
  return tokens.join(" ").slice(0, maxLen).trim();
}

export function buildPlacesCacheKey(
  cityCode: CityCode,
  normalizedQuery: string,
  lat?: number,
  lng?: number
): string {
  // ~2 km grid cells keep hot prefixes fast without cache explosion
  const grid =
    typeof lat === "number" && typeof lng === "number"
      ? `${(Math.round(lat * 50) / 50).toFixed(2)}:${(Math.round(lng * 50) / 50).toFixed(2)}`
      : "city";
  return `senddly:places:v1:${cityCode}:${grid}:${normalizedQuery}`;
}