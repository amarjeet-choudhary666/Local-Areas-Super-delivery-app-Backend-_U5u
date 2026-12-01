import type { Role } from "@prisma/client";
import { AppError } from "../errors/AppError";

/**
 * Asserts the requesting user may access the given order. Customers may only
 * access their own orders; riders may access orders assigned to them; admins
 * may access any order.
 */
export function assertOrderAccess(
  order: { customerId: string; riderProfile?: { userId: string } | null },
  userId: string,
  role: Role,
): void {
  const isOwner = order.customerId === userId;
  const isAssignedRider = order.riderProfile?.userId === userId;
  if (role === "ADMIN") return;
  if (isOwner || isAssignedRider) return;
  throw new AppError(403, "FORBIDDEN", "You cannot access this order");
}

/**
 * Asserts the requesting user may access the given payment. Customers may only
 * access their own payments; admins may access any payment.
 */
export function assertPaymentAccess(
  payment: { userId: string },
  userId: string,
  role: Role,
): void {
  if (role === "ADMIN") return;
  if (payment.userId === userId) return;
  throw new AppError(403, "FORBIDDEN", "You cannot access this payment");
}

/**
 * Asserts the requesting user may access the given tracking subject. Customers
 * may track their own orders; riders may track orders assigned to them; admins
 * may track any order.
 */
export function assertTrackingAccess(
  order: {
    customerId: string;
    delivery?: { riderProfile: { userId: string } } | null;
  },
  userId: string,
  role: Role,
): void {
  if (role === "ADMIN") return;
  if (order.customerId === userId) return;
  if (order.delivery?.riderProfile.userId === userId) return;
  throw new AppError(403, "FORBIDDEN", "You cannot access tracking for this order");
}
