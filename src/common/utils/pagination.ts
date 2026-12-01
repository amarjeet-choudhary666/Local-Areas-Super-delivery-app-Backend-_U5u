/**
 * Result shape returned by `paginate`. Callers map `data` into their own view
 * model before sending the response.
 */
export interface PaginatedResult<T> {
  data: T[];
  total: number;
}

/**
 * Runs a `findMany` + `count` pair inside a single Prisma transaction and
 * returns both results. Keeps pagination boilerplate out of service layers.
 *
 * Callers are responsible for applying `skip`/`take` inside `findMany`.
 *
 * Usage:
 *   const { data, total } = await paginate(
 *     () => prisma.order.findMany({ where, include, orderBy, skip, take }),
 *     () => prisma.order.count({ where }),
 *   );
 */
export async function paginate<T>(
  findMany: () => Promise<T[]>,
  count: () => Promise<number>,
): Promise<PaginatedResult<T>> {
  const [data, total] = await Promise.all([findMany(), count()]);
  return { data, total };
}


