import type { Request, Response, NextFunction } from 'express';
import { type AnyZodObject, ZodError } from 'zod';
import { AppError } from '../utils/AppError.js';

export const validateRequest = (schema: AnyZodObject) => {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = await schema.parseAsync({
        body: req.body,
        query: req.query,
        params: req.params,
      });

      if (parsed.body !== undefined) {
        req.body = parsed.body;
      }

      if (parsed.query && typeof parsed.query === 'object') {
        Object.assign(req.query, parsed.query);
      }

      if (parsed.params && typeof parsed.params === 'object') {
        Object.assign(req.params, parsed.params);
      }

      next();
    } catch (error) {
      if (error instanceof ZodError) {
        return next(
          new AppError('Request validation failed', 400, 'VALIDATION_ERROR', error.flatten())
        );
      }
      next(error);
    }
  };
};