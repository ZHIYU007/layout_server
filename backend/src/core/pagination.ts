import { z } from 'zod';

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});

export type ListQuery = z.infer<typeof listQuerySchema>;

export function offsetOf(query: ListQuery): number {
  return (query.page - 1) * query.pageSize;
}

export function paged<T>(items: T[], total: number, query: ListQuery) {
  return { items, total, page: query.page, pageSize: query.pageSize };
}

/** 查询串里的布尔值：true / false */
export const boolQuery = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');
