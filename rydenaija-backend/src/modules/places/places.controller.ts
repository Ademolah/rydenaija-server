import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../../utils/AppError.js';

import { CityCode } from './places.util.js';

import {
  autocompletePlaces,
  recordPlaceUsage,
  savePinPlace,
} from './places.service.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function readString(val: unknown): string | undefined {
  return typeof val === 'string' ? val.trim() : undefined;
}

function parseCityCode(val: unknown): CityCode | null | undefined {
  const str = readString(val)?.toUpperCase();
  if (!str) return undefined;
  if (str === 'LOS' || str === 'ABV' || str === 'PHC') return str;
  return null;
}

function parseFiniteNumber(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : Number.NaN;
}

export async function handleAutocomplete(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const q = readString(req.query.q) ?? '';
    const cityCode = parseCityCode(req.query.city);
    if (cityCode === null) {
      throw new AppError('Invalid city code. Use LOS, ABV, or PHC.', 400, 'INVALID_CITY_CODE');
    }

    const lat = parseFiniteNumber(req.query.lat);
    const lng = parseFiniteNumber(req.query.lng);
    if ((lat !== undefined && Number.isNaN(lat)) || (lng !== undefined && Number.isNaN(lng))) {
      throw new AppError('lat and lng must be valid numbers.', 400, 'INVALID_COORDINATES');
    }
    if ((lat !== undefined) !== (lng !== undefined)) {
      throw new AppError('Provide both lat and lng together.', 400, 'INVALID_COORDINATES');
    }

    const limitRaw = parseFiniteNumber(req.query.limit);
    const limit =
      limitRaw !== undefined && Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 10;

    const result = await autocompletePlaces({ q, cityCode, lat, lng, limit });
    res.json({ status: 'success', data: result });
  } catch (err) {
    next(err);
  }
}

export async function handleSavePin(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = readString(body.name) ?? '';
    const area = readString(body.area) ?? null;
    const landmarkNote = readString(body.landmarkNote) ?? null;
    const cityCode = parseCityCode(body.cityCode);
    const lat = parseFiniteNumber(body.lat);
    const lng = parseFiniteNumber(body.lng);

    if (name.length < 2) {
      throw new AppError('Place name must be at least 2 characters.', 400, 'INVALID_PLACE_NAME');
    }
    if (cityCode === null) {
      throw new AppError('Invalid city code. Use LOS, ABV, or PHC.', 400, 'INVALID_CITY_CODE');
    }
    if (lat === undefined || lng === undefined || Number.isNaN(lat) || Number.isNaN(lng)) {
      throw new AppError('Valid numeric lat and lng are required.', 400, 'INVALID_COORDINATES');
    }

    const saved = await savePinPlace({
      name,
      area,
      landmarkNote,
      lat,
      lng,
      cityCode,
    });

    res.status(saved.created ? 201 : 200).json({ status: 'success', data: saved });
  } catch (err) {
    next(err);
  }
}
export async function handleRecordUse(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const placeId = readString(body.placeId) ?? '';
    if (!UUID_REGEX.test(placeId)) {
      throw new AppError('Valid Senddly place UUID is required.', 400, 'INVALID_PLACE_ID');
    }

    const verifiedByRider = body.verifiedByRider === true;
    if (verifiedByRider && req.user?.role !== 'RIDER') {
      throw new AppError(
        'Only riders can verify a delivery pin.',
        403,
        'FORBIDDEN'
      );
    }

    const updated = await recordPlaceUsage({ placeId, verifiedByRider });
    res.json({ status: 'success', data: updated });
  } catch (err) {
    next(err);
  }
}