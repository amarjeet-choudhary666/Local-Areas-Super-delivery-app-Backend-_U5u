import type { Response } from "express";

export function success<T>(res: Response, data: T, message = "Success", status = 200): void {
  res.status(status).json({ success: true, message, data, meta: null });
}

export function paginated<T>(
  res: Response,
  data: T[],
  page: number,
  limit: number,
  total: number,
): void {
  res.json({
    success: true,
    data,
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
}
