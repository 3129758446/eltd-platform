// 在组件生命周期内，为最近一次命令参数保存可重试的幂等键。
import { useRef } from 'react';

export function useIdempotencyKey() {
  const current = useRef<{ inputs: string; key: string } | undefined>(undefined);
  // 同一组参数重试时复用键。调用方用业务标识、修订号和提交内容区分不同命令。
  return (inputs: string) => {
    if (current.current?.inputs !== inputs) current.current = { inputs, key: crypto.randomUUID() };
    return current.current.key;
  };
}
