import { z } from "zod";

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const productQuerySchema = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().optional(),
  minPrice: z.coerce.number().int().min(0).optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  featured: z.enum(["true", "false"]).optional(),
  available: z.enum(["true", "false"]).optional(),
  discount: z.enum(["true", "false"]).optional(),
  sort: z.enum(["price_asc", "price_desc", "newest", "popular", "rating"]).default("newest"),
}).refine((value) => value.minPrice === undefined || value.maxPrice === undefined || value.minPrice <= value.maxPrice, {
  message: "minPrice must not be greater than maxPrice",
  path: ["maxPrice"],
});

const productFieldsSchema = z.object({
  name: z.string().trim().min(2).max(150),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  description: z.string().trim().min(1).max(5000),
  categoryId: z.uuid(),
  imageUrl: z.url().optional(),
  pricePaise: z.number().int().positive(),
  originalPricePaise: z.number().int().positive().optional(),
  unit: z.string().trim().min(1).max(50),
  isAvailable: z.boolean().default(true),
  isFeatured: z.boolean().default(false),
});

export const createProductSchema = productFieldsSchema.extend({
  initialStock: z.number().int().min(0).default(0),
}).refine((value) => value.originalPricePaise === undefined || value.originalPricePaise > value.pricePaise, {
  message: "originalPricePaise must be greater than pricePaise",
  path: ["originalPricePaise"],
});

export const updateProductSchema = productFieldsSchema.partial()
  .refine((value) => value.pricePaise === undefined || value.originalPricePaise === undefined || value.originalPricePaise > value.pricePaise, {
    message: "originalPricePaise must be greater than pricePaise",
    path: ["originalPricePaise"],
  });
export const availabilitySchema = z.object({ isAvailable: z.boolean() });
export const priceSchema = z.object({
  pricePaise: z.number().int().positive(),
  originalPricePaise: z.number().int().positive().optional(),
}).refine((value) => value.originalPricePaise === undefined || value.originalPricePaise > value.pricePaise, {
  message: "originalPricePaise must be greater than pricePaise",
  path: ["originalPricePaise"],
});
