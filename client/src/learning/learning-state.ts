import { useEffect, useRef } from 'react';

export const statusLabel: Record<string, string> = {
  LOCKED: '未解锁', READY: '待学习', IN_PROGRESS: '学习中', SUBMITTED: '待审核',
  REWORK: '待修改', DONE: '已完成', REVIEW_EXPIRED_PENDING_ARCHIVE: '审核已截止，待归档',
  NOT_GRADUATED: '未结业', GRADUATED: '已结业', ACTIVE: '进行中', CLOSED: '已关闭',
};

export const timeLabel = (date: string) => new Date(date).toLocaleString();

// 按服务端时钟计算距离业务截止的时间，到期后重新读取可用操作和展示状态。
export function useBoundary(data: { serverNow: string; nextBoundaryAt: string | null } | undefined, refetch: () => unknown) {
  const boundary = data?.nextBoundaryAt;
  const now = data?.serverNow;
  useEffect(() => {
    if (!boundary || !now) return;
    const delay = new Date(boundary).getTime() - new Date(now).getTime();
    if (!Number.isFinite(delay) || delay <= 0) return;
    const timer = window.setTimeout(() => { void refetch(); }, Math.min(delay + 25, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [boundary, now, refetch]);
}

export function useLearningKey() {
  const current = useRef<{ value: string; key: string } | undefined>(undefined);
  return (value: string) => {
    if (current.current?.value !== value) current.current = { value, key: crypto.randomUUID() };
    return current.current.key;
  };
}
