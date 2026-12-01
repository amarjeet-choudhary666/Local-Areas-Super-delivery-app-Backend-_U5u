import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../config/database";
import { authenticate } from "../../common/middleware/authenticate";
import { validateQuery, validatedQuery } from "../../common/middleware/validateRequest";
import { paginated, success } from "../../common/utils/response";
import { requiredUuidParam } from "../../common/utils/params";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { getAuthUser } from "../../common/utils/auth";
import { AppError } from "../../common/errors/AppError";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  unreadOnly: z.enum(["true", "false"]).optional(),
});

export const notificationRoutes = Router();
notificationRoutes.use(authenticate);

notificationRoutes.get(
  "/",
  validateQuery(querySchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    const query = validatedQuery<typeof querySchema>(req);
    const where = {
      userId,
      ...(query.unreadOnly === "true" ? { isRead: false } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.notification.count({ where }),
    ]);
    paginated(res, data, query.page, query.limit, total);
  }),
);

notificationRoutes.patch(
  "/read-all",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    const result = await prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
    success(res, { updated: result.count }, "Notifications marked as read");
  }),
);

notificationRoutes.patch(
  "/:notificationId/read",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    const notification = await prisma.notification.findFirst({
      where: { id: requiredUuidParam(req, "notificationId"), userId },
    });
    if (!notification) throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
    success(
      res,
      await prisma.notification.update({ where: { id: notification.id }, data: { isRead: true } }),
    );
  }),
);

notificationRoutes.delete(
  "/:notificationId",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    const notification = await prisma.notification.findFirst({
      where: { id: requiredUuidParam(req, "notificationId"), userId },
      select: { id: true },
    });
    if (!notification) throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
    await prisma.notification.delete({ where: { id: notification.id } });
    success(res, null, "Notification deleted");
  }),
);
