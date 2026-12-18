import { randomUUID } from 'node:crypto';
import { OrganizationAccess } from '../organization/organization-access';

export function recordAudit(
  access: OrganizationAccess, requestId: string, action: string, resourceType: string, resourceId: string, detail: object,
) {
  return access.tx.query(`INSERT INTO audit_logs (id, actor_id, action, resource_type, resource_id, request_id, safe_detail, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
  [randomUUID(), access.actorId, action, resourceType, resourceId, requestId, JSON.stringify(detail)]);
}
