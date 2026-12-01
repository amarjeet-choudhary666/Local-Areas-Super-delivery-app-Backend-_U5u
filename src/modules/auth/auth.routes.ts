import { Router } from "express";
import { Role } from "@prisma/client";
import { authenticate } from "../../common/middleware/authenticate";
import { authRateLimiter } from "../../common/middleware/rateLimiter";
import { validateBody } from "../../common/middleware/validateRequest";
import { success } from "../../common/utils/response";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { getAuthUser } from "../../common/utils/auth";
import * as authService from "./auth.service";
import {
  demoLoginSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
  registerSchema,
} from "./auth.validation";

export const authRoutes = Router();

authRoutes.post(
  "/register",
  authRateLimiter,
  validateBody(registerSchema),
  asyncHandler(async (req, res) => {
    const result = await authService.register(req.body);
    success(res, result, "Account created successfully", 201);
  }),
);

authRoutes.post(
  "/login",
  authRateLimiter,
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    success(res, await authService.login(req.body.email, req.body.password), "Logged in successfully");
  }),
);

authRoutes.post(
  "/demo-login",
  authRateLimiter,
  validateBody(demoLoginSchema),
  asyncHandler(async (req, res) => {
    success(res, await authService.demoLogin(req.body.role as Role), "Demo login successful");
  }),
);

authRoutes.post(
  "/refresh",
  authRateLimiter,
  validateBody(refreshSchema),
  asyncHandler(async (req, res) => {
    success(res, await authService.refresh(req.body.refreshToken), "Session refreshed");
  }),
);

authRoutes.post(
  "/logout",
  authenticate,
  validateBody(logoutSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    await authService.logout(req.body.refreshToken, userId);
    success(res, null, "Logged out successfully");
  }),
);

authRoutes.post(
  "/logout-all",
  authenticate,
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    await authService.logoutAll(userId);
    success(res, null, "All sessions revoked");
  }),
);

authRoutes.get(
  "/me",
  authenticate,
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await authService.getProfile(userId), "Profile loaded");
  }),
);
