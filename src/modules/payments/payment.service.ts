import { createHash, randomBytes } from "node:crypto";
import type { Role } from "@prisma/client";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { AppError } from "../../common/errors/AppError";
import { emitToOrder, emitToUser } from "../../sockets/socketServer";
import { createNotification } from "../notifications/notification.service";

export async function createPaymentIntent(orderId: string, userId: string, role: Role) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { payments: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
  if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
  if (role !== "ADMIN" && order.customerId !== userId) {
    throw new AppError(403, "FORBIDDEN", "You cannot access this order");
  }
  const payment = order.payments[0];
  if (!payment) throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
  return payment;
}

export async function confirmMockPayment(paymentId: string, userId: string, role: Role) {
  if (env.NODE_ENV === "production" || !env.DEMO_MODE) {
    throw new AppError(404, "NOT_FOUND", "Route not found");
  }
  const result = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId }, include: { order: true } });
    if (!payment) throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    if (role !== "ADMIN" && payment.userId !== userId) {
      throw new AppError(403, "FORBIDDEN", "You cannot access this payment");
    }
    if (payment.method === "COD") {
      throw new AppError(400, "INVALID_PAYMENT_METHOD", "COD payments cannot be confirmed online");
    }
    if (payment.status !== "PENDING") throw new AppError(409, "PAYMENT_NOT_PENDING", "Payment is not pending");

    const reference = `MOCK-${createHash("sha256").update(randomBytes(24)).digest("hex").slice(0, 24)}`;
    const changed = await tx.payment.updateMany({
      where: { id: payment.id, status: "PENDING" },
      data: { status: "SUCCESS", providerReference: reference, paidAt: new Date() },
    });
    if (changed.count !== 1) throw new AppError(409, "PAYMENT_NOT_PENDING", "Payment has already been processed");
    await tx.order.update({ where: { id: payment.orderId }, data: { paymentStatus: "SUCCESS" } });

    const updatedPayment = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    const notification = await createNotification(
      tx,
      payment.userId,
      "PAYMENT_SUCCESS",
      "Payment successful",
      `Payment for order ${payment.order.orderNumber} was confirmed`,
      { orderId: payment.orderId, paymentId },
    );
    return { payment: updatedPayment, notification };
  });

  emitToUser(result.payment.userId, "notification:new", result.notification);
  emitToOrder(result.payment.orderId, "payment:updated", result.payment);
  return result.payment;
}

export async function getPayment(paymentId: string, userId: string, role: Role) {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
  if (role !== "ADMIN" && payment.userId !== userId) {
    throw new AppError(403, "FORBIDDEN", "You cannot access this payment");
  }
  return payment;
}

export async function getOrderPayment(orderId: string, userId: string, role: Role) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { payments: true } });
  if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
  if (role !== "ADMIN" && order.customerId !== userId) {
    throw new AppError(403, "FORBIDDEN", "You cannot access this payment");
  }
  return order.payments;
}

export async function refundPayment(paymentId: string) {
  const result = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    if (payment.status !== "SUCCESS") {
      throw new AppError(409, "REFUND_NOT_ALLOWED", "Only successful payments can be refunded");
    }
    const changed = await tx.payment.updateMany({
      where: { id: paymentId, status: "SUCCESS" },
      data: { status: "REFUNDED", refundedAt: new Date() },
    });
    if (changed.count !== 1) throw new AppError(409, "REFUND_NOT_ALLOWED", "Payment has already changed");
    await tx.order.update({ where: { id: payment.orderId }, data: { paymentStatus: "REFUNDED" } });

    const refundedPayment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
    const notification = await createNotification(
      tx,
      payment.userId,
      "PAYMENT_REFUNDED",
      "Payment refunded",
      "A mock refund was recorded for your payment",
      { orderId: payment.orderId, paymentId },
    );
    return { payment: refundedPayment, notification };
  });

  emitToUser(result.payment.userId, "notification:new", result.notification);
  emitToOrder(result.payment.orderId, "payment:updated", result.payment);
  return result.payment;
}
