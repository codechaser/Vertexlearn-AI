import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { User, Role } from '../models/User';
import { HttpError } from '../utils/http';

declare global { namespace Express { interface Request { user?: { id: string; role: Role; name: string; email: string } } } }

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new HttpError(401, 'Sign in to continue');
    const payload = jwt.verify(header.slice(7), env.JWT_ACCESS_SECRET) as { sub: string };
    const user = await User.findById(payload.sub).select('name email role active lastSeenAt');
    if (!user || !user.active) throw new HttpError(401, 'Account is unavailable');
    if (!user.lastSeenAt || Date.now() - user.lastSeenAt.getTime() > 15 * 60_000) { user.lastSeenAt = new Date(); await user.save(); }
    req.user = { id: String(user._id), role: user.role, name: user.name, email: user.email };

    const method = req.method.toUpperCase(), path = req.originalUrl.split('?')[0];
    const excluded = /^\/api\/v\d+\/auth\/(?:logout|refresh)$/.test(path) || /^\/api\/v\d+\/notifications\/(?:read|preferences\/read)/.test(path);
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !excluded) {
      res.once('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          void import('../services/analyticsActivity').then(({ recordAuthenticatedAction }) => recordAuthenticatedAction(req.user!.id, method, path)).catch(error => console.error('Activity event could not be recorded', error instanceof Error ? error.message : 'UnknownError'));
        }
      });
    }
    next();
  } catch (error) {
    next(error instanceof HttpError ? error : new HttpError(401, 'Invalid or expired access token'));
  }
}

export function optionalAuthenticate(req: Request, res: Response, next: NextFunction) {
  if (!req.headers.authorization) return next();
  return authenticate(req, res, next);
}

export const allowRoles = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) => req.user && roles.includes(req.user.role) ? next() : next(new HttpError(403, 'You do not have permission'));
