// 将服务端分页读取为选择器所需的完整选项列表。
import type { QueryReturnValue } from '@reduxjs/toolkit/query';
import type { EltdApiError } from './axios-base-query';
import type { Page } from './types';

type PageResponse = QueryReturnValue<unknown, EltdApiError>;

// 顺序收集各页，并将结果收敛为数据或错误。聚合结果没有单次请求的 meta。
export async function readAllPages<T>(
  readPage: (page: number) => PageResponse | PromiseLike<PageResponse>,
): Promise<{ data: T[] } | { error: EltdApiError }> {
  const items: T[] = [];
  for (let page = 1; ; page++) {
    const result = await readPage(page);
    if (result.error) return { error: result.error };
    const batch = result.data as Page<T>;
    items.push(...batch.items);
    if (!batch.items.length || items.length >= batch.total) return { data: items };
  }
}
