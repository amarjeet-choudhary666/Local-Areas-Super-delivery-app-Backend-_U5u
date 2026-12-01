import { AppError } from "../errors/AppError";

/**
 * Parses optional `from`/`to` ISO datetimes into a `{ start, end }` range,
 * defaulting `start` to `now` minus the period window and `end` to `now`.
 * Throws a 400 `AppError` when `from` is after `to`.
 */
export function parseDateRange(input: {
  period?: "7d" | "30d" | "90d" | "1y";
  from?: string;
  to?: string;
}): { start: Date; end: Date } {
  const end = input.to ? new Date(input.to) : new Date();
  const start = input.from ? new Date(input.from) : new Date(end);
  if (!input.from) {
    start.setDate(start.getDate() - (input.period === "7d" ? 7 : input.period === "90d" ? 90 : input.period === "1y" ? 365 : 30));
  }
  if (start > end) {
    throw new AppError(400, "INVALID_DATE_RANGE", "The from date must be earlier than the to date");
  }
  return { start, end };
}
