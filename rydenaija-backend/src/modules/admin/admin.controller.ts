import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { AppError } from '../../utils/AppError.js';
import { adminService } from './admin.service.js';

const statusFilterSchema = z.enum([
  'ALL',
  'PENDING',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'SUSPENDED',
]);

const listQuerySchema = z.object({
  status: statusFilterSchema.optional().default('UNDER_REVIEW'),
  search: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(500).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

const riderIdParamsSchema = z.object({
  riderProfileId: z.string().uuid('Invalid rider profile ID'),
});

const reviewBodySchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT', 'SUSPEND', 'SET_UNDER_REVIEW']),
  reason: z.string().trim().max(500).optional().nullable(),
  overrideBlockers: z.boolean().optional().default(false),
  markGoodsInTransitVerified: z.boolean().optional(),
  markBoxInspected: z.boolean().optional(),
});

export const getRiderSummary = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const data = await adminService.getRiderStatusSummary();
    res.json({ status: 'success', data });
  } catch (err) {
    next(err);
  }
};

export const listRiders = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        'Invalid query parameters',
        400,
        'VALIDATION_ERROR',
        parsed.error.flatten()
      );
    }

    const data = await adminService.listRiderApplications(parsed.data);
    res.json({ status: 'success', data });
  } catch (err) {
    next(err);
  }
};

export const getRiderDetail = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const parsedParams = riderIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      throw new AppError('Invalid rider profile ID', 400, 'VALIDATION_ERROR');
    }

    const data = await adminService.getRiderApplicationDetail(
      parsedParams.data.riderProfileId
    );
    res.json({ status: 'success', data });
  } catch (err) {
    next(err);
  }
};

export const reviewRider = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const parsedParams = riderIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      throw new AppError('Invalid rider profile ID', 400, 'VALIDATION_ERROR');
    }

    const parsedBody = reviewBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      throw new AppError(
        'Invalid review request payload',
        400,
        'VALIDATION_ERROR',
        parsedBody.error.flatten()
      );
    }

    const data = await adminService.reviewRiderApplication({
      riderProfileId: parsedParams.data.riderProfileId,
      reviewerUserId: req.user!.id,
      decision: parsedBody.data.decision,
      reason: parsedBody.data.reason,
      overrideBlockers: parsedBody.data.overrideBlockers,
      markGoodsInTransitVerified: parsedBody.data.markGoodsInTransitVerified,
      markBoxInspected: parsedBody.data.markBoxInspected,
    });

    res.json({ status: 'success', data });
  } catch (err) {
    next(err);
  }
};
