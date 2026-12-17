/* 
模块：前端 API 封装
定位：集中声明与服务端交互的方法，统一查询参数构造与返回类型
数据流：request<T>() -> Axios 实例（带 token 拦截） -> NestJS 接口 -> 统一 ApiEnvelope 解包 data
对外：登录、用户信息、工作台、课程（列表/详情/增改删/状态）、学生（列表/详情/增改删/校验）、总结
用法：
- 页面/Store 仅调用此处导出的函数，不直接拼接 URL；列表查询通过 Partial<Query> 传参
- 复杂查询参数使用 URLSearchParams 确保空值不入参
学习要点：
- 将服务端统一响应格式在 request 中落一层校验，业务处只拿 data
*/
import type {
  Course,
  CourseCategory,
  CourseFormValue,
  CourseListResponse,
  CourseQuery,
  DashboardData,
  LoginResponse,
  AccountUser,
  PermissionGroup,
  Role,
  StudentDetail,
  StudentFormValue,
  StudentListResponse,
  StudentQuery,
  Summary,
  SummaryFormValue,
  SummaryListResponse,
  SummaryQuery,
  User,
} from './types';
import { refreshAccessToken, request } from './utils/request';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function normalizeCoursePayload(payload: CourseFormValue) {
  const data = { ...payload };
  if (Object.prototype.hasOwnProperty.call(data, 'category_id')) {
    const categoryId = data.category_id;
    if (categoryId === undefined || categoryId === null || categoryId === '') {
      data.category_id = null;
    } else if (!isUuid(categoryId)) {
      // 不把异常分类值静默转成 null，避免一次保存误清空课程分类外键。
      throw new Error('课程分类不合法');
    }
  }
  return data;
}

// 登录
export function login(params: { username: string; password: string }) {
  return request<LoginResponse>({
    url: '/auth/login',
    method: 'POST',
    data: params,
  });
}

// 获取当前用户信息
export function getCurrentUser() {
  return request<User>({ url: '/auth/me' });
}

export function refreshSession() {
  return refreshAccessToken();
}

export function logout() {
  return request<null>({ url: '/auth/logout', method: 'POST' });
}

// 修改密码
export function changePassword(payload: {
  oldPassword: string;
  newPassword: string;
}) {
  return request<null>({
    url: '/auth/password',
    method: 'PATCH',
    data: payload,
  });
}

// 获取工作台数据
export function fetchDashboard() {
  return request<DashboardData>({ url: '/dashboard' });
}

// 获取课程列表
export function fetchCourses(query: Partial<CourseQuery>) {
  const search = new URLSearchParams(); // 构建查询参数
  // 过滤空值
  Object.entries(query).forEach(([key, value]) => {
    if (value !== '' && value !== undefined && value !== null) {
      if (key === 'categoryId' && !isUuid(value)) {
        return;
      }
      search.set(key, String(value));
    }
  });
  return request<CourseListResponse>({ url: `/courses?${search.toString()}` });
}

// 获取课程分类
export function fetchCourseCategories(keyword = '') {
  const search = new URLSearchParams();
  if (keyword.trim()) {
    search.set('keyword', keyword.trim());
  }
  const queryString = search.toString();
  return request<CourseCategory[]>({ url: `/course-categories${queryString ? `?${queryString}` : ''}` });
}

export function createCourseCategory(payload: { name: string }) {
  return request<CourseCategory>({
    url: '/course-categories',
    method: 'POST',
    data: payload,
  });
}

export function updateCourseCategory(id: string, payload: { name: string }) {
  return request<CourseCategory>({
    url: `/course-categories/${id}`,
    method: 'PUT',
    data: payload,
  });
}

export function deleteCourseCategory(id: string) {
  return request<null>({
    url: `/course-categories/${id}`,
    method: 'DELETE',
  });
}

// 获取课程详情
export function fetchCourseDetail(id: number) {
  return request<Course>({ url: `/courses/${id}` });
}

// 创建课程
export function createCourse(payload: CourseFormValue) {
  const data = normalizeCoursePayload(payload);
  return request<Course>({
    url: '/courses',
    method: 'POST',
    data,
  });
}

// 更新课程
export function updateCourse(id: number, payload: CourseFormValue) {
  const data = normalizeCoursePayload(payload);
  return request<Course>({
    url: `/courses/${id}`,
    method: 'PUT',
    data,
  });
}

// 删除课程
export function deleteCourse(id: number) {
  return request<null>({
    url: `/courses/${id}`,
    method: 'DELETE',
  });
}

// 切换课程状态
export function toggleCourseStatus(id: number) {
  return request<Course>({
    url: `/courses/${id}/status`,
    method: 'PATCH', // PATCH 请求，更新状态字段
  });
}

// 获取学生列表
export function fetchStudents(query: Partial<StudentQuery>) {
  const search = new URLSearchParams(); // 构建查询参数
  // 过滤空值
  Object.entries(query).forEach(([key, value]) => {
    if (value !== '' && value !== undefined && value !== null) {
      search.set(key, String(value)); 
    }
  });
  return request<StudentListResponse>({ url: `/students?${search.toString()}` });
}

// 获取班级列表
export function fetchClasses() {
  return request<string[]>({ url: '/students/classes' });
}

// 校验学生学号是否唯一
export function checkStudentNoUnique(studentNo: string, excludeId?: number) {
  const search = new URLSearchParams();
  search.set('student_no', studentNo);
  if (excludeId !== undefined && excludeId !== null) {
    search.set('excludeId', String(excludeId));
  }

  // 学号唯一性是精确校验，走后端专用接口，避免复用分页列表时被分页 DTO 误拦截。
  return request<{ unique: boolean }>({ url: `/students/check-no?${search.toString()}` });
}

// 获取学生详情
export function fetchStudentDetail(id: number) {
  return request<StudentDetail>({ url: `/students/${id}` });
}

// 创建学生
export function createStudent(payload: StudentFormValue) {
  return request<StudentDetail>({
    url: '/students',
    method: 'POST',
    data: payload,
  });
}

// 更新学生
export function updateStudent(id: number, payload: StudentFormValue) {
  return request<StudentDetail>({
    url: `/students/${id}`,
    method: 'PUT',
    data: payload,
  });
}

// 删除学生
export function deleteStudent(id: number) {
  return request<null>({
    url: `/students/${id}`,
    method: 'DELETE',
  });
}

// 获取总结列表
export function fetchSummaries(query: Partial<SummaryQuery>) {
  const search = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (value !== '' && value !== undefined && value !== null) {
      search.set(key, String(value));
    }
  });
  return request<SummaryListResponse>({ url: `/summary?${search.toString()}` });
}

// 获取总结详情
export function fetchSummaryDetail(id: number) {
  return request<Summary>({ url: `/summary/${id}` });
}

// 创建总结
export function createSummary(payload: SummaryFormValue) {
  return request<Summary>({
    url: '/summary',
    method: 'POST',
    data: payload,
  });
}

// 更新总结
export function updateSummary(id: number, payload: SummaryFormValue) {
  return request<Summary>({
    url: `/summary/${id}`,
    method: 'PUT',
    data: payload,
  });
}

// 删除总结
export function deleteSummary(id: number) {
  return request<null>({
    url: `/summary/${id}`,
    method: 'DELETE',
  });
}

// 上传学习总结图片
export function uploadSummaryImage(file: File) {
  const formData = new FormData();
  formData.append('file', file);

  return request<{ url: string; filename: string }>({
    url: '/upload/summary-image',
    method: 'POST',
    data: formData,
  });
}

// 获取账号列表
export function fetchAccounts() {
  return request<AccountUser[]>({ url: '/system/users' });
}

// 获取角色列表
export function fetchRoles() {
  return request<Role[]>({ url: '/system/roles' });
}

// 创建自定义角色
export function createRole(payload: {
  name: string;
  description?: string;
  permissions?: string[];
}) {
  return request<Role>({
    url: '/system/roles',
    method: 'POST',
    data: payload,
  });
}

// 更新角色名称/说明
export function updateRoleInfo(roleCode: string, payload: {
  name: string;
  description?: string;
}) {
  return request<Role>({
    url: `/system/roles/${roleCode}`,
    method: 'PATCH',
    data: payload,
  });
}

// 删除自定义角色
export function deleteRole(roleCode: string) {
  return request<null>({
    url: `/system/roles/${roleCode}`,
    method: 'DELETE',
  });
}

// 获取权限分组
export function fetchPermissionGroups() {
  return request<PermissionGroup[]>({ url: '/system/permissions' });
}

// 更新角色权限
export function updateRolePermissions(roleCode: string, permissions: string[]) {
  return request<Role>({
    url: `/system/roles/${roleCode}/permissions`,
    method: 'PATCH',
    data: { permissions },
  });
}

// 更新账号角色
export function updateAccountRole(id: number, role: string) {
  return request<AccountUser>({
    url: `/system/users/${id}/role`,
    method: 'PATCH',
    data: { role },
  });
}

// 创建账号
export function createAccount(payload: {
  username: string;
  name: string;
  role: string;
}) {
  return request<AccountUser>({
    url: '/system/users',
    method: 'POST',
    data: payload,
  });
}

// 删除账号
export function deleteAccount(id: number) {
  return request<null>({
    url: `/system/users/${id}`,
    method: 'DELETE',
  });
}
