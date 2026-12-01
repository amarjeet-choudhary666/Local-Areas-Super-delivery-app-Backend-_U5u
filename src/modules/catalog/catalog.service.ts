import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database";
import { AppError } from "../../common/errors/AppError";

export type ProductQuery = {
  page: number;
  limit: number;
  search?: string;
  category?: string;
  minPrice?: number;
  maxPrice?: number;
  featured?: "true" | "false";
  available?: "true" | "false";
  sort: "price_asc" | "price_desc" | "newest" | "popular" | "rating";
  discount?: "true" | "false";
};

const productInclude = {
  category: { select: { id: true, name: true, slug: true, imageUrl: true } },
  inventory: { select: { quantity: true, reservedQuantity: true } },
} satisfies Prisma.ProductInclude;

function customerProduct<T extends { inventory: { quantity: number; reservedQuantity: number } | null }>(product: T) {
  const { inventory, ...details } = product;
  return {
    ...details,
    availableStock: inventory ? Math.max(0, inventory.quantity - inventory.reservedQuantity) : 0,
    inStock: Boolean(inventory && inventory.quantity > inventory.reservedQuantity),
  };
}

export async function listProducts(query: ProductQuery) {
  const where: Prisma.ProductWhereInput = {
    isDeleted: false,
    ...(query.search
      ? { OR: [
        { name: { contains: query.search, mode: "insensitive" } },
        { description: { contains: query.search, mode: "insensitive" } },
        { category: { name: { contains: query.search, mode: "insensitive" } } },
      ] }
      : {}),
    ...(query.category ? { category: { slug: query.category } } : {}),
    ...(query.minPrice !== undefined || query.maxPrice !== undefined
      ? { pricePaise: { ...(query.minPrice !== undefined ? { gte: query.minPrice } : {}), ...(query.maxPrice !== undefined ? { lte: query.maxPrice } : {}) } }
      : {}),
    ...(query.featured ? { isFeatured: query.featured === "true" } : {}),
    ...(query.discount === "true" ? { originalPricePaise: { not: null } } : {}),
    ...(query.discount === "false" ? { originalPricePaise: null } : {}),
    ...(query.available === "true" ? { isAvailable: true, inventory: { is: { quantity: { gt: 0 } } } } : {}),
  };

  const orderBy: Prisma.ProductOrderByWithRelationInput =
    query.sort === "price_asc" ? { pricePaise: "asc" } :
    query.sort === "price_desc" ? { pricePaise: "desc" } :
    query.sort === "rating" ? { rating: "desc" } :
    query.sort === "popular" ? { orderItems: { _count: "desc" } } : { createdAt: "desc" };
  const productFilter: Prisma.ProductWhereInput = {
    ...where,
    isAvailable: query.available ? query.available === "true" : true,
  };
  const [rows, total] = await Promise.all([
    prisma.product.findMany({
      where: productFilter,
      include: productInclude,
      orderBy,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.product.count({ where: productFilter }),
  ]);
  return { rows: rows.map(customerProduct), total };
}

export async function getProduct(idOrSlug: string) {
  let product = await prisma.product.findFirst({
    where: { isDeleted: false, slug: idOrSlug },
    include: productInclude,
  });
  if (!product && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idOrSlug)) {
    product = await prisma.product.findFirst({
      where: { isDeleted: false, id: idOrSlug },
      include: productInclude,
    });
  }
  if (!product) throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
  const related = await prisma.product.findMany({
    where: { categoryId: product.categoryId, id: { not: product.id }, isDeleted: false, isAvailable: true },
    include: productInclude,
    take: 6,
    orderBy: { rating: "desc" },
  });
  return { ...customerProduct(product), related: related.map(customerProduct) };
}

export async function listCategories() {
  return prisma.category.findMany({
    where: { isActive: true },
    orderBy: { displayOrder: "asc" },
    include: { _count: { select: { products: { where: { isDeleted: false, isAvailable: true } } } } },
  }).then((categories) => categories.map(({ _count, ...category }) => ({
    ...category,
    itemCount: _count.products,
  })));
}

export async function getCategory(slug: string) {
  const category = await prisma.category.findFirst({ where: { slug, isActive: true } });
  if (!category) throw new AppError(404, "CATEGORY_NOT_FOUND", "Category not found");
  return category;
}

export async function createProduct(input: {
  name: string; slug: string; description: string; categoryId: string; imageUrl?: string;
  pricePaise: number; originalPricePaise?: number; unit: string; isAvailable: boolean;
  isFeatured: boolean; initialStock: number;
}, actorId: string) {
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.create({
      data: {
        name: input.name, slug: input.slug, description: input.description, categoryId: input.categoryId,
        ...(input.imageUrl ? { imageUrl: input.imageUrl } : {}),
        pricePaise: input.pricePaise,
        ...(input.originalPricePaise ? { originalPricePaise: input.originalPricePaise } : {}),
        unit: input.unit, isAvailable: input.isAvailable, isFeatured: input.isFeatured,
        inventory: { create: { quantity: input.initialStock } },
      },
    });
    if (input.initialStock > 0) {
      await tx.inventoryTransaction.create({
        data: { productId: product.id, type: "STOCK_ADDED", quantity: input.initialStock, reason: "Initial stock", performedBy: actorId },
      });
    }
    return product;
  });
}

export async function updateProduct(id: string, data: Prisma.ProductUpdateInput) {
  const existing = await prisma.product.findFirst({
    where: { id, isDeleted: false },
    select: { id: true, pricePaise: true, originalPricePaise: true },
  });
  if (!existing) throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found");
  const nextPrice = typeof data.pricePaise === "number" ? data.pricePaise : existing.pricePaise;
  const nextOriginalPrice = typeof data.originalPricePaise === "number"
    ? data.originalPricePaise
    : data.originalPricePaise === null ? null : existing.originalPricePaise;
  if (nextOriginalPrice !== null && nextOriginalPrice <= nextPrice) {
    throw new AppError(400, "INVALID_PRODUCT_PRICE", "Original price must be greater than current price");
  }
  return prisma.product.update({ where: { id }, data });
}

export async function changeAvailability(id: string, isAvailable: boolean) {
  return updateProduct(id, { isAvailable });
}

export async function changePrice(id: string, data: { pricePaise: number; originalPricePaise?: number }) {
  return updateProduct(id, data);
}

export async function deactivateProduct(id: string) {
  return updateProduct(id, { isAvailable: false, isDeleted: true });
}
