// 定义档案和统计读取归档进度时采用的历史快照口径。
// 从已归档的证据 JSON 中提取并复验进度，缺少有效快照时由调用方决定回退口径。
export function archivedProgress(summary: unknown) {
  if (!summary || typeof summary !== 'object' || !('completedCount' in summary) || !('totalCount' in summary)) return undefined;
  const { completedCount, totalCount } = summary;
  // 历史证据列只校验 JSON 对象，读取时复验计数，避免旧值在不同页面上有不同含义。
  if (typeof completedCount !== 'number' || typeof totalCount !== 'number' ||
      !Number.isInteger(completedCount) || !Number.isInteger(totalCount) || totalCount < 1 || completedCount < 0 || completedCount > totalCount) {
    return undefined;
  }
  return { completedCount, totalCount };
}
