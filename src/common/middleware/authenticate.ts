import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { AppError } from "../errors/AppError";
import { extractBearerToken } from "../utils/auth";
import { verifyAccessToken } from "../utils/verifyToken";

export const authenticate: RequestHandler = async (req, _res, next) => {
  const token = extractBearerToken(req.header("authorization"));
  if (!token) {
    next(new AppError(401, "UNAUTHORIZED", "Authentication is required"));
    return;
  }

  try {
    req.auth = await verifyAccessToken(token);
  } catch (error) {
    if (error instanceof AppError) {
      next(error);
      return;
    }
    if (error instanceof jwt.JsonWebTokenError) {
      next(new AppError(401, "INVALID_TOKEN", "Access token is invalid or expired"));
      return;
    }
    next(error);
    return;
  }

  next();
};
