import { describe, expect, it } from "vitest";
import { calculatePricing } from "../../src/modules/orders/order.service";

describe("calculatePricing", () => {
  it("uses configured fee thresholds without floating-point currency", () => {
    const rules = { deliveryFeePaise: 3000, freeDeliveryThresholdPaise: 49900, taxRateBps: 0 };
    expect(calculatePricing(30000, rules)).toEqual({
      subtotalPaise: 30000,
      discountPaise: 0,
      deliveryFeePaise: 3000,
      taxPaise: 0,
      totalPaise: 33000,
    });
    expect(calculatePricing(49900, rules).deliveryFeePaise).toBe(0);
  });
});
