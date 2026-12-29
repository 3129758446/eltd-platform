// 维护课程版本与文件之间的绑定，供草稿保存、版本复制和学习资料读取使用。
import { OrganizationAccess, validate } from '../organization/organization-access';

export const COURSE_MANAGE_PERMISSION = 'resource:course:manage';
export const COURSE_PUBLISH_PERMISSION = 'resource:course:publish';

// 读取指定版本绑定的有序附件 ID。
export async function courseVersionFileIds(access: OrganizationAccess, versionId: string) {
  const rows: { fileId: string }[] = await access.tx.query(
    'SELECT file_id AS fileId FROM course_version_files WHERE course_version_id = ? ORDER BY file_id', [versionId],
  );
  return rows.map(({ fileId }) => fileId);
}

// 根据文件的用途、状态和访问关系检查草稿可绑定的附件。
export async function validateCourseFiles(access: OrganizationAccess, fileIds: string[], alreadyAllowed: string[]) {
  if (!fileIds.length) return;
  const files: { id: string; ownerId: string }[] = await access.tx.query(
    `SELECT id, owner_id AS ownerId FROM files WHERE id IN (?) AND purpose = 'COURSE_RESOURCE'
      AND status = 'AVAILABLE' AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP(3)) ORDER BY id FOR UPDATE`, [fileIds],
  );
  const allowed = new Set(alreadyAllowed);
  validate(files.length === fileIds.length
    && files.every(({ id, ownerId }) => ownerId === access.actorId || allowed.has(id)), '附件不可用或无权引用');
}

// 在版本写事务内同步附件关联集合。
export async function replaceCourseFiles(access: OrganizationAccess, versionId: string, fileIds: string[]) {
  await access.tx.query('DELETE FROM course_version_files WHERE course_version_id = ?', [versionId]);
  if (fileIds.length) {
    await access.tx.query('INSERT INTO course_version_files (course_version_id, file_id) VALUES ?',
      [fileIds.map((fileId) => [versionId, fileId])]);
  }
}
