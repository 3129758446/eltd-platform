import { OrganizationAccess } from '../organization/organization-access';

export async function profileReadScope(access: OrganizationAccess) {
  const [employee, profile] = await Promise.all([access.departmentScope('employee:read'), access.departmentScope('training:profile:read')]);
  if (employee === undefined || profile === undefined) return undefined;
  if (employee === null) return profile;
  if (profile === null) return employee;
  return new Set([...employee].filter((id) => profile.has(id)));
}
