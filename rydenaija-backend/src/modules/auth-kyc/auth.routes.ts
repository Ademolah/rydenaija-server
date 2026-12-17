import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { authStrictLimiter } from '../../middlewares/rateLimiter.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import {
  bootstrapProfile,
  getMe,
  submitRiderOnboarding,
  upgradeTier2,
} from './auth.controller.js';
import { supabaseAdmin } from '../../config/supabase.js';

const router = Router();

const bootstrapSchema = z.object({
  body: z.object({
    phoneNumber: z.string().min(10).max(20),
    fullName: z.string().min(2).max(150),
    email: z.string().email().optional(),
    role: z.enum(['SENDER', 'MERCHANT', 'RIDER', 'FLEET_OWNER']).default('SENDER'),
  }),
});

router.post('/bootstrap', authStrictLimiter, validateRequest(bootstrapSchema), bootstrapProfile);

router.get('/me', requireAuth, getMe);

const tier2Schema = z.object({
  body: z.object({
    nin: z.string().regex(/^\d{11}$/, 'NIN must be 11 digits'),
    isBusiness: z.boolean().optional().default(true),
  }),
});

router.post(
  '/kyc/tier2',
  requireAuth,
  authStrictLimiter,
  validateRequest(tier2Schema),
  upgradeTier2
);

const riderOnboardingSchema = z.object({
  body: z.object({
    nin: z.string().regex(/^\d{11}$/, 'NIN must be 11 digits'),
    licenseNumber: z.string().min(8).max(40),
    lasdriCardNumber: z.string().max(40).optional(),
    lassraId: z.string().max(40).optional(),
    guarantor1Name: z.string().min(2).max(150),
    guarantor1Phone: z.string().min(10).max(20),
    guarantor2Name: z.string().min(2).max(150),
    guarantor2Phone: z.string().min(10).max(20),
    vehicle: z.object({
      vehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']),
      plateNumber: z.string().min(5).max(20),
      makeModel: z.string().min(2).max(100),
      fuelType: z.enum(['PMS', 'CNG', 'EV']).default('PMS'),
      boxCapacityLiters: z.number().int().min(20).max(10000).default(55),
      roadworthinessExpiry: z.string().date(),
      insuranceExpiry: z.string().date(),
    }),
  }),
});

router.post(
  '/kyc/rider',
  requireAuth,
  authStrictLimiter,
  validateRequest(riderOnboardingSchema),
  submitRiderOnboarding
);

const pushTokenSchema = z.object({
  body: z.object({
    expoPushToken: z.string().min(10).max(255),
  }),
});

router.post(
  '/push-token',
  requireAuth,
  validateRequest(pushTokenSchema),
  async (req, res, next) => {
    try {
      await supabaseAdmin
        .from('users')
        .update({ expo_push_token: req.body.expoPushToken })
        .eq('id', req.user!.id);

      res.json({ status: 'success' });
    } catch (err) {
      next(err);
    }
  }
);

export default router;