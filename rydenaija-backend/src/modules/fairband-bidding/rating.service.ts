import { logger } from '../../config/logger.js';
import { supabaseAdmin } from '../../config/supabase.js';
import { getIO } from '../../sockets/index.js';
import { AppError } from '../../utils/AppError.js';

export class RatingService {
  async getDeliveryRating(params: {
    deliveryId: string;
    viewerUserId: string;
    viewerRiderProfileId?: string | null;
    viewerRole: string;
  }) {
    const { data: delivery, error } = await supabaseAdmin
      .from('deliveries')
      .select('id, sender_id, rider_id, status')
      .eq('id', params.deliveryId)
      .maybeSingle();

    if (error || !delivery) {
      throw new AppError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
    }

    const isSender = delivery.sender_id === params.viewerUserId;
    const isAssignedRider = Boolean(
      params.viewerRiderProfileId && delivery.rider_id === params.viewerRiderProfileId
    );
    const isAdmin = params.viewerRole === 'ADMIN';

    if (!isSender && !isAssignedRider && !isAdmin) {
      throw new AppError('You are not authorized to view this delivery rating.', 403, 'FORBIDDEN');
    }

    const { data: existingRating } = await supabaseAdmin
      .from('delivery_ratings')
      .select('id, delivery_id, rider_id, sender_id, stars, comment, created_at')
      .eq('delivery_id', delivery.id)
      .maybeSingle();

    let rider: {
      id: string;
      fullName: string;
      rating: number;
      ratingCount: number;
    } | null = null;

    if (delivery.rider_id) {
      const { data: riderProfile } = await supabaseAdmin
        .from('rider_profiles')
        .select('id, rating, rating_count, users!inner(full_name)')
        .eq('id', delivery.rider_id)
        .maybeSingle();

      if (riderProfile) {
        const rawUser = riderProfile.users as unknown as
          | { full_name?: string }
          | Array<{ full_name?: string }>
          | null;
        const riderUser = Array.isArray(rawUser) ? rawUser[0] : rawUser;

        rider = {
          id: riderProfile.id,
          fullName: riderUser?.full_name ?? 'Senddly Courier',
          rating: Number(riderProfile.rating ?? 5.0),
          ratingCount: Number(riderProfile.rating_count ?? 0),
        };
      }
    }

    return {
      deliveryId: delivery.id,
      status: delivery.status,
      canRate:
        isSender &&
        delivery.status === 'DELIVERED' &&
        Boolean(delivery.rider_id) &&
        !existingRating,
      rating: existingRating
        ? {
            id: existingRating.id,
            stars: existingRating.stars,
            comment: existingRating.comment,
            createdAt: existingRating.created_at,
          }
        : null,
      rider,
    };
  }

  async submitDeliveryRating(params: {
    deliveryId: string;
    senderId: string;
    stars: number;
    comment?: string;
  }) {
    const { data: delivery, error } = await supabaseAdmin
      .from('deliveries')
      .select('id, sender_id, rider_id, status')
      .eq('id', params.deliveryId)
      .maybeSingle();

    if (error || !delivery) {
      throw new AppError('Delivery not found', 404, 'DELIVERY_NOT_FOUND');
    }

    if (delivery.sender_id !== params.senderId) {
      throw new AppError('Only the sender can rate this delivery.', 403, 'FORBIDDEN');
    }

    if (delivery.status !== 'DELIVERED') {
      throw new AppError(
        'You can only rate a rider once the delivery is completed.',
        409,
        'DELIVERY_NOT_DELIVERED'
      );
    }

    if (!delivery.rider_id) {
      throw new AppError('No rider is assigned to this delivery.', 409, 'NO_RIDER_ASSIGNED');
    }

    const cleanComment = params.comment?.trim() || null;

    const { data: inserted, error: insertError } = await supabaseAdmin
      .from('delivery_ratings')
      .insert({
        delivery_id: delivery.id,
        rider_id: delivery.rider_id,
        sender_id: params.senderId,
        stars: params.stars,
        comment: cleanComment,
      })
      .select('id, delivery_id, rider_id, stars, comment, created_at')
      .single();

    if (insertError || !inserted) {
      if ((insertError as { code?: string } | null)?.code === '23505') {
        throw new AppError('You have already rated this delivery.', 409, 'ALREADY_RATED');
      }
      logger.error({ err: insertError, deliveryId: delivery.id }, 'Failed to save delivery rating');
      throw new AppError('Failed to save delivery rating.', 500, 'RATING_SAVE_FAILED');
    }

    // Read post-trigger all-time average and count committed in the same transaction
    const { data: updatedRider } = await supabaseAdmin
      .from('rider_profiles')
      .select('id, user_id, rating, rating_count')
      .eq('id', delivery.rider_id)
      .maybeSingle();

    const riderRating = Number(updatedRider?.rating ?? params.stars);
    const riderRatingCount = Number(updatedRider?.rating_count ?? 1);

    try {
      const io = getIO();
      const payload = {
        deliveryId: delivery.id,
        riderId: delivery.rider_id,
        stars: inserted.stars,
        rating: riderRating,
        ratingCount: riderRatingCount,
      };
      io.to(`user:${params.senderId}`).emit('delivery:rating:submitted', payload);
      if (updatedRider?.user_id) {
        io.to(`user:${updatedRider.user_id}`).emit('delivery:rating:submitted', payload);
      }
    } catch (emitErr) {
      logger.warn({ err: emitErr, deliveryId: delivery.id }, 'Failed to emit delivery:rating:submitted');
    }

    return {
      rating: {
        id: inserted.id,
        deliveryId: inserted.delivery_id,
        stars: inserted.stars,
        comment: inserted.comment,
        createdAt: inserted.created_at,
      },
      riderRating,
      riderRatingCount,
    };
  }
}

export const ratingService = new RatingService();
