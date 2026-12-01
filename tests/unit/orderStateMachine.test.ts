import { describe, expect, it } from "vitest";
import { AppError } from "../../src/common/errors/AppError";
import { assertOrderTransition } from "../../src/modules/orders/orderStateMachine";

describe("order status state machine", () => {
  it("permits the next valid administrative transition", () => {
    expect(() => assertOrderTransition("PENDING", "CONFIRMED", "ADMIN")).not.toThrow();
  });

  it("rejects skipped or backward transitions", () => {
    expect(() => assertOrderTransition("PENDING", "DELIVERED", "ADMIN")).toThrow(AppError);
    expect(() => assertOrderTransition("IN_TRANSIT", "PREPARING", "ADMIN")).toThrow(AppError);
  });

  it("does not allow customers to cancel after preparation", () => {
    expect(() => assertOrderTransition("PREPARING", "CANCELLED", "CUSTOMER")).toThrow(AppError);
  });
});
