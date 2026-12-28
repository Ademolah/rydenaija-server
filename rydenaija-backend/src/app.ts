import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { globalApiLimiter } from './middlewares/rateLimiter.middleware.js';
import { AppError } from './utils/AppError.js';

import authRoutes from './modules/auth-kyc/auth.routes.js';
import geoRoutes from './modules/geo-dispatch/geo.routes.js';
import biddingRoutes from './modules/fairband-bidding/bidding.routes.js';
import walletRoutes from './modules/wallet-payments/wallet.routes.js';
import fleetRoutes from './modules/fleet-portal/fleet.routes.js';
import safetyRoutes from './modules/safety-comms/safety.routes.js';
import settingsRoutes from './modules/settings/settings.routes.js';
import { handlePaystackWebhook } from './modules/wallet-payments/webhook.controller.js';
import { handleSupabaseAuthEmailHook } from './modules/email/auth-email-webhook.controller.js';
import placesRoutes from './modules/places/places.routes.js';
import chatRoutes from './modules/chat/chat.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';


export const createApp = () => {
  const app = express();

  app.set('trust proxy', 1);

  // Security headers & CORS
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    })
  );

  // Capture raw Buffer before JSON parsing for Paystack HMAC-SHA512 webhook verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request).rawBody = buf;
      },
    })
  );

  app.post('/api/v1/wallet/webhooks/paystack', handlePaystackWebhook);
  app.post('/api/v1/webhooks/supabase-auth-email', handleSupabaseAuthEmailHook);

  app.use(globalApiLimiter);

  // Health & readiness probe
  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'senddly-backend',
      timestamp: new Date().toISOString(),
    });
  });

  // API v1 Routes
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/geo', geoRoutes);
  app.use('/api/v1/dispatch', biddingRoutes);
  app.use('/api/v1/wallet', walletRoutes);
  app.use('/api/v1/fleet', fleetRoutes);
  app.use('/api/v1/safety', safetyRoutes);
  app.use('/api/v1/settings', settingsRoutes);
  app.use('/api/v1/places', placesRoutes);
  app.use('/api/v1/deliveries', chatRoutes);
  app.use('/api/v1/admin', adminRoutes);

  // 404 Handler
  app.use((req: Request, _res: Response, next: NextFunction) => {
    next(new AppError(`Route ${req.method} ${req.originalUrl} not found`, 404, 'NOT_FOUND'));
  });

  // Centralized Error Handler
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      logger.warn(
        { code: err.code, statusCode: err.statusCode, path: req.originalUrl },
        err.message
      );
      res.status(err.statusCode).json({
        status: 'error',
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
      return;
    }

    logger.error({ err, path: req.originalUrl }, 'Unhandled server error');
    res.status(500).json({
      status: 'error',
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred. Please try again later.',
    });
  });

  return app;
};