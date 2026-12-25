import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { authStrictLimiter } from '../../middlewares/rateLimiter.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import { settingsService } from './settings.service.js';

const router = Router();

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const data = await settingsService.getSettingsSnapshot(req.user!);
    res.json({ status: 'success', data });
  } catch (err) {
    next(err);
  }
});

const updateProfileSchema = z.object({
  body: z.object({
    firstName: z.string().trim().min(2, 'First name must be at least 2 characters').max(80),
    lastName: z.string().trim().min(2, 'Last name must be at least 2 characters').max(80),
  }),
});

router.patch(
  '/profile',
  requireAuth,
  authStrictLimiter,
  validateRequest(updateProfileSchema),
  async (req, res, next) => {
    try {
      const profile = await settingsService.updateProfile(req.user!, {
        firstName: req.body.firstName,
        lastName: req.body.lastName,
      });
      res.json({ status: 'success', data: profile });
    } catch (err) {
      next(err);
    }
  }
);

const updatePreferencesSchema = z.object({
  body: z
    .object({
      pushEnabled: z.boolean().optional(),
      notifyOrderUpdates: z.boolean().optional(),
      notifyBiddingOffers: z.boolean().optional(),
      notifyPayments: z.boolean().optional(),
      notifyMarketing: z.boolean().optional(),
      defaultVehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']).optional(),
      preferredNavApp: z.enum(['GOOGLE_MAPS', 'WAZE', 'APPLE_MAPS']).optional(),
    })
    .refine((val) => Object.keys(val).length > 0, {
      message: 'Provide at least one preference to update.',
    }),
});

router.patch(
  '/preferences',
  requireAuth,
  validateRequest(updatePreferencesSchema),
  async (req, res, next) => {
    try {
      const preferences = await settingsService.updatePreferences(req.user!.id, req.body);
      res.json({ status: 'success', data: preferences });
    } catch (err) {
      next(err);
    }
  }
);

const changeRequestSchema = z.object({
  body: z.object({
    requestType: z.enum([
      'LEGAL_NAME_CHANGE',
      'VEHICLE_CHANGE',
      'OPERATING_CITY_CHANGE',
      'KYC_CORRECTION',
      'OTHER',
    ]),
    reason: z
      .string()
      .trim()
      .min(10, 'Please explain your request in at least 10 characters.')
      .max(500),
    requestedDetails: z
      .object({
        firstName: z.string().trim().max(80).optional(),
        lastName: z.string().trim().max(80).optional(),
        vehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']).optional(),
        bikeType: z.enum(['MOTORCYCLE', 'BICYCLE']).nullable().optional(),
        plateNumber: z.string().trim().max(20).nullable().optional(),
        makeModel: z.string().trim().max(100).optional(),
        cityCode: z.string().trim().max(10).optional(),
      })
      .optional(),
  }),
});

router.post(
  '/change-requests',
  requireAuth,
  authStrictLimiter,
  validateRequest(changeRequestSchema),
  async (req, res, next) => {
    try {
      const created = await settingsService.createChangeRequest(req.user!.id, {
        requestType: req.body.requestType,
        reason: req.body.reason,
        requestedDetails: req.body.requestedDetails,
      });
      res.status(201).json({ status: 'success', data: created });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/deletion-check', requireAuth, async (req, res, next) => {
  try {
    const eligibility = await settingsService.getDeletionEligibility(req.user!);
    res.json({ status: 'success', data: eligibility });
  } catch (err) {
    next(err);
  }
});

const deleteAccountSchema = z.object({
  body: z.object({
    confirmation: z.literal('DELETE', {
      message: 'Type DELETE to permanently close your account.',
    }),
    reason: z.string().trim().max(300).optional(),
  }),
});

router.delete(
  '/account',
  requireAuth,
  authStrictLimiter,
  validateRequest(deleteAccountSchema),
  async (req, res, next) => {
    try {
      const result = await settingsService.deleteAccount(
        req.user!,
        req.accessToken,
        req.body.reason
      );
      res.json({ status: 'success', data: result });
    } catch (err) {
      next(err);
    }
  }
);

export default router;