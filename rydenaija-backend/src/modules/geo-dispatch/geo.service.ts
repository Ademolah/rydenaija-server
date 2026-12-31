import { latLngToCell, gridDisk } from 'h3-js';
import { redis } from '../../config/redis';

const H3_RESOLUTION = 8; // ~0.74 km² hexes ideal for Lagos/Abuja urban dispatch
const COURIER_HEARTBEAT_TTL_SEC = 1800;

export type CityCode = 'LOS' | 'ABV' | 'PHC';
export type VehicleClass = 'BIKE' | 'MINI_VAN' | 'TRUCK';
export type BikeType = 'MOTORCYCLE' | 'BICYCLE';
export type VehicleFuelType = 'PMS' | 'CNG' | 'EV' | 'PEDAL';

export interface NearbyCourier {
  riderProfileId: string;
  distanceMeters: number;
  lng: number;
  lat: number;
  vehicleClass?: VehicleClass;
  bikeType?: BikeType | null;
  heading?: number;
}

function resolveBikeGeoKey(
  cityCode: CityCode,
  bikeType?: BikeType | null,
  fuelType?: VehicleFuelType | null
): string {
  if (bikeType === 'BICYCLE') {
    return fuelType === 'EV'
      ? `couriers:geo:${cityCode}:EBIKE`
      : `couriers:geo:${cityCode}:BICYCLE`;
  }
  return `couriers:geo:${cityCode}:BIKE`;
}

export class GeoService {
  /**
   * Stores a courier's live GPS coordinate in Redis GEO index + H3 hex zone with 30m heartbeat TTL.
   * Motorcycles stay on :BIKE, pedal bicycles use :BICYCLE, and electric bicycles use :EBIKE.
   */
  async updateCourierLocation(params: {
    riderProfileId: string;
    cityCode: CityCode;
    lat: number;
    lng: number;
    vehicleClass: VehicleClass;
    bikeType?: BikeType | null;
    fuelType?: VehicleFuelType | null;
    heading?: number;
  }): Promise<string> {
    const {
      riderProfileId,
      cityCode,
      lat,
      lng,
      vehicleClass,
      bikeType,
      fuelType,
      heading,
    } = params;

    const resolvedBikeType: BikeType | null =
      vehicleClass === 'BIKE'
        ? bikeType === 'BICYCLE'
          ? 'BICYCLE'
          : 'MOTORCYCLE'
        : null;

    const geoKey =
      vehicleClass === 'BIKE'
        ? resolveBikeGeoKey(cityCode, resolvedBikeType, fuelType)
        : `couriers:geo:${cityCode}:${vehicleClass}`;

    const metaKey = `courier:meta:${riderProfileId}`;
    const h3Cell = latLngToCell(lat, lng, H3_RESOLUTION);

    const pipeline = redis.pipeline();
    pipeline.geoadd(geoKey, lng, lat, riderProfileId);

    // Ensure a courier switching bike sub-types never sits in two pools at once
    if (vehicleClass === 'BIKE') {
      const bikePoolKeys = [
        `couriers:geo:${cityCode}:BIKE`,
        `couriers:geo:${cityCode}:BICYCLE`,
        `couriers:geo:${cityCode}:EBIKE`,
      ];
      for (const key of bikePoolKeys) {
        if (key !== geoKey) {
          pipeline.zrem(key, riderProfileId);
        }
      }
    }

    pipeline.hset(metaKey, {
      cityCode,
      vehicleClass,
      bikeType: resolvedBikeType ?? '',
      fuelType: fuelType ?? '',
      lat: lat.toString(),
      lng: lng.toString(),
      heading: (heading ?? 0).toString(),
      h3Cell,
      updatedAt: new Date().toISOString(),
    });
    pipeline.expire(metaKey, COURIER_HEARTBEAT_TTL_SEC);
    await pipeline.exec();

    return h3Cell;
  }

  /**
   * Removes a courier from all active city radar pools when they toggle offline.
   */
  async removeCourierFromRadar(
    riderProfileId: string,
    cityCode: CityCode
  ): Promise<void> {
    const pipeline = redis.pipeline();
    pipeline.zrem(`couriers:geo:${cityCode}:BIKE`, riderProfileId);
    pipeline.zrem(`couriers:geo:${cityCode}:BICYCLE`, riderProfileId);
    pipeline.zrem(`couriers:geo:${cityCode}:EBIKE`, riderProfileId);
    pipeline.zrem(`couriers:geo:${cityCode}:MINI_VAN`, riderProfileId);
    pipeline.zrem(`couriers:geo:${cityCode}:TRUCK`, riderProfileId);
    pipeline.del(`courier:meta:${riderProfileId}`);
    await pipeline.exec();
  }

  /**
   * Finds online couriers within radiusMeters whose heartbeat TTL is still alive.
   * Batch-reads courier:meta hashes in one Redis pipeline to attach vehicle metadata.
   */
  async findNearbyActiveCouriers(params: {
    cityCode: CityCode;
    vehicleClass: VehicleClass;
    lat: number;
    lng: number;
    radiusMeters?: number;
    includePedalBicycles?: boolean;
    includeEBikes?: boolean;
    pedalRadiusMeters?: number;
    eBikeRadiusMeters?: number;
  }): Promise<NearbyCourier[]> {
    const {
      cityCode,
      vehicleClass,
      lat,
      lng,
      radiusMeters = 5000,
      includePedalBicycles = false,
      includeEBikes = false,
      pedalRadiusMeters = 3000,
      eBikeRadiusMeters = 4500,
    } = params;

    const poolQueries: Array<{ key: string; radius: number }> = [
      { key: `couriers:geo:${cityCode}:${vehicleClass}`, radius: radiusMeters },
    ];

    if (vehicleClass === 'BIKE') {
      if (includeEBikes) {
        poolQueries.push({
          key: `couriers:geo:${cityCode}:EBIKE`,
          radius: Math.min(radiusMeters, eBikeRadiusMeters),
        });
      }
      if (includePedalBicycles) {
        poolQueries.push({
          key: `couriers:geo:${cityCode}:BICYCLE`,
          radius: Math.min(radiusMeters, pedalRadiusMeters),
        });
      }
    }

    const byRider = new Map<string, NearbyCourier>();

    for (const pool of poolQueries) {
      const rawResults = (await redis.geosearch(
        pool.key,
        'FROMLONLAT',
        lng,
        lat,
        'BYRADIUS',
        pool.radius,
        'm',
        'WITHDIST',
        'WITHCOORD',
        'ASC',
        'COUNT',
        30
      )) as Array<[string, string, [string, string]]>;

      const staleMembers: string[] = [];

      if (rawResults.length > 0) {
        const metaPipeline = redis.pipeline();
        for (const [riderProfileId] of rawResults) {
          metaPipeline.hgetall(`courier:meta:${riderProfileId}`);
        }
        const metaResults = await metaPipeline.exec();

        for (let i = 0; i < rawResults.length; i++) {
          const entry = rawResults[i];
          if (!entry) continue;
          const [riderProfileId, distStr, [cLngStr, cLatStr]] = entry;
          const metaEntry = metaResults?.[i];
          const metaErr = metaEntry?.[0] ?? null;
          const rawMeta = metaEntry?.[1] ?? null;
          const meta =
            !metaErr && rawMeta && typeof rawMeta === 'object'
              ? (rawMeta as Record<string, string>)
              : null;

          if (!meta || Object.keys(meta).length === 0) {
            staleMembers.push(riderProfileId);
            continue;
          }

          const rawVehicleClass = meta.vehicleClass;
          const resolvedVehicleClass: VehicleClass | undefined =
            rawVehicleClass === 'BIKE' ||
            rawVehicleClass === 'MINI_VAN' ||
            rawVehicleClass === 'TRUCK'
              ? rawVehicleClass
              : undefined;

          const resolvedBikeType: BikeType | null =
            meta.bikeType === 'BICYCLE' || meta.bikeType === 'MOTORCYCLE'
              ? meta.bikeType
              : null;

          const parsedHeading = Number.parseFloat(meta.heading ?? '');
          const resolvedHeading = Number.isFinite(parsedHeading)
            ? parsedHeading
            : undefined;

          const distanceMeters = Number.parseFloat(distStr);
          const existing = byRider.get(riderProfileId);
          if (!existing || distanceMeters < existing.distanceMeters) {
            byRider.set(riderProfileId, {
              riderProfileId,
              distanceMeters,
              lng: Number.parseFloat(cLngStr),
              lat: Number.parseFloat(cLatStr),
              ...(resolvedVehicleClass
                ? { vehicleClass: resolvedVehicleClass }
                : {}),
              bikeType: resolvedBikeType,
              ...(resolvedHeading !== undefined
                ? { heading: resolvedHeading }
                : {}),
            });
          }
        }
      }

      if (staleMembers.length > 0) {
        await redis.zrem(pool.key, ...staleMembers);
      }
    }

    return Array.from(byRider.values())
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, 30);
  }

  /**
   * Returns neighboring H3 cells (k-ring = 1) for localized demand heatmaps.
   */
  getNeighborhoodHexes(lat: number, lng: number, ringSize = 1): string[] {
    const centerCell = latLngToCell(lat, lng, H3_RESOLUTION);
    return gridDisk(centerCell, ringSize);
  }
}

export const geoService = new GeoService();
