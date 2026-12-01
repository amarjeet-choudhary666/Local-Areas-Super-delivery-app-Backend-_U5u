import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    address: { findFirst: vi.fn() },
    cart: { findUnique: vi.fn() },
    product: { findMany: vi.fn() },
    order: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
  tx: {
    order: { create: vi.fn() },
    $executeRaw: vi.fn(),
    inventoryTransaction: { createMany: vi.fn() },
    cartItem: { deleteMany: vi.fn() },
    notification: { create: vi.fn() },
  },
}));

vi.mock("../../src/config/database", () => ({ prisma: mocks.prisma }));
vi.mock("../../src/sockets/socketServer", () => ({
  emitToAdmins: vi.fn(),
  emitToOrder: vi.fn(),
  emitToUser: vi.fn(),
}));

import { createOrder } from "../../src/modules/orders/order.service";

const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const addressId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const order = { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", orderNumber: "SD-TEST" };
const products = [
  {
    id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    name: "Apples",
    pricePaise: 19_900,
    imageUrl: null,
    unit: "kg",
    inventory: { quantity: 10, reservedQuantity: 0 },
  },
  {
    id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    name: "Bananas",
    pricePaise: 9_900,
    imageUrl: null,
    unit: "kg",
    inventory: { quantity: 10, reservedQuantity: 0 },
  },
];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.prisma.address.findFirst.mockResolvedValue({ id: addressId, city: "Pune", postalCode: "411001" });
  mocks.prisma.cart.findUnique.mockResolvedValue({
    id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    items: products.map(({ id }) => ({ productId: id, quantity: 1 })),
  });
  mocks.prisma.product.findMany.mockResolvedValue(products);
  mocks.prisma.order.findUnique.mockResolvedValue(null);
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) => callback(mocks.tx),
  );
  mocks.tx.order.create.mockResolvedValue(order);
  mocks.tx.$executeRaw.mockResolvedValue(products.length);
  mocks.tx.inventoryTransaction.createMany.mockResolvedValue({ count: products.length });
  mocks.tx.cartItem.deleteMany.mockResolvedValue({ count: products.length });
  mocks.tx.notification.create.mockResolvedValue({ id: "notification-id" });
});

describe("createOrder inventory reservation", () => {
  it("reserves all cart items in one conditional update and records them together", async () => {
    await expect(createOrder(userId, { addressId, paymentMethod: "COD" }, "checkout-key-123")).resolves.toBe(order);

    expect(mocks.tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(mocks.tx.inventoryTransaction.createMany).toHaveBeenCalledWith({
      data: products.map(({ id }) => ({
        productId: id,
        type: "ORDER_RESERVED",
        quantity: 1,
        reason: "Order reservation",
        referenceId: order.id,
        performedBy: userId,
      })),
    });
  });

  it("rejects the checkout if the conditional update cannot reserve every item", async () => {
    mocks.tx.$executeRaw.mockResolvedValue(products.length - 1);

    await expect(
      createOrder(userId, { addressId, paymentMethod: "COD" }, "checkout-key-123"),
    ).rejects.toMatchObject({ statusCode: 409, code: "INSUFFICIENT_STOCK" });
    expect(mocks.tx.inventoryTransaction.createMany).not.toHaveBeenCalled();
    expect(mocks.tx.notification.create).not.toHaveBeenCalled();
  });
});
