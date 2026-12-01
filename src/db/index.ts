import { prisma } from "../config/database";
import { logger } from "../common/logger";

export async function connectDB() {
  try {
    await prisma.$connect();
    const result = await prisma.$queryRaw<{ databaseTime: Date }[]>`SELECT NOW() AS "databaseTime"`;
    logger.info({ databaseTime: result[0]?.databaseTime }, "PostgreSQL connected successfully");
  } catch (error) {
    logger.error({ err: error }, "Database connection failed");
    throw error;
  }
}

export async function closeDB() {
  await prisma.$disconnect();
}
