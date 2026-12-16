import { supabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../utils/AppError.js';

export class BatchingService {
  /**
   * Verifies whether a rider can accept an additional delivery without violating Express exclusivity
   * or the 3-parcel maximum cap on Smart Batch runs.
   */
  async assertRiderCapacity(
    riderProfileId: string,
    targetMode: 'EXPRESS' | 'SMART_BATCH'
  ): Promise<void> {
    const { data: activeDeliveries, error } = await supabaseAdmin
      .from('deliveries')
      .select('id, delivery_mode')
      .eq('rider_id', riderProfileId)
      .in('status', ['ASSIGNED', 'RIDER_AT_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'RIDER_AT_DROPOFF']);

    if (error) {
      throw new AppError('Failed to verify rider active workload', 500, 'CAPACITY_CHECK_FAILED');
    }

    const active = activeDeliveries ?? [];
    if (active.length === 0) return;

    const hasExpressOrder = active.some((d) => d.delivery_mode === 'EXPRESS');
    if (hasExpressOrder || targetMode === 'EXPRESS') {
      throw new AppError(
        'Direct Express deliveries require dedicated point-to-point focus with no stacked parcels.',
        409,
        'EXPRESS_ROUTE_LOCKED'
      );
    }

    if (active.length >= 3) {
      throw new AppError(
        'Maximum Smart Batch capacity (3 parcels) reached.',
        409,
        'BATCH_CAPACITY_EXCEEDED'
      );
    }
  }

  /**
   * Queries PostGIS RPC to find along-route SMART_BATCH parcels within 2.5km detour.
   */
  async findCorridorBatchCandidates(activeDeliveryId: string, maxDetourMeters = 2500) {
    const { data, error } = await supabaseAdmin.rpc('find_smart_batch_matches', {
      p_active_delivery_id: activeDeliveryId,
      p_max_detour_meters: maxDetourMeters,
    });

    if (error) {
      throw new AppError('Failed to query Smart Batch corridor matches', 500, 'BATCH_MATCH_ERROR');
    }

    return data ?? [];
  }
}

export const batchingService = new BatchingService();