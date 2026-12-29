// 定义多个业务接口共用的分页和启停状态契约。

// ACTIVE 表示在用，INACTIVE 表示已停用。
export type Status = 'ACTIVE' | 'INACTIVE';

// 列表响应包含当前页及同一筛选范围内的总数，页码从 1 开始。
export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

// 通用列表的可选分页、关键词和状态参数。
export type ListQuery = { page?: number; pageSize?: number; keyword?: string; status?: Status };
