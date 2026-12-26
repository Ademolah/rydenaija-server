import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { chatMessageLimiter } from '../../middlewares/rateLimiter.middleware.js';
import { validateRequest } from '../../middlewares/validate.middleware.js';
import { chatService } from './chat.service.js';

const router = Router();

const deliveryIdParam = z.string().uuid('Invalid delivery ID');

const summarySchema = z.object({
  params: z.object({
    deliveryId: deliveryIdParam,
  }),
});

const listMessagesSchema = z.object({
  params: z.object({
    deliveryId: deliveryIdParam,
  }),
  query: z.object({
    limit: z.coerce.number().int().min(1).max(50).optional(),
    before: z.string().datetime({ offset: true }).optional(),
    beforeId: z.string().uuid().optional(),
  }),
});

const sendMessageSchema = z.object({
  params: z.object({
    deliveryId: deliveryIdParam,
  }),
  body: z.object({
    body: z.string().min(1).max(1200),
    messageType: z.enum(['TEXT', 'QUICK_REPLY']).optional().default('TEXT'),
    clientMessageId: z.string().uuid().optional(),
  }),
});

router.get(
  '/:deliveryId/chat/summary',
  requireAuth,
  validateRequest(summarySchema),
  async (req, res, next) => {
    try {
      const data = await chatService.getSummary({
        user: req.user!,
        deliveryId: String(req.params.deliveryId),
      });
      res.json({ status: 'success', data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/:deliveryId/messages',
  requireAuth,
  validateRequest(listMessagesSchema),
  async (req, res, next) => {
    try {
      const limitRaw = req.query.limit;
      const parsedLimit = limitRaw !== undefined ? Number(limitRaw) : undefined;
      const before = typeof req.query.before === 'string' ? req.query.before : undefined;
      const beforeId = typeof req.query.beforeId === 'string' ? req.query.beforeId : undefined;

      const data = await chatService.listMessages({
        user: req.user!,
        deliveryId: String(req.params.deliveryId),
        limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
        before,
        beforeId,
      });

      res.json({ status: 'success', data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:deliveryId/messages',
  requireAuth,
  chatMessageLimiter,
  validateRequest(sendMessageSchema),
  async (req, res, next) => {
    try {
      const result = await chatService.sendMessage({
        user: req.user!,
        deliveryId: String(req.params.deliveryId),
        body: req.body.body,
        messageType: req.body.messageType,
        clientMessageId: req.body.clientMessageId,
      });

      res.status(result.duplicate ? 200 : 201).json({
        status: 'success',
        data: result.message,
        duplicate: result.duplicate,
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:deliveryId/messages/read',
  requireAuth,
  validateRequest(summarySchema),
  async (req, res, next) => {
    try {
      const data = await chatService.markAsRead({
        user: req.user!,
        deliveryId: String(req.params.deliveryId),
      });
      res.json({ status: 'success', data });
    } catch (err) {
      next(err);
    }
  }
);

export default router;