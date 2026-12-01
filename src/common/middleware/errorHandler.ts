import type { ErrorRequestHandler } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { env } from "../../config/env";
import { logger } from "../logger";
import { AppError } from "../errors/AppError";

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof AppError) {
    res.status(error.statusCode).json({
      success: false,
      message: error.message,
      error: { code: error.code, details: error.details },
    });
    return;
  }

  if (error instanceof ZodError) {
    const details = error.issues.map(({ code, path, message }) => ({ code, path, message }));
    res.status(400).json({
      success: false,
      message: "Request validation failed",
      error: { code: "VALIDATION_ERROR", details },
    });
    return;
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    res.status(409).json({
      success: false,
      message: "A record with the provided value already exists",
      error: { code: "CONFLICT", details: [] },
    });
    return;
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
    res.status(409).json({
      success: false,
      message: "The request conflicted with another update. Please retry.",
      error: { code: "CONCURRENT_MODIFICATION", details: [] },
    });
    return;
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
    res.status(404).json({
      success: false,
      message: "The requested record was not found",
      error: { code: "NOT_FOUND", details: [] },
    });
    return;
  }

  if (error instanceof Error && "type" in error) {
    const requestError = error as Error & { type?: unknown };
    if (requestError.type === "entity.parse.failed" || requestError.type === "entity.too.large") {
      const tooLarge = requestError.type === "entity.too.large";
      res.status(tooLarge ? 413 : 400).json({
        success: false,
        message: tooLarge ? "Request body is too large" : "Request body contains invalid JSON",
        error: { code: tooLarge ? "PAYLOAD_TOO_LARGE" : "INVALID_JSON", details: [] },
      });
      return;
    }
  }

  logger.error({ err: error }, "Unhandled request error");
  res.status(500).json({
    success: false,
    message: "Internal server error",
    error: {
      code: "INTERNAL_SERVER_ERROR",
      details: env.NODE_ENV === "production" ? [] : error instanceof Error ? error.message : [],
    },
  });
};
