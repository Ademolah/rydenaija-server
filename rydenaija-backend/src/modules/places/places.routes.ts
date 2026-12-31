import { Router } from 'express';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { publicPlacesLimiter } from '../../middlewares/rateLimiter.middleware.js';
import {
  handleAutocomplete,
  handleRecordUse,
  handleSavePin,
} from './places.controller.js';

const router = Router();

// Public autocomplete (protected by globalApiLimiter in app.ts)
router.get('/autocomplete', publicPlacesLimiter, handleAutocomplete);

// Authenticated write endpoints
router.post('/pin', requireAuth, handleSavePin);
router.post('/record-use', requireAuth, handleRecordUse);

export default router;