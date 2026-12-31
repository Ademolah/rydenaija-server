import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { getAllowedCorsOrigins } from './config/cors.js';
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

const getSafePath = (req: Request): string => {
  const withoutQuery = (req.originalUrl ?? req.path).split('?')[0] ?? req.path;
  return withoutQuery.replace(/\/track\/[^/]+/i, '/track/[REDACTED]');
};

export const createApp = () => {
  const app = express();
  const allowedOrigins = getAllowedCorsOrigins();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new AppError('Origin not allowed by CORS', 403, 'CORS_FORBIDDEN'));
      },
      credentials: true,
    })
  );

  const captureRawBody = (req: Request, _res: Response, buf: Buffer) => {
    req.rawBody = buf;
  };

  app.post(
    '/api/v1/wallet/webhooks/paystack',
    express.json({ limit: '256kb', verify: captureRawBody }),
    handlePaystackWebhook
  );
  app.post(
    '/api/v1/webhooks/supabase-auth-email',
    express.json({ limit: '256kb', verify: captureRawBody }),
    handleSupabaseAuthEmailHook
  );

  app.use(express.json({ limit: '100kb' }));

  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  app.use(globalApiLimiter);

  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'senddly-backend',
      timestamp: new Date().toISOString(),
    });
  });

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

  app.use((req: Request, _res: Response, next: NextFunction) => {
    next(new AppError(`Route ${req.method} ${getSafePath(req)} not found`, 404, 'NOT_FOUND'));
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const safePath = getSafePath(req);
    const bodyErr = err as { type?: string } | null;

    if (bodyErr?.type === 'entity.parse.failed') {
      res.status(400).json({
        status: 'error',
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
      });
      return;
    }

    if (bodyErr?.type === 'entity.too.large') {
      res.status(413).json({
        status: 'error',
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body exceeds the allowed size limit.',
      });
      return;
    }

    if (err instanceof AppError) {
      logger.warn(
        { code: err.code, statusCode: err.statusCode, path: safePath },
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

    logger.error({ err, path: safePath }, 'Unhandled server error');
    res.status(500).json({
      status: 'error',
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred. Please try again later.',
    });
  });

  return app;
};
