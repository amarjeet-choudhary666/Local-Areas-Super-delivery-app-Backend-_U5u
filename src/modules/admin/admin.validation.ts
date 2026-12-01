import { z } from "zod";
import { paginationSchema } from "../catalog/catalog.validation";

export const adminPaginationSchema = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(["PENDING", "CONFIRMED", "PREPARING", "READY_FOR_PICKUP", "ASSIGNED", "PICKED_UP", "IN_TRANSIT", "DELIVERED", "CANCELLED"]).optional(),
  riderId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  paymentStatus: z.enum(["PENDING", "PROCESSING", "SUCCESS", "FAILED", "REFUNDED", "PARTIALLY_REFUNDED"]).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, {
  message: "from must not be later than to",
  path: ["to"],
});

export const analyticsSchema = z.object({
  period: z.enum(["7d", "30d", "90d", "1y"]).default("30d"),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  groupBy: z.enum(["day", "week", "month"]).default("day"),
}).refine((value) => !value.from || !value.to || value.from <= value.to, {
  message: "from must not be later than to",
  path: ["to"],
});

export const statusSchema = z.object({
  status: z.enum(["CONFIRMED", "PREPARING", "READY_FOR_PICKUP", "CANCELLED"]),
  note: z.string().trim().max(500).optional(),
});
export const inventoryAdjustSchema = z.object({
  delta: z.number().int().min(-100000).max(100000).refine((value) => value !== 0),
  reason: z.string().trim().min(3).max(300),
});
export const accountStatusSchema = z.object({ isActive: z.boolean() });
export const riderAvailabilitySchema = z.object({ isOnline: z.boolean() });
