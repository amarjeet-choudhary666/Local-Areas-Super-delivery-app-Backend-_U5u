import { randomBytes } from "node:crypto";
import { Prisma, type OrderStatus, type PaymentMethod, type Role } from "@prisma/client";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { AppError } from "../../common/errors/AppError";
import { assertOrderTransition } from "./orderStateMachine";
import { emitToAdmins, emitToOrder, emitToUser } from "../../sockets/socketServer";
import { createNotification } from "../notifications/notification.service";
import { parseDateRange } from "../../common/utils/date";

type CheckoutInput = {
  addressId: string;
  deliveryInstructions?: string;
  paymentMethod: PaymentMethod;
  items?: { productId: string; quantity: number }[];
};

/**
 * Calculates order pricing from a subtotal using environment-configured rules.
 * All monetary values are integer paise to avoid floating-point currency errors.
 *
 * @param subtotalPaise - Cart subtotal in paise.
 * @param rules - Optional override for delivery fee, free-delivery threshold, and tax rate.
 * @returns Pricing breakdown including subtotal, discount, delivery fee, tax, and total.
 */
export function calculatePricing(
  subtotalPaise: number,
  rules = {
    deliveryFeePaise: env.DEFAULT_DELIVERY_FEE * 100,
    freeDeliveryThresholdPaise: env.FREE_DELIVERY_THRESHOLD * 100,
    taxRateBps: env.TAX_RATE_BPS,
  },
) {
  const discountPaise = 0;
  const deliveryFeePaise = subtotalPaise >= rules.freeDeliveryThresholdPaise
    ? 0
    : rules.deliveryFeePaise;
  const taxablePaise = Math.max(0, subtotalPaise - discountPaise);
  const taxPaise = Math.round((taxablePaise * rules.taxRateBps) / 10000);
  return {
    subtotalPaise,
    discountPaise,
    deliveryFeePaise,
    taxPaise,
    totalPaise: subtotalPaise - discountPaise + deliveryFeePaise + taxPaise,
  };
}

async function loadCheckout(userId: string, input: CheckoutInput) {
  const cartPromise = input.items
    ? Promise.resolve(null)
    : prisma.cart.findUnique({
      where: { userId },
      select: { id: true, items: { select: { productId: true, quantity: true } } },
    });
  const [address, cart] = await Promise.all([
    prisma.address.findFirst({ where: { id: input.addressId, userId, isDeleted: false } }),
    cartPromise,
  ]);
  if (!address) throw new AppError(404, "ADDRESS_NOT_FOUND", "Delivery address not found");

  const requestedItems = input.items ?? cart?.items;
  if (!requestedItems?.length) throw new AppError(400, "CART_EMPTY", "Add products before checking out");

  const products = await prisma.product.findMany({
    where: { id: { in: requestedItems.map((item) => item.productId) }, isAvailable: true, isDeleted: false },
    include: { inventory: true },
  });
  if (products.length !== requestedItems.length) {
    throw new AppError(409, "PRODUCT_UNAVAILABLE", "One or more products are unavailable");
  }
  const byId = new Map(products.map((product) => [product.id, product]));
  const items = requestedItems.map((item) => {
    const product = byId.get(item.productId);
    if (!product) throw new AppError(409, "PRODUCT_UNAVAILABLE", "One or more products are unavailable");
    const available = product.inventory ? product.inventory.quantity - product.inventory.reservedQuantity : 0;
    if (available < item.quantity) {
      throw new AppError(409, "INSUFFICIENT_STOCK", `Insufficient stock for ${product.name}`, [
        { productId: product.id, available, requested: item.quantity },
      ]);
    }
    return { product, quantity: item.quantity, totalPaise: product.pricePaise * item.quantity };
  });
  const subtotalPaise = items.reduce((sum, item) => sum + item.totalPaise, 0);
  if (subtotalPaise < env.MINIMUM_ORDER_AMOUNT * 100) {
    throw new AppError(400, "MINIMUM_ORDER_NOT_MET", "Order does not meet the minimum amount", [
      { minimumPaise: env.MINIMUM_ORDER_AMOUNT * 100, subtotalPaise },
    ]);
  }
  return { address, cartId: cart?.id ?? null, items, ...calculatePricing(subtotalPaise) };
}

export async function previewCheckout(userId: string, input: CheckoutInput) {
  const result = await loadCheckout(userId, input);
  return {
    items: result.items.map(({ product, quantity, totalPaise }) => ({
      productId: product.id, name: product.name, quantity, unitPricePaise: product.pricePaise, totalPaise,
    })),
    pricing: {
      subtotalPaise: result.subtotalPaise,
      discountPaise: result.discountPaise,
      deliveryFeePaise: result.deliveryFeePaise,
      taxPaise: result.taxPaise,
      totalPaise: result.totalPaise,
      currency: "INR",
    },
    deliveryEstimate: { minimumMinutes: 30, maximumMinutes: 60 },
    eligible: true,
    address: { id: result.address.id, city: result.address.city, postalCode: result.address.postalCode },
  };
}

function makeOrderNumber() {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = randomBytes(4).toString("hex").toUpperCase();
  return `SD-${date}-${suffix}`;
}

export async function createOrder(userId: string, input: CheckoutInput, idempotencyKey?: string) {
  if (idempotencyKey && (idempotencyKey.length < 8 || idempotencyKey.length > 128)) {
    throw new AppError(400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be between 8 and 128 characters");
  }

  if (idempotencyKey) {
    const priorOrder = await prisma.order.findUnique({
      where: { customerId_idempotencyKey: { customerId: userId, idempotencyKey } },
      include: { items: true, payments: true },
    });
    if (priorOrder) return priorOrder;
  }

  const checkout = await loadCheckout(userId, input);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          orderNumber: makeOrderNumber(),
          customerId: userId,
          addressId: checkout.address.id,
          status: "PENDING",
          subtotalPaise: checkout.subtotalPaise,
          discountPaise: checkout.discountPaise,
          deliveryFeePaise: checkout.deliveryFeePaise,
          taxPaise: checkout.taxPaise,
          totalPaise: checkout.totalPaise,
          paymentMethod: input.paymentMethod,
          paymentStatus: "PENDING",
          deliveryInstructions: input.deliveryInstructions ?? null,
          estimatedDeliveryAt: new Date(Date.now() + 60 * 60 * 1000),
          idempotencyKey: idempotencyKey ?? null,
          items: {
            create: checkout.items.map(({ product, quantity, totalPaise }) => ({
              productId: product.id,
              productNameSnapshot: product.name,
              productImageSnapshot: product.imageUrl,
              unitSnapshot: product.unit,
              priceSnapshotPaise: product.pricePaise,
              quantity,
              totalPaise,
            })),
          },
          payments: {
            create: {
              userId,
              amountPaise: checkout.totalPaise,
              method: input.paymentMethod,
              provider: "MOCK",
            },
          },
          statusHistory: { create: { newStatus: "PENDING", note: "Order placed", changedBy: userId } },
        },
        include: { items: true, payments: true },
      });

      const inventoryRows = checkout.items.map(({ product, quantity }) =>
        Prisma.sql`(${product.id}::uuid, ${quantity}::integer)`,
      );
      const reservedCount = await tx.$executeRaw(Prisma.sql`
        UPDATE "Inventory" AS inventory
        SET "reservedQuantity" = inventory."reservedQuantity" + requested."quantity",
            "updatedAt" = NOW()
        FROM (VALUES ${Prisma.join(inventoryRows)}) AS requested("productId", "quantity")
        WHERE inventory."productId" = requested."productId"
          AND inventory."quantity" - inventory."reservedQuantity" >= requested."quantity"
      `);
      if (reservedCount !== checkout.items.length) {
        throw new AppError(409, "INSUFFICIENT_STOCK", "One or more products no longer have enough stock");
      }
      await tx.inventoryTransaction.createMany({
        data: checkout.items.map(({ product, quantity }) => ({
          productId: product.id,
          type: "ORDER_RESERVED",
          quantity,
          reason: "Order reservation",
          referenceId: order.id,
          performedBy: userId,
        })),
      });

      if (!input.items && checkout.cartId) {
        await tx.cartItem.deleteMany({ where: { cartId: checkout.cartId } });
      }
      const notification = await tx.notification.create({
        data: {
          userId,
          type: "ORDER_CREATED",
          title: "Order placed",
          message: `Order ${order.orderNumber} has been placed`,
          data: { orderId: order.id, orderNumber: order.orderNumber },
        },
      });
      return { order, notification };
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 5_000,
      timeout: 15_000,
    });
    if (result.notification) {
      emitToUser(userId, "notification:new", result.notification);
      emitToOrder(result.order.id, "order:created", result.order);
      emitToAdmins("admin:dashboard_updated", { orderId: result.order.id });
    }
    return result.order;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && idempotencyKey) {
      const duplicate = await prisma.order.findUnique({
        where: { customerId_idempotencyKey: { customerId: userId, idempotencyKey } },
        include: { items: true, payments: true },
      });
      if (duplicate) return duplicate;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      throw new AppError(409, "ORDER_CONFLICT", "Inventory changed during checkout; please retry");
    }
    throw error;
  }
}

/**
 * Lists a customer's orders with optional status and date-range filters.
 *
 * @param userId - Authenticated customer ID.
 * @param page - 1-based page number.
 * @param limit - Page size.
 * @param status - Optional order status filter.
 * @param from - Optional ISO datetime (inclusive).
 * @param to - Optional ISO datetime (inclusive).
 * @returns Paginated orders with items, delivery, and payment details.
 */
export async function listOrders(
  userId: string,
  page: number,
  limit: number,
  status?: OrderStatus,
  from?: string,
  to?: string,
) {
  const { start, end } = parseDateRange({ from, to } as { from?: string; to?: string });
  const where: Prisma.OrderWhereInput = {
    customerId: userId,
    ...(status ? { status } : {}),
    ...(from || to ? {
      createdAt: {
        ...(from ? { gte: start } : {}),
        ...(to ? { lte: end } : {}),
      },
    } : {}),
  };
  const [data, total] = await prisma.$transaction([
    prisma.order.findMany({
      where,
      include: {
        items: true,
        delivery: {
          include: {
            riderProfile: {
              include: { user: { select: { id: true, name: true, phone: true } } },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.order.count({ where }),
  ]);
  return { data, total };
}

export async function getOrder(orderId: string, userId: string, role: Role) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: true, address: true, payments: true, statusHistory: { orderBy: { createdAt: "asc" } },
      delivery: { include: { riderProfile: { include: { user: { select: { id: true, name: true, phone: true } } } } } },
    },
  });
  if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
  if (role !== "ADMIN" && order.customerId !== userId && order.delivery?.riderProfile.user.id !== userId) {
    throw new AppError(403, "FORBIDDEN", "You cannot access this order");
  }
  return order;
}

export async function cancelOrder(orderId: string, userId: string, actorRole: Role, reason: string) {
  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true, payments: true } });
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    if (actorRole !== "ADMIN" && order.customerId !== userId) {
      throw new AppError(403, "FORBIDDEN", "You cannot cancel this order");
    }
    assertOrderTransition(order.status, "CANCELLED", actorRole);
    const changed = await tx.order.updateMany({
      where: { id: order.id, status: order.status },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancellationReason: reason },
    });
    if (changed.count !== 1) throw new AppError(409, "ORDER_CONFLICT", "Order changed; refresh and try again");
    for (const item of order.items) {
      const released = await tx.inventory.updateMany({
        where: { productId: item.productId, reservedQuantity: { gte: item.quantity } },
        data: { reservedQuantity: { decrement: item.quantity } },
      });
      if (released.count !== 1) throw new AppError(409, "INVENTORY_INTEGRITY_ERROR", "Reserved inventory could not be released");
      await tx.inventoryTransaction.create({
        data: { productId: item.productId, type: "ORDER_RELEASED", quantity: item.quantity, reason, referenceId: order.id, performedBy: userId },
      });
    }
    const successfulPayment = order.payments.find((payment) => payment.status === "SUCCESS");
    if (successfulPayment) {
      await tx.payment.update({ where: { id: successfulPayment.id }, data: { status: "REFUNDED", refundedAt: new Date() } });
      await tx.order.update({ where: { id: order.id }, data: { paymentStatus: "REFUNDED" } });
    }
    await tx.orderStatusHistory.create({
      data: { orderId: order.id, previousStatus: order.status, newStatus: "CANCELLED", changedBy: userId, note: reason },
    });
    const updatedOrder = await tx.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true, payments: true },
    });
    const notification = await tx.notification.create({
      data: {
        userId: order.customerId,
        type: "ORDER_CANCELLED",
        title: "Order cancelled",
        message: `Order ${order.orderNumber} has been cancelled`,
        data: { orderId: order.id, reason },
      },
    });
    return { order: updatedOrder, notification };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  emitToUser(result.order.customerId, "notification:new", result.notification);
  emitToOrder(orderId, "order:cancelled", result.order);
  emitToAdmins("admin:dashboard_updated", { orderId });
  return result.order;
}

export async function reorder(orderId: string, userId: string) {
  const order = await prisma.order.findFirst({ where: { id: orderId, customerId: userId }, include: { items: true } });
  if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
  const cart = await prisma.cart.upsert({ where: { userId }, create: { userId }, update: {}, select: { id: true } });
  const results = [];
  for (const item of order.items) {
    const product = await prisma.product.findFirst({
      where: { id: item.productId, isAvailable: true, isDeleted: false },
      include: { inventory: true },
    });
    const available = product?.inventory ? product.inventory.quantity - product.inventory.reservedQuantity : 0;
    if (!product || available <= 0) {
      results.push({ productId: item.productId, available: false });
      continue;
    }
    const quantity = Math.min(item.quantity, available);
    await prisma.cartItem.upsert({
      where: { cartId_productId: { cartId: cart.id, productId: item.productId } },
      create: { cartId: cart.id, productId: item.productId, quantity },
      update: { quantity: { increment: quantity } },
    });
    results.push({ productId: item.productId, available: true, quantityAdded: quantity });
  }
  return { items: results };
}

export async function transitionOrder(orderId: string, next: OrderStatus, actorId: string, actorRole: Role, note?: string) {
  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    assertOrderTransition(order.status, next, actorRole);
    const updated = await tx.order.updateMany({
      where: { id: orderId, status: order.status },
      data: { status: next, ...(next === "CONFIRMED" ? { confirmedAt: new Date() } : {}) },
    });
    if (updated.count !== 1) throw new AppError(409, "ORDER_CONFLICT", "Order changed; refresh and try again");
    await tx.orderStatusHistory.create({
      data: { orderId, previousStatus: order.status, newStatus: next, changedBy: actorId, note: note ?? null },
    });
    const updatedOrder = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    const notificationType = next === "CONFIRMED" ? "ORDER_CONFIRMED" : "ORDER_PREPARING";
    const notification = await createNotification(
      tx,
      order.customerId,
      notificationType,
      `Order ${next.toLowerCase().replaceAll("_", " ")}`,
      `Your order ${order.orderNumber} is now ${next.toLowerCase().replaceAll("_", " ")}`,
      { orderId },
    );
    return { order: updatedOrder, notification };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  emitToUser(result.order.customerId, "notification:new", result.notification);
  emitToOrder(orderId, "order:status_changed", { orderId, status: next });
  emitToAdmins("admin:dashboard_updated", { orderId });
  return result.order;
}

