const systemRoleCodes = new Set(['admin', 'eltd:training-hr', 'eltd:department-lead', 'eltd:mentor', 'eltd:employee']);

export function isSystemRole(code: string) {
  return systemRoleCodes.has(code.toLowerCase());
}
