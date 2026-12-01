import type { OrderStatus, Role } from "@prisma/client";
import { AppError } from "../../common/errors/AppError";

const transitions: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PREPARING", "CANCELLED"],
  PREPARING: ["READY_FOR_PICKUP", "CANCELLED"],
  READY_FOR_PICKUP: ["ASSIGNED", "CANCELLED"],
  ASSIGNED: ["PICKED_UP", "CANCELLED"],
  PICKED_UP: ["IN_TRANSIT"],
  IN_TRANSIT: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

export function assertOrderTransition(current: OrderStatus, next: OrderStatus, actorRole: Role): void {
  if (!transitions[current].includes(next)) {
    throw new AppError(409, "INVALID_STATUS_TRANSITION", `Cannot transition order from ${current} to ${next}`);
  }
  if (next === "CANCELLED" && current === "ASSIGNED") {
    throw new AppError(409, "CANCELLATION_NOT_ALLOWED", "An assigned order must be unassigned before cancellation");
  }
  if (actorRole === "CUSTOMER" && !["PENDING", "CONFIRMED"].includes(current)) {
    throw new AppError(403, "CANCELLATION_NOT_ALLOWED", "Order can no longer be cancelled");
  }
  if (actorRole === "ADMIN" && ["PICKED_UP", "IN_TRANSIT", "DELIVERED"].includes(next)) {
    throw new AppError(409, "DELIVERY_WORKFLOW_REQUIRED", "Delivery status must be changed through the rider workflow");
  }
}
