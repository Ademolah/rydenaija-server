import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { requireRole } from '../../middlewares/role.middleware.js';
import {
  getRiderDetail,
  getRiderSummary,
  listRiders,
  reviewRider,
} from './admin.controller.js';
import { adminOpsService, type AdminCityCode } from './admin-ops.service.js';

const router = Router();

router.use(requireAuth, requireRole('ADMIN'));

router.get('/riders/summary', getRiderSummary);
router.get('/riders', listRiders);
router.get('/riders/:riderProfileId', getRiderDetail);
router.patch('/riders/:riderProfileId/review', reviewRider);

const cityQuerySchema = z.enum(['LOS', 'ABV', 'PHC']).optional();

router.get('/live/overview', async (_req, res, next) => {
  try {
    const data = await adminOpsService.getLiveOverview();
    res.json({ status: 'success', data });
  } catch (err) {
    next(err);
  }
});

router.get('/live/riders', async (req, res, next) => {
  try {
    const parsed = cityQuerySchema.safeParse(
      typeof req.query.cityCode === 'string' ? req.query.cityCode.toUpperCase() : undefined
    );
    const cityCode = parsed.success ? (parsed.data as AdminCityCode | undefined) : undefined;
    const data = await adminOpsService.getLiveRiders(cityCode);
    res.json({ status: 'success', data });
  } catch (err) {
    next(err);
  }
});

router.get('/live/deliveries', async (req, res, next) => {
  try {
    const parsed = cityQuerySchema.safeParse(
      typeof req.query.cityCode === 'string' ? req.query.cityCode.toUpperCase() : undefined
    );
    const cityCode = parsed.success ? (parsed.data as AdminCityCode | undefined) : undefined;
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 100) : 50;
    const data = await adminOpsService.getLiveDeliveries(cityCode, limit);
    res.json({ status: 'success', data });
  } catch (err) {
    next(err);
  }
});

router.get('/finance/payouts', async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 100) : 50;
    const data = await adminOpsService.getPayoutQueue(status, limit);
    res.json({ status: 'success', data });
  } catch (err) {
    next(err);
  }
});

export default router;
