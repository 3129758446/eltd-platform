// 集中定义软件行业演示部门、岗位、员工和培训资源，供独立演示导入脚本使用。
export const demoName = (name: string) => `演示｜${name}`;

export const departments = {
  product: '产品与设计部',
  engineering: '软件研发部',
  quality: '质量保障部',
  operations: '平台运维部',
  training: '人才发展部',
};

export const positions = {
  'PRODUCT': '产品经理',
  'DESIGN': '交互设计师',
  'FRONTEND': '前端工程师',
  'BACKEND': '后端工程师',
  'QA': '测试工程师',
  'SRE': '平台运维工程师',
  'HR': '培训专员',
};

export const employees = [
  ['DEMO-001', '林知夏', 'product', 'PRODUCT'],
  ['DEMO-002', '沈初晴', 'product', 'DESIGN'],
  ['DEMO-003', '周予安', 'engineering', 'FRONTEND'],
  ['DEMO-004', '宋向远', 'engineering', 'FRONTEND'],
  ['DEMO-005', '陈亦舟', 'engineering', 'BACKEND'],
  ['DEMO-006', '许思源', 'engineering', 'BACKEND'],
  ['DEMO-007', '唐知行', 'quality', 'QA'],
  ['DEMO-008', '叶清禾', 'quality', 'QA'],
  ['DEMO-009', '顾景行', 'operations', 'SRE'],
  ['DEMO-010', '苏今言', 'training', 'HR'],
] as const satisfies readonly (readonly [string, string, keyof typeof departments, keyof typeof positions])[];

export const categories = {
  engineering: '研发基础',
  quality: '软件测试',
  operations: '平台与交付',
  product: '产品协作',
};

export const courses = {
  git: {
    title: 'Git 分支与代码评审', category: 'engineering', minutes: 30,
    topics: ['按需求建立短期分支，每个提交聚焦一项可解释的修改。',
      '提交评审时写明业务目标、修改范围和测试结果，并将未覆盖的场景单独列出。',
      '处理评审意见后重新运行相关测试，确认合并前的检查全部通过。'],
  },
  typescript: {
    title: 'TypeScript 业务类型建模', category: 'engineering', minutes: 35,
    topics: ['使用可辨识联合类型表示加载、成功与失败状态。',
      '在输入边界校验外部数据，将校验通过的数据交给业务函数。',
      '用订单状态转换举例，检查新增状态时哪些分支需要补齐。'],
  },
  api: {
    title: 'REST API 契约与错误处理', category: 'engineering', minutes: 45,
    topics: ['定义请求和响应 DTO，为字段约束、分页范围和结果排序提供示例。',
      '区分参数无效、资源不存在和业务冲突，并指定前端如何显示各类错误。',
      '为批量创建等可重试请求明确幂等行为和重复提交的响应。'],
  },
  mysql: {
    title: 'MySQL 索引与查询计划', category: 'engineering', minutes: 40,
    topics: ['为员工列表准备按部门筛选、按工号排序的样例查询。',
      '对照 EXPLAIN 输出中的访问方式、候选索引和估算行数，再设计联合索引。',
      '用同一批数据记录加索引前后的查询耗时，并说明索引对写入的影响。'],
  },
  testing: {
    title: '接口测试与回归用例设计', category: 'quality', minutes: 40,
    topics: ['从接口契约提取正常、边界和错误输入三类用例。',
      '构造可重复执行的测试数据，断言响应和数据库状态。',
      '将缺陷复现步骤改写为自动化回归用例，记录测试覆盖的业务条件。'],
  },
  ci: {
    title: 'CI 流水线与发布检查', category: 'operations', minutes: 35,
    topics: ['在流水线中依次运行格式检查、类型检查、测试和构建。',
      '为构建产物记录提交标识，核对部署版本和对应构建记录。',
      '设计发布后健康检查，并写下触发回滚的条件和验证方法。'],
  },
  monitoring: {
    title: '应用日志与服务监控', category: 'operations', minutes: 30,
    topics: ['以请求 ID 串联日志，记录操作结果与耗时。',
      '为关键接口持续观察请求量、失败率和尾部延迟。',
      '用一次虚构故障演练告警确认、日志排查和恢复检查。'],
  },
  acceptance: {
    title: '需求拆分与验收标准', category: 'product', minutes: 25,
    topics: ['从用户角色和目标出发，把需求拆成可独立验证的业务切片。',
      '用具体前置条件、操作和可观察结果编写验收标准。',
      '把已确认的边界条件同步到开发任务和测试清单。'],
  },
} satisfies Record<string, { title: string; category: keyof typeof categories; minutes: number; topics: string[] }>;

export const templates = [
  {
    name: '后端工程师入职培养', position: 'BACKEND', days: 10,
    courses: ['git', 'api', 'mysql'],
    practice: '提交员工列表接口的设计与测试记录',
    instructions: '为一个虚构员工列表接口设计分页和部门筛选，提交接口契约、查询计划和测试结果。',
    acceptanceCriteria: '说明参数范围和错误响应；至少覆盖空结果及非法分页；记录索引前后的查询计划差异。',
  },
  {
    name: '测试工程师入职培养', position: 'QA', days: 7,
    courses: ['acceptance', 'testing', 'ci'],
    practice: '为课程版本发布编写回归用例',
    instructions: '根据课程发布规则设计用例，记录前置数据、触发操作、预期响应和预期版本状态。',
    acceptanceCriteria: '覆盖正常发布、空内容和修订号冲突；给出可重复执行的测试步骤及至少一条自动化用例。',
  },
] as const satisfies readonly {
  name: string;
  position: keyof typeof positions;
  days: number;
  courses: readonly (keyof typeof courses)[];
  practice: string;
  instructions: string;
  acceptanceCriteria: string;
}[];
