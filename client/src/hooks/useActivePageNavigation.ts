// 仅在发起异步操作的业务页面仍在展示时处理结果导航。
import { useCallback, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { NavigateOptions, To } from 'react-router-dom';

export function useActivePageNavigation() {
  const active = useRef(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  // 路由切走或其内容被加载边界隐藏时，立即停用旧页面的跳转。
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  return useCallback((to: To, options?: NavigateOptions) => {
    // URL 可能先于懒加载页面更新，此时旧页面也不应再触发跳转。
    if (active.current && window.location.pathname === pathname) void navigate(to, options);
  }, [navigate, pathname]);
}
