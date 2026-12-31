import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { publicTrackingLimiter } from '../../middlewares/rateLimiter.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import { trackingService } from './tracking.service.js';
import { sosService } from './sos.service.js';

const router = Router();

// Public recipient tracking endpoint (no app login required, protected by 64-char token)
const trackingParamSchema = z.object({
  params: z.object({
    token: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/, 'Invalid tracking token'),
  }),
});

router.get('/track/:token', publicTrackingLimiter, validateRequest(trackingParamSchema), async (req, res, next) => {
  try {
    const token = req.params.token;
    if (typeof token !== 'string') {
      res.status(400).json({ status: 'error', code: 'INVALID_TOKEN', message: 'Invalid tracking token' });
      return;
    }
    const trackingData = await trackingService.getPublicTrackingByToken(token);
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