import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { requireApprovedRider, requireRole } from '../../middlewares/role.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import { financialActionLimiter } from '../../middlewares/rateLimiter.middleware.js';
import { requireIdempotency } from '../../middlewares/idempotency.middleware.js';
import { fairBandEngine } from './fairband.engine.js';
import { biddingService } from './bidding.service.js';
import { custodyService } from './custody.service.js';
import { ratingService } from './rating.service.js';
import { AppError } from '../../utils/AppError.js';

const router = Router();

const quoteSchema = z.object({
  body: z.object({
    cityCode: z.enum(['LOS', 'ABV', 'PHC']).default('LOS'),
    vehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']).default('BIKE'),
    packageCategory: z
      .enum(['STANDARD_PARCEL', 'FRAGILE_CAKE_ELECTRONICS', 'COLD_CHAIN_FOOD'])
      .default('STANDARD_PARCEL'),
    deliveryMode: z.enum(['EXPRESS', 'SMART_BATCH']).default('EXPRESS'),
    distanceKm: z.number().positive().max(250),
  }),
});

const cancelDeliverySchema = z.object({
  params: z.object({ deliveryId: z.string().uuid() }),
  body: z
    .object({
      reason: z.string().trim().min(2).max(250).optional(),
    })
    .optional()
    .default({}),
});


router.post('/quote', requireAuth, validateRequest(quoteSchema), async (req, res, next) => {
  try {
    const quote = await fairBandEngine.calculateCorridor(req.body);
    res.json({ status: 'success', data: quote });
  } catch (err) {
    next(err);
  }
});

const createDeliverySchema = z.object({
  body: z.object({
    cityCode: z.enum(['LOS', 'ABV', 'PHC']).default('LOS'),
    vehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']).default('BIKE'),
    packageCategory: z
      .enum(['STANDARD_PARCEL', 'FRAGILE_CAKE_ELECTRONICS', 'COLD_CHAIN_FOOD'])
      .default('STANDARD_PARCEL'),
    deliveryMode: z.enum(['EXPRESS', 'SMART_BATCH']).default('EXPRESS'),
    packageDescription: z.string().max(500).optional(),
    distanceKm: z.number().positive().max(250),
    senderOfferFee: z.number().positive(),
    paymentMethod: z.enum(['WALLET', 'CARD', 'BANK_TRANSFER', 'POD_ESCROW']),
    isPod: z.boolean().default(false),
    podItemAmount: z.number().min(0).optional(),
    pickupLat: z.number().min(-90).max(90),
    pickupLng: z.number().min(-180).max(180),
    dropoffLat: z.number().min(-90).max(90),
    dropoffLng: z.number().min(-180).max(180),
    pickupAddress: z.string().min(5),
    dropoffAddress: z.string().min(5),
    recipientName: z.string().min(2),
    recipientPhone: z.string().min(10).max(20),
  }),
});

router.post(
  '/deliveries',
  requireAuth,
  requireRole('SENDER', 'MERCHANT'),
  requireIdempotency,
  validateRequest(createDeliverySchema),
  async (req, res, next) => {
    try {
      if (req.body.isPod && (req.user?.kyc_tier ?? 1) < 2) {
        throw new AppError(
          'Tier 2 KYC (11-digit NIN verification) is required to create Pay-on-Delivery orders.',
          403,
          'KYC_TIER_2_REQUIRED'
        );
      }

      const delivery = await biddingService.createDeliveryOrder({
        senderId: req.user!.id,
        ...req.body,
      });

      res.status(201).json({ status: 'success', data: delivery });
    } catch (err) {
      next(err);
    }
  }
);

const bidSchema = z.object({
  params: z.object({ deliveryId: z.string().uuid() }),
  body: z.object({
    offeredFee: z.number().positive(),
    etaMinutes: z.number().int().min(1).max(180),
  }),
});

router.post(
  '/deliveries/:deliveryId/bids',
  requireAuth,
  requireApprovedRider,
  financialActionLimiter,
  validateRequest(bidSchema),
  async (req, res, next) => {
    try {
      const bid = await biddingService.submitRiderBid({
        deliveryId: req.params.deliveryId as string,
        riderProfileId: req.user!.rider_profile_id!,
        riderUserId: req.user!.id,
        offeredFee: req.body.offeredFee,
        etaMinutes: req.body.etaMinutes,
        });


      res.status(201).json({ status: 'success', data: bid });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/deliveries/:deliveryId/bids/:bidId/accept',
  requireAuth,
  requireRole('SENDER', 'MERCHANT'),
  financialActionLimiter,
  requireIdempotency,
  async (req, res, next) => {
    try {
      const delivery = await biddingService.acceptBid({
        deliveryId: req.params.deliveryId as string,
        bidId: req.params.bidId as string,
        senderId: req.user!.id,
      });

      res.json({ status: 'success', data: delivery });
    } catch (err) {
      next(err);
    }
  }
);

const pickupSchema = z.object({
  params: z.object({ deliveryId: z.string().uuid() }),
  body: z.object({
    pickupPin: z.string().length(4),
    pickupPhotoUrl: z.string().url(),
  }),
});

router.post(
  '/deliveries/:deliveryId/pickup',
  requireAuth,
  requireApprovedRider,
  financialActionLimiter,
  validateRequest(pickupSchema),
  async (req, res, next) => {
    try {
      const updated = await custodyService.confirmPickup({
        deliveryId: req.params.deliveryId as string,
        riderProfileId: req.user!.rider_profile_id!,
        pickupPin: req.body.pickupPin,
        pickupPhotoUrl: req.body.pickupPhotoUrl,
      });

      res.json({ status: 'success', data: updated });
    } catch (err) {
      next(err);
    }
  }
);

const dropoffSchema = z.object({
  params: z.object({ deliveryId: z.string().uuid() }),
  body: z.object({
    dropoffPin: z.string().length(4),
    dropoffPhotoUrl: z.string().url(),
  }),
});

router.post(
  '/deliveries/:deliveryId/dropoff',
  requireAuth,
  requireApprovedRider,
  financialActionLimiter,
  requireIdempotency,
  validateRequest(dropoffSchema),
  async (req, res, next) => {
    try {
      const result = await custodyService.confirmDropoff({
        deliveryId: req.params.deliveryId as string,
        riderProfileId: req.user!.rider_profile_id!,
        dropoffPin: req.body.dropoffPin,
        dropoffPhotoUrl: req.body.dropoffPhotoUrl,
      });

      res.json({ status: 'success', data: result });
    } catch (err) {
      next(err);
    }
  }
);


router.post(
  '/deliveries/:deliveryId/cancel',
  requireAuth,
  requireRole('SENDER', 'MERCHANT'),
  financialActionLimiter,
  requireIdempotency,
  validateRequest(cancelDeliverySchema),
  async (req, res, next) => {
    try {
      const cancelled = await biddingService.cancelDelivery({
        deliveryId: req.params.deliveryId as string,
        senderId: req.user!.id,
        reason: req.body?.reason,
      });

      res.json({ status: 'success', data: cancelled });
    } catch (err) {
      next(err);
    }
  }
);


const deliveryIdParamsSchema = z.object({
  params: z.object({ deliveryId: z.string().uuid() }),
});

router.get(
  '/deliveries/:deliveryId/bids',
  requireAuth,
  validateRequest(deliveryIdParamsSchema),
  async (req, res, next) => {
    try {
      const result = await biddingService.listDeliveryBids({
        deliveryId: req.params.deliveryId as string,
        viewerUserId: req.user!.id,
        viewerRole: req.user!.role,
      });

      res.json({ status: 'success', data: result });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/deliveries/:deliveryId/accept',
  requireAuth,
  requireApprovedRider,
  financialActionLimiter,
  validateRequest(deliveryIdParamsSchema),
  async (req, res, next) => {
    try {
      const delivery = await biddingService.acceptInitialOffer({
        deliveryId: req.params.deliveryId as string,
        riderProfileId: req.user!.rider_profile_id!,
        riderUserId: req.user!.id,
      });

      res.json({ status: 'success', data: delivery });
    } catch (err) {
      next(err);
    }
  }
);

const ratingSchema = z.object({
  params: z.object({ deliveryId: z.string().uuid() }),
  body: z.object({
    stars: z.number().int().min(1).max(5),
    comment: z.string().trim().max(500).optional(),
  }),
});

router.get(
  '/deliveries/:deliveryId/rating',
  requireAuth,
  validateRequest(deliveryIdParamsSchema),
  async (req, res, next) => {
    try {
      const result = await ratingService.getDeliveryRating({
        deliveryId: req.params.deliveryId as string,
        viewerUserId: req.user!.id,
        viewerRiderProfileId: req.user!.rider_profile_id,
        viewerRole: req.user!.role,
      });

      res.json({ status: 'success', data: result });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/deliveries/:deliveryId/rating',
  requireAuth,
  requireRole('SENDER', 'MERCHANT'),
  validateRequest(ratingSchema),
  async (req, res, next) => {
    try {
      const result = await ratingService.submitDeliveryRating({
        deliveryId: req.params.deliveryId as string,
        senderId: req.user!.id,
        stars: req.body.stars,
        comment: req.body.comment,
      });

      res.status(201).json({ status: 'success', data: result });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/deliveries/:deliveryId/sender',
  requireAuth,
  requireApprovedRider,
  validateRequest(deliveryIdParamsSchema),
  async (req, res, next) => {
    try {
      const result = await biddingService.getDeliverySenderName({
        deliveryId: req.params.deliveryId as string,
        viewerRiderProfileId: req.user!.rider_profile_id,
        viewerRole: req.user!.role,
      });

      res.json({ status: 'success', data: result });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/deliveries/:deliveryId/request',
  requireAuth,
  requireApprovedRider,
  validateRequest(deliveryIdParamsSchema),
  async (req, res, next) => {
    try {
      const result = await biddingService.getOpenDeliveryRequestForRider(
        req.params.deliveryId as string
      );
      if (!result.ok) {
        throw new AppError(result.message, result.status, result.code);
      }

      res.json({ status: 'success', data: result.request });
    } catch (err) {
      next(err);
    }
  }
);

export default router;