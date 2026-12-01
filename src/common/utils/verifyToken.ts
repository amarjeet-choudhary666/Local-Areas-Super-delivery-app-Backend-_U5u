import jwt from "jsonwebtoken";
import type { Role } from "@prisma/client";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { AppError } from "../errors/AppError";

/**
 * Verifies a JWT access token and loads the associated user from the database.
 * Used by both the HTTP `authenticate` middleware and Socket.IO authentication
 * so token validation logic lives in exactly one place.
 *
 * @param token - Raw JWT access token string.
 * @returns The authenticated user's ID and role.
 */
export async function verifyAccessToken(token: string): Promise<{ userId: string; role: Role }> {
  const payload = jwt.verify(token, env.JWT_ACCESS_SECRET);
  if (
    typeof payload === "string" ||
    typeof payload.sub !== "string" ||
    payload.type !== "access"
  ) {
    throw new AppError(401, "INVALID_TOKEN", "Access token is invalid");
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, role: true, isActive: true },
  });
  if (!user || !user.isActive) throw new AppError(401, "UNAUTHORIZED", "Account is unavailable");

  return { userId: user.id, role: user.role };
}
