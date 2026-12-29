// 处理异步作业生成文件的清理，避免影响仍被数据库有效引用的文件。
import { opendir, stat, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';

export const fileObjectName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const orphanAge = 24 * 60 * 60 * 1000;

// 分批核对数据库引用以及文件年龄，清理符合条件的孤立文件。
export async function clearOrphanedJobFiles(db: DataSource, directory: string) {
  const entries = await opendir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!entries) return;
  const cutoff = Date.now() - orphanAge;
  for await (const entry of entries) {
    const id = entry.name.replace(/\.part$/, '');
    if (!entry.isFile() || !fileObjectName.test(id)) continue;
    const path = resolve(directory, entry.name);
    const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!info || info.mtimeMs > cutoff) continue;
    // 进程硬退出可能留下未登记对象。与结果登记共用写锁，防止清理正在提交的文件。
    await db.transaction('READ COMMITTED', async (tx) => {
      const [known] = await tx.query('SELECT id FROM files WHERE id=?', [id]);
      if (known) return;
      await tx.query('SELECT id FROM organization_write_lock WHERE id=1 FOR UPDATE');
      const [registered] = await tx.query('SELECT id FROM files WHERE id=?', [id]);
      if (!registered) await unlink(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    });
  }
}
