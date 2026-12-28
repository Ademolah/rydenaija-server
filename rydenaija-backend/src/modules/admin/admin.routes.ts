import { Router } from 'express';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { requireRole } from '../../middlewares/role.middleware.js';
import {
  getRiderDetail,
  getRiderSummary,
  listRiders,
  reviewRider,
} from './admin.controller.js';

const router = Router();

router.use(requireAuth, requireRole('ADMIN'));

router.get('/riders/summary', getRiderSummary);
router.get('/riders', listRiders);
router.get('/riders/:riderProfileId', getRiderDetail);
router.patch('/riders/:riderProfileId/review', reviewRider);

export default router;
