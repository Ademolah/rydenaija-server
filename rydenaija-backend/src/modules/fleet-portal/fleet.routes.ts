import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { requireRole } from '../../middlewares/role.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import { fleetService } from './fleet.service.js';

const router = Router();

router.get(
  '/vehicles',
  requireAuth,
  requireRole('FLEET_OWNER', 'ADMIN'),
  async (req, res, next) => {
    try {
      const fleet = await fleetService.getFleetOverview(req.user!.id);
      res.json({ status: 'success', count: fleet.length, data: fleet });
    } catch (err) {
      next(err);
    }
  }
);

const addVehicleSchema = z.object({
  body: z.object({
    vehicleClass: z.enum(['BIKE', 'MINI_VAN', 'TRUCK']),
    plateNumber: z.string().trim().min(5).max(20),
    makeModel: z.string().trim().min(2).max(100),
    fuelType: z.enum(['PMS', 'CNG', 'EV']).default('PMS'),
    boxCapacityLiters: z.number().int().min(20).max(10000),
    roadworthinessExpiry: z.string().date(),
    insuranceExpiry: z.string().date(),
    riderPhoneNumber: z.string().trim().min(10).max(20).optional(),
  }),
});

router.post(
  '/vehicles',
  requireAuth,
  requireRole('FLEET_OWNER', 'ADMIN'),
  validateRequest(addVehicleSchema),
  async (req, res, next) => {
    try {
      const created = await fleetService.addVehicle({
        fleetOwnerId: req.user!.id,
        ...req.body,
      });
      res.status(201).json({ status: 'success', data: created });
    } catch (err) {
      next(err);
    }
  }
);

const assignRiderSchema = z.object({
  params: z.object({
    vehicleId: z.string().uuid('Invalid vehicle ID'),
  }),
  body: z.object({
    riderPhoneNumber: z.string().trim().min(10).max(20).nullable(),
  }),
});

router.patch(
  '/vehicles/:vehicleId/assign',
  requireAuth,
  requireRole('FLEET_OWNER', 'ADMIN'),
  validateRequest(assignRiderSchema),
  async (req, res, next) => {
    try {
      const updated = await fleetService.assignRider({
        vehicleId: String(req.params.vehicleId),
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        riderPhoneNumber: req.body.riderPhoneNumber,
      });
      res.json({ status: 'success', data: updated });
    } catch (err) {
      next(err);
    }
  }
);

const vehicleStatusSchema = z.object({
  params: z.object({
    vehicleId: z.string().uuid('Invalid vehicle ID'),
  }),
  body: z.object({
    isActive: z.boolean(),
  }),
});

router.patch(
  '/vehicles/:vehicleId/status',
  requireAuth,
  requireRole('FLEET_OWNER', 'ADMIN'),
  validateRequest(vehicleStatusSchema),
  async (req, res, next) => {
    try {
      const updated = await fleetService.toggleVehicleStatus({
        vehicleId: String(req.params.vehicleId),
        actorUserId: req.user!.id,
        actorRole: req.user!.role,
        isActive: req.body.isActive,
      });
      res.json({ status: 'success', data: updated });
    } catch (err) {
      next(err);
    }
  }
);

export default router;