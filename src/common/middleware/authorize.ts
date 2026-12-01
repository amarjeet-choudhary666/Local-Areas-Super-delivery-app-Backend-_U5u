import type { RequestHandler } from "express";
import type { Role } from "@prisma/client";
import { AppError } from "../errors/AppError";

export const authorize = (...roles: Role[]): RequestHandler => (req, _res, next) => {
  if (!req.auth) {
    next(new AppError(401, "UNAUTHORIZED", "Authentication is required"));
    return;
  }
  if (!roles.includes(req.auth.role)) {
    next(new AppError(403, "FORBIDDEN", "You do not have permission to access this resource"));
    return;
  }
  next();
};
