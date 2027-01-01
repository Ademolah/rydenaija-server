import { redis } from '../../config/redis.js';
import { supabaseAdmin } from '../../config/supabase.js';

export type AdminCityCode = 'LOS' | 'ABV' | 'PHC';

const CITIES: AdminCityCode[] = ['LOS', 'ABV', 'PHC'];
const GEO_POOLS = ['BIKE', 'BICYCLE', 'EBIKE', 'MINI_VAN', 'TRUCK'] as const;
const ACTIVE_DELIVERY_STATUSES = [
  'FAIRBAND_OPEN',
  'ASSIGNED',
  'RIDER_AT_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'RIDER_AT_DROPOFF',
] as const;

export interface LiveRiderPin {
  riderProfileId: string;
  userId: string;
  fullName: string;
  phoneNumber: string;
  cityCode: AdminCityCode;
  vehicleClass: string;
  bikeType: string | null;
  fuelType: string | null;
  plateNumber: string | null;
  lat: number;
  lng: number;
  heading: number | null;
  updatedAt: string | null;
  activeDeliveryId: string | null;
  activeDeliveryStatus: string | null;
  activeTrackingCode: string | null;
}

const CITY_CENTERS: Record<AdminCityCode, { lat: number; lng: number }> = {
  LOS: { lat: 6.5244, lng: 3.3792 },
  ABV: { lat: 9.0765, lng: 7.3986 },
  PHC: { lat: 4.8156, lng: 7.0498 },
};

async function fetchOnlineCouriersFromRedis(cityFilter?: AdminCityCode) {
  const targetCities = cityFilter ? [cityFilter] : CITIES;
  const byRiderId = new Map<
    string,
    {
      riderProfileId: string;
      cityCode: AdminCityCode;
      pool: string;
      lat: number;
      lng: number;
    }
  >();

  for (const cityCode of targetCities) {
    const center = CITY_CENTERS[cityCode];
    for (const pool of GEO_POOLS) {
      const geoKey = `couriers:geo:${cityCode}:${pool}`;
      const raw = (await redis.geosearch(
        geoKey,
        'FROMLONLAT',
        center.lng,
        center.lat,
        'BYRADIUS',
        80,
        'km',
        'WITHCOORD'
      )) as Array<[string, [string, string]]>;

      for (const entry of raw) {
        const riderProfileId = String(entry[0]);
        const coords = entry[1];
        const lng = Number(coords?.[0]);
        const lat = Number(coords?.[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        byRiderId.set(riderProfileId, {
          riderProfileId,
          cityCode,
          pool,
          lat,
          lng,
        });
      }
    }
  }

  return Array.from(byRiderId.values());
}

export const adminOpsService = {
  async getLiveOverview() {
    const [redisRiders, activeDeliveriesRes, pendingKycRes, payoutsAttentionRes] =
      await Promise.all([
        fetchOnlineCouriersFromRedis(),
        supabaseAdmin
          .from('deliveries')
          .select('id, city_code, status, vehicle_class_requested')
          .in('status', [...ACTIVE_DELIVERY_STATUSES]),
        supabaseAdmin
          .from('rider_profiles')
          .select('id', { count: 'exact', head: true })
          .eq('kyc_status', 'PENDING'),
        supabaseAdmin
          .from('payout_requests')
          .select('id', { count: 'exact', head: true })
          .in('status', ['PENDING', 'FAILED', 'REVERSED']),
      ]);

    const ridersByCity: Record<AdminCityCode, number> = { LOS: 0, ABV: 0, PHC: 0 };
    const ridersByPool: Record<string, number> = {};
    for (const r of redisRiders) {
      ridersByCity[r.cityCode] = (ridersByCity[r.cityCode] ?? 0) + 1;
      ridersByPool[r.pool] = (ridersByPool[r.pool] ?? 0) + 1;
    }

    const activeDeliveries = activeDeliveriesRes.data ?? [];
    const deliveriesByCity: Record<AdminCityCode, number> = { LOS: 0, ABV: 0, PHC: 0 };
    for (const d of activeDeliveries) {
      const cc = d.city_code as AdminCityCode;
      if (cc in deliveriesByCity) {
        deliveriesByCity[cc] += 1;
      }
    }

    return {
      totalOnlineRiders: redisRiders.length,
      ridersByCity,
      ridersByPool,
      totalActiveDeliveries: activeDeliveries.length,
      deliveriesByCity,
      pendingKycCount: pendingKycRes.count ?? 0,
      payoutsAttentionCount: payoutsAttentionRes.count ?? 0,
      timestamp: new Date().toISOString(),
    };
  },

  async getLiveRiders(cityCode?: AdminCityCode): Promise<LiveRiderPin[]> {
    const rawRiders = await fetchOnlineCouriersFromRedis(cityCode);
    if (rawRiders.length === 0) return [];

    const riderIds = rawRiders.map((r) => r.riderProfileId);

    const [profilesRes, vehiclesRes, activeTripsRes, metaList] = await Promise.all([
      supabaseAdmin
        .from('rider_profiles')
        .select('id, user_id')
        .in('id', riderIds),
      supabaseAdmin
        .from('fleet_vehicles')
        .select('rider_id, vehicle_class, bike_type, fuel_type, plate_number')
        .in('rider_id', riderIds)
        .eq('is_active', true),
      supabaseAdmin
        .from('deliveries')
        .select('id, rider_id, status, tracking_code')
        .in('rider_id', riderIds)
        .in('status', ['ASSIGNED', 'RIDER_AT_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'RIDER_AT_DROPOFF']),
      Promise.all(
        riderIds.map((id) => redis.hgetall(`courier:meta:${id}`).catch(() => ({})))
      ),
    ]);

    const userIds = Array.from(
      new Set((profilesRes.data ?? []).map((p) => p.user_id).filter(Boolean))
    );
    const usersRes =
      userIds.length > 0
        ? await supabaseAdmin
            .from('users')
            .select('id, full_name, phone_number')
            .in('id', userIds)
        : { data: [] };

    const profileMap = new Map((profilesRes.data ?? []).map((p) => [p.id, p]));
    const userMap = new Map((usersRes.data ?? []).map((u) => [u.id, u]));
    const vehicleMap = new Map((vehiclesRes.data ?? []).map((v) => [v.rider_id, v]));
    const tripMap = new Map(
      (activeTripsRes.data ?? []).map((t) => [t.rider_id as string, t])
    );

    return rawRiders.map((r, idx) => {
      const profile = profileMap.get(r.riderProfileId);
      const user = profile ? userMap.get(profile.user_id) : undefined;
      const vehicle = vehicleMap.get(r.riderProfileId);
      const trip = tripMap.get(r.riderProfileId);
      const meta = (metaList[idx] ?? {}) as Record<string, string>;

      const parsedHeading = meta.heading !== undefined ? Number(meta.heading) : NaN;

      return {
        riderProfileId: r.riderProfileId,
        userId: profile?.user_id ?? '',
        fullName: user?.full_name ?? 'Courier',
        phoneNumber: user?.phone_number ?? '',
        cityCode: r.cityCode,
        vehicleClass: vehicle?.vehicle_class ?? (r.pool === 'MINI_VAN' || r.pool === 'TRUCK' ? r.pool : 'BIKE'),
        bikeType: vehicle?.bike_type ?? (r.pool === 'BICYCLE' ? 'BICYCLE' : null),
        fuelType: vehicle?.fuel_type ?? (r.pool === 'EBIKE' ? 'EV' : null),
        plateNumber: vehicle?.plate_number ?? null,
        lat: r.lat,
        lng: r.lng,
        heading: Number.isFinite(parsedHeading) ? parsedHeading : null,
        updatedAt: meta.updatedAt ?? meta.updated_at ?? null,
        activeDeliveryId: trip?.id ?? null,
        activeDeliveryStatus: trip?.status ?? null,
        activeTrackingCode: trip?.tracking_code ?? null,
      };
    });
  },

  async getLiveDeliveries(cityCode?: AdminCityCode, limit = 50) {
    let query = supabaseAdmin
      .from('deliveries')
      .select(
        'id, tracking_code, city_code, status, delivery_mode, vehicle_class_requested, package_category, pickup_address, dropoff_address, distance_km, sender_offer_fee, agreed_delivery_fee, payment_status, is_pod, created_at, assigned_at, picked_up_at, sender_id, rider_id'
      )
      .in('status', [...ACTIVE_DELIVERY_STATUSES])
      .order('created_at', { ascending: false })
      .limit(limit);

    if (cityCode) {
      query = query.eq('city_code', cityCode);
    }

    const { data: deliveries, error } = await query;
    if (error) throw error;
    return deliveries ?? [];
  },

  async getPayoutQueue(status?: string, limit = 50) {
    let query = supabaseAdmin
      .from('payout_requests')
      .select(
        'id, user_id, reference, amount_kobo, transfer_fee_kobo, bank_name, bank_code, account_name, account_number, status, failure_reason, created_at, processed_at'
      )
      .order('created_at', { ascending: false })
      .limit(limit);

    if (status && ['PENDING', 'SUCCESS', 'FAILED', 'REVERSED'].includes(status)) {
      query = query.eq('status', status);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data ?? [];
  },
};
