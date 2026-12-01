import { Prisma } from "@prisma/client";
import type { Delivery } from "@prisma/client";
import { prisma } from "../../config/database";
import { AppError } from "../../common/errors/AppError";
import { logger } from "../../common/logger";
import { emitToAdmins, emitToOrder } from "../../sockets/socketServer";
import { createNotification, publishNotification } from "../notifications/notification.service";

type DeliveryStatus = Delivery["status"];

let lastLocationPruneAt = 0;
const activeDeliveryStatuses: DeliveryStatus[] = ["ASSIGNED", "ACCEPTED", "ARRIVED_PICKUP", "PICKED_UP", "IN_TRANSIT", "ARRIVED_DROPOFF"];

async function profileForUser(userId: string) {
  const profile = await prisma.riderProfile.findUnique({ where: { userId }, include: { user: true } });
  if (!profile || !profile.isApproved || !profile.user.isActive) {
    throw new AppError(404, "RIDER_PROFILE_NOT_FOUND", "Approved rider profile not found");
  }
  return profile;
}

export async function getMyProfile(userId: string) {
  const profile = await profileForUser(userId);
  const { user, ...rider } = profile;
  return { ...rider, user: { id: user.id, name: user.name, email: user.email, phone: user.phone } };
}

export async function updateMyProfile(userId: string, input: { vehicleType?: string; vehicleNumber?: string }) {
  const profile = await profileForUser(userId);
  return prisma.riderProfile.update({ where: { id: profile.id }, data: input });
}

export async function setAvailability(userId: string, isOnline: boolean) {
  const profile = await profileForUser(userId);
  if (!isOnline) {
    const active = await prisma.delivery.count({
      where: { riderProfileId: profile.id, status: { in: activeDeliveryStatuses } },
    });
    if (active > 0) throw new AppError(409, "ACTIVE_DELIVERY", "Complete or reject the active delivery before going offline");
  }
  const updated = await prisma.riderProfile.update({
    where: { id: profile.id },
    data: { isOnline, isAvailable: isOnline },
  });
  emitToAdmins("rider:availability_changed", { riderId: profile.id, isOnline, isAvailable: updated.isAvailable });
  return updated;
}

export async function riderDashboard(userId: string) {
  const profile = await profileForUser(userId);
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const [completedToday, activeDelivery, pendingAssignments, earnings] = await Promise.all([
    prisma.delivery.count({
      where: { riderProfileId: profile.id, status: "DELIVERED", deliveredAt: { gte: startOfDay } },
    }),
    prisma.delivery.findFirst({
      where: { riderProfileId: profile.id, status: { in: activeDeliveryStatuses } },
      include: { order: { select: { id: true, orderNumber: true, status: true, totalPaise: true } } },
      orderBy: { assignedAt: "desc" },
    }),
    prisma.delivery.count({ where: { riderProfileId: profile.id, status: "ASSIGNED" } }),
    prisma.order.aggregate({
      where: { riderProfileId: profile.id, status: "DELIVERED", deliveredAt: { gte: startOfDay } },
      _sum: { deliveryFeePaise: true },
    }),
  ]);
  return {
    todayEarningsPaise: earnings._sum.deliveryFeePaise ?? 0,
    deliveriesCompletedToday: completedToday,
    pendingAssignments,
    activeDelivery,
    rating: profile.rating,
    totalDeliveries: profile.totalDeliveries,
    isOnline: profile.isOnline,
    isAvailable: profile.isAvailable,
  };
}

export async function listMyDeliveries(userId: string, page: number, limit: number, status?: DeliveryStatus) {
  const profile = await profileForUser(userId);
  const where: Prisma.DeliveryWhereInput = {
    riderProfileId: profile.id,
    ...(status ? { status } : {}),
  };
  const [data, total] = await prisma.$transaction([
    prisma.delivery.findMany({
      where,
      include: {
        order: { select: { id: true, orderNumber: true, status: true, totalPaise: true, address: true, items: true } },
      },
      orderBy: { assignedAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.delivery.count({ where }),
  ]);
  return { data, total };
}

export async function activeDelivery(userId: string) {
  const profile = await profileForUser(userId);
  return prisma.delivery.findFirst({
    where: { riderProfileId: profile.id, status: { in: activeDeliveryStatuses } },
    include: { order: { include: { address: true, items: true } } },
    orderBy: { assignedAt: "desc" },
  });
}

export async function availableRiders() {
  return prisma.riderProfile.findMany({
    where: { isOnline: true, isAvailable: true, isApproved: true, user: { isActive: true } },
    select: {
      id: true, vehicleType: true, vehicleNumber: true, rating: true, currentLatitude: true, currentLongitude: true,
      lastLocationAt: true, user: { select: { id: true, name: true, phone: true } },
    },
    orderBy: { rating: "desc" },
  });
}

export async function unassignedOrders() {
  return prisma.order.findMany({
    where: { status: "READY_FOR_PICKUP", riderProfileId: null },
    include: { customer: { select: { id: true, name: true, phone: true } }, address: true, items: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function assignRider(orderId: string, riderProfileId: string, actorId: string) {
  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { address: true } });
    if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    if (order.status !== "READY_FOR_PICKUP" || order.riderProfileId) {
      throw new AppError(409, "ORDER_NOT_ASSIGNABLE", "Order is not ready for rider assignment");
    }
    const rider = await tx.riderProfile.findUnique({
      where: { id: riderProfileId },
      select: { id: true, userId: true, isOnline: true, isAvailable: true, isApproved: true },
    });
    if (!rider || !rider.isApproved || !rider.isOnline || !rider.isAvailable) {
      throw new AppError(409, "RIDER_UNAVAILABLE", "Rider is not eligible for assignment");
    }
    const riderUpdated = await tx.riderProfile.updateMany({
      where: { id: rider.id, isOnline: true, isAvailable: true, isApproved: true },
      data: { isAvailable: false },
    });
    if (riderUpdated.count !== 1) throw new AppError(409, "RIDER_UNAVAILABLE", "Rider was assigned to another delivery");
    const orderUpdated = await tx.order.updateMany({
      where: { id: order.id, status: "READY_FOR_PICKUP", riderProfileId: null },
      data: { status: "ASSIGNED", riderProfileId: rider.id },
    });
    if (orderUpdated.count !== 1) throw new AppError(409, "ORDER_NOT_ASSIGNABLE", "Order was assigned concurrently");
    const existingDelivery = await tx.delivery.findUnique({ where: { orderId: order.id } });
    const deliveryData = {
      riderProfileId: rider.id,
      status: "ASSIGNED" as const,
      assignedAt: new Date(),
      acceptedAt: null,
      pickedUpAt: null,
      deliveredAt: null,
      dropLatitude: order.address.latitude,
      dropLongitude: order.address.longitude,
    };
    const delivery = existingDelivery
      ? await tx.delivery.update({ where: { id: existingDelivery.id }, data: deliveryData })
      : await tx.delivery.create({
        data: {
          orderId: order.id,
          ...deliveryData,
        },
      });
    await tx.orderStatusHistory.create({
      data: { orderId: order.id, previousStatus: "READY_FOR_PICKUP", newStatus: "ASSIGNED", changedBy: actorId, note: "Rider assigned" },
    });
    const riderNotification = await createNotification(
      tx, rider.userId, "DELIVERY_ASSIGNMENT", "New delivery assigned",
      `Order ${order.orderNumber} is ready for pickup`, { orderId, deliveryId: delivery.id },
    );
    const customerNotification = await createNotification(
      tx, order.customerId, "RIDER_ASSIGNED", "Rider assigned",
      "A rider has been assigned to your order", { orderId, deliveryId: delivery.id },
    );
    return { delivery, order, riderNotification, customerNotification };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  publishNotification(result.riderNotification);
  publishNotification(result.customerNotification);
  emitToOrder(orderId, "delivery:assigned", result.delivery);
  emitToAdmins("admin:dashboard_updated", { orderId });
  return result.delivery;
}

export async function unassignRider(orderId: string, actorId: string) {
  const result = await prisma.$transaction(async (tx) => {
    const delivery = await tx.delivery.findUnique({ where: { orderId }, include: { order: true, riderProfile: true } });
    if (!delivery) throw new AppError(404, "DELIVERY_NOT_FOUND", "Delivery not found");
    if (delivery.status !== "ASSIGNED") throw new AppError(409, "DELIVERY_ALREADY_ACCEPTED", "Only an unaccepted delivery can be unassigned");
    await tx.delivery.update({ where: { id: delivery.id }, data: { status: "CANCELLED" } });
    await tx.riderProfile.update({
      where: { id: delivery.riderProfileId },
      data: { isAvailable: delivery.riderProfile.isOnline },
    });
    await tx.order.update({
      where: { id: delivery.orderId },
      data: { status: "READY_FOR_PICKUP", riderProfileId: null },
    });
    await tx.orderStatusHistory.create({
      data: { orderId, previousStatus: "ASSIGNED", newStatus: "READY_FOR_PICKUP", changedBy: actorId, note: "Rider unassigned by admin" },
    });
    const notification = await createNotification(
      tx, delivery.riderProfile.userId, "DELIVERY_ASSIGNMENT", "Delivery unassigned",
      `Order ${delivery.order.orderNumber} was unassigned`, { orderId },
    );
    return { order: delivery.order, notification, delivery };
  });
  publishNotification(result.notification);
  emitToOrder(orderId, "order:status_changed", { orderId, status: "READY_FOR_PICKUP" });
  return { success: true };
}

async function ownedDelivery(deliveryId: string, userId: string) {
  const profile = await profileForUser(userId);
  const delivery = await prisma.delivery.findFirst({
    where: { id: deliveryId, riderProfileId: profile.id },
    include: { order: { include: { items: true } } },
  });
  if (!delivery) throw new AppError(404, "DELIVERY_NOT_FOUND", "Delivery not found");
  return { profile, delivery };
}

export async function acceptDelivery(deliveryId: string, userId: string) {
  const { profile, delivery } = await ownedDelivery(deliveryId, userId);
  if (delivery.status !== "ASSIGNED") throw new AppError(409, "INVALID_DELIVERY_TRANSITION", "Delivery is not awaiting acceptance");
  const acceptedAt = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.delivery.updateMany({
      where: { id: deliveryId, riderProfileId: profile.id, status: "ASSIGNED" },
      data: { status: "ACCEPTED", acceptedAt },
    });
    if (updated.count !== 1) throw new AppError(409, "DELIVERY_CONFLICT", "Delivery has already changed");
    const notification = await createNotification(
      tx, delivery.order.customerId, "RIDER_ACCEPTED", "Rider accepted delivery",
      "Your rider is preparing to pick up the order", { orderId: delivery.orderId },
    );
    return { notification };
  });
  publishNotification(result.notification);
  emitToOrder(delivery.orderId, "delivery:accepted", { deliveryId });
  return { ...delivery, status: "ACCEPTED", acceptedAt };
}

export async function rejectDelivery(deliveryId: string, userId: string, reason: string) {
  const { profile, delivery } = await ownedDelivery(deliveryId, userId);
  if (delivery.status !== "ASSIGNED") throw new AppError(409, "INVALID_DELIVERY_TRANSITION", "Only unaccepted deliveries can be rejected");
  await prisma.$transaction(async (tx) => {
    const changed = await tx.delivery.updateMany({
      where: { id: delivery.id, status: "ASSIGNED" },
      data: { status: "REJECTED" },
    });
    if (changed.count !== 1) throw new AppError(409, "DELIVERY_CONFLICT", "Delivery has already changed");
    await tx.riderProfile.update({ where: { id: profile.id }, data: { isAvailable: profile.isOnline } });
    await tx.order.update({ where: { id: delivery.orderId }, data: { status: "READY_FOR_PICKUP", riderProfileId: null } });
    await tx.orderStatusHistory.create({
      data: { orderId: delivery.orderId, previousStatus: "ASSIGNED", newStatus: "READY_FOR_PICKUP", changedBy: userId, note: `Rider rejected: ${reason}` },
    });
  });
  emitToAdmins("delivery:rejected", { deliveryId, orderId: delivery.orderId, reason });
  emitToOrder(delivery.orderId, "delivery:rejected", { deliveryId });
  return { success: true };
}

const deliveryTransitions: Partial<Record<DeliveryStatus, DeliveryStatus>> = {
  ACCEPTED: "ARRIVED_PICKUP",
  ARRIVED_PICKUP: "PICKED_UP",
  PICKED_UP: "IN_TRANSIT",
  IN_TRANSIT: "ARRIVED_DROPOFF",
};

async function advanceDelivery(deliveryId: string, userId: string, expected: DeliveryStatus) {
  const { profile, delivery } = await ownedDelivery(deliveryId, userId);
  const next = deliveryTransitions[expected];
  if (!next || delivery.status !== expected) {
    throw new AppError(409, "INVALID_DELIVERY_TRANSITION", `Delivery cannot move from ${delivery.status}`);
  }
  const changedAt = new Date();
  const orderTransition = next === "PICKED_UP"
    ? { previous: "ASSIGNED" as const, status: "PICKED_UP" as const, note: "Order picked up" }
    : next === "IN_TRANSIT"
      ? { previous: "PICKED_UP" as const, status: "IN_TRANSIT" as const, note: "Delivery started" }
      : null;
  const eventInfo = next === "PICKED_UP"
    ? { type: "ORDER_PICKED_UP" as const, title: "Order picked up", message: "Your order has been picked up" }
    : next === "IN_TRANSIT"
      ? { type: "ORDER_IN_TRANSIT" as const, title: "Order is on the way", message: "Your order is on the way" }
      : { type: "ORDER_PREPARING" as const, title: "Delivery update", message: "Your delivery status was updated" };
  const result = await prisma.$transaction(async (tx) => {
    const deliveryUpdated = await tx.delivery.updateMany({
      where: { id: delivery.id, riderProfileId: profile.id, status: expected },
      data: { status: next, ...(next === "PICKED_UP" ? { pickedUpAt: changedAt } : {}) },
    });
    if (deliveryUpdated.count !== 1) throw new AppError(409, "DELIVERY_CONFLICT", "Delivery has already changed");
    if (orderTransition) {
      const orderUpdated = await tx.order.updateMany({
        where: { id: delivery.orderId, status: orderTransition.previous },
        data: { status: orderTransition.status },
      });
      if (orderUpdated.count !== 1) throw new AppError(409, "ORDER_CONFLICT", "Order status changed during delivery");
      await tx.orderStatusHistory.create({
        data: {
          orderId: delivery.orderId, previousStatus: orderTransition.previous,
          newStatus: orderTransition.status, changedBy: userId, note: orderTransition.note,
        },
      });
    }
    const notification = await createNotification(
      tx, delivery.order.customerId, eventInfo.type, eventInfo.title, eventInfo.message,
      { orderId: delivery.orderId, deliveryId },
    );
    return { notification };
  });
  publishNotification(result.notification);
  const event = next === "ARRIVED_PICKUP" ? "delivery:arrived_pickup"
    : next === "PICKED_UP" ? "delivery:pickup_confirmed"
    : next === "IN_TRANSIT" ? "delivery:started"
    : "delivery:arrived_dropoff";
  emitToOrder(delivery.orderId, event, { deliveryId });
  return { deliveryId, status: next };
}

export async function markArrivedPickup(deliveryId: string, userId: string) {
  return advanceDelivery(deliveryId, userId, "ACCEPTED");
}
export async function confirmPickup(deliveryId: string, userId: string) {
  return advanceDelivery(deliveryId, userId, "ARRIVED_PICKUP");
}
export async function startDelivery(deliveryId: string, userId: string) {
  return advanceDelivery(deliveryId, userId, "PICKED_UP");
}
export async function markArrivedDropoff(deliveryId: string, userId: string) {
  return advanceDelivery(deliveryId, userId, "IN_TRANSIT");
}

export async function completeDelivery(deliveryId: string, userId: string) {
  const { profile, delivery } = await ownedDelivery(deliveryId, userId);
  if (delivery.status !== "ARRIVED_DROPOFF") throw new AppError(409, "INVALID_DELIVERY_TRANSITION", "Rider must arrive at drop-off before completing delivery");
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const changed = await tx.delivery.updateMany({
      where: { id: delivery.id, riderProfileId: profile.id, status: "ARRIVED_DROPOFF" },
      data: { status: "DELIVERED", deliveredAt: now },
    });
    if (changed.count !== 1) throw new AppError(409, "DELIVERY_CONFLICT", "Delivery has already been completed");
    await tx.order.update({
      where: { id: delivery.orderId },
      data: { status: "DELIVERED", deliveredAt: now },
    });
    for (const item of delivery.order.items) {
      const changedInventory = await tx.$executeRaw(Prisma.sql`
        UPDATE "Inventory"
        SET "quantity" = "quantity" - ${item.quantity},
            "reservedQuantity" = "reservedQuantity" - ${item.quantity},
            "updatedAt" = NOW()
        WHERE "productId" = ${item.productId}::uuid
          AND "quantity" >= ${item.quantity}
          AND "reservedQuantity" >= ${item.quantity}
      `);
      if (changedInventory !== 1) throw new AppError(409, "INVENTORY_INTEGRITY_ERROR", "Reserved stock could not be fulfilled");
      await tx.inventoryTransaction.create({
        data: {
          productId: item.productId, type: "ORDER_FULFILLED", quantity: item.quantity,
          reason: "Order delivered", referenceId: delivery.orderId, performedBy: userId,
        },
      });
    }
    await tx.riderProfile.update({
      where: { id: profile.id },
      data: {
        totalDeliveries: { increment: 1 },
        totalEarningsPaise: { increment: delivery.order.deliveryFeePaise },
        isAvailable: profile.isOnline,
      },
    });
    if (delivery.order.paymentMethod === "COD") {
      await tx.payment.updateMany({
        where: { orderId: delivery.orderId, status: "PENDING" },
        data: { status: "SUCCESS", paidAt: now },
      });
      await tx.order.update({ where: { id: delivery.orderId }, data: { paymentStatus: "SUCCESS" } });
    }
    await tx.orderStatusHistory.create({
      data: { orderId: delivery.orderId, previousStatus: "IN_TRANSIT", newStatus: "DELIVERED", changedBy: userId, note: "Delivery completed" },
    });
    const order = await tx.order.findUniqueOrThrow({ where: { id: delivery.orderId } });
    const notification = await createNotification(
      tx, order.customerId, "ORDER_DELIVERED", "Order delivered",
      `Order ${order.orderNumber} has been delivered`, { orderId: order.id },
    );
    return { order, notification };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  publishNotification(result.notification);
  emitToOrder(result.order.id, "delivery:completed", { deliveryId, orderId: result.order.id, status: "DELIVERED" });
  emitToAdmins("admin:dashboard_updated", { orderId: result.order.id });
  return { deliveryId, orderId: result.order.id, status: "DELIVERED" };
}

export async function updateLocation(userId: string, input: {
  latitude: number; longitude: number; heading?: number; speed?: number; accuracy?: number;
}) {
  const profile = await profileForUser(userId);
  if (!profile.isOnline) throw new AppError(409, "RIDER_OFFLINE", "Go online before sending location updates");
  if (profile.lastLocationAt && Date.now() - profile.lastLocationAt.getTime() < 3000) {
    throw new AppError(429, "LOCATION_UPDATE_TOO_FREQUENT", "Location updates must be at least three seconds apart");
  }
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const updatedCount = await tx.riderProfile.updateMany({
      where: { id: profile.id, isOnline: true, lastLocationAt: profile.lastLocationAt },
      data: { currentLatitude: input.latitude, currentLongitude: input.longitude, lastLocationAt: now },
    });
    if (updatedCount.count !== 1) {
      throw new AppError(429, "LOCATION_UPDATE_TOO_FREQUENT", "Location update was received concurrently; retry shortly");
    }
    await tx.riderLocation.create({
      data: {
        riderProfileId: profile.id, latitude: input.latitude, longitude: input.longitude,
        ...(input.heading !== undefined ? { heading: input.heading } : {}),
        ...(input.speed !== undefined ? { speed: input.speed } : {}),
        ...(input.accuracy !== undefined ? { accuracy: input.accuracy } : {}),
      },
    });
    return { currentLatitude: input.latitude, currentLongitude: input.longitude };
  });
  if (Date.now() - lastLocationPruneAt > 6 * 60 * 60 * 1000) {
    lastLocationPruneAt = Date.now();
    void prisma.riderLocation.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } } })
      .catch((error: unknown) => {
        lastLocationPruneAt = 0;
        logger.error({ err: error }, "Failed to prune old rider locations");
      });
  }
  const active = await prisma.delivery.findFirst({
    where: { riderProfileId: profile.id, status: { in: activeDeliveryStatuses } },
    select: { orderId: true },
  });
  const update = { riderId: profile.id, latitude: result.currentLatitude, longitude: result.currentLongitude, updatedAt: now };
  emitToAdmins("rider:location_updated", update);
  if (active) emitToOrder(active.orderId, "rider:location_updated", update);
  return update;
}

export async function tracking(orderId: string, userId: string, role: "CUSTOMER" | "RIDER" | "ADMIN") {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      address: true,
      statusHistory: { orderBy: { createdAt: "asc" } },
      delivery: {
        include: {
          riderProfile: {
            include: { user: { select: { id: true, name: true, phone: true } } },
          },
        },
      },
    },
  });
  if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
  if (
    role !== "ADMIN" &&
    order.customerId !== userId &&
    order.delivery?.riderProfile.userId !== userId
  ) {
    throw new AppError(403, "FORBIDDEN", "You cannot access tracking for this order");
  }
  const rider = order.delivery?.riderProfile;
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    timeline: order.statusHistory,
    rider: rider ? {
      id: rider.id, name: rider.user.name, phone: rider.user.phone, rating: rider.rating,
      location: rider.currentLatitude !== null && rider.currentLongitude !== null
        ? { latitude: rider.currentLatitude, longitude: rider.currentLongitude, updatedAt: rider.lastLocationAt }
        : null,
    } : null,
    pickupLocation: order.delivery && order.delivery.pickupLatitude !== null && order.delivery.pickupLongitude !== null
      ? { latitude: order.delivery.pickupLatitude, longitude: order.delivery.pickupLongitude }
      : null,
    dropLocation: { latitude: order.address.latitude, longitude: order.address.longitude, address: order.address.fullAddress },
    estimatedDeliveryAt: order.estimatedDeliveryAt,
  };
}
