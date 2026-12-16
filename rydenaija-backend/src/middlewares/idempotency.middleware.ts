import type { Request, Response, NextFunction } from 'express';
import { redis } from '../config/redis.js';
import { AppError } from '../utils/AppError.js';

const IDEMPOTENCY_TTL_SECONDS = 60 * 60 * 24; // 24 hours

export const requireIdempotency = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const key = req.headers['idempotency-key'];
  if (!key || typeof key !== 'string' || key.trim().length < 8) {
    return next(
      new AppError(
        'Missing or invalid Idempotency-Key header (minimum 8 characters)',
        400,
        'IDEMPOTENCY_KEY_REQUIRED'
      )
    );
  }

  const userScope = req.user?.id ?? req.ip ?? 'anonymous';
  const redisKey = `idem:${userScope}:${req.method}:${req.originalUrl}:${key.trim()}`;

  try {
    const cached = await redis.get(redisKey);
    if (cached) {
      const parsed = JSON.parse(cached) as { statusCode: number; body: unknown };
      res.setHeader('X-Idempotent-Replay', 'true');
      res.status(parsed.statusCode).json(parsed.body);
      return;
    }

    // Acquire short in-flight lock so concurrent identical requests wait/fail safely
    const lockAcquired = await redis.set(`${redisKey}:lock`, '1', 'EX', 30, 'NX');
    if (!lockAcquired) {
      return next(
        new AppError(
          'An identical request is currently being processed.',
          409,
          'CONCURRENT_DUPLICATE_REQUEST'
        )
      );
    }

    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode >= 200 && res.statusCode < 500) {
        void redis
          .set(
            redisKey,
            JSON.stringify({ statusCode: res.statusCode, body }),
            'EX',
            IDEMPOTENCY_TTL_SECONDS
          )
          .finally(() => redis.del(`${redisKey}:lock`));
      } else {
        void redis.del(`${redisKey}:lock`);
      }
      return originalJson(body);
    }) as Response['json'];

    next();
  } catch (err) {
    next(err);
  }
};