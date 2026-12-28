// 定义课程版本路径及状态文案。
import type { VersionSummary } from '../../api/resources';

export const coursesPath = '/admin/resources/courses';

export const versionPath = (id: string) => `${coursesPath}/${id}/versions`;

export const statusLabels: Record<VersionSummary['status'], string> = { DRAFT: '草稿', PUBLISHED: '已发布', UNPUBLISHED: '已下架' };
