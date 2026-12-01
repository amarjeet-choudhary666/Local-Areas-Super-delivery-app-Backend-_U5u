import { z } from "zod";

const password = z.string()
  .min(10)
  .max(128)
  .regex(/[a-z]/, "Password must include a lowercase letter")
  .regex(/[A-Z]/, "Password must include an uppercase letter")
  .regex(/[0-9]/, "Password must include a number");

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.email().transform((value) => value.toLowerCase()),
  phone: z.string().trim().regex(/^\+?[1-9]\d{7,14}$/).optional(),
  password,
});

export const loginSchema = z.object({
  email: z.email().transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
});

export const demoLoginSchema = z.object({
  role: z.enum(["CUSTOMER", "RIDER", "ADMIN"]),
});

export const refreshSchema = z.object({ refreshToken: z.string().min(32).max(200) });
export const logoutSchema = refreshSchema;
