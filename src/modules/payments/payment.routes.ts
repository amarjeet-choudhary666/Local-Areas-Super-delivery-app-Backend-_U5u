import { Router } from "express";
import { Role } from "@prisma/client";
import { authenticate } from "../../common/middleware/authenticate";
import { authorize } from "../../common/middleware/authorize";
import { validateBody } from "../../common/middleware/validateRequest";
import { requiredUuidParam } from "../../common/utils/params";
import { success } from "../../common/utils/response";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { getAuthUser } from "../../common/utils/auth";
import * as payments from "./payment.service";
import { paymentIntentSchema } from "./payment.validation";
import { assertPaymentAccess } from "../../common/utils/access";

export const paymentRoutes = Router();
paymentRoutes.use(authenticate);

paymentRoutes.post(
  "/create",
  validateBody(paymentIntentSchema),
  asyncHandler(async (req, res) => {
    const { userId, role } = getAuthUser(req);
    success(
      res,
      await payments.createPaymentIntent(req.body.orderId, userId, role),
      "Payment intent ready",
      201,
    );
  }),
);

paymentRoutes.post(
  "/:paymentId/mock-confirm",
  asyncHandler(async (req, res) => {
    const { userId, role } = getAuthUser(req);
    success(
      res,
      await payments.confirmMockPayment(requiredUuidParam(req, "paymentId"), userId, role),
      "Mock payment confirmed",
    );
  }),
);

paymentRoutes.get(
  "/:paymentId",
  asyncHandler(async (req, res) => {
    const { userId, role } = getAuthUser(req);
    const payment = await payments.getPayment(requiredUuidParam(req, "paymentId"), userId, role);
    assertPaymentAccess(payment, userId, role);
    success(res, payment);
  }),
);

paymentRoutes.post(
  "/:paymentId/refund",
  authorize(Role.ADMIN),
  asyncHandler(async (req, res) => {
    success(res, await payments.refundPayment(requiredUuidParam(req, "paymentId")), "Mock refund completed");
  }),
);
