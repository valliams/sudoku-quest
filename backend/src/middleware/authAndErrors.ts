import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import type { AppConfig } from '../config/env.js';
import { AppError, Errors } from '../shared/errors/appError.js';
import type { Logger } from '../shared/logging/logger.js';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      playerId?: string;
    }
  }
}

export async function signAccessToken(playerId: string, config: AppConfig['jwt']): Promise<string> {
  const secret = new TextEncoder().encode(config.accessSecret);
  return new SignJWT({ typ: 'access' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(playerId)
    .setIssuer(config.issuer)
    .setAudience(config.audience)
    .setIssuedAt()
    .setExpirationTime(`${config.accessTtlSeconds}s`)
    .sign(secret);
}

export function attachRequestId(req: Request, res: Response, next: NextFunction): void {
  const existing = req.headers['x-request-id'];
  const id = typeof existing === 'string' && existing.length <= 128 ? existing : crypto.randomUUID();
  req.requestId = id;
  res.setHeader('x-request-id', id);
  next();
}

export function requireAuth(config: AppConfig['jwt']) {
  const secret = new TextEncoder().encode(config.accessSecret);

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const header = req.headers.authorization;
      if (!header || !header.startsWith('Bearer ')) {
        throw Errors.unauthorized('Missing Bearer access token.');
      }
      const token = header.slice('Bearer '.length).trim();
      if (!token) {
        throw Errors.unauthorized('Empty Bearer access token.');
      }
      const { payload } = await jwtVerify(token, secret, {
        issuer: config.issuer,
        audience: config.audience,
      });
      if (!payload.sub || payload['typ'] !== 'access') {
        throw Errors.unauthorized('Invalid access token.');
      }
      req.playerId = payload.sub;
      next();
    } catch (err) {
      if (err instanceof AppError) {
        next(err);
        return;
      }
      next(Errors.unauthorized('Invalid or expired access token.'));
    }
  };
}

export function errorHandler(logger: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = req.requestId ?? 'unknown';
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          requestId,
          ...(err.details ? { details: err.details } : {}),
        },
      });
      return;
    }

    // Body parser errors (malformed JSON, body too large) carry a client status.
    const status = (err as { status?: unknown } | null)?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      res.status(status).json({
        error: {
          code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_REQUEST',
          message: status === 413 ? 'Request body is too large.' : 'The request could not be parsed.',
          requestId,
        },
      });
      return;
    }

    // Never log raw query strings (especially on /ads/admob/ssv) or secrets.
    logger.error(
      {
        requestId,
        method: req.method,
        path: req.path,
        errName: err instanceof Error ? err.name : 'UnknownError',
        errMessage: err instanceof Error ? err.message : String(err),
      },
      'Unhandled request error',
    );

    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
        requestId,
      },
    });
  };
}
