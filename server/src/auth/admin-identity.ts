// 系统管理员保留用户名登录，业务角色使用当前在职员工的工号。
export const adminIdentity = `EXISTS (
  SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id AND r.status = 'ACTIVE'
  JOIN role_scopes rs ON rs.user_role_id = ur.id AND rs.scope_type = 'ALL'
  WHERE ur.user_id = u.id AND r.code = 'admin'
)`;

export const usableAccount = `u.status = 'ACTIVE' AND (${adminIdentity} OR EXISTS (
  SELECT 1 FROM employees e WHERE e.user_id = u.id AND e.status = 'ACTIVE'
))`;

export const loginName = 'COALESCE((SELECT e.employee_no FROM employees e WHERE e.user_id = u.id), u.username)';
