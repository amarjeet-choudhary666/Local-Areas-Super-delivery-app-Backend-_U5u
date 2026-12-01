import { z } from "zod";

export const paymentIntentSchema = z.object({ orderId: z.uuid() });
