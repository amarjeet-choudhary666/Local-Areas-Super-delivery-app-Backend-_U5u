import { Router } from "express";
import { Role } from "@prisma/client";
import { authenticate } from "../../common/middleware/authenticate";
import { authorize } from "../../common/middleware/authorize";
import { validateBody, validateQuery, validatedQuery } from "../../common/middleware/validateRequest";
import { paginated, success } from "../../common/utils/response";
import { requiredUuidParam } from "../../common/utils/params";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { getAuthUser } from "../../common/utils/auth";
import * as orders from "./order.service";
import { cancelOrderSchema, checkoutSchema, orderListSchema } from "./order.validation";
import { getOrderPayment } from "../payments/payment.service";
import { assertOrderAccess } from "../../common/utils/access";

export const orderRoutes = Router();

orderRoutes.use(authenticate, authorize(Role.CUSTOMER));

orderRoutes.post(
  "/checkout/preview",
  validateBody(checkoutSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await orders.previewCheckout(userId, req.body), "Checkout preview");
  }),
);

orderRoutes.post(
  "/",
  validateBody(checkoutSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    const key = req.header("Idempotency-Key");
    success(res, await orders.createOrder(userId, req.body, key), "Order placed", 201);
  }),
);

orderRoutes.get(
  "/",
  validateQuery(orderListSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    const query = validatedQuery<typeof orderListSchema>(req);
    const { page, limit, status, from, to } = query;
    const result = await orders.listOrders(userId, page, limit, status, from, to);
    paginated(res, result.data, page, limit, result.total);
  }),
);

orderRoutes.get(
  "/:orderId",
  asyncHandler(async (req, res) => {
    const { userId, role } = getAuthUser(req);
    const order = await orders.getOrder(requiredUuidParam(req, "orderId"), userId, role);
    assertOrderAccess(order, userId, role);
    success(res, order);
  }),
);

orderRoutes.post(
  "/:orderId/cancel",
  validateBody(cancelOrderSchema),
  asyncHandler(async (req, res) => {
    const { userId, role } = getAuthUser(req);
    success(
      res,
      await orders.cancelOrder(requiredUuidParam(req, "orderId"), userId, role, req.body.reason),
      "Order cancelled",
    );
  }),
);

orderRoutes.post(
  "/:orderId/reorder",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(
      res,
      await orders.reorder(requiredUuidParam(req, "orderId"), userId),
      "Available items added to cart",
    );
  }),
);

export const orderPaymentRoutes = Router();

orderPaymentRoutes.use(authenticate);

orderPaymentRoutes.get(
  "/:orderId/payment",
  asyncHandler(async (req, res) => {
    const { userId, role } = getAuthUser(req);
    success(
      res,
      await getOrderPayment(requiredUuidParam(req, "orderId"), userId, role),
    );
  }),
);
