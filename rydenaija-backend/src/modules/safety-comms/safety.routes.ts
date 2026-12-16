import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import { trackingService } from './tracking.service.js';
import { sosService } from './sos.service.js';

const router = Router();

// Public recipient tracking endpoint (no app login required, protected by 64-char token)
router.get('/track/:token', async (req, res, next) => {
  try {
    const trackingData = await trackingService.getPublicTrackingByToken(req.params.token);
    res.json({ status: 'success', data: trackingData });
  } catch (err) {
    next(err);
  }
});

const sosSchema = z.object({
  body: z.object({
    deliveryId: z.string().uuid(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    reason: z.string().max(300).optional(),
  }),
});

router.post('/sos', requireAuth, validateRequest(sosSchema), async (req, res, next) => {
  try {
    const alert = await sosService.triggerEmergencySos({
      triggeredByUserId: req.user!.id,
      ...req.body,
    });

    res.status(201).json({ status: 'success', data: alert });
  } catch (err) {
    next(err);
  }
});

export default router;