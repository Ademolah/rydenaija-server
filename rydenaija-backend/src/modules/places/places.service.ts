import { redis } from '../../config/redis.js';
import { supabaseAdmin } from '../../config/supabase.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import {
  buildPlacesCacheKey,
  buildSearchText,
  detectCityCode,
  normalizeAddressQuery,
  type CityCode,
} from '../../../scripts/places/places.utils.js';
import { encodePlusCode } from '../../../scripts/places/plusCode.util.js';

export type PlaceSource = 'senddly' | 'overture' | 'osm';

export interface PlaceSuggestion {
  placeId: string;
  source: PlaceSource;
  cityCode: CityCode;
  name: string;
  subtitle: string | null;
  category: string;
  lat: number;
  lng: number;
  plusCode: string | null;
  verifiedByRider: boolean;
  usageCount: number;
  distanceKm: number | null;
}

export interface AutocompleteResult {
  cityCode: CityCode;
  query: string;
  cached: boolean;
  attribution: string | null;
  suggestions: PlaceSuggestion[];
}

interface SearchRpcRow {
  place_id: string;
  source: PlaceSource;
  city_code: CityCode;
  name: string;
  subtitle: string | null;
  category: string;
  lat: number;
  lng: number;
  plus_code: string | null;
  verified_by_rider: boolean;
  usage_count: number;
  distance_km: number | null;
  score: number;
}

interface UpsertPinRpcRow {
  id: string;
  city_code: CityCode;
  name: string;
  area: string | null;
  landmark_note: string | null;
  plus_code: string | null;
  lat: number;
  lng: number;
  usage_count: number;
  verified_by_rider: boolean;
  created: boolean;
}

interface RecordUseRpcRow {
  id: string;
  city_code: CityCode;
  usage_count: number;
  verified_by_rider: boolean;
}

// Temporary cast until you regenerate src/types/database.types.ts
const rpcClient = supabaseAdmin as unknown as {
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
};

const CACHE_TTL_HIT_SECONDS = 600; // 10 min for non-empty results
const CACHE_TTL_EMPTY_SECONDS = 60; // 1 min for empty misses
const OSM_ATTRIBUTION = 'Map & street data © OpenStreetMap contributors';

async function getCityCacheVersion(cityCode: CityCode): Promise<string> {
  try {
    return (await redis.get(`senddly:places:ver:${cityCode}`)) ?? '0';
  } catch (err) {
    logger.warn({ err, cityCode }, 'Places cache version read failed; continuing uncached');
    return '0';
  }
}

async function bumpCityCacheVersion(cityCode: CityCode): Promise<void> {
  try {
    await redis.incr(`senddly:places:ver:${cityCode}`);
  } catch (err) {
    logger.warn({ err, cityCode }, 'Places cache version bump failed');
  }
}

export function resolveCityCode(
  explicitCity?: CityCode | null,
  lat?: number,
  lng?: number
): CityCode {
  if (explicitCity) return explicitCity;
  const detected = detectCityCode(lat, lng);
  return detected ?? 'LOS';
}

export async function autocompletePlaces(params: {
  q: string;
  cityCode?: CityCode | null;
  lat?: number;
  lng?: number;
  limit?: number;
}): Promise<AutocompleteResult> {
  const cityCode = resolveCityCode(params.cityCode, params.lat, params.lng);
  const normalized = normalizeAddressQuery(params.q, cityCode);
  const limit = Math.min(Math.max(params.limit ?? 10, 1), 20);

  if (normalized.length < 2) {
    return {
      cityCode,
      query: normalized,
      cached: false,
      attribution: null,
      suggestions: [],
    };
  }

  const version = await getCityCacheVersion(cityCode);
  const baseKey = buildPlacesCacheKey(cityCode, normalized, params.lat, params.lng);
  const cacheKey = `${baseKey}:v${version}:l${limit}`;

  // 1. Check Redis cache
  try {
    const cachedRaw = await redis.get(cacheKey);
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw) as Omit<AutocompleteResult, 'cached'>;
      return { ...parsed, cached: true };
    }
  } catch (err) {
    logger.warn({ err, cacheKey }, 'Places Redis read failed; falling back to Postgres');
  }

  // 2. Query Supabase Postgres RPC
  const { data, error } = await rpcClient.rpc('search_senddly_places', {
    p_city_code: cityCode,
    p_query: normalized,
    p_lat: typeof params.lat === 'number' ? params.lat : null,
    p_lng: typeof params.lng === 'number' ? params.lng : null,
    p_limit: limit,
  });

  if (error) {
    logger.error({ error, cityCode, normalized }, 'search_senddly_places RPC failed');
    throw new AppError('Could not fetch address suggestions.', 500, 'PLACES_SEARCH_FAILED');
  }

  const rows = (Array.isArray(data) ? data : []) as SearchRpcRow[];
  const suggestions: PlaceSuggestion[] = rows.map((row) => ({
    placeId: row.place_id,
    source: row.source,
    cityCode: row.city_code,
    name: row.name,
    subtitle: row.subtitle,
    category: row.category,
    lat: row.lat,
    lng: row.lng,
    plusCode: row.plus_code,
    verifiedByRider: row.verified_by_rider,
    usageCount: row.usage_count,
    distanceKm: row.distance_km,
  }));

  const hasOsm = suggestions.some((s) => s.source === 'osm');
  const payload: Omit<AutocompleteResult, 'cached'> = {
    cityCode,
    query: normalized,
    attribution: hasOsm ? OSM_ATTRIBUTION : null,
    suggestions,
  };

  // 3. Store in Redis (non-blocking failure)
  try {
    const ttl = suggestions.length > 0 ? CACHE_TTL_HIT_SECONDS : CACHE_TTL_EMPTY_SECONDS;
    await redis.set(cacheKey, JSON.stringify(payload), 'EX', ttl);
  } catch (err) {
    logger.warn({ err, cacheKey }, 'Places Redis write failed');
  }

  return { ...payload, cached: false };
}

export async function savePinPlace(input: {
  name: string;
  area?: string | null;
  landmarkNote?: string | null;
  lat: number;
  lng: number;
  cityCode?: CityCode | null;
}): Promise<PlaceSuggestion & { created: boolean }> {
  const detectedCity = detectCityCode(input.lat, input.lng);
  if (!detectedCity) {
    throw new AppError(
      'Pinned location is outside Senddly launch cities (Lagos, Abuja, Port Harcourt).',
      400,
      'CITY_OUT_OF_COVERAGE'
    );
  }
  if (input.cityCode && input.cityCode !== detectedCity) {
    throw new AppError(
      `Pinned coordinates fall inside ${detectedCity}, not ${input.cityCode}.`,
      400,
      'CITY_COORDINATE_MISMATCH'
    );
  }

  const plusCode = encodePlusCode(input.lat, input.lng);
  const searchText = buildSearchText(detectedCity, [
    input.name,
    input.area,
    input.landmarkNote,
  ]);

  if (searchText.length < 2) {
    throw new AppError('Enter a clearer place or estate name.', 400, 'INVALID_PLACE_NAME');
  }

  const { data, error } = await rpcClient.rpc('upsert_senddly_place', {
    p_city_code: detectedCity,
    p_name: input.name.slice(0, 140),
    p_area: input.area ? input.area.slice(0, 100) : null,
    p_landmark_note: input.landmarkNote ? input.landmarkNote.slice(0, 180) : null,
    p_plus_code: plusCode,
    p_search_text: searchText,
    p_lat: Number(input.lat.toFixed(6)),
    p_lng: Number(input.lng.toFixed(6)),
  });

  if (error) {
    logger.error({ error, detectedCity }, 'upsert_senddly_place RPC failed');
    throw new AppError('Could not save pinned location.', 500, 'PLACES_SAVE_FAILED');
  }

  const row = (Array.isArray(data) ? data[0] : data) as UpsertPinRpcRow | undefined;
  if (!row) {
    throw new AppError('Could not save pinned location.', 500, 'PLACES_SAVE_FAILED');
  }

  await bumpCityCacheVersion(row.city_code);

  return {
    placeId: row.id,
    source: 'senddly',
    cityCode: row.city_code,
    name: row.name,
    subtitle: [row.landmark_note, row.area].filter(Boolean).join(' · ') || null,
    category: 'saved_pin',
    lat: row.lat,
    lng: row.lng,
    plusCode: row.plus_code,
    verifiedByRider: row.verified_by_rider,
    usageCount: row.usage_count,
    distanceKm: null,
    created: row.created,
  };
}

export async function recordPlaceUsage(input: {
  placeId: string;
  verifiedByRider?: boolean;
}): Promise<{ id: string; cityCode: CityCode; usageCount: number; verifiedByRider: boolean }> {
  const { data, error } = await rpcClient.rpc('record_senddly_place_use', {
    p_id: input.placeId,
    p_verified_by_rider: Boolean(input.verifiedByRider),
  });

  if (error) {
    logger.error({ error, placeId: input.placeId }, 'record_senddly_place_use RPC failed');
    throw new AppError('Could not record place verification.', 500, 'PLACES_UPDATE_FAILED');
  }

  const row = (Array.isArray(data) ? data[0] : data) as RecordUseRpcRow | undefined;
  if (!row) {
    throw new AppError('Saved Senddly place not found.', 404, 'PLACE_NOT_FOUND');
  }

  await bumpCityCacheVersion(row.city_code);

  return {
    id: row.id,
    cityCode: row.city_code,
    usageCount: row.usage_count,
    verifiedByRider: row.verified_by_rider,
  };
}