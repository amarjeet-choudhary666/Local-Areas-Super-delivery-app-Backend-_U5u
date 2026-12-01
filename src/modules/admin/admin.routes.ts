import { Router } from "express";
import { Role, type OrderStatus } from "@prisma/client";
import { z } from "zod";
import { authenticate } from "../../common/middleware/authenticate";
import { authorize } from "../../common/middleware/authorize";
import { validateBody, validateQuery, validatedQuery } from "../../common/middleware/validateRequest";
import { paginated, success } from "../../common/utils/response";
import { requiredUuidParam } from "../../common/utils/params";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { getAuthUser } from "../../common/utils/auth";
import { AppError } from "../../common/errors/AppError";
import { getOrder } from "../orders/order.service";
import * as admin from "./admin.service";
import {
  accountStatusSchema, adminPaginationSchema, analyticsSchema, inventoryAdjustSchema,
  riderAvailabilitySchema, statusSchema,
} from "./admin.validation";
import { prisma } from "../../config/database";

const inventoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const riderQuerySchema = inventoryQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  filter: z.enum(["online", "offline", "busy", "available"]).optional(),
});

export const adminRoutes = Router();
adminRoutes.use(authenticate, authorize(Role.ADMIN));

adminRoutes.get(
  "/dashboard",
  asyncHandler(async (_req, res) => {
    success(res, await admin.dashboard());
  }),
);

adminRoutes.get(
  "/analytics/revenue",
  validateQuery(analyticsSchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof analyticsSchema>(req);
    success(res, await admin.revenueAnalytics(query as Parameters<typeof admin.revenueAnalytics>[0]));
  }),
);

adminRoutes.get(
  "/analytics/orders",
  validateQuery(analyticsSchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof analyticsSchema>(req);
    success(res, await admin.orderAnalytics(query as Parameters<typeof admin.orderAnalytics>[0]));
  }),
);

adminRoutes.get(
  "/analytics/products",
  asyncHandler(async (_req, res) => {
    success(res, await admin.productAnalytics());
  }),
);

adminRoutes.get(
  "/orders",
  validateQuery(adminPaginationSchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof adminPaginationSchema>(req);
    const result = await admin.listAdminOrders(query as Parameters<typeof admin.listAdminOrders>[0]);
    paginated(res, result.data, query.page, query.limit, result.total);
  }),
);

adminRoutes.get(
  "/orders/:orderId",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await getOrder(requiredUuidParam(req, "orderId"), userId, "ADMIN"));
  }),
);

adminRoutes.patch(
  "/orders/:orderId/status",
  validateBody(statusSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(
      res,
      await admin.updateOrderStatus(
        requiredUuidParam(req, "orderId"),
        req.body.status as OrderStatus,
        userId,
        req.body.note,
      ),
      "Order status updated",
    );
  }),
);

adminRoutes.get(
  "/customers",
  validateQuery(inventoryQuerySchema.extend({ search: z.string().trim().max(100).optional() })),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof inventoryQuerySchema & { search?: string }>(req);
    const result = await admin.listCustomers(query);
    paginated(res, result.data, query.page, query.limit, result.total);
  }),
);

adminRoutes.get(
  "/customers/:customerId",
  asyncHandler(async (req, res) => {
    success(res, await admin.getCustomer(requiredUuidParam(req, "customerId")));
  }),
);

adminRoutes.get(
  "/riders",
  validateQuery(riderQuerySchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof riderQuerySchema>(req);
    const result = await admin.listRiders(query as Parameters<typeof admin.listRiders>[0]);
    paginated(res, result.data, query.page, query.limit, result.total);
  }),
);

adminRoutes.get(
  "/riders/:riderId",
  asyncHandler(async (req, res) => {
    success(res, await admin.getRider(requiredUuidParam(req, "riderId")));
  }),
);

adminRoutes.patch(
  "/riders/:riderId/status",
  validateBody(accountStatusSchema),
  asyncHandler(async (req, res) => {
    const riderId = requiredUuidParam(req, "riderId");
    const profile = await prisma.riderProfile.findFirst({
      where: { OR: [{ id: riderId }, { userId: riderId }] },
      select: { userId: true },
    });
    if (!profile) throw new AppError(404, "RIDER_NOT_FOUND", "Rider not found");
    success(
      res,
      await admin.setRiderAccountStatus(profile.userId, req.body.isActive),
      "Rider account status updated",
    );
  }),
);

adminRoutes.patch(
  "/riders/:riderId/availability",
  validateBody(riderAvailabilitySchema),
  asyncHandler(async (req, res) => {
    const riderId = requiredUuidParam(req, "riderId");
    const profile = await prisma.riderProfile.findFirst({
      where: { OR: [{ id: riderId }, { userId: riderId }] },
      select: { userId: true },
    });
    if (!profile) throw new AppError(404, "RIDER_NOT_FOUND", "Rider not found");
    success(
      res,
      await admin.setRiderAvailability(profile.userId, req.body.isOnline),
      "Rider availability updated",
    );
  }),
);
adminRoutes.get(
  "/activity",
  validateQuery(inventoryQuerySchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof inventoryQuerySchema>(req);
    const result = await admin.activity(query);
    paginated(res, result.data, query.page, query.limit, result.total);
  }),
);

adminRoutes.get(
  "/inventory",
  validateQuery(inventoryQuerySchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof inventoryQuerySchema>(req);
    const result = await admin.inventoryList("all", query.page, query.limit);
    paginated(res, result.data, query.page, query.limit, result.total);
  }),
);

adminRoutes.get(
  "/inventory/low-stock",
  validateQuery(inventoryQuerySchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof inventoryQuerySchema>(req);
    const result = await admin.inventoryList("low", query.page, query.limit);
    paginated(res, result.data, query.page, query.limit, result.total);
  }),
);

adminRoutes.get(
  "/inventory/out-of-stock",
  validateQuery(inventoryQuerySchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof inventoryQuerySchema>(req);
    const result = await admin.inventoryList("out", query.page, query.limit);
    paginated(res, result.data, query.page, query.limit, result.total);
  }),
);

adminRoutes.post(
  "/inventory/:productId/adjust",
  validateBody(inventoryAdjustSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(
      res,
      await admin.adjustInventory(
        requiredUuidParam(req, "productId"),
        req.body.delta,
        req.body.reason,
        userId,
      ),
      "Inventory adjusted",
    );
  }),
);

adminRoutes.get(
  "/inventory/:productId/history",
  validateQuery(inventoryQuerySchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof inventoryQuerySchema>(req);
    const result = await admin.inventoryHistory(requiredUuidParam(req, "productId"), query.page, query.limit);
    paginated(res, result.data, query.page, query.limit, result.total);
  }),
);
