// 使用本地时区展示日期和分钟，统一空时间的显示。
export function timeLabel(value: string | null) {
  return value ? new Date(value).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }) : '—';
}
