import type { Request } from "express";
import { z } from "zod";
import { AppError } from "../errors/AppError";

export function requiredParam(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== "string" || value.length === 0) {
    throw new AppError(400, "VALIDATION_ERROR", `Path parameter '${name}' is required`);
  }
  return value;
}

export function requiredUuidParam(req: Request, name: string): string {
  const value = requiredParam(req, name);
  return z.uuid().parse(value);
}

export function requiredProductKey(req: Request, name: string): string {
  const value = requiredParam(req, name);
  return z.union([
    z.uuid(),
    z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  ]).parse(value);
}

export function requiredSlugParam(req: Request, name: string): string {
  const value = requiredParam(req, name);
  return z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).parse(value);
}
