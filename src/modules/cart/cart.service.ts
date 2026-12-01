import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database";
import { AppError } from "../../common/errors/AppError";

const cartInclude = {
  items: {
    include: {
      product: {
        include: {
          inventory: { select: { quantity: true, reservedQuantity: true } },
          category: { select: { name: true, slug: true } },
        },
      },
    },
    orderBy: { createdAt: "asc" as const },
  },
};

async function getOrCreateCart(userId: string) {
  return prisma.cart.upsert({ where: { userId }, create: { userId }, update: {}, include: cartInclude });
}

function cartView(cart: Awaited<ReturnType<typeof getOrCreateCart>>) {
  const items = cart.items.map((item) => {
    const inventory = item.product.inventory;
    const availableStock = inventory ? Math.max(0, inventory.quantity - inventory.reservedQuantity) : 0;
    return {
      id: item.id,
      productId: item.productId,
      quantity: item.quantity,
      product: {
        id: item.product.id,
        name: item.product.name,
        slug: item.product.slug,
        imageUrl: item.product.imageUrl,
        unit: item.product.unit,
        pricePaise: item.product.pricePaise,
        originalPricePaise: item.product.originalPricePaise,
        isAvailable: item.product.isAvailable && !item.product.isDeleted,
        availableStock,
        category: item.product.category,
      },
      lineTotalPaise: item.product.pricePaise * item.quantity,
    };
  });
  return {
    id: cart.id,
    items,
    subtotalPaise: items.reduce((total, item) => total + item.lineTotalPaise, 0),
    itemCount: items.reduce((total, item) => total + item.quantity, 0),
    updatedAt: cart.updatedAt,
  };
}

export async function getCart(userId: string) {
  return cartView(await getOrCreateCart(userId));
}

async function checkProductStock(productId: string, quantity: number) {
  const product = await prisma.product.findFirst({
    where: { id: productId, isDeleted: false, isAvailable: true },
    include: { inventory: true },
  });
  if (!product) throw new AppError(404, "PRODUCT_UNAVAILABLE", "Product is unavailable");
  const available = product.inventory ? product.inventory.quantity - product.inventory.reservedQuantity : 0;
  if (quantity > available) {
    throw new AppError(409, "INSUFFICIENT_STOCK", "Requested quantity exceeds available stock", [{ productId, available }]);
  }
}

export async function addItem(userId: string, productId: string, quantity: number) {
  const cart = await prisma.cart.upsert({
    where: { userId },
    create: { userId },
    update: {},
    select: { id: true },
  });
  await prisma.$transaction(async (tx) => {
    const product = await tx.product.findFirst({
      where: { id: productId, isDeleted: false, isAvailable: true },
      include: { inventory: true },
    });
    if (!product) throw new AppError(404, "PRODUCT_UNAVAILABLE", "Product is unavailable");
    const currentItem = await tx.cartItem.findUnique({
      where: { cartId_productId: { cartId: cart.id, productId } },
      select: { quantity: true },
    });
    const requestedQuantity = quantity + (currentItem?.quantity ?? 0);
    const available = product.inventory ? product.inventory.quantity - product.inventory.reservedQuantity : 0;
    if (requestedQuantity > available) {
      throw new AppError(409, "INSUFFICIENT_STOCK", "Requested quantity exceeds available stock", [{ productId, available }]);
    }
    await tx.cartItem.upsert({
      where: { cartId_productId: { cartId: cart.id, productId } },
      create: { cartId: cart.id, productId, quantity },
      update: { quantity: requestedQuantity },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  return getCart(userId);
}

export async function updateItem(userId: string, itemId: string, quantity: number) {
  const item = await prisma.cartItem.findFirst({
    where: { id: itemId, cart: { userId } },
    select: { id: true, productId: true },
  });
  if (!item) throw new AppError(404, "CART_ITEM_NOT_FOUND", "Cart item not found");
  await checkProductStock(item.productId, quantity);
  await prisma.cartItem.update({ where: { id: item.id }, data: { quantity } });
  return getCart(userId);
}

export async function removeItem(userId: string, itemId: string) {
  const item = await prisma.cartItem.findFirst({ where: { id: itemId, cart: { userId } }, select: { id: true } });
  if (!item) throw new AppError(404, "CART_ITEM_NOT_FOUND", "Cart item not found");
  await prisma.cartItem.delete({ where: { id: item.id } });
  return getCart(userId);
}

export async function clearCart(userId: string) {
  const cart = await prisma.cart.findUnique({ where: { userId }, select: { id: true } });
  if (cart) await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
}

export async function validateCart(userId: string) {
  const cart = await getOrCreateCart(userId);
  const issues = cart.items.flatMap((item) => {
    const available = item.product.inventory
      ? item.product.inventory.quantity - item.product.inventory.reservedQuantity
      : 0;
    const errors: string[] = [];
    if (item.product.isDeleted || !item.product.isAvailable) errors.push("PRODUCT_UNAVAILABLE");
    if (available < item.quantity) errors.push("INSUFFICIENT_STOCK");
    return errors.length ? [{ itemId: item.id, productId: item.productId, errors, availableStock: Math.max(0, available) }] : [];
  });
  return { valid: issues.length === 0, cart: cartView(cart), issues };
}
