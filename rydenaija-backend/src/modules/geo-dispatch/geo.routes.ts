import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import { geoService } from './geo.service.js';
import { batchingService } from './batching.service.js';

const router = Router();

const nearbyQuerySchema = z.object({
  query: z.object({
    cityCode: z.enum(['LOS', 'ABV', 'PHC']).default('LOS'),
    vehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']).default('BIKE'),
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
    radiusMeters: z.coerce.number().int().min(500).max(15000).default(5000),
  }),
});

router.get('/nearby', requireAuth, validateRequest(nearbyQuerySchema), async (req, res, next) => {
  try {
    const { cityCode, vehicleClass, lat, lng, radiusMeters } = req.query as unknown as {
      cityCode: 'LOS' | 'ABV' | 'PHC';
      vehicleClass: 'BIKE' | 'MINI_VAN' | 'TRUCK';
      lat: number;
      lng: number;
      radiusMeters: number;
    };

    const couriers = await geoService.findNearbyActiveCouriers({
      cityCode,
      vehicleClass,
      lat,
      lng,
      radiusMeters,
    });

    res.json({
      status: 'success',
      count: couriers.length,
      hexZones: geoService.getNeighborhoodHexes(lat, lng, 1),
      data: couriers,
    });
  } catch (err) {
    next(err);
  }
});

router.get<{ deliveryId: string }>(
  '/batch-candidates/:deliveryId',
  requireAuth,
  async (req, res, next) => {
    try {
      const candidates = await batchingService.findCorridorBatchCandidates(req.params.deliveryId);
      res.json({ status: 'success', data: candidates });
    } catch (err) {
      next(err);
    }
  }
);


export default router;