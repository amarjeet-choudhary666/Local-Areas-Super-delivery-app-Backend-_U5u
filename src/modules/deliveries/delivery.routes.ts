import { Router } from "express";
import { Role } from "@prisma/client";
import { authenticate } from "../../common/middleware/authenticate";
import { authorize } from "../../common/middleware/authorize";
import { validateBody, validateQuery, validatedQuery } from "../../common/middleware/validateRequest";
import { paginated, success } from "../../common/utils/response";
import { requiredUuidParam } from "../../common/utils/params";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { getAuthUser } from "../../common/utils/auth";
import * as delivery from "./delivery.service";
import {
  assignRiderSchema, availabilitySchema, deliveryListSchema, locationSchema, rejectionSchema, riderProfileSchema,
} from "./delivery.validation";

export const riderRoutes = Router();
export const riderDeliveryRoutes = Router();
export const adminDeliveryRoutes = Router();
export const orderTrackingRoutes = Router();

riderRoutes.use(authenticate, authorize(Role.RIDER));
riderRoutes.get(
  "/me",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await delivery.getMyProfile(userId));
  }),
);

riderRoutes.patch(
  "/me",
  validateBody(riderProfileSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await delivery.updateMyProfile(userId, req.body), "Rider profile updated");
  }),
);

riderRoutes.patch(
  "/me/availability",
  validateBody(availabilitySchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await delivery.setAvailability(userId, req.body.isOnline), "Availability updated");
  }),
);

riderRoutes.get(
  "/me/dashboard",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await delivery.riderDashboard(userId));
  }),
);

riderRoutes.get(
  "/me/deliveries",
  validateQuery(deliveryListSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    const query = validatedQuery<typeof deliveryListSchema>(req);
    const result = await delivery.listMyDeliveries(userId, query.page, query.limit, query.status);
    paginated(res, result.data, query.page, query.limit, result.total);
  }),
);

riderRoutes.get(
  "/me/deliveries/active",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await delivery.activeDelivery(userId));
  }),
);

riderRoutes.get(
  "/me/deliveries/history",
  validateQuery(deliveryListSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    const query = validatedQuery<typeof deliveryListSchema>(req);
    const result = await delivery.listMyDeliveries(userId, query.page, query.limit, "DELIVERED");
    paginated(res, result.data, query.page, query.limit, result.total);
  }),
);

riderRoutes.post(
  "/me/location",
  validateBody(locationSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await delivery.updateLocation(userId, req.body), "Location updated");
  }),
);

riderDeliveryRoutes.use(authenticate, authorize(Role.RIDER));
riderDeliveryRoutes.post(
  "/:deliveryId/accept",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await delivery.acceptDelivery(requiredUuidParam(req, "deliveryId"), userId), "Delivery accepted");
  }),
);

riderDeliveryRoutes.post(
  "/:deliveryId/reject",
  validateBody(rejectionSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(
      res,
      await delivery.rejectDelivery(requiredUuidParam(req, "deliveryId"), userId, req.body.reason),
      "Delivery rejected",
    );
  }),
);

riderDeliveryRoutes.post(
  "/:deliveryId/arrived-pickup",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await delivery.markArrivedPickup(requiredUuidParam(req, "deliveryId"), userId));
  }),
);

riderDeliveryRoutes.post(
  "/:deliveryId/pickup",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await delivery.confirmPickup(requiredUuidParam(req, "deliveryId"), userId));
  }),
);

riderDeliveryRoutes.post(
  "/:deliveryId/start",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await delivery.startDelivery(requiredUuidParam(req, "deliveryId"), userId));
  }),
);

riderDeliveryRoutes.post(
  "/:deliveryId/arrived-dropoff",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await delivery.markArrivedDropoff(requiredUuidParam(req, "deliveryId"), userId));
  }),
);

riderDeliveryRoutes.post(
  "/:deliveryId/complete",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(
      res,
      await delivery.completeDelivery(requiredUuidParam(req, "deliveryId"), userId),
      "Delivery completed",
    );
  }),
);

adminDeliveryRoutes.use(authenticate, authorize(Role.ADMIN));
adminDeliveryRoutes.get(
  "/unassigned",
  asyncHandler(async (_req, res) => {
    success(res, await delivery.unassignedOrders());
  }),
);

adminDeliveryRoutes.get(
  "/riders/available",
  asyncHandler(async (_req, res) => {
    success(res, await delivery.availableRiders());
  }),
);

adminDeliveryRoutes.post(
  "/orders/:orderId/assign-rider",
  validateBody(assignRiderSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(
      res,
      await delivery.assignRider(requiredUuidParam(req, "orderId"), req.body.riderProfileId, userId),
      "Rider assigned",
    );
  }),
);

adminDeliveryRoutes.post(
  "/orders/:orderId/unassign-rider",
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(
      res,
      await delivery.unassignRider(requiredUuidParam(req, "orderId"), userId),
      "Rider unassigned",
    );
  }),
);

orderTrackingRoutes.get(
  "/:orderId/tracking",
  authenticate,
  asyncHandler(async (req, res) => {
    const { userId, role } = getAuthUser(req);
    success(
      res,
      await delivery.tracking(requiredUuidParam(req, "orderId"), userId, role),
    );
  }),
);
