import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import { geoService } from './geo.service.js';
import { batchingService } from './batching.service.js';

const router = Router();

const queryBool = z.enum(['true', 'false']).optional();

const nearbyQuerySchema = z.object({
  query: z.object({
    cityCode: z.enum(['LOS', 'ABV', 'PHC']).default('LOS'),
    vehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']).default('BIKE'),
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
    radiusMeters: z.coerce.number().int().min(500).max(15000).default(5000),
    includePedalBicycles: queryBool,
    includeEBikes: queryBool,
  }),
});

router.get('/nearby', requireAuth, validateRequest(nearbyQuerySchema), async (req, res, next) => {
  try {
    const rawCity = String(req.query.cityCode ?? 'LOS');
    const cityCode: 'LOS' | 'ABV' | 'PHC' =
      rawCity === 'ABV' || rawCity === 'PHC' ? rawCity : 'LOS';

    const rawVehicle = String(req.query.vehicleClass ?? 'BIKE');
    const vehicleClass: 'BIKE' | 'MINI_VAN' | 'TRUCK' =
      rawVehicle === 'MINI_VAN' || rawVehicle === 'TRUCK' ? rawVehicle : 'BIKE';

    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const parsedRadius = Number(req.query.radiusMeters ?? 5000);
    const radiusMeters = Number.isFinite(parsedRadius)
      ? Math.min(15000, Math.max(500, Math.trunc(parsedRadius)))
      : 5000;

    // Explicit string comparison avoids z.coerce.boolean() turning "false" into true
    const includePedalBicycles =
      String(req.query.includePedalBicycles ?? 'false') === 'true';
    const includeEBikes = String(req.query.includeEBikes ?? 'false') === 'true';

    const couriers = await geoService.findNearbyActiveCouriers({
      cityCode,
      vehicleClass,
      lat,
      lng,
      radiusMeters,
      includePedalBicycles,
      includeEBikes,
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
