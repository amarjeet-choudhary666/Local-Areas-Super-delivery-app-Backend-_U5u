import type { Request } from "express";
import type { Role } from "@prisma/client";
import { AppError } from "../errors/AppError";

const BEARER_PREFIX = "Bearer ";

declare global {
  namespace Express {
    interface Request {
      auth?: { userId: string; role: Role };
    }
  }
}

export function extractBearerToken(authorization: string | undefined): string | null {
  if (!authorization?.startsWith(BEARER_PREFIX)) return null;
  return authorization.slice(BEARER_PREFIX.length) || null;
}

/**
 * Returns the authenticated user attached to the request by the `authenticate`
 * middleware. Throws a 401 `AppError` when the request is unauthenticated, so
 * route handlers no longer need `req.auth!` non-null assertions.
 */
export function getAuthUser(req: Request): { userId: string; role: Role } {
  if (!req.auth) {
    throw new AppError(401, "UNAUTHORIZED", "Authentication is required");
  }
  return req.auth;
}
