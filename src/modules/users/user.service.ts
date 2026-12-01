import bcrypt from "bcryptjs";
import { prisma } from "../../config/database";
import { AppError } from "../../common/errors/AppError";
import { publicUser } from "../auth/auth.service";

type ProfileUpdate = { name?: string; email?: string; phone?: string | null };

export async function getProfile(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found");
  return publicUser(user);
}

export async function updateProfile(userId: string, input: ProfileUpdate) {
  const currentUser = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { email: true, phone: true },
  });
  const changedContact =
    (input.email !== undefined && input.email !== currentUser.email) ||
    (input.phone !== undefined && input.phone !== currentUser.phone);
  const user = await prisma.user.update({
    where: { id: userId },
    data: { ...input, ...(changedContact ? { isVerified: false } : {}) },
  });
  return publicUser(user);
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AppError(400, "INVALID_PASSWORD", "Current password is incorrect");
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
    prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);
}

export async function deactivateAccount(userId: string) {
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { isActive: false } }),
    prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);
}
