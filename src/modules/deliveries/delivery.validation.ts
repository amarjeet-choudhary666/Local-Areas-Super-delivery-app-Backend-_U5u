import { z } from "zod";
import { paginationSchema } from "../catalog/catalog.validation";

export const deliveryListSchema = paginationSchema.extend({
  status: z.enum(["ASSIGNED", "ACCEPTED", "ARRIVED_PICKUP", "PICKED_UP", "IN_TRANSIT", "ARRIVED_DROPOFF", "DELIVERED", "REJECTED", "CANCELLED"]).optional(),
});

export const riderProfileSchema = z.object({
  vehicleType: z.string().trim().min(2).max(50).optional(),
  vehicleNumber: z.string().trim().min(3).max(30).optional(),
}).refine((value) => Object.keys(value).length > 0);

export const availabilitySchema = z.object({ isOnline: z.boolean() });
export const rejectionSchema = z.object({ reason: z.string().trim().min(3).max(300) });
export const locationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  heading: z.number().min(0).lt(360).optional(),
  speed: z.number().min(0).max(100).optional(),
  accuracy: z.number().min(0).max(1000).optional(),
});
export const assignRiderSchema = z.object({ riderProfileId: z.uuid() });
