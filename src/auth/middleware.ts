import type { NextFunction, Request, Response } from 'express';
import { AuthService, type PublicUser } from './service.js';
import { timingSafeEqualStr } from './crypto.js';
import { DomainError } from '../domain/errors.js';

export const SESSION_COOKIE_NAME = 'twiggy_session';

export interface AuthContext {
  user: PublicUser;
  authType: 'session' | 'bearer';
  sessionId?: string;
  csrfToken?: string;
  tokenId?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || undefined;
}

export function createAuthMiddleware(authService: AuthService) {
  const attachAuth = async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const bearer = extractBearerToken(req);
      if (bearer) {
        const res = await authService.authenticateBearer(bearer);
        if (res) {
          req.auth = {
            user: res.user,
            authType: 'bearer',
            tokenId: res.tokenId
          };
        }
        return next();
      }

      const cookieToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
      if (cookieToken) {
        const res = await authService.authenticateSession(cookieToken);
        if (res) {
          req.auth = {
            user: res.user,
            authType: 'session',
            sessionId: res.sessionId,
            csrfToken: res.csrfToken
          };
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      const err = new DomainError('UNAUTHENTICATED', 'Authentication required.', {
        nextStep: 'Log in or provide a valid Authorization: Bearer <token> header.'
      });
      res.status(err.httpStatus).json(err.toJSON());
      return;
    }
    next();
  };

  const requireCsrf = (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      const err = new DomainError('UNAUTHENTICATED', 'Authentication required.');
      res.status(err.httpStatus).json(err.toJSON());
      return;
    }
    // Bearer token requests are immune to browser CSRF.
    if (req.auth.authType === 'bearer') {
      return next();
    }
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return next();
    }
    const headerToken = req.headers['x-csrf-token'];
    const provided = typeof headerToken === 'string' ? headerToken : '';
    if (!provided || !req.auth.csrfToken || !timingSafeEqualStr(provided, req.auth.csrfToken)) {
      const err = new DomainError('FORBIDDEN', 'Invalid or missing CSRF token.', {
        nextStep: 'Include the x-csrf-token header returned at login or /api/auth/me.'
      });
      res.status(err.httpStatus).json(err.toJSON());
      return;
    }
    next();
  };

  return { attachAuth, requireAuth, requireCsrf };
}
