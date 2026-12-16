import { Router } from 'express';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { requireRole } from '../../middlewares/role.middleware.js';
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

export default router;