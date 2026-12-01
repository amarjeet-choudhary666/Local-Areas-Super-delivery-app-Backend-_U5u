import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../common/middleware/authenticate";
import { validateBody } from "../../common/middleware/validateRequest";
import { success } from "../../common/utils/response";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { getAuthUser } from "../../common/utils/auth";
import * as users from "./user.service";

const profileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  email: z.email().transform((value) => value.toLowerCase()).optional(),
  phone: z.string().trim().regex(/^\+?[1-9]\d{7,14}$/).nullable().optional(),
}).refine((value) => Object.keys(value).length > 0, "Provide at least one profile field");
const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(10).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/),
});

export const userRoutes = Router();
userRoutes.use(authenticate);

userRoutes.get(
  "/me",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await users.getProfile(userId));
  }),
);

userRoutes.patch(
  "/me",
  validateBody(profileSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await users.updateProfile(userId, req.body), "Profile updated");
  }),
);

userRoutes.patch(
  "/me/password",
  validateBody(passwordSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    await users.changePassword(userId, req.body.currentPassword, req.body.newPassword);
    success(res, null, "Password updated; please log in again");
  }),
);

userRoutes.delete(
  "/me",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    await users.deactivateAccount(userId);
    success(res, null, "Account deactivated");
  }),
);
