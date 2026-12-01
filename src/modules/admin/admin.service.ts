import { Prisma, type OrderStatus } from "@prisma/client";
import { prisma } from "../../config/database";
import { AppError } from "../../common/errors/AppError";
import { emitToUser } from "../../sockets/socketServer";
import { cancelOrder, transitionOrder } from "../orders/order.service";
import { parseDateRange } from "../../common/utils/date";

type PageOptions = { page: number; limit: number };

export async function dashboard() {
  const activeStatuses: OrderStatus[] = ["CONFIRMED", "PREPARING", "READY_FOR_PICKUP", "ASSIGNED", "PICKED_UP", "IN_TRANSIT"];
  const [totalOrders, activeOrders, completedOrders, cancelledOrders, customerCount, riderCounts, revenue, lowStock, recentOrders, popularProducts, recentActivity] = await Promise.all([
    prisma.order.count(),
    prisma.order.count({ where: { status: { in: activeStatuses } } }),
    prisma.order.count({ where: { status: "DELIVERED" } }),
    prisma.order.count({ where: { status: "CANCELLED" } }),
    prisma.user.count({ where: { role: "CUSTOMER", isActive: true } }),
    prisma.riderProfile.groupBy({ by: ["isOnline", "isAvailable"], _count: { _all: true } }),
    prisma.order.aggregate({
      where: { paymentStatus: "SUCCESS" },
      _sum: { totalPaise: true },
      _avg: { totalPaise: true },
    }),
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count
      FROM "Inventory"
      WHERE "quantity" - "reservedQuantity" <= "lowStockThreshold"
    `,
    prisma.order.findMany({
      include: { customer: { select: { id: true, name: true } }, items: true },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
    prisma.product.findMany({
      where: { isDeleted: false },
      include: { _count: { select: { orderItems: true } }, inventory: true },
      orderBy: { orderItems: { _count: "desc" } },
      take: 5,
    }),
    prisma.orderStatusHistory.findMany({
      include: { order: { select: { id: true, orderNumber: true } }, actor: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);
  return {
    totalRevenuePaise: revenue._sum.totalPaise ?? 0,
    totalOrders,
    activeOrders,
    completedOrders,
    cancelledOrders,
    activeRiders: riderCounts.filter((item) => item.isOnline).reduce((sum, item) => sum + item._count._all, 0),
    availableRiders: riderCounts.filter((item) => item.isOnline && item.isAvailable).reduce((sum, item) => sum + item._count._all, 0),
    customers: customerCount,
    averageOrderValuePaise: Math.round(revenue._avg.totalPaise ?? 0),
    popularProducts: popularProducts.map(({ _count, inventory, ...product }) => ({
      ...product, orderCount: _count.orderItems,
      availableStock: inventory ? inventory.quantity - inventory.reservedQuantity : 0,
    })),
    lowStockCount: Number(lowStock[0]?.count ?? 0n),
    recentOrders,
    recentActivity,
  };
}

export async function revenueAnalytics(input: { period: string; from?: string; to?: string; groupBy: "day" | "week" | "month" }) {
  const { start, end } = parseDateRange(input as { period?: "7d" | "30d" | "90d" | "1y"; from?: string; to?: string });
  const trunc = input.groupBy === "week" ? "week" : input.groupBy === "month" ? "month" : "day";
  const rows = await prisma.$queryRaw<Array<{ period: Date; revenuePaise: bigint; orderCount: bigint }>>(Prisma.sql`
    SELECT date_trunc(${trunc}, "createdAt") AS period,
           SUM("totalPaise")::bigint AS "revenuePaise",
           COUNT(*)::bigint AS "orderCount"
    FROM "Order"
    WHERE "paymentStatus" = 'SUCCESS'
      AND "createdAt" >= ${start}
      AND "createdAt" <= ${end}
    GROUP BY period
    ORDER BY period ASC
  `);
  return rows.map((row) => ({
    period: row.period,
    revenuePaise: Number(row.revenuePaise),
    orderCount: Number(row.orderCount),
  }));
}

export async function orderAnalytics(input: { period: string; from?: string; to?: string }) {
  const { start, end } = parseDateRange(input as { period?: "7d" | "30d" | "90d" | "1y"; from?: string; to?: string });
  const grouped = await prisma.order.groupBy({
    by: ["status"],
    where: { createdAt: { gte: start, lte: end } },
    _count: { _all: true },
    _sum: { totalPaise: true },
  });
  return grouped.map((row) => ({
    status: row.status,
    count: row._count._all,
    totalPaise: row._sum.totalPaise ?? 0,
  }));
}

export async function productAnalytics() {
  const [bestSellers, categories] = await Promise.all([
    prisma.orderItem.groupBy({
      by: ["productId"],
      _sum: { quantity: true, totalPaise: true },
      orderBy: { _sum: { quantity: "desc" } },
      take: 10,
    }),
    prisma.$queryRaw<Array<{ categoryId: string; categoryName: string; unitsSold: bigint; revenuePaise: bigint }>>`
      SELECT c."id" AS "categoryId", c."name" AS "categoryName",
             COALESCE(SUM(oi."quantity"), 0)::bigint AS "unitsSold",
             COALESCE(SUM(oi."totalPaise"), 0)::bigint AS "revenuePaise"
      FROM "Category" c
      LEFT JOIN "Product" p ON p."categoryId" = c."id"
      LEFT JOIN "OrderItem" oi ON oi."productId" = p."id"
      GROUP BY c."id", c."name"
      ORDER BY "revenuePaise" DESC
    `,
  ]);
  const products = await prisma.product.findMany({
    where: { id: { in: bestSellers.map((item) => item.productId) } },
    select: { id: true, name: true, imageUrl: true, category: { select: { name: true } } },
  });
  const productById = new Map(products.map((product) => [product.id, product]));
  return {
    bestSellers: bestSellers.map((item) => ({
      ...productById.get(item.productId),
      unitsSold: item._sum.quantity ?? 0,
      revenuePaise: item._sum.totalPaise ?? 0,
    })),
    salesByCategory: categories.map((item) => ({
      ...item, unitsSold: Number(item.unitsSold), revenuePaise: Number(item.revenuePaise),
    })),
  };
}

export async function listAdminOrders(options: PageOptions & {
  status?: OrderStatus; search?: string; from?: string; to?: string;
  riderId?: string; customerId?: string;
  paymentStatus?: "PENDING" | "PROCESSING" | "SUCCESS" | "FAILED" | "REFUNDED" | "PARTIALLY_REFUNDED";
}) {
  if (options.from && options.to && new Date(options.from) > new Date(options.to)) {
    throw new AppError(400, "INVALID_DATE_RANGE", "The from date must be earlier than the to date");
  }
  const where: Prisma.OrderWhereInput = {
    ...(options.status ? { status: options.status } : {}),
    ...(options.riderId ? { riderProfileId: options.riderId } : {}),
    ...(options.customerId ? { customerId: options.customerId } : {}),
    ...(options.paymentStatus ? { paymentStatus: options.paymentStatus } : {}),
    ...(options.from || options.to ? { createdAt: { ...(options.from ? { gte: new Date(options.from) } : {}), ...(options.to ? { lte: new Date(options.to) } : {}) } } : {}),
    ...(options.search ? {
      OR: [
        { orderNumber: { contains: options.search, mode: "insensitive" } },
        { customer: { name: { contains: options.search, mode: "insensitive" } } },
        { customer: { email: { contains: options.search, mode: "insensitive" } } },
      ],
    } : {}),
  };
  const [data, total] = await prisma.$transaction([
    prisma.order.findMany({
      where, include: { customer: { select: { id: true, name: true, phone: true, email: true } }, items: true, delivery: true },
      orderBy: { createdAt: "desc" }, skip: (options.page - 1) * options.limit, take: options.limit,
    }),
    prisma.order.count({ where }),
  ]);
  return { data, total };
}

export async function listCustomers(options: PageOptions & { search?: string }) {
  const where: Prisma.UserWhereInput = {
    role: "CUSTOMER",
    ...(options.search ? { OR: [
      { name: { contains: options.search, mode: "insensitive" } },
      { email: { contains: options.search, mode: "insensitive" } },
      { phone: { contains: options.search, mode: "insensitive" } },
    ] } : {}),
  };
  const [data, total] = await prisma.$transaction([
    prisma.user.findMany({
      where, select: { id: true, name: true, email: true, phone: true, isActive: true, createdAt: true, _count: { select: { orders: true } } },
      orderBy: { createdAt: "desc" }, skip: (options.page - 1) * options.limit, take: options.limit,
    }),
    prisma.user.count({ where }),
  ]);
  return { data, total };
}

export async function getCustomer(customerId: string) {
  const customer = await prisma.user.findFirst({
    where: { id: customerId, role: "CUSTOMER" },
    select: {
      id: true, name: true, email: true, phone: true, isActive: true, createdAt: true,
      addresses: { where: { isDeleted: false }, orderBy: { isDefault: "desc" } },
      orders: { include: { items: true }, orderBy: { createdAt: "desc" }, take: 20 },
    },
  });
  if (!customer) throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found");
  return customer;
}

export async function listRiders(options: PageOptions & { search?: string; filter?: "online" | "offline" | "busy" | "available" }) {
  const where: Prisma.RiderProfileWhereInput = {
    ...(options.filter === "online" ? { isOnline: true } : {}),
    ...(options.filter === "offline" ? { isOnline: false } : {}),
    ...(options.filter === "available" ? { isOnline: true, isAvailable: true } : {}),
    ...(options.filter === "busy" ? { isOnline: true, isAvailable: false } : {}),
    ...(options.search ? { user: { OR: [
      { name: { contains: options.search, mode: "insensitive" } },
      { email: { contains: options.search, mode: "insensitive" } },
    ] } } : {}),
  };
  const [data, total] = await prisma.$transaction([
    prisma.riderProfile.findMany({
      where, include: { user: { select: { id: true, name: true, email: true, phone: true, isActive: true } }, _count: { select: { deliveries: true } } },
      orderBy: { createdAt: "desc" }, skip: (options.page - 1) * options.limit, take: options.limit,
    }),
    prisma.riderProfile.count({ where }),
  ]);
  return { data, total };
}

export async function getRider(riderId: string) {
  const profile = await prisma.riderProfile.findFirst({
    where: { OR: [{ id: riderId }, { userId: riderId }] },
    include: {
      user: { select: { id: true, name: true, email: true, phone: true, isActive: true, createdAt: true } },
      deliveries: { include: { order: { select: { id: true, orderNumber: true, status: true, totalPaise: true } } }, orderBy: { createdAt: "desc" }, take: 20 },
    },
  });
  if (!profile) throw new AppError(404, "RIDER_NOT_FOUND", "Rider not found");
  return profile;
}

export async function setRiderAccountStatus(userId: string, isActive: boolean) {
  const profile = await prisma.riderProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!profile) throw new AppError(404, "RIDER_NOT_FOUND", "Rider not found");
  if (!isActive) {
    const activeCount = await prisma.delivery.count({ where: { riderProfileId: profile.id, status: { in: ["ASSIGNED", "ACCEPTED", "ARRIVED_PICKUP", "PICKED_UP", "IN_TRANSIT", "ARRIVED_DROPOFF"] } } });
    if (activeCount > 0) throw new AppError(409, "ACTIVE_DELIVERY", "Cannot deactivate a rider with an active delivery");
  }
  const user = await prisma.user.update({ where: { id: userId }, data: { isActive }, select: { id: true, isActive: true } });
  if (!isActive) await prisma.riderProfile.update({ where: { id: profile.id }, data: { isOnline: false, isAvailable: false } });
  emitToUser(user.id, "account:status_changed", { isActive });
  return user;
}

export async function setRiderAvailability(userId: string, isOnline: boolean) {
  const profile = await prisma.riderProfile.findUnique({ where: { userId } });
  if (!profile) throw new AppError(404, "RIDER_NOT_FOUND", "Rider not found");
  if (!isOnline) {
    const activeCount = await prisma.delivery.count({ where: { riderProfileId: profile.id, status: { in: ["ASSIGNED", "ACCEPTED", "ARRIVED_PICKUP", "PICKED_UP", "IN_TRANSIT", "ARRIVED_DROPOFF"] } } });
    if (activeCount > 0) throw new AppError(409, "ACTIVE_DELIVERY", "Cannot set rider offline during an active delivery");
  }
  return prisma.riderProfile.update({
    where: { id: profile.id },
    data: { isOnline, isAvailable: isOnline },
  });
}

export async function activity(options: PageOptions) {
  const [data, total] = await prisma.$transaction([
    prisma.orderStatusHistory.findMany({
      include: { order: { select: { id: true, orderNumber: true } }, actor: { select: { id: true, name: true, role: true } } },
      orderBy: { createdAt: "desc" }, skip: (options.page - 1) * options.limit, take: options.limit,
    }),
    prisma.orderStatusHistory.count(),
  ]);
  return { data, total };
}

export async function updateOrderStatus(orderId: string, next: OrderStatus, actorId: string, note?: string) {
  if (next === "CANCELLED") return cancelOrder(orderId, actorId, "ADMIN", note ?? "Cancelled by admin");
  return transitionOrder(orderId, next, actorId, "ADMIN", note);
}

export async function inventoryList(kind: "all" | "low" | "out", page: number, limit: number) {
  if (kind === "low" || kind === "out") {
    const stockFilter = kind === "out"
      ? Prisma.sql`"quantity" - "reservedQuantity" <= 0`
      : Prisma.sql`"quantity" - "reservedQuantity" <= "lowStockThreshold"`;
    const [matching, count] = await Promise.all([
      prisma.$queryRaw<Array<{ productId: string }>>(Prisma.sql`
        SELECT "productId"
        FROM "Inventory"
        WHERE ${stockFilter}
        ORDER BY "updatedAt" ASC
        LIMIT ${limit} OFFSET ${(page - 1) * limit}
      `),
      prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
        SELECT COUNT(*)::bigint AS total
        FROM "Inventory"
        WHERE ${stockFilter}
      `),
    ]);
    const data = matching.length
      ? await prisma.inventory.findMany({
        where: { productId: { in: matching.map((row) => row.productId) } },
        include: { product: { select: { id: true, name: true, slug: true, isAvailable: true, category: { select: { name: true } } } } },
      })
      : [];
    return {
      data: data.map(({ quantity, reservedQuantity, ...item }) => ({
        ...item, quantity, reservedQuantity, availableQuantity: Math.max(0, quantity - reservedQuantity),
      })),
      total: Number(count[0]?.total ?? 0n),
    };
  }

  const [data, total] = await prisma.$transaction([
    prisma.inventory.findMany({
      include: { product: { select: { id: true, name: true, slug: true, isAvailable: true, category: { select: { name: true } } } } },
      orderBy: { updatedAt: "asc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.inventory.count(),
  ]);
  return {
    data: data.map(({ quantity, reservedQuantity, ...item }) => ({
      ...item, quantity, reservedQuantity, availableQuantity: Math.max(0, quantity - reservedQuantity),
    })),
    total,
  };
}

export async function adjustInventory(productId: string, delta: number, reason: string, actorId: string) {
  return prisma.$transaction(async (tx) => {
    const changed = await tx.$executeRaw(Prisma.sql`
      UPDATE "Inventory"
      SET "quantity" = "quantity" + ${delta}, "updatedAt" = NOW()
      WHERE "productId" = ${productId}::uuid
        AND "quantity" + ${delta} >= "reservedQuantity"
        AND "quantity" + ${delta} >= 0
    `);
    if (changed !== 1) {
      const exists = await tx.inventory.findUnique({ where: { productId }, select: { id: true } });
      if (!exists) throw new AppError(404, "INVENTORY_NOT_FOUND", "Inventory record not found");
      throw new AppError(409, "INVALID_STOCK_ADJUSTMENT", "Adjustment would reduce physical stock below reserved stock");
    }
    await tx.inventoryTransaction.create({
      data: {
        productId, type: delta > 0 ? "STOCK_ADDED" : "STOCK_REMOVED",
        quantity: Math.abs(delta), reason, performedBy: actorId,
      },
    });
    return tx.inventory.findUniqueOrThrow({ where: { productId } });
  });
}

export async function inventoryHistory(productId: string, page: number, limit: number) {
  const [data, total] = await prisma.$transaction([
    prisma.inventoryTransaction.findMany({
      where: { productId }, include: { actor: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit,
    }),
    prisma.inventoryTransaction.count({ where: { productId } }),
  ]);
  return { data, total };
}
