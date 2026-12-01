import { z } from "zod";
import { paginationSchema } from "../catalog/catalog.validation";

export const checkoutSchema = z.object({
  addressId: z.uuid(),
  deliveryInstructions: z.string().trim().max(500).optional(),
  paymentMethod: z.enum(["COD", "DEMO_UPI", "DEMO_CARD"]),
  items: z.array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(100) })).min(1).max(100).optional(),
}).refine((value) => !value.items || new Set(value.items.map((item) => item.productId)).size === value.items.length, {
  message: "Duplicate product IDs are not allowed",
  path: ["items"],
});

export const orderListSchema = paginationSchema.extend({
  status: z.enum(["PENDING", "CONFIRMED", "PREPARING", "READY_FOR_PICKUP", "ASSIGNED", "PICKED_UP", "IN_TRANSIT", "DELIVERED", "CANCELLED"]).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, {
  message: "from must not be later than to",
  path: ["to"],
});
export const cancelOrderSchema = z.object({ reason: z.string().trim().min(3).max(500) });
