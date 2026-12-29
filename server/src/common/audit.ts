// 为业务服务提供事务内审计记录写入。
import { randomUUID } from 'node:crypto';
import { OrganizationAccess } from '../organization/organization-access';

// 使用当前事务、操作者、资源和请求 ID 保存业务操作的可追踪信息。
export function recordAudit(
  access: OrganizationAccess, requestId: string, action: string, resourceType: string, resourceId: string, detail: object,
) {
  return access.tx.query(`INSERT INTO audit_logs (id, actor_id, action, resource_type, resource_id, request_id, safe_detail, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
  [randomUUID(), access.actorId, action, resourceType, resourceId, requestId, JSON.stringify(detail)]);
}
