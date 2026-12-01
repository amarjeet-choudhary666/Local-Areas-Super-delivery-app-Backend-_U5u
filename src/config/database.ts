import { PrismaClient } from "@prisma/client";
import { env } from "./env";

const datasourceUrl = new URL(env.DATABASE_URL);
if (datasourceUrl.hostname.includes("-pooler")) {
  // Neon pooler uses transaction mode, which requires Prisma's PgBouncer mode.
  datasourceUrl.searchParams.set("pgbouncer", "true");
}

export const prisma = new PrismaClient({
  datasources: {
    db: { url: datasourceUrl.toString() },
  },
  log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
});
