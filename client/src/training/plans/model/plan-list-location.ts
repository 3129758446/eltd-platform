// 将计划列表筛选条件和页码同步到路由查询参数。
import { useSearchParams } from 'react-router-dom';

export function usePlanListLocation() {
  const [params, setParams] = useSearchParams();
  const rawPage = params.get('page') ?? '';
  const parsed = /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  const page = parsed >= 1 && parsed <= 4294967295 ? parsed : 1;

  // 每条历史记录携带自己的筛选和页码，切换筛选时从第一页重新读取。
  const setFilter = (name: 'group' | 'planId' | 'keyword', value?: string) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(name, value);
      else next.delete(name);
      next.delete('page');
      return next;
    });
  };

  const setPage = (value: number) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value > 1) next.set('page', String(value));
    else next.delete('page');
    return next;
  });

  return { params, page, setPage, setFilter };
}
