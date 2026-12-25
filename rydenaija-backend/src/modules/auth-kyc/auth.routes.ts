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
import { logger } from '../../config/logger.js';

const router = Router();

const normalizePhoneKey = (phone: string) => phone.replace(/\D/g, '').slice(-10);

const optionalTrimmedString = (max: number) =>
  z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().trim().max(max).optional().nullable()
  );

const optionalIsoDate = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().date().optional().nullable()
);

const bootstrapSchema = z.object({
  body: z
    .object({
      phoneNumber: z.string().trim().min(10).max(20),
      firstName: z.string().trim().min(2).max(80).optional(),
      lastName: z.string().trim().min(2).max(80).optional(),
      fullName: z.string().trim().min(2).max(160).optional(),
      email: z.string().trim().email().optional(),
      role: z.enum(['SENDER', 'MERCHANT', 'RIDER', 'FLEET_OWNER']).default('SENDER'),
    })
    .superRefine((body, ctx) => {
      const hasSplit = Boolean(body.firstName) && Boolean(body.lastName);
      if (!hasSplit && !body.fullName) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'First name and last name are required',
          path: ['firstName'],
        });
      }
    }),
});

router.post('/bootstrap', authStrictLimiter, validateRequest(bootstrapSchema), bootstrapProfile);

router.get('/me', requireAuth, getMe);

const tier2Schema = z.object({
  body: z.object({
    nin: z.string().trim().regex(/^\d{11}$/, 'NIN must be 11 digits'),
    isBusiness: z.boolean().optional().default(false),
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
  body: z
    .object({
      nin: z.string().trim().regex(/^\d{11}$/, 'NIN must be 11 digits').optional(),
      licenseNumber: z.string().trim().min(8).max(40).optional(),
      lasdriCardNumber: z.string().trim().max(40).optional(),
      lassraId: z.string().trim().max(40).optional(),
      guarantor1Name: z.string().trim().min(3, 'Guarantor name must be at least 3 characters').max(150),
      guarantor1Phone: z
        .string()
        .trim()
        .refine(
          (val) => normalizePhoneKey(val).length === 10,
          'Enter a valid Nigerian phone number (11 digits starting with 0, or 10 digits after +234).'
        ),
      guarantor2Name: z.string().trim().min(3).max(150).optional(),
      guarantor2Phone: z.string().trim().min(10).max(20).optional(),
      vehicle: z
        .object({
          vehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']),
          bikeType: z.enum(['MOTORCYCLE', 'BICYCLE']).optional().nullable(),
          plateNumber: optionalTrimmedString(20),
          makeModel: z.string().trim().min(2).max(100),
          fuelType: z.enum(['PMS', 'CNG', 'EV', 'PEDAL']).optional(),
          boxCapacityLiters: z.number().int().min(10).max(10000).optional(),
          roadworthinessExpiry: optionalIsoDate,
          insuranceExpiry: optionalIsoDate,
        })
        .superRefine((v, ctx) => {
          if (v.vehicleClass !== 'BIKE' && v.bikeType) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'bikeType is only valid when vehicleClass is BIKE.',
              path: ['bikeType'],
            });
          }

          const isBicycle = v.vehicleClass === 'BIKE' && v.bikeType === 'BICYCLE';

          if (isBicycle) {
            if (v.fuelType && v.fuelType !== 'PEDAL' && v.fuelType !== 'EV') {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Bicycles must use PEDAL or EV power type.',
                path: ['fuelType'],
              });
            }
            if (v.boxCapacityLiters !== undefined && v.boxCapacityLiters > 120) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Bicycle bag or carrier capacity must be between 10 and 120 liters.',
                path: ['boxCapacityLiters'],
              });
            }
            return;
          }

          // Motorized vehicles (Motorcycle, Mini Van, Truck)
          if (v.fuelType === 'PEDAL') {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'PEDAL is only valid for bicycles.',
              path: ['fuelType'],
            });
          }
          if (!v.plateNumber || v.plateNumber.length < 5) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Enter a valid vehicle plate number (5–20 characters).',
              path: ['plateNumber'],
            });
          }
          if (v.boxCapacityLiters !== undefined && v.boxCapacityLiters < 20) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Cargo capacity must be at least 20 liters for motorized vehicles.',
              path: ['boxCapacityLiters'],
            });
          }
          if (!v.roadworthinessExpiry) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Roadworthiness expiry date is required.',
              path: ['roadworthinessExpiry'],
            });
          }
          if (!v.insuranceExpiry) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Insurance expiry date is required.',
              path: ['insuranceExpiry'],
            });
          }
        }),
    })
    .superRefine((body, ctx) => {
      if (
        body.guarantor2Phone &&
        normalizePhoneKey(body.guarantor1Phone) === normalizePhoneKey(body.guarantor2Phone)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Guarantor phone numbers must be different.',
          path: ['guarantor2Phone'],
        });
      }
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
    expoPushToken: z
      .string()
      .trim()
      .regex(/^Expo(nent)?PushToken\[.+\]$/, 'Invalid Expo push token format')
      .max(255)
      .nullable(),
  }),
});

router.post(
  '/push-token',
  requireAuth,
  validateRequest(pushTokenSchema),
  async (req, res, next) => {
    try {
      const rawToken = req.body.expoPushToken as string | null;
      const token = rawToken ? rawToken.trim() : null;

      if (token) {
        // Prevent cross-account / cross-role leaks when switching logins on one device
        const { error: dedupeError } = await supabaseAdmin
          .from('users')
          .update({ expo_push_token: null })
          .eq('expo_push_token', token)
          .neq('id', req.user!.id);

        if (dedupeError) {
          logger.warn(
            { err: dedupeError, userId: req.user!.id },
            'Failed to clear duplicate expo_push_token from previous account'
          );
        }
      }

      const { error: updateError } = await supabaseAdmin
        .from('users')
        .update({ expo_push_token: token })
        .eq('id', req.user!.id);

      if (updateError) {
        logger.error(
          { err: updateError, userId: req.user!.id },
          'Failed to save expo_push_token'
        );
        return next(new Error('Failed to update push token'));
      }

      res.json({ status: 'success' });
    } catch (err) {
      next(err);
    }
  }
);

export default router;