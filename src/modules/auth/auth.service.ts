import { randomBytes, createHmac } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Prisma, PrismaClient, Role, User } from "@prisma/client";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { AppError } from "../../common/errors/AppError";

type Db = PrismaClient | Prisma.TransactionClient;

const durationSeconds = (value: string): number => {
  const match = /^(\d+)([smhd])$/.exec(value);
  if (!match) throw new Error(`Invalid token lifetime: ${value}`);
  const amount = Number(match[1]);
  const unit = match[2];
  return amount * (unit === "s" ? 1 : unit === "m" ? 60 : unit === "h" ? 3600 : 86400);
};

const tokenHash = (token: string): string =>
  createHmac("sha256", env.JWT_REFRESH_SECRET).update(token).digest("hex");

export const publicUser = (user: Pick<User, "id" | "name" | "email" | "phone" | "role" | "isVerified" | "createdAt">) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  role: user.role,
  isVerified: user.isVerified,
  createdAt: user.createdAt,
});

async function createTokenPair(db: Db, user: Pick<User, "id" | "role">) {
  const accessToken = jwt.sign(
    { type: "access", role: user.role },
    env.JWT_ACCESS_SECRET,
    { subject: user.id, expiresIn: durationSeconds(env.JWT_ACCESS_EXPIRES_IN) },
  );
  const refreshToken = randomBytes(48).toString("base64url");
  await db.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: tokenHash(refreshToken),
      expiresAt: new Date(Date.now() + durationSeconds(env.JWT_REFRESH_EXPIRES_IN) * 1000),
    },
  });
  return { accessToken, refreshToken, tokenType: "Bearer", expiresIn: durationSeconds(env.JWT_ACCESS_EXPIRES_IN) };
}

function authResult(user: User, tokens: Awaited<ReturnType<typeof createTokenPair>>) {
  return { user: publicUser(user), ...tokens };
}

export async function register(input: {
  name: string;
  email: string;
  phone?: string;
  password: string;
}) {
  const passwordHash = await bcrypt.hash(input.password, 12);
  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        name: input.name,
        email: input.email,
        ...(input.phone ? { phone: input.phone } : {}),
        passwordHash,
        role: "CUSTOMER",
        cart: { create: {} },
      },
    });
    return { user: created, tokens: await createTokenPair(tx, created) };
  });
  return authResult(user.user, user.tokens);
}

export async function login(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isActive || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
  }
  return authResult(user, await createTokenPair(prisma, user));
}

export async function demoLogin(role: Role) {
  if (env.NODE_ENV === "production" || !env.DEMO_MODE || !env.DEMO_LOGIN_ENABLED) {
    throw new AppError(404, "NOT_FOUND", "Route not found");
  }
  const email = `${role.toLowerCase()}@superdelivery.demo`;
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isActive || user.role !== role) {
    throw new AppError(404, "DEMO_ACCOUNT_NOT_SEEDED", "Demo account is not seeded; run npm run db:seed");
  }
  return authResult(user, await createTokenPair(prisma, user));
}

export async function refresh(rawToken: string) {
  const hash = tokenHash(rawToken);
  return prisma.$transaction(async (tx) => {
    const session = await tx.refreshToken.findUnique({
      where: { tokenHash: hash },
      include: { user: true },
    });
    if (!session || session.revokedAt || session.expiresAt <= new Date() || !session.user.isActive) {
      throw new AppError(401, "INVALID_REFRESH_TOKEN", "Refresh token is invalid or expired");
    }
    const revoked = await tx.refreshToken.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (revoked.count !== 1) {
      throw new AppError(401, "INVALID_REFRESH_TOKEN", "Refresh token has already been used");
    }
    return authResult(session.user, await createTokenPair(tx, session.user));
  });
}

export async function logout(rawToken: string, userId: string) {
  await prisma.refreshToken.updateMany({
    where: { tokenHash: tokenHash(rawToken), userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function logoutAll(userId: string) {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function getProfile(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError(404, "USER_NOT_FOUND", "User not found");
  return publicUser(user);
}
