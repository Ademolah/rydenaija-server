import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/AppError.js';
import type { UserRole } from '../types/express.js';

export const requireRole = (...allowedRoles: UserRole[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          `Access restricted to roles: ${allowedRoles.join(', ')}`,
          403,
          'FORBIDDEN_ROLE'
        )
      );
    }

    next();
  };
};

export const requireTier2Kyc = (req: Request, _res: Response, next: NextFunction): void => {
  if (!req.user) {
    return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
  }

  if (req.user.kyc_tier < 2) {
    return next(
      new AppError(
        'Tier 2 KYC (11-digit NIN verification) is required for Pay-on-Delivery and high-value dispatches.',
        403,
        'KYC_TIER_2_REQUIRED'
      )
    );
  }

  next();
};

export const requireApprovedRider = (req: Request, _res: Response, next: NextFunction): void => {
  if (!req.user || req.user.role !== 'RIDER') {
    return next(new AppError('Rider account required', 403, 'FORBIDDEN_ROLE'));
  }

  if (!req.user.rider_profile_id || req.user.rider_kyc_status !== 'APPROVED') {
    return next(
      new AppError(
        'Your rider KYC documents must be approved before accepting deliveries.',
        403,
        'RIDER_KYC_UNAPPROVED'
      )
    );
  }

  next();
};