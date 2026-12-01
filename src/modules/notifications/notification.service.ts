import type { Notification, NotificationType, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../config/database";
import { emitToUser } from "../../sockets/socketServer";

type DatabaseClient = PrismaClient | Prisma.TransactionClient;

export async function createNotification(
  db: DatabaseClient,
  userId: string,
  type: NotificationType,
  title: string,
  message: string,
  data: Prisma.InputJsonObject = {},
): Promise<Notification> {
  return db.notification.create({ data: { userId, type, title, message, data } });
}

export function publishNotification(notification: Notification): void {
  emitToUser(notification.userId, "notification:new", notification);
}

export async function notify(
  userId: string,
  type: NotificationType,
  title: string,
  message: string,
  data: Prisma.InputJsonObject = {},
) {
  const notification = await createNotification(prisma, userId, type, title, message, data);
  publishNotification(notification);
  return notification;
}
