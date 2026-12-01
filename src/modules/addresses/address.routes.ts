import { Router } from "express";
import { authorize } from "../../common/middleware/authorize";
import { authenticate } from "../../common/middleware/authenticate";
import { validateBody } from "../../common/middleware/validateRequest";
import { requiredUuidParam } from "../../common/utils/params";
import { success } from "../../common/utils/response";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { getAuthUser } from "../../common/utils/auth";
import * as addresses from "./address.service";
import { addressPatchSchema, addressSchema } from "./address.validation";

export const addressRoutes = Router();
addressRoutes.use(authenticate, authorize("CUSTOMER"));

addressRoutes.get(
  "/",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await addresses.listAddresses(userId));
  }),
);

addressRoutes.post(
  "/",
  validateBody(addressSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await addresses.createAddress(userId, req.body), "Address created", 201);
  }),
);

addressRoutes.get(
  "/:addressId",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await addresses.getAddress(userId, requiredUuidParam(req, "addressId")));
  }),
);

addressRoutes.patch(
  "/:addressId",
  validateBody(addressPatchSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(
      res,
      await addresses.updateAddress(userId, requiredUuidParam(req, "addressId"), req.body),
      "Address updated",
    );
  }),
);

addressRoutes.delete(
  "/:addressId",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    await addresses.deleteAddress(userId, requiredUuidParam(req, "addressId"));
    success(res, null, "Address deleted");
  }),
);

addressRoutes.patch(
  "/:addressId/default",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(
      res,
      await addresses.setDefaultAddress(userId, requiredUuidParam(req, "addressId")),
      "Default address updated",
    );
  }),
);
