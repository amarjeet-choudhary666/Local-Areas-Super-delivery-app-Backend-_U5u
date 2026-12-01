import type { Request, RequestHandler } from "express";
import { z } from "zod";

declare global {
  namespace Express {
    interface Request {
      validatedBody?: unknown;
      validatedQuery?: unknown;
    }
  }
}

/**
 * Validates `req.body` against a Zod schema. On success, replaces `req.body`
 * with the parsed (and coerced/transformed) data so downstream handlers work
 * with typed values without additional `safeParse` calls.
 */
export function validateBody<T extends z.ZodTypeAny>(
  schema: T,
): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      next(result.error);
      return;
    }
    req.validatedBody = result.data;
    req.body = result.data;
    next();
  };
}

/**
 * Validates `req.query` against a Zod schema. On success, stores the parsed
 * data at `req.validatedQuery` so downstream handlers work with typed values.
 */
export function validateQuery<T extends z.ZodTypeAny>(
  schema: T,
): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      next(result.error);
      return;
    }
    req.validatedQuery = result.data;
    next();
  };
}

/**
 * Type-safe accessor for a validated body. Use instead of `req.body` after
 * `validateBody` so the value is typed to the schema's output.
 */
export function validatedBody<T extends z.ZodTypeAny>(req: Request): z.infer<T> {
  return req.validatedBody as z.infer<T>;
}

/**
 * Type-safe accessor for a validated query. Use instead of `req.query` after
 * `validateQuery` so the value is typed to the schema's output.
 */
export function validatedQuery<T extends z.ZodTypeAny>(req: Request): z.infer<T> {
  return req.validatedQuery as z.infer<T>;
}

