import cors from "cors";
import express from "express";
import helmet from "helmet";
import pinoHttp from "pino-http";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env";
import { logger } from "./common/logger";
import { AppError } from "./common/errors/AppError";
import { apiRateLimiter } from "./common/middleware/rateLimiter";
import { errorHandler } from "./common/middleware/errorHandler";
import { notFound } from "./common/middleware/notFound";
import { prisma } from "./config/database";
import { redis } from "./config/redis";
import { openApiDocument } from "./docs/openapi";
import { authRoutes } from "./modules/auth/auth.routes";
import { userRoutes } from "./modules/users/user.routes";
import { addressRoutes } from "./modules/addresses/address.routes";
import { catalogRoutes, adminProductRoutes } from "./modules/catalog/catalog.routes";
import { cartRoutes } from "./modules/cart/cart.routes";
import { orderRoutes, orderPaymentRoutes } from "./modules/orders/order.routes";
import { paymentRoutes } from "./modules/payments/payment.routes";
import { adminRoutes } from "./modules/admin/admin.routes";
import { notificationRoutes } from "./modules/notifications/notification.routes";
import { adminDeliveryRoutes, orderTrackingRoutes, riderDeliveryRoutes, riderRoutes } from "./modules/deliveries/delivery.routes";

const app = express();
const apiPrefix = env.API_PREFIX.replace(/\/+$/, "");

function isLocalDevelopmentOrigin(origin: string) {
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:") return false;

    const hostname = url.hostname.toLowerCase();
    if (["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return true;
    if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false;

    const octets = hostname.split(".").map(Number);
    if (octets.some((octet) => octet > 255)) return false;
    const [first, second] = octets;
    if (first === undefined || second === undefined) return false;
    return first === 10 ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168) ||
      (first === 169 && second === 254);
  } catch {
    return false;
  }
}

app.disable("x-powered-by");
app.use(helmet(env.NODE_ENV === "production" ? {} : { contentSecurityPolicy: false }));
app.use(cors({
  origin(origin, callback) {
    if (
      !origin ||
      env.corsOrigins.has(origin) ||
      (env.NODE_ENV !== "production" && isLocalDevelopmentOrigin(origin))
    ) {
      callback(null, true);
      return;
    }
    callback(new AppError(403, "CORS_ORIGIN_DENIED", "Origin is not allowed by CORS"));
  },
  methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
}));
app.use(express.json({ limit: "64kb" }));
app.use(express.urlencoded({ limit: "16kb", extended: false }));
app.use(pinoHttp({ logger }));

const livenessHandler = (_req: express.Request, res: express.Response) => {
  res.json({ success: true, data: { status: "ok" }, meta: null });
};
app.get("/health/live", livenessHandler);
app.get(`${apiPrefix}/health/live`, livenessHandler);

const readinessHandler: express.RequestHandler = async (_req, res) => {
  const checks: Record<string, "ok" | "error" | "disabled"> = {
    database: "error",
    redis: redis ? "error" : "disabled",
    upTime: "ok",
  };
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = "ok";
  } catch {
    res.status(503).json({ success: false, message: "Dependencies are not ready", data: { checks }, meta: null });
    return;
  }
  if (redis) {
    try {
      if (redis.status === "wait") await redis.connect();
      await redis.ping();
      checks.redis = "ok";
    } catch {
      res.status(503).json({ success: false, message: "Dependencies are not ready", data: { checks }, meta: null });
      return;
    }
  }
  res.json({ success: true, data: { status: "ready", checks }, meta: null });
};
app.get("/health/ready", readinessHandler);
app.get(`${apiPrefix}/health/ready`, readinessHandler);

if (env.NODE_ENV !== "production") {
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));
  app.get("/api/openapi.json", (_req, res) => res.json(openApiDocument));
}

app.use(apiPrefix, apiRateLimiter);
app.use(`${apiPrefix}/auth`, authRoutes);
app.use(`${apiPrefix}/users`, userRoutes);
app.use(`${apiPrefix}/addresses`, addressRoutes);
app.use(apiPrefix, catalogRoutes);
app.use(`${apiPrefix}/admin/products`, adminProductRoutes);
app.use(`${apiPrefix}/cart`, cartRoutes);
app.use(`${apiPrefix}/orders`, orderTrackingRoutes);
app.use(`${apiPrefix}/orders`, orderRoutes);
app.use(`${apiPrefix}/orders`, orderPaymentRoutes);
app.use(`${apiPrefix}/payments`, paymentRoutes);
app.use(`${apiPrefix}/riders`, riderRoutes);
app.use(`${apiPrefix}/rider/deliveries`, riderDeliveryRoutes);
app.use(`${apiPrefix}/admin`, adminDeliveryRoutes);
app.use(`${apiPrefix}/admin`, adminRoutes);
app.use(`${apiPrefix}/notifications`, notificationRoutes);

app.use(notFound);
app.use(errorHandler);

export { app };
