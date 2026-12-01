import { z } from "zod";

export const addressSchema = z.object({
  label: z.string().trim().min(1).max(40),
  fullAddress: z.string().trim().min(5).max(500),
  landmark: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  postalCode: z.string().trim().regex(/^\d{6}$/),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  deliveryInstructions: z.string().trim().max(500).optional(),
  isDefault: z.boolean().optional(),
});

export const addressPatchSchema = addressSchema.partial()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one address field");
