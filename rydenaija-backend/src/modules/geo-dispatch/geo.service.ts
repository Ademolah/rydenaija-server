import { latLngToCell, gridDisk } from 'h3-js';
import { redis } from '../../config/redis';

const H3_RESOLUTION = 8; // ~0.74 km² hexes ideal for Lagos/Abuja urban dispatch
const COURIER_HEARTBEAT_TTL_SEC = 45;

export interface NearbyCourier {
  riderProfileId: string;
  distanceMeters: number;
  lng: number;
  lat: number;
}

export class GeoService {
  /**
   * Stores a courier's live GPS coordinate in Redis GEO index + H3 hex zone with 45s heartbeat TTL.
   */
  async updateCourierLocation(params: {
    riderProfileId: string;
    cityCode: 'LOS' | 'ABV' | 'PHC';
    lat: number;
    lng: number;
    vehicleClass: 'BIKE' | 'MINI_VAN' | 'TRUCK';
    heading?: number;
  }): Promise<string> {
    const { riderProfileId, cityCode, lat, lng, vehicleClass, heading } = params;
    const geoKey = `couriers:geo:${cityCode}:${vehicleClass}`;
    const metaKey = `courier:meta:${riderProfileId}`;
    const h3Cell = latLngToCell(lat, lng, H3_RESOLUTION);

    const pipeline = redis.pipeline();
    pipeline.geoadd(geoKey, lng, lat, riderProfileId);
    pipeline.hset(metaKey, {
      cityCode,
      vehicleClass,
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
   * Removes a courier from active city radar when they toggle offline.
   */
  async removeCourierFromRadar(
    riderProfileId: string,
    cityCode: 'LOS' | 'ABV' | 'PHC'
  ): Promise<void> {
    const pipeline = redis.pipeline();
    pipeline.zrem(`couriers:geo:${cityCode}:BIKE`, riderProfileId);
    pipeline.zrem(`couriers:geo:${cityCode}:MINI_VAN`, riderProfileId);
    pipeline.zrem(`couriers:geo:${cityCode}:TRUCK`, riderProfileId);
    pipeline.del(`courier:meta:${riderProfileId}`);
    await pipeline.exec();
  }

  /**
   * Finds online couriers within radiusMeters whose heartbeat TTL is still alive.
   */
  async findNearbyActiveCouriers(params: {
    cityCode: 'LOS' | 'ABV' | 'PHC';
    vehicleClass: 'BIKE' | 'MINI_VAN' | 'TRUCK';
    lat: number;
    lng: number;
    radiusMeters?: number;
  }): Promise<NearbyCourier[]> {
    const { cityCode, vehicleClass, lat, lng, radiusMeters = 5000 } = params;
    const geoKey = `couriers:geo:${cityCode}:${vehicleClass}`;

    const rawResults = (await redis.geosearch(
      geoKey,
      'FROMLONLAT',
      lng,
      lat,
      'BYRADIUS',
      radiusMeters,
      'm',
      'WITHDIST',
      'WITHCOORD',
      'ASC',
      'COUNT',
      30
    )) as Array<[string, string, [string, string]]>;

    const activeCouriers: NearbyCourier[] = [];
    const staleMembers: string[] = [];

    for (const [riderProfileId, distStr, [cLngStr, cLatStr]] of rawResults) {
      const isAlive = await redis.exists(`courier:meta:${riderProfileId}`);
      if (!isAlive) {
        staleMembers.push(riderProfileId);
        continue;
      }

      activeCouriers.push({
        riderProfileId,
        distanceMeters: Number.parseFloat(distStr),
        lng: Number.parseFloat(cLngStr),
        lat: Number.parseFloat(cLatStr),
      });
    }

    if (staleMembers.length > 0) {
      await redis.zrem(geoKey, ...staleMembers);
    }

    return activeCouriers;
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