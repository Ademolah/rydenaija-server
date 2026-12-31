import type { Request, Response, NextFunction } from 'express';
import { supabaseAdmin } from '../../config/supabase.js';
import { AppError } from '../../utils/AppError.js';
import { authService } from './auth.service.js';

export const bootstrapProfile = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new AppError('Missing Supabase session token', 401, 'UNAUTHORIZED');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError('Access token is empty', 401, 'UNAUTHORIZED');
    }

    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data.user) {
      throw new AppError('Invalid Supabase session token', 401, 'INVALID_TOKEN');
    }

    const verifiedEmail = data.user.email?.trim().toLowerCase();
    const requestedEmail = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : undefined;
    if (verifiedEmail && requestedEmail && verifiedEmail !== requestedEmail) {
      throw new AppError('Email must match your authenticated account', 400, 'EMAIL_MISMATCH');
    }

    const profile = await authService.bootstrapUserProfile({
      authUserId: data.user.id,
      phoneNumber: req.body.phoneNumber,
      firstName: req.body.firstName,
      lastName: req.body.lastName,
      fullName: req.body.fullName,
      email: verifiedEmail ?? requestedEmail,
      role: req.body.role,
    });

    res.status(201).json({ status: 'success', data: profile });
  } catch (err) {
    next(err);
  }
};

export const getMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { data: wallet } = await supabaseAdmin
      .from('wallets')
      .select('id, available_balance, escrow_balance, currency, is_frozen')
      .eq('user_id', req.user!.id)
      .single();

    res.json({
      status: 'success',
      data: {
        user: req.user,
        wallet,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const upgradeTier2 = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const updated = await authService.upgradeMerchantToTier2({
      userId: req.user!.id,
      nin: req.body.nin,
      isBusiness: req.body.isBusiness,
    });

    res.json({ status: 'success', data: updated });
  } catch (err) {
    next(err);
  }
};

export const submitRiderOnboarding = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const result = await authService.submitRiderKyc({
      userId: req.user!.id,
      ...req.body,
    });

    res.status(201).json({ status: 'success', data: result });
  } catch (err) {
    next(err);
  }
};