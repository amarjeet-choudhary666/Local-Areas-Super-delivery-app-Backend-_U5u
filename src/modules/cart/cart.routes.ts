import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../common/middleware/authenticate";
import { authorize } from "../../common/middleware/authorize";
import { validateBody } from "../../common/middleware/validateRequest";
import { success } from "../../common/utils/response";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { getAuthUser } from "../../common/utils/auth";
import { requiredUuidParam } from "../../common/utils/params";
import * as cart from "./cart.service";

const addItemSchema = z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(100) });
const updateItemSchema = z.object({ quantity: z.number().int().min(1).max(100) });

export const cartRoutes = Router();
cartRoutes.use(authenticate, authorize("CUSTOMER"));

cartRoutes.get(
  "/",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await cart.getCart(userId));
  }),
);

cartRoutes.post(
  "/items",
  validateBody(addItemSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await cart.addItem(userId, req.body.productId, req.body.quantity), "Item added", 201);
  }),
);

cartRoutes.patch(
  "/items/:itemId",
  validateBody(updateItemSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(
      res,
      await cart.updateItem(userId, requiredUuidParam(req, "itemId"), req.body.quantity),
      "Cart updated",
    );
  }),
);

cartRoutes.delete(
  "/items/:itemId",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await cart.removeItem(userId, requiredUuidParam(req, "itemId")), "Item removed");
  }),
);

cartRoutes.delete(
  "/",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    await cart.clearCart(userId);
    success(res, null, "Cart cleared");
  }),
);

cartRoutes.post(
  "/validate",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await cart.validateCart(userId));
  }),
);
