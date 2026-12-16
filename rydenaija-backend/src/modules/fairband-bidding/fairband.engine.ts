import { supabaseAdmin } from '../../config/supabase.js';
import { redis } from '../../config/redis.js';
import { AppError } from '../../utils/AppError.js';

export type CityCode = 'LOS' | 'ABV' | 'PHC';
export type VehicleClass = 'BIKE' | 'MINI_VAN' | 'TRUCK';
export type PackageCategory = 'STANDARD_PARCEL' | 'FRAGILE_CAKE_ELECTRONICS' | 'COLD_CHAIN_FOOD';
export type DeliveryMode = 'EXPRESS' | 'SMART_BATCH';

export interface FairBandQuote {
  cityCode: CityCode;
  vehicleClass: VehicleClass;
  packageCategory: PackageCategory;
  deliveryMode: DeliveryMode;
  distanceKm: number;
  fuelPricePerUnit: number;
  floor: number;
  recommended: number;
  ceiling: number;
  currency: 'NGN';
}

const FUEL_BURN_LITERS_PER_KM: Record<VehicleClass, number> = {
  BIKE: 0.032,     // ~31 km/L for 125cc–150cc dispatch bikes
  MINI_VAN: 0.095, // ~10.5 km/L for mini-vans / cargo haulers
  TRUCK: 0.180,    // ~5.5 km/L for 1–3 ton box trucks
};

const VEHICLE_BASE_FEE_NGN: Record<VehicleClass, number> = {
  BIKE: 900,
  MINI_VAN: 3500,
  TRUCK: 8500,
};

const HANDLING_SURCHARGE_NGN: Record<PackageCategory, number> = {
  STANDARD_PARCEL: 0,
  FRAGILE_CAKE_ELECTRONICS: 500,
  COLD_CHAIN_FOOD: 350,
};

export class FairBandEngine {
  private async getFuelConfig(cityCode: CityCode) {
    const cacheKey = `config:fuel:${cityCode}:PMS`;
    const cached = await redis.get(cacheKey);
    if (cached) {
      return JSON.parse(cached) as { price_per_unit: number; base_wear_tear_per_km: number };
    }

    const { data, error } = await supabaseAdmin
      .from('fuel_index_configs')
      .select('price_per_unit, base_wear_tear_per_km')
      .eq('city_code', cityCode)
      .eq('fuel_type', 'PMS')
      .eq('is_active', true)
      .single();

    if (error || !data) {
      throw new AppError(`Fuel index not configured for city ${cityCode}`, 500, 'FUEL_CONFIG_MISSING');
    }

    const config = {
      price_per_unit: Number(data.price_per_unit),
      base_wear_tear_per_km: Number(data.base_wear_tear_per_km),
    };

    await redis.set(cacheKey, JSON.stringify(config), 'EX', 300);
    return config;
  }

  /**
   * Computes fuel-indexed Floor, Recommended, and Priority Ceiling prices rounded to nearest ₦50.
   */
  async calculateCorridor(params: {
    cityCode: CityCode;
    vehicleClass: VehicleClass;
    packageCategory: PackageCategory;
    deliveryMode: DeliveryMode;
    distanceKm: number;
    trafficMultiplier?: number; // 1.0 normal, up to 1.35 heavy Lagos bridge congestion
  }): Promise<FairBandQuote> {
    const {
      cityCode,
      vehicleClass,
      packageCategory,
      deliveryMode,
      distanceKm,
      trafficMultiplier = 1.12,
    } = params;

    const fuel = await this.getFuelConfig(cityCode);
    const burnRate = FUEL_BURN_LITERS_PER_KM[vehicleClass];
    const baseFee = VEHICLE_BASE_FEE_NGN[vehicleClass];
    const handling = HANDLING_SURCHARGE_NGN[packageCategory];

    const distanceCost =
      distanceKm * (burnRate * fuel.price_per_unit + fuel.base_wear_tear_per_km);

    const rawBase = baseFee + distanceCost + handling;
    const modeFactor = deliveryMode === 'SMART_BATCH' ? 0.75 : 1.0;

    const roundTo50 = (val: number) => Math.max(500, Math.round(val / 50) * 50);

    const floor = roundTo50(rawBase * modeFactor);
    const recommended = Math.max(floor, roundTo50(floor * trafficMultiplier));
    const ceiling = Math.max(recommended + 200, roundTo50(recommended * 1.3));

    return {
      cityCode,
      vehicleClass,
      packageCategory,
      deliveryMode,
      distanceKm,
      fuelPricePerUnit: fuel.price_per_unit,
      floor,
      recommended,
      ceiling,
      currency: 'NGN',
    };
  }
}

export const fairBandEngine = new FairBandEngine();