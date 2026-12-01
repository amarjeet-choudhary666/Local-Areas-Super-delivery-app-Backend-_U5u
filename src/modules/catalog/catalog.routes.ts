import { Router } from "express";
import { Role } from "@prisma/client";
import { authenticate } from "../../common/middleware/authenticate";
import { authorize } from "../../common/middleware/authorize";
import { validateBody, validateQuery, validatedQuery } from "../../common/middleware/validateRequest";
import { paginated, success } from "../../common/utils/response";
import { requiredProductKey, requiredSlugParam, requiredUuidParam } from "../../common/utils/params";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { getAuthUser } from "../../common/utils/auth";
import * as catalog from "./catalog.service";
import {
  availabilitySchema,
  createProductSchema,
  paginationSchema,
  priceSchema,
  productQuerySchema,
  updateProductSchema,
} from "./catalog.validation";

export const catalogRoutes = Router();
export const adminProductRoutes = Router();

catalogRoutes.get(
  "/categories",
  asyncHandler(async (_req, res) => {
    success(res, await catalog.listCategories());
  }),
);

catalogRoutes.get(
  "/categories/:slug",
  asyncHandler(async (req, res) => {
    success(res, await catalog.getCategory(requiredSlugParam(req, "slug")));
  }),
);

catalogRoutes.get(
  "/categories/:slug/products",
  validateQuery(productQuerySchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof productQuerySchema>(req);
    const result = await catalog.listProducts({
      ...query,
      category: requiredSlugParam(req, "slug"),
    } as catalog.ProductQuery);
    paginated(res, result.rows, query.page, query.limit, result.total);
  }),
);

catalogRoutes.get(
  "/products/search",
  validateQuery(
    productQuerySchema.refine((value) => Boolean(value.search), {
      message: "search is required",
      path: ["search"],
    }),
  ),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof productQuerySchema>(req);
    const result = await catalog.listProducts(query as catalog.ProductQuery);
    paginated(res, result.rows, query.page, query.limit, result.total);
  }),
);

catalogRoutes.get(
  "/products/featured",
  validateQuery(paginationSchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof paginationSchema>(req);
    const result = await catalog.listProducts({
      ...query,
      featured: "true",
      sort: "newest",
    } as catalog.ProductQuery);
    paginated(res, result.rows, query.page, query.limit, result.total);
  }),
);

catalogRoutes.get(
  "/products/popular",
  validateQuery(paginationSchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof paginationSchema>(req);
    const result = await catalog.listProducts({
      ...query,
      sort: "popular",
    } as catalog.ProductQuery);
    paginated(res, result.rows, query.page, query.limit, result.total);
  }),
);

catalogRoutes.get(
  "/products/new-arrivals",
  validateQuery(paginationSchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof paginationSchema>(req);
    const result = await catalog.listProducts({
      ...query,
      sort: "newest",
    } as catalog.ProductQuery);
    paginated(res, result.rows, query.page, query.limit, result.total);
  }),
);

catalogRoutes.get(
  "/products",
  validateQuery(productQuerySchema),
  asyncHandler(async (req, res) => {
    const query = validatedQuery<typeof productQuerySchema>(req);
    const result = await catalog.listProducts(query as catalog.ProductQuery);
    paginated(res, result.rows, query.page, query.limit, result.total);
  }),
);

catalogRoutes.get(
  "/products/:id",
  asyncHandler(async (req, res) => {
    success(res, await catalog.getProduct(requiredProductKey(req, "id")));
  }),
);

adminProductRoutes.use(authenticate, authorize(Role.ADMIN));

adminProductRoutes.post(
  "/",
  validateBody(createProductSchema),
  asyncHandler(async (req, res) => {
    const { userId } = getAuthUser(req);
    success(res, await catalog.createProduct(req.body, userId), "Product created", 201);
  }),
);

adminProductRoutes.patch(
  "/:id",
  validateBody(updateProductSchema),
  asyncHandler(async (req, res) => {
    success(res, await catalog.updateProduct(requiredUuidParam(req, "id"), req.body), "Product updated");
  }),
);

adminProductRoutes.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    success(res, await catalog.deactivateProduct(requiredUuidParam(req, "id")), "Product deactivated");
  }),
);

adminProductRoutes.patch(
  "/:id/availability",
  validateBody(availabilitySchema),
  asyncHandler(async (req, res) => {
    success(res, await catalog.changeAvailability(requiredUuidParam(req, "id"), req.body.isAvailable), "Availability updated");
  }),
);

adminProductRoutes.patch(
  "/:id/price",
  validateBody(priceSchema),
  asyncHandler(async (req, res) => {
    success(res, await catalog.changePrice(requiredUuidParam(req, "id"), req.body), "Price updated");
  }),
);
