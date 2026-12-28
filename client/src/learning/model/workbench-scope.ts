// 定义待办入口共享的查询范围与刷新频率。
export type WorkbenchFilters = { planId?: string; deptId?: string };
export const workbenchPolling = { pollingInterval: 15_000, refetchOnMountOrArgChange: true };
