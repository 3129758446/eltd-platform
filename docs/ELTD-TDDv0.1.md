# ELTD 企业培训与人才发展一体化平台

## 技术设计与研发交付方案（TDD）

| 属性 | 内容 |
|---|---|
| 项目 | ELTD / `eltd-platform` |
| 文档版本 | V1.0 技术设计基线（待评审） |
| 日期 | 2026-12-15 |
| 需求依据 | [ELTD 产品需求与设计文档](ELTD-PRDv0.1.md) |
| 代码来源 | [EduFlow 原仓库](https://github.com/3129758446/eduFlow-course-admin) |
| 架构 | React SPA + NestJS 模块化单体 + 独立 Worker + MySQL + Redis |
| 用途 | 方案评审、开发、接口联调、测试、部署、运维、项目复盘 |

> 本文是拟实施的技术设计，所有新接口、表、测试和部署配置是目标方案，不代表原仓库已具备这些实现。原仓库未在本次任务中完整克隆运行或检查数据库；M0 必须固定 commit、核实依赖和代码后再实施。性能数字均为验收目标，实际结果必须由测试报告提供。

## 1. 设计目标与原则

核心业务是阶段式培养模板 → 计划与固定一级审核 → 异步批量下发 → 员工阅读与实践 → 导师审核 → 结业与运营分析。以业务正确性、权限、恢复能力和可测试性为先，不引入为了技术而技术的复杂度。

- 复用原 EduFlow 的登录认证、RBAC、CRUD、Markdown、数据库迁移、Redis/BullMQ（经验证后）、UI 布局与部署经验。
- 不开发 DAG、通用工作流、多租户、微服务集群、Kafka、Kubernetes、AI、考试引擎；仅用固定顺序阶段执行，阶段内任务并行。
- MySQL 是业务事实与作业记录的来源；Redis 是缓存、会话及队列基础设施，不将队列状态当作唯一业务状态。
- 业务状态变更只经 Service 显式命令，禁止直接开放任意 status 的通用更新接口。
- 先构建小规模可运行闭环，再扩展容量、质量、上线交付；不能用 mock 接口或伪造图表代替最终验收。

## 2. 现有系统审计与改造顺序

### 2.1 已知事实与待验证项

公开 README 显示原项目采用 React 19、TS、Vite、React Router、Zustand、Axios、Ant Design、ECharts；默认后端为 NestJS、TypeORM、MySQL 8，列出 Redis 与 BullMQ。API 入口为 `client/src/api.ts`，请求封装为 `client/src/utils/request.ts`；业务 store 按 auth/course/student/summary/dashboard 划分；数据库关闭 synchronize，使用 migrations；旧 `server` 和 SQLite 迁移脚本保留。原 Compose 使用宿主机 MySQL，前端 Nginx 代理 `/api`。这些是公开文档描述，实际提交与环境以 M0 审计为准。

| 对象 | 初步判断 | M0 实际验证事项 |
|---|---|---|
| 登录与 RBAC | 复用优先 | Access/Refresh 生命周期、存储位置、并发刷新、撤销、账号禁用测试 |
| 员工/课程旧关系 | README 明示 JSON 关系技术债 | 查实际字段、数据量、非法 ID、重复值、孤儿记录 |
| Zustand 与 API | 拆分职责 | 记录请求与页面状态混合情况、重复逻辑、现有组件复用点 |
| 学习记录与看板 | 改为真实业务数据 | 核对来源、统计口径、是否有补齐逻辑 |
| Redis/BullMQ | 简历与 README 提及 | 检查队列注册、Worker、重试、并发、幂等、进度和 Redis 持久化配置 |
| 文件上传 | 存在安全改进空间 | 校验文件类型、大小、路径、防越权下载、数据卷 |
| 测试与迁移 | README 记录后端契约等测试 | 运行 `npm test`、`npm run db:verify`、lint/build，记录实际结果 |
| Compose | 延续反代思想 | 核查现有端口、宿主机 DB、Redis 连接、网络与启动顺序 |

### 2.2 M0 操作清单

```bash
# 示例：在可访问 GitHub 的开发机执行；本文件不代表已执行
# 若已克隆则进入原仓库，不要覆盖工作区未提交的修改
git clone https://github.com/3129758446/eduFlow-course-admin.git eltd-platform
cd eltd-platform
git status
git rev-parse HEAD
git log -1 --oneline
# 确认工作区干净，并确保 tag 名未使用后执行
git tag baseline-eduflow-v1
git switch -c refactor/eltd-foundation
```

检查 `package.json` 和 lockfile，存在 npm lockfile 时用 `npm ci`；配置开发专用 `.env` 与独立数据库，绝不对生产数据执行 seed 或破坏性迁移。按 README 启动、执行已有命令、录制旧版操作和页面截图。保存输出至 `docs/baseline/`（不得包含 Token、真实人员数据、数据库密码）。记录 Node/MySQL/Redis 版本、硬件、浏览器、commit、已知失败及复现步骤。现有测试失败先登记，阻塞迁移的缺陷优先修复；不能擅自删掉失败测试。

## 3. 总体架构与技术选型

```mermaid
flowchart TD
 U[HR / 主管 / 导师 / 员工] --> N[宿主机 Nginx HTTPS]
 N --> W[Web 容器 Nginx + React SPA]
 W -->|/api| A[NestJS API]
 A --> M[(MySQL 8 业务 / 作业 / 审计)]
 A --> R[(Redis 缓存 / 会话 / BullMQ)]
 A --> F[受控文件存储卷]
 M --> D[Worker 内的持久化作业调度器]
 D --> R
 R --> J[NestJS Worker]
 J --> M
 J --> F
 W -. 轮询作业状态 .-> A
```

Web 和 API 分离构建；API 与 Worker 共用 NestJS 业务模块和镜像，可使用不同启动命令，独立调度和重启。不是微服务，仍是一套业务数据库和一份代码仓库。前端优先轮询任务状态，不为了展示实时性增加 WebSocket；用户原 AI 项目已经覆盖 SSE，因此此项目更关注可靠性。

| 层级 | 技术 | 选择理由与边界 |
|---|---|---|
| 前端 | React + TS + Vite + React Router | 复用现有栈 |
| UI | Ant Design + 现有样式方案 | 表单、表格、布局、树组件；不重写整套 UI |
| 客户端状态 | Zustand | 登录权限、编排器、共享 UI 状态 |
| 服务端状态 | TanStack Query（新增） | 缓存、失效、请求生命周期、分页；分模块渐进迁移 |
| 交互 | dnd-kit（新增） | 阶段/任务拖拽及键盘交互，使用稳定 ID |
| HTTP | Axios + NestJS Swagger/OpenAPI | 保留统一请求及响应，渐进生成 TS 类型 |
| 数据可视化 | ECharts | 使用真实统计；图表模块按需加载 |
| 后端 | NestJS + TypeORM + MySQL 8 | 现有模块化单体，显式事务和 migration |
| 缓存与队列 | Redis + BullMQ | 权限/字典/看板缓存与持久异步处理 |
| 文件 | 本地持久化卷 + 授权下载 | 首版单机够用，后续再迁移 OSS/MinIO |
| 测试 | Vitest、React Testing Library、Playwright；现有 Nest 测试框架 + Supertest（核查后接入）；k6 | 单元、集成、E2E、性能、故障恢复 |
| 交付 | GitHub Actions、GHCR、Docker Compose、Nginx | 延续已有部署方式 |

不指定未经核实的最新依赖版本。先保留 lockfile，按现有 Node 兼容范围选新增包版本；每项依赖的引入由单独 PR 验证 build、测试和包体变化。

## 4. 目标工程结构与模块职责

采用你已有的前端“技术职责一级目录，业务领域二级目录”方式。初期不强制将 `server-nest` 重命名成 `server`，避免同一 PR 同时修改目录、业务与部署；旧 Koa 目录在验证无依赖后移至归档分支或移除（Git 历史保留）。

```text
eltd-platform/
├── client/
│   ├── src/
│   │   ├── main.tsx
│   │   ├── api/                 # 按业务模块的接口、统一 request、generated types
│   │   ├── router/              # 路由、权限元信息、守卫
│   │   ├── layouts/             # 管理端/员工端布局（共用应用）
│   │   ├── pages/               # dashboard/organization/resources/training/learning/tasks/system
│   │   ├── components/          # common/organization/training/learning/tasks
│   │   ├── hooks/               # query hooks、草稿保存、权限及交互 hooks
│   │   ├── stores/              # auth、editor、UI 等共享客户端状态
│   │   ├── schemas/             # 业务表单校验（不替代后端）
│   │   ├── types/
│   │   ├── styles/
│   │   └── utils/
│   └── tests/
├── server-nest/
│   ├── src/
│   │   ├── auth/                # 原登录认证迁移保留
│   │   ├── system/              # 原角色权限与审计扩展
│   │   ├── organization/        # 部门、岗位、员工
│   │   ├── resources/           # 课程及版本（由原 courses/categories 演进）
│   │   ├── training/            # 模板、计划、审批及发布命令
│   │   ├── learning/            # 员工实例、阶段解锁、实践审核、结业
│   │   ├── jobs/                # 持久作业、调度器、处理器
│   │   ├── analytics/           # 统计口径、报表
│   │   ├── common/              # guard、filter、interceptor、日志、授权范围
│   │   ├── database/            # Entity、Migration、初始化
│   │   ├── infrastructure/      # Redis、队列、存储适配器
│   │   ├── main.ts
│   │   └── worker.ts
│   └── test/
├── docs/                        # PRD、TDD、ADR、OpenAPI、测试与缺陷报告
├── scripts/                     # seed、备份、迁移、发布校验
├── tests/                       # e2e、performance、fault-injection
├── .github/workflows/
├── compose.dev.yml
├── docker-compose.yml           # 生产部署目标
└── README.md
```

目录为目标示意，不代表仓库已经迁移。前端页面只编排业务，组件负责交互和展示，hook 负责生命周期、API 负责通信，store 不承接所有表单与服务器缓存。后端 Controller 负责 DTO 和响应，Service 负责规则与事务，Repository/TypeORM 负责持久化；不把权限逻辑散落成每个页面各自实现。

## 5. 数据库设计（核心）

以下是逻辑表设计，新表统一映射现有 users、roles 等实体主键类型；新业务 ID 可用 UUID，与现有库实际类型核对后固化。所有时间以 UTC 存储；API 返回 ISO 8601，页面按组织/用户时区格式化。日期边界以服务端时间判断。外键删除策略默认 RESTRICT，历史记录禁止级联删除。

### 5.1 实体关系

```mermaid
erDiagram
 DEPARTMENTS ||--o{ EMPLOYEES : contains
 POSITIONS ||--o{ EMPLOYEES : assigns
 USERS o|--o| EMPLOYEES : binds
 COURSES ||--o{ COURSE_VERSIONS : versions
 TEMPLATES ||--o{ TEMPLATE_VERSIONS : versions
 TEMPLATE_VERSIONS ||--o{ TEMPLATE_STAGES : contains
 TEMPLATE_STAGES ||--o{ TEMPLATE_TASKS : contains
 COURSE_VERSIONS o|--o{ TEMPLATE_TASKS : references
 TEMPLATE_VERSIONS ||--o{ TRAINING_PLANS : defines
 TRAINING_PLANS ||--o{ PLAN_MEMBERS : freezes
 EMPLOYEES ||--o{ PLAN_MEMBERS : participates
 PLAN_MEMBERS ||--o| LEARNING_INSTANCES : creates
 LEARNING_INSTANCES ||--o{ LEARNING_TASKS : contains
 TEMPLATE_TASKS ||--o{ LEARNING_TASKS : instantiates
 LEARNING_TASKS ||--o{ PRACTICE_SUBMISSIONS : submits
 PRACTICE_SUBMISSIONS ||--o| PRACTICE_REVIEWS : reviews
 LEARNING_INSTANCES ||--o| TRAINING_RESULTS : archives
 TRAINING_PLANS ||--o{ PLAN_APPROVALS : audits
 TRAINING_PLANS o|--o{ ASYNC_JOBS : publishes
 ASYNC_JOBS ||--o{ JOB_ITEMS : checkpoints
```

### 5.2 表及关键约束

| 表 | 关键字段（逻辑） | 主约束/索引与用途 |
|---|---|---|
| departments | id, parent_id, name, status | parent_id 索引；服务层防环；组织调整事务串行化 |
| positions | id, code, name, status | code UNIQUE |
| employees | id, employee_no, user_id, dept_id, position_id, status | employee_no UNIQUE；user_id UNIQUE，可空；(dept_id,status,id) |
| users/roles/permissions | 原字段与会话/授权版本 | 保留并审计现有约束 |
| user_roles/role_scopes | user_id, role_id, scope_type, department_id | 联合唯一键；按实际原表迁移，避免重复关系表 |
| courses | id, category_id, status | 复用现有实体，限制历史引用删除 |
| course_versions | id, course_id, version_no, content, status | (course_id,version_no) UNIQUE；已发布不可修改内容 |
| templates | id, name, position_id, status | 模板逻辑 ID，名称、归属等元信息 |
| template_versions | id, template_id, version_no, status, revision | (template_id,version_no) UNIQUE；草稿 revision 并发控制 |
| template_stages | id, template_version_id, sort_order, title, suggested_days | (template_version_id,sort_order) UNIQUE |
| template_tasks | id, stage_id, sort_order, type, course_version_id, title, instructions | (stage_id,sort_order) UNIQUE；READ/PRACTICE 字段条件校验 |
| training_plans | id, template_version_id, owner_id, approver_id, mentor_id, start_at, due_at, review_until, status, revision | (status,due_at,id)、(owner_id,id)；revision 并发控制 |
| plan_members | id, plan_id, employee_id, dept_snapshot_id, dept_snapshot_name, position_snapshot, mentor_user_id | (plan_id,employee_id) UNIQUE；(plan_id,dept_snapshot_id,id) |
| plan_approvals | id, plan_id, submission_revision, actor_id, action, reason, created_at | (plan_id,created_at,id)；每次提交及审核留痕 |
| learning_instances | id, plan_member_id, status, completed_count, total_count, completed_at | plan_member_id UNIQUE；实例锁作为串行化入口 |
| learning_tasks | id, instance_id, template_task_id, stage_order, task_order, status, revision, completed_at | (instance_id,template_task_id) UNIQUE；(instance_id,stage_order,status) |
| practice_submissions | id, task_id, attempt_no, content, attachment_id, submitted_at | (task_id,attempt_no) UNIQUE；保留历史提交 |
| practice_reviews | id, submission_id, reviewer_id, decision, reason, reviewed_at | submission_id UNIQUE，一次提交只产生一个最终结论 |
| training_results | id, instance_id, outcome, recorded_at, evidence_summary | instance_id UNIQUE；历史只读 |
| async_jobs | id, type, business_key, requester_id, plan_id, status, expected_count, success_count, failed_count, attempt, next_dispatch_at, last_error | (type,business_key) UNIQUE；(status,next_dispatch_at,id)；持久作业本身承担 outbox 职责 |
| job_items | id, job_id, item_key, status, error_code, updated_at | (job_id,item_key) UNIQUE；(job_id,status,id)；断点与失败明细 |
| files | id, owner_id, object_key, mime, size, status, created_at | object_key UNIQUE；受授权查询 |
| audit_logs | id, actor_id, action, resource_type, resource_id, request_id, safe_detail, created_at | (resource_type,resource_id,created_at)、(actor_id,created_at) |

逻辑表名、字段长度及索引需在 M0 按实际数据类型细化成 TypeORM Migration；不假装本表已经可直接执行。`template_tasks`、`template_stages` 属于不可变已发布版本，草稿编辑时整体事务保存并重建必要排序，不逐个临时更新造成唯一序号冲突（可用两阶段临时序号或删除后按稳定 ID 重插未引用草稿）。发布时锁定对应版本并校验引用；课程版本下架/模板发布需在事务中按稳定顺序锁定关联记录，避免竞态。

### 5.3 历史快照与事实来源

课程内容和任务定义采用已发布不可变版本；计划引用模板版本，不复制全部课程正文。计划提交时冻结人员 ID、部门与岗位名称、导师分配及计划时间；驳回回到 DRAFT 后才能重新计算名单。学习实例保存计划成员，任务引用模板任务；历史结果从不可变版本和审核记录追溯。部门调动不改历史统计维度；当前数据权限仍根据实时授权判断。首版员工历史学习进度不与旧的 `learning_records` 直接合并，保留旧记录的来源标签与只读访问。

### 5.4 数据迁移方案

使用独立 `eltd` 测试数据库，不直接改旧库。先备份、恢复演练，再执行增量 Migration；关闭 TypeORM synchronize。迁移阶段：

1. 导出旧表结构、行数、约束、JSON 关联及账号关系；建立字段映射清单。真实数据不上传至 GitHub。
2. 添加新表和索引，保留旧表，课程数据生成初始不可变版本；分类沿用合法 ID。
3. 将学生档案映射至员工，工号从确认后的学号/新规则生成；班级到部门需要明确映射，没有映射的行进入人工确认清单，不猜测组织归属；登录账号关联无法确认时不自动绑定。
4. 将旧学生 `course_ids` 规范化为只读历史关联或独立 legacy 关联表，去重并记录不存在的课程 ID；不要把旧选课关系伪造为已审核的新培训计划。
5. 执行 `db:verify` 或新增核查脚本，核对源/目标有效行数、冲突、孤儿记录、关联数量、抽样内容和账号权限，输出拒绝清单；迁移脚本按来源主键幂等运行。
6. 在新库完成 UAT；上线采用备份/维护窗口或明确停写时段。旧服务保持可回退，不立即删旧表。后续删除历史字段必须单独评审。

MySQL DDL 可能隐式提交，不能假设所有结构变更自动回滚。首版优先 expand-only，破坏性迁移须测试恢复和数据丢失风险。线上若产生新业务数据，不得简单恢复旧备份覆盖新数据，先评估停写、导出新增记录或前向修复。

## 6. API 契约与权限设计

### 6.1 接口规范

保留原 `/api` 和 `{code,msg,data}` 响应契约，逐步对新业务使用 `/api/v1/...`；兼容旧接口直到相应页面迁移完成。HTTP 200/201/202 表示成功或已受理；401 未登录，403 无权限，404 不可见/不存在，409 版本或状态冲突，422 业务校验失败，429 限流，500 意外异常。具体旧拦截器的兼容行为 M0 核实。全局 DTO 白名单、类型验证、分页上限、排序字段白名单；错误码稳定，前端不依赖中文 msg 进行业务判断。

```json
{
  "code": 0,
  "msg": "success",
  "data": {"id": "plan-123", "status": "PUBLISHING", "jobId": "job-456"},
  "requestId": "req-789"
}
```

冲突响应示例（HTTP 409）：

```json
{
  "code": 40901,
  "msg": "计划版本已变化，请刷新后重试",
  "data": {"reason": "VERSION_CONFLICT", "currentRevision": 7},
  "requestId": "req-789"
}
```

### 6.2 关键接口（拟定）

| 方法与路径（前缀 `/api/v1`） | 输入/输出与规则 | 需求 ID |
|---|---|---|
| GET /departments/tree | 返回授权范围内树，父节点可作导航，不泄露其他部门成员 | ORG-01 |
| GET /employees | deptId/positionId/status/keyword/page/pageSize/sort；返回 items,total | ORG-01 |
| POST /employees/selection-preview | 显式 IDs 或 filter+excludedIds，返回人数、名单摘要和短期 previewId | ORG-01/PLAN-01 |
| POST /courses/:id/versions | 创建或复制草稿版本 | RES-01 |
| POST /course-versions/:id/publish | 校验并发布，不可变 | RES-01 |
| POST /templates | 创建逻辑模板及初始草稿 | PATH-01 |
| GET /template-versions/:id | 返回阶段与任务结构、revision | PATH-01 |
| PUT /template-versions/:id/draft | 完整草稿结构 + revision；返回新版 revision | PATH-01 |
| POST /template-versions/:id/publish | 校验结构、资源、revision；发布 | PATH-02 |
| POST /templates/:id/versions | 从指定版本复制草稿 | PATH-02 |
| POST /training-plans | 创建计划草稿（返回 id,revision） | PLAN-01 |
| PUT /training-plans/:id/draft | 编辑草稿；保存人员选择条件 | PLAN-01 |
| POST /training-plans/:id/submit | revision + previewId；验证并冻结名单，PENDING | PLAN-01 |
| POST /training-plans/:id/approve | revision，审核权限与范围校验 | PLAN-01 |
| POST /training-plans/:id/reject | revision + reason，回 DRAFT | PLAN-01 |
| POST /training-plans/:id/withdraw | revision + reason，回 DRAFT | PLAN-01 |
| POST /training-plans/:id/publish | revision；202 + jobId；重复同一业务请求返回原作业 | PLAN-02 |
| POST /training-plans/:id/close | revision；全员完成或宽限结束后关闭，未结业归档 | RESULT-01 |
| GET /me/training-plans | 当前员工计划与进度，隐藏未激活计划 | LEARN-01 |
| GET /me/learning-tasks/:id | 本人授权任务及资源版本，锁定时不返回受限资料内容 | LEARN-01 |
| POST /me/learning-tasks/:id/start | 合法状态转换 | LEARN-01 |
| POST /me/learning-tasks/:id/complete | READ，revision + 请求幂等标识 | LEARN-01 |
| POST /me/learning-tasks/:id/submissions | PRACTICE，revision、content、附件 ID、幂等标识 | REVIEW-01 |
| GET /reviews | 导师本人的授权待审/历史任务 | REVIEW-01 |
| POST /submissions/:id/review | revision、decision、reason；仅当前待审提交 | REVIEW-01 |
| GET /analytics/training | planId/deptId 等过滤，返回明确口径的汇总 | DASH-01 |
| POST /jobs/employee-import | 文件 ID、幂等标识；202 + jobId | JOB-01 |
| POST /jobs/result-export | 筛选条件、幂等标识；202 + jobId | JOB-01 |
| GET /jobs/:id | 持久作业状态与计数、可下载结果信息 | JOB-01 |
| POST /jobs/:id/retry | 仅可恢复失败、授权复验、返回原 jobId | JOB-01 |
| GET /files/:id/download | 每次校验权限、文件状态、当前归属 | JOB-01/RES-01 |

新增接口按 Nest Swagger DTO 生成 OpenAPI，前端生成类型（例如 openapi-typescript），仅生成类型而非一开始重写 Axios。CI 检查规范文件与生成类型是否同步。错误码与状态枚举保留文档和契约测试。

### 6.3 人员全选与预览防竞态

```json
{
  "mode": "ALL_MATCHING",
  "filter": {"departmentId": "dept-1", "status": "ACTIVE"},
  "excludedIds": ["emp-12", "emp-13"]
}
```

另一模式为 `EXPLICIT` + ids。首版设置操作上限（如 1000 员工，压测通过后调整）；预览存服务端受权限约束的短期名单摘要，绑定用户、过滤条件和过期时间。提交时重新计算排序后的有效名单，比较摘要；变化返回 409 SELECTION_CHANGED 要求重新预览。冻结实际 `plan_members`，不可只保存 filter。所有显式 IDs 也须经过权限校验，不能直接信任前端。

### 6.4 授权体系

权限码示例 `training:plan:create`、`training:plan:approve`、`training:plan:publish`、`learning:self:complete`、`practice:review`、`analytics:export`。授权顺序：JWT/会话校验 → 权限码 → 数据范围 → 资源关系 → 状态及时间。对于多个角色，以授予该操作的角色所拥有的数据范围求并集，不能把某个角色的操作权限与另一个无该权限角色的全量数据范围随意拼接。

部门树首版使用邻接表；组织规模较小，可递归 CTE 或基于已加载树求后代集合（部门层级上限、循环检查）。组织修改串行化，避免两个并发移动造成环；组织范围变更主动失效。统一 `DataScopeService` 构造 QueryBuilder 条件；列表、详情、更新、审核和导出都使用相同策略。员工接口由已绑定 userId 推导 employeeId，不接受请求中任意 employeeId 作为身份。历史部门快照用于报表分组，不替代当前访问权限。计划审核/发布以当前有权覆盖冻结人员的范围为准；若人员调动导致权限不再覆盖，拒绝操作并引导撤回重审。导出 Worker 执行与下载时再次校验授权；权限变化时拒绝旧文件访问。

## 7. 前端详细设计与亮点

### 7.1 状态职责分离

| 状态 | 存放位置 | 示例 |
|---|---|---|
| 服务端资源 | TanStack Query | 员工列表、计划详情、任务进度、课程列表 |
| 客户端全局 | Zustand | 登录身份、权限码、编排器编辑历史、少量跨页 UI |
| 表单 | Ant Design Form | 计划基本信息、筛选输入、任务属性面板 |
| URL | React Router search params | 页码、筛选、排序、计划 tab |
| 组件本地 | useState/useRef | 弹窗、焦点、临时交互 |

按业务迁移旧 store，而非一次全部替换。Query key 包含过滤、分页和数据隔离所需身份信息；退出或账号切换时清空敏感查询缓存、草稿与权限。请求支持 AbortSignal（Axios 传入 signal）；查询失效按业务 key 精准处理。对重要审批、发布操作不采用无条件乐观更新，等待服务器确认，防止 UI 显示不存在的状态。

### 7.2 阶段式编排器：主技术亮点（PATH-01）

核心数据采用规范化编辑模型，稳定 stageId/taskId，不使用数组索引作为 React key 或业务 ID。

```ts
type TaskKind = 'READ' | 'PRACTICE';
interface Stage { id: string; title: string; suggestedDays: number; taskIds: string[] }
interface Task { id: string; type: TaskKind; title: string; courseVersionId?: string; instructions?: string }
interface Draft {
  stageIds: string[];
  stages: Record<string, Stage>;
  tasks: Record<string, Task>;
  revision: number;
}
```

编辑动作 `addStage/removeStage/moveStage/addTask/moveTask/updateTask` 均由纯 reducer 或 Zustand action 处理，不直接在 UI 中散落多处对象修改。拖拽使用 dnd-kit SortableContext，拖拽预览保持临时状态，drop 时一次提交业务变更；移动跨阶段时同时更新源/目标 taskIds。提供键盘或按钮排序，焦点与屏幕阅读提示可用。撤销/重做首版用有界不可变快照（如最多 30 步，100 任务上限）；高频输入合并为一次编辑动作。撤销历史只针对业务内容，不回滚服务端 revision。序列化时生成连续排序号并对结构、ID 唯一性、课程引用、字段和数量进行前后端一致校验。

草稿保存：编辑后 debounce（初值 800ms，可调）；同一草稿仅一个保存请求在途，后续变更合并排队；服务端成功返回 revision 后继续保存最新待提交快照。旧响应不得覆盖后续本地编辑；本地用 editSeq/dirty 标记，只有保存对应版本成功才清除其 dirty 状态。409 冲突暂停自动保存，保留本地内容，提供重载或复制为新草稿；不自动覆盖别人提交。浏览器离线或刷新时使用按 userId+draftId 隔离的本地恢复数据（仅编排配置，禁止令牌/敏感资料）；明确是否恢复未提交草稿，退出清理。服务端是已保存状态来源。离页提示使用路由阻塞与 beforeunload（不依赖卸载时发网络请求）。

性能：阶段卡片/任务行按 ID selector 订阅，拆分属性面板与画布，稳定引用，必要时 memo；拖拽过程中避免全树重新计算。通过 React Profiler 记录 10 阶段 100 任务下单项属性修改、拖拽、撤销的 commit 次数和耗时；用同一数据对比原始整体订阅与精细订阅，避免把 `useMemo` 数量当作优化成果。此场景规模下不默认虚拟化编排器。

### 7.3 大数据表格与任务中心

员工表格服务端分页，默认每页 20/50，最大 100；普通分页不盲目加虚拟列表，只有测出长列表/大组织树渲染瓶颈后引入虚拟滚动。搜索 debounce、取消旧请求、Query key 隔离、URL 恢复。跨页全选维护 `mode+filter+excludedIds`，切换筛选条件时明确清空/重新确认选择，防止在不知情时改变操作范围。复杂单元格按需拆分，避免每个单元格订阅整个 store。

任务中心使用 TanStack Query 轮询 GET /jobs/:id，活跃作业初始 2 秒间隔，后台标签暂停或降低频率、错误指数退避；终态停止轮询，刷新从持久作业记录恢复；计划进入 ACTIVE 后失效计划和员工任务查询。不要从前端虚构百分比；显示服务器完成项/总项，导出无可靠总量时显示阶段而非假进度。多个页面共享相同 query key，避免重复轮询。

### 7.4 前端安全与质量

保留共享刷新 Promise（原实现须审计），所有并发 401 请求等待同一次 refresh，refresh 路径不再次进入刷新拦截，单请求最多重放一次；对写请求只有服务器提供幂等或明确未执行保障时才自动重放。刷新失败统一清理、跳登录；账号切换/登出后旧刷新响应不得写回新会话，使用会话 generation。跨标签页首版可广播登出、权限失效；若要支持跨标签并发 token 轮换，需单独验证 Web Locks 或服务端防误判方案，不能认为单标签 Promise 已解决跨标签竞态。

前端权限只是体验控制。Markdown 禁止未清洗 HTML 与危险链接；附件下载走授权 API。路由级 lazy load，ECharts 和编辑器按需加载，使用 Lighthouse/Network/Profiler 实测 gzip 与交互，原简历的 52KB 等数字仅作为历史待复测指标，不继承为新版本成果。

## 8. 后端核心业务设计

### 8.1 计划状态机与并发控制（PLAN-01/02）

状态枚举与 PRD 一致：DRAFT → PENDING → APPROVED → PUBLISHING → ACTIVE → CLOSED；驳回/撤回返回 DRAFT，PUBLISHING 可失败为 PUBLISH_FAILED，重试回 PUBLISHING。只允许定义好的命令触发变化。使用条件更新或锁定记录后校验版本；状态更新、审批记录和审计日志在同一事务。提交事务包括冻结成员；撤回后保留审批历史，旧冻结成员在下一次提交时重建。仅未发布的计划允许重建成员。

```sql
-- 示意：在同一事务内，先验证操作者权限、资源范围与计划条件
UPDATE training_plans
SET status = 'APPROVED', revision = revision + 1
WHERE id = :plan_id AND status = 'PENDING' AND revision = :expected_revision;
-- affectedRows=0 -> 查询当前状态，返回 409；成功才插入审批记录并提交
```

TypeORM 使用 `DataSource.transaction()` 中的 manager 或 QueryRunner，禁止事务中混用全局 Repository 写入。重复发布以 `publish:<planId>` 作为业务唯一键；在检查 revision 前识别同一已受理发布并返回已存在 job（仍校验权限）。未受理的陈旧请求返回冲突。发布前验证冻结名单与导师可用性、计划尚未截止；失败不改变 APPROVED。发布事务只变更计划为 PUBLISHING、创建作业与必要审计，不直接同步生成 8000 任务，也不在事务内等待 Redis。

### 8.2 可靠异步作业（JOB-01，后端主亮点）

MySQL 持久 `async_jobs` 作为轻量 outbox，不再增加独立消息表。API 只写数据库；Worker 内小型调度器定期扫描 `QUEUED/RETRY_PENDING` 或失联作业，向 BullMQ 提交。业务唯一键与数据库约束是幂等最终保障，BullMQ jobId 是第一层去重，不声称 exactly-once。

```mermaid
sequenceDiagram
 participant UI as React
 participant API as NestJS API
 participant DB as MySQL
 participant D as 作业调度器
 participant Q as BullMQ
 participant W as Worker
 UI->>API: 发布(planId, revision)
 API->>DB: 事务: 状态 PUBLISHING + async_job
 DB-->>API: commit(jobId)
 API-->>UI: 202 + jobId
 D->>DB: 查待派发作业(租约)
 D->>Q: add(稳定派发 ID)
 Q->>W: 执行批次
 W->>DB: 单批事务: upsert 实例/任务 + checkpoint
 W->>DB: 完整性核查，原子激活或失败
 UI->>API: 轮询持久作业状态
 API->>DB: 读取状态/计数
 API-->>UI: 真实进度
```

作业状态：QUEUED → RUNNING → SUCCEEDED 或 PARTIAL_SUCCESS（仅员工导入）或 FAILED；可恢复失败经授权重试重新进入 QUEUED。调度内部可用 RETRY_PENDING 表示暂时性派发失败。计划下发不允许 PARTIAL_SUCCESS 激活。建议数据库增加 `dispatch_attempt`、`lease_until`、`heartbeat_at` 以支持派发租约、处理失联及防止过期执行写回终态。调度器单实例即可起步，使用条件更新领取租约，避免以后多副本重复调度。BullMQ jobId 使用安全字符（不含冒号），例如 `${jobId}-${dispatchAttempt}`；同次派发重试保持 ID，业务重试增加 attempt；旧 attempt 的处理器在事务中核验当前 attempt，避免过期 Worker 改状态。Redis 不可用时作业仍保留 QUEUED；数据库写入成功但入队失败时自动重试。队列入队后进程崩溃：租约过期重新查询，稳定 jobId 去重，数据库唯一键保护业务事实。Redis 丢失队列时，巡检持久作业并重新派发，不把 Redis 当作唯一数据源。

计划发布执行：按冻结名单稳定排序分页处理，初始每批 50 员工（实际压测调节），Worker 并发初始 1–2，数据库连接池预算需与 API 协调。每批事务创建/查找学习实例与所有任务、写 job_items 完成检查点。使用唯一键和有选择的 upsert，禁止 `INSERT IGNORE` 吞掉非重复错误或重写已完成业务记录。失败重试仅处理未完成项；进度由已完成 item 计数或同事务增量计数得到，避免重试累加。作业最终核对每个成员存在且任务数、任务 ID 集合与模板一致；同一事务更新作业 SUCCEEDED、计划 ACTIVE 与日志。未激活计划对员工完全不可见，失败部分数据保留用于恢复。

故障分类：连接短暂失败/死锁使用有界指数退避（例如 3 次），业务校验/外键缺失等永久错误记录并终止，不无限重试。Worker 优雅关闭，停止领新作业并在合理超时内结束当前批；强杀后依靠检查点恢复。终态失效记录保留足够时间（首版拟 30 天），数据库中的业务与审计记录不随 Redis job 删除。运维恢复步骤见第 12 节。

导入：先验证文件格式与上限，再解析逐行校验、重复工号和权限；按批写入，每行结果持久化；插入与 item 成功标记同事务。相同 job 重试不会重复插入，另一个 job 遇重复工号报告冲突。导出：保存授权过滤条件和生成时间，Worker 执行重新鉴权，分页流式写临时文件，成功后原子改名并登记文件；失败清理临时文件。首版导出以生成时可见数据为准，不承诺跨所有分页的严格时点快照；结业档案本身不可变。文件下载再次鉴权并设置有效期。

### 8.3 阶段执行、实践审核与结业（LEARN-01/REVIEW-01/RESULT-01）

不开发通用流程引擎。每个员工学习实例的所有阶段和任务在发布时生成，首阶段 READY，其余 LOCKED。执行逻辑只需要检查阶段所有必修任务是否 DONE。所有完成/审核/关闭命令在事务内遵守固定锁顺序：计划行（普通完成可共享锁，关闭取排他锁）→ 学习实例行（排他锁）→ 任务行 → 提交记录。小规模首版可用普通排他锁简化，压测后再评估共享锁与争用；禁止无序锁导致死锁。关闭同样锁定计划，避免与最后一个任务完成竞态。

伪代码（不依赖具体 TypeORM 版本）：

```ts
await db.transaction(async tx => {
  const plan = await lockPlanForExecution(tx, planId);
  const instance = await lockInstance(tx, instanceId);
  const task = await lockTask(tx, taskId);
  assertOwnershipAndPermission(actor, plan, instance, task);
  assertPlanActiveAndTimeWindow(plan, action);
  // 根据 action 进行 READ 完成或导师审核；重放请求返回原结果
  // 同时验证 task.revision、任务类型、状态和当前 submission
  await applyValidatedTransition(tx, task, action);
  if (await allTasksDoneInStage(tx, instance.id, task.stageOrder)) {
    await unlockNextStageIfLocked(tx, instance.id, task.stageOrder);
  }
  const counts = await countTasks(tx, instance.id); // 首版每人<=100任务，真实计数优先
  await updateInstanceProgress(tx, instance.id, counts);
  if (counts.done === counts.total) {
    await archiveGraduationOnce(tx, instance.id); // 依靠 UNIQUE(instance_id) 避免重复归档
  }
  await appendSafeAudit(tx, actor, action);
});
// 成功提交后执行统计缓存失效；失败不回滚已提交业务结果
```

READ 完成必须在 IN_PROGRESS 且资源版本授权；PRACTICE 提交允许 IN_PROGRESS 或 REWORK，提交号在任务锁内生成并保持历史；导师只审核最新 SUBMITTED 提交，审核通过唯一约束与 revision 防双结论。请求幂等可使用资源状态/唯一约束结合 `Idempotency-Key`（按用户、命令、资源、key 保存请求摘要和结果；不同 payload 使用同 key 返回冲突）。过期与时间判断严格遵循 PRD：开始/确认/提交在截止前，导师可在宽限期内审截止前的提交；宽限期内退回不允许再次提交。所有任务完成后立即生成个人结业记录，不需等待其他成员。

关闭计划是有权限的显式操作，先校验全员完成或宽限已结束，再归档未结业成员并设 CLOSED。首版计划人数上限 1000，先用一条事务中批量 INSERT ... SELECT 生成缺失结果和更新状态，压测锁时间与回滚；不合格再改成持久关闭作业与 CLOSING 状态并更新 PRD，不私自改变状态机。

### 8.4 缓存、统计与数据库性能

原 `course_ids` JSON 改造为规范关系，避免应用层全量扫描；新业务统计由计划成员、实例、任务与结果计算。优先正确 SQL 与索引，再决定 Redis 是否必要。示意：

```sql
SELECT pm.dept_snapshot_id,
       COUNT(*) AS member_count,
       SUM(CASE WHEN tr.outcome = 'GRADUATED' THEN 1 ELSE 0 END) AS graduated_count
FROM plan_members pm
LEFT JOIN learning_instances li ON li.plan_member_id = pm.id
LEFT JOIN training_results tr ON tr.instance_id = li.id
WHERE pm.plan_id = :plan_id
  AND /* DataScopeService 生成的授权过滤条件，参数绑定 */ 1 = 1
GROUP BY pm.dept_snapshot_id;
```

上例 `1=1` 仅表示待替换的权限条件，不允许照抄成生产全量查询。统计避免多对多 JOIN 导致人数重复；缓存 key 包含计划、过滤、授权范围摘要和授权版本。Cache Aside：查询 miss 回源，TTL 加抖动（统计初值 30–60 秒），写事务成功后删除相关缓存或递增版本。并发 miss 与写后旧值回填可造成短暂陈旧，使用版本化 key 避免旧请求写入新版本，失效失败记录日志并靠短 TTL 或补偿收敛。看板允许明确的短暂延迟；审核、发布和授权判断必须使用数据库真实状态，不依赖看板缓存。

权限缓存与普通统计不同：敏感操作实时检查账号/权限版本及授权范围，Redis 不可用时安全回源；无法确认授权则拒绝。更新角色和数据范围时事务内更新 authz revision，提交后清缓存；缓存 key 按新 revision 构建，不能继续信任过期 JWT 中的权限声明。深分页首版用稳定排序 + offset；性能报告证明需要时再为导出/后台批处理使用 keyset pagination，不强行破坏前端跳页功能。

## 9. 安全、文件与可观测性

### 9.1 登录与会话

核查原双 Token 实现。目标是 Access Token 短时有效、Refresh Token 轮换与会话撤销；具体 TTL 以安全评审为准（例如 access 15min，refresh 7d）。Refresh Token 推荐 HttpOnly、Secure、SameSite Cookie，Access Token 内存存储；同源反代减少 CORS，refresh/logout 校验 Origin/CSRF 防护。若当前使用本地持久化，迁移需独立 PR 与兼容测试，不暗示已完成安全改造。服务端按会话 ID 保存刷新凭证哈希/版本、轮换原子化，处理并发、重放与撤销。密码使用已有安全哈希机制并核验配置，禁止明文日志；登录限流、默认演示密码不用于公开环境，初始化账号从部署 secret 注入并要求更改。

### 9.2 文件与输入安全

Excel/附件限制大小、扩展名、MIME 与实际格式；解析时限制行数、解压大小、列数，防止 zip bomb；拒绝危险路径，不执行宏或公式。首版导入 xlsx，拟上限 5MB/5000 行，压测后调整。导出使用安全字符串单元格处理 `= + - @` 等公式注入风险；HTML/Markdown 需清洗、限制链接协议；上传随机对象键、目录不可执行、权限下载，不公开目录列表。不保存真实员工身份证、手机号等非必要信息。日志仅记录脱敏必要字段。文件保留期限拟 30 天（导出）、原始导入按运维策略清理；历史课程与审核附件保留至关联业务归档策略允许删除。

### 9.3 日志、健康与监控

API 生成 requestId（不信任未验证的客户端值），传播至日志、作业与审核事件；JSON 日志包含 route、status、duration、actorId（脱敏/必要）、jobId、planId、errorCode；不含 Token、密码、员工文件正文。关键日志保留轮换；业务审计持久保存。`/health/live` 仅检查进程，`/health/ready` 检查数据库、迁移状态及必要依赖；Redis 故障下允许已定义的数据库回源与作业持久化，健康状态与降级状态需明确，不能让全部功能误判为正常。Worker heartbeat 与最老排队时间、失败数可通过受权运维端或日志检查。

首版监控 API 错误率、P95、数据库连接池、容器 CPU/内存、Redis 内存、作业队列等待和执行时长、磁盘容量。可先用结构化日志、Docker stats、数据库慢查询和健康检查，之后再增加专门指标栈。无需为了“企业级”立刻部署整套 Prometheus/Grafana。

## 10. 测试策略与可验收性能实验

### 10.1 测试分层与需求追踪

| 层级 | 工具/环境 | 必测内容 |
|---|---|---|
| 前端单元/组件 | Vitest + Testing Library | reducer、拖拽动作、校验、撤销、保存队列、请求竞态、权限显示 |
| 后端单元 | 现有测试框架 | 状态转换、授权决策、日期边界、统计口径、失败分类 |
| 集成 | Nest 应用 + 隔离 MySQL/Redis，Supertest | migration、唯一约束、事务、并发审批、发布、授权、队列 |
| E2E | Playwright + 测试 Compose | HR、主管、导师、员工全链路、刷新恢复、越权、文件 |
| 性能 | k6、EXPLAIN ANALYZE、React Profiler、Lighthouse | 接口 P95、作业处理、前端渲染和资源体积 |
| 故障恢复 | 独立测试环境，受控停机/注入错误 | Worker 崩溃、Redis 断连、重复消费、DB 短暂失败、恢复核对 |

单元测试允许 mock；涉及事务、约束和 Redis 的集成必须使用真实 MySQL/Redis（测试库），不能仅 mock repository。测试脚本须检查环境，拒绝连接生产库。数据使用固定随机种子和 UTC 时间，时间边界用可注入 Clock，避免等真实日期。测试通过后保存报告、commit、环境、失败截图和日志（脱敏）。

| 测试 ID | 对应 UAT / 需求 | 执行方式 | 断言 |
|---|---|---|---|
| T01 | UAT-01/11 ORG/AUTH | 两部门多角色请求列表、详情、更新、导出；撤权、禁用 | 无越权；旧权限失效；历史保留 |
| T02 | UAT-02 RES/PATH-02 | 发布 V1、V2 并查看旧计划；直接修改已发布版本 | 旧内容不变；非法修改 409/422 |
| T03 | UAT-03 PATH-01 | reducer 单测 + E2E 排序、跨阶段、撤销、刷新、网络失败、两窗冲突 | ID、顺序、结构、revision 正确，无静默丢失 |
| T04 | UAT-04 PLAN-01 | 驳回/撤回/通过，20 并发审批同一 revision | 仅一次成功状态与审批记录，其他明确冲突 |
| T05 | UAT-05 PLAN-02/JOB | 1000×8，重复发布，处理中停止 Worker，再启动 | 1000 实例、8000 任务；集合一致；ACTIVE 前员工不可见 |
| T06 | UAT-06 LEARN | 跳过阶段、重复确认、访问他人任务、并发完成同阶段最后两项 | 非法操作拒绝；下一阶段只正确解锁；进度准确 |
| T07 | UAT-07 REVIEW | 退回重提、审核旧提交、并发两个审核、重放 | 最新提交一次结论；历史保留；不重复 DONE |
| T08 | UAT-08 RESULT | 模拟截止和宽限前后、最后完成与关闭并发 | 结业/未结业每实例最多一条；关闭后不修改 |
| T09 | UAT-09 DASH | 固定小样本手算与 SQL 核对；缓存失效、空数据 | 分子分母准确；符合授权；短时延迟符合约定 |
| T10 | UAT-10 JOB | 5000 行含非法值/重复工号，导出与授权下载 | 成功与失败行可核对，重试不重复，文件无越权 |
| T11 | AUTH 基础 | 20 个并发 401、刷新失败、登出与在途请求、写操作重放 | 单标签一次有效续期；状态清理；无重复写入 |
| T12 | 查询与体验 | 快速切换过滤、反序网络响应、翻页全选、预览变化 | 最新筛选结果正确、范围清晰、名单冻结无误 |
| T13 | UAT-12 交付 | CI、数据库迁移、健康检查、冒烟、恢复演练 | 版本可追踪；恢复路径有效 |
| T14 | JOB 异常 | 入队前 Redis 断连、入队后进程退出、旧 attempt 重放 | DB 保留作业，恢复后最终一致，无旧任务覆盖新状态 |
| T15 | 输入安全 | XSS Markdown、超大/伪装文件、公式注入、SQL 排序非法字段 | 拒绝或安全呈现；日志无秘密 |

### 10.2 性能目标、数据与测量规则

以下为初始验收假设，必须在固定环境实测后调整。开发机建议记录 CPU/RAM、Node、MySQL/Redis 版本、镜像和 commit；数据库生成 10 万历史员工、1000 人活跃计划、3 阶段 8 任务，编排器单独 10 阶段 100 任务。10 万员工用于列表与统计测试，不代表真实部署用户量。固定数据集、请求路径、并发、预热与采样窗口，对比旧方案和新方案，至少 3 轮；记录 P50/P95/P99、失败率、吞吐、CPU/RAM 和数据库查询计划。不要只报告最佳一次。

| 实验 | 初始通过条件（待实测） | 方法与证据 |
|---|---|---|
| P01 员工查询 | 10 万行，20 VU 持续 2 分钟，P95 ≤ 500ms、错误率 <1%（非故意业务错误） | k6、慢查询、EXPLAIN ANALYZE，对比联合索引前后 |
| P02 看板 | 相同过滤下，热缓存 P95 ≤ 300ms；与冷查询结果一致（允许文档约定延迟） | 分别冷/热压测、命中率、失效验证 |
| P03 发布作业 | API 受理 P95 ≤ 1s（已冻结名单）；1000×8 下发总耗时初始目标 ≤120s，最终无重复或漏发 | 作业日志、CPU/连接池、DB 核对、杀 Worker 重试 |
| P04 编排交互 | 100 任务下属性修改无明显长任务，Profiler 优化后 commit 与耗时改善，目标单次常用更新 P95 ≤ 50ms（约定测量环境） | 保存 trace，对比整体订阅和局部订阅；拖拽人工/自动化回归 |
| P05 首屏 | 测量冷/热缓存 LCP、JS gzip、请求数；目标相较 M0 基线不无理由退化 | Chrome/Lighthouse 固定网络与 CPU；报告新功能增加的包体及取舍 |
| P06 导入 | 5000 行导入返回 202，最终所有有效行与失败行可核对；无长时间阻塞 API | 同时跑普通查询和导入，比较 API P95/内存 |

P95 表示 95% 请求耗时不超过该值，不等于每个请求都满足。上线机器配置和本地基准不同，不能将本地数据直接宣称为生产指标。每个未达标实验先分析根因，再决定优化或合理调整范围；若目标改变，记录 ADR、原因和最终实际结果。

数据库核对示意（以具体实体字段为准）：

```sql
SELECT COUNT(*) FROM plan_members WHERE plan_id = :p;
SELECT COUNT(*) FROM learning_instances li JOIN plan_members pm
 ON pm.id = li.plan_member_id WHERE pm.plan_id = :p;
SELECT COUNT(*) FROM learning_tasks lt JOIN learning_instances li ON li.id = lt.instance_id
 JOIN plan_members pm ON pm.id = li.plan_member_id WHERE pm.plan_id = :p;
SELECT instance_id, template_task_id, COUNT(*) AS n FROM learning_tasks
 GROUP BY instance_id, template_task_id HAVING COUNT(*) > 1;
```

仅总数正确不足以证明无漏发，还要逐个成员核对完整任务 ID 集合，并核对学习实例、任务和结业记录唯一约束。

## 11. 缺陷定位、修复和回归流程

缺陷不是“改完就算”。每条缺陷登记编号、关联需求/测试、环境和 commit、严重级别、复现步骤、预期/实际、requestId/jobId、截图/日志、根因、修复 PR、回归测试。P0 阻断（越权、数据丢失、重复写入、核心流程不可用），P1 重要功能不正确或性能严重退化，P2 一般体验。个人项目也保留 Issue 历史。

| 症状 | 定位方法 | 修复方向 | 回归要求 |
|---|---|---|---|
| 列表搜索闪回旧结果 | DevTools Network 比较请求/响应顺序、Query key、AbortSignal | key 包含完整筛选条件；取消旧请求；禁止旧响应写入新页面 | 反序响应测试 T12 |
| 拖拽卡顿 | Performance 长任务、React Profiler 看 commit 和渲染范围 | 稳定 ID、局部订阅、拆组件，减少高频全树变更 | 同数据 P04 + 排序回归 |
| 草稿保存丢失 | 比对 editSeq、revision、请求日志与返回顺序 | 单飞保存、后续合并、冲突暂停、恢复机制 | T03 网络失败/两窗冲突 |
| 多次刷新 Token | 检查请求拦截器、refresh 调用次数、会话版本 | 共享 Promise、重放限制、失败清理，跨标签单独验证 | T11 并发/登出 |
| 接口慢 | Network TTFB、API trace、慢 SQL、EXPLAIN ANALYZE | 先修 N+1/索引/查询，再考虑缓存；分别测冷/热 | P01/P02，数据一致性核对 |
| 重复发布或重复任务 | 追踪业务 key、job attempt、事务、唯一索引 | 条件更新、业务幂等、唯一约束、事务检查点 | T04/T05/T14 并发与重放 |
| 作业卡住 | 查 DB job 状态、lease、heartbeat、Redis 队列、Worker 日志 | 恢复依赖、过期租约再派发、有限重试，不手改 ACTIVE | T05/T14，逐成员核对 |
| 权限越界 | 对比权限码、授权范围、资源归属，检查详情/导出漏过滤 | 统一授权服务，权限版本更新，删除绕过路径 | T01 全操作覆盖 |
| 看板数字不正确 | 固定小样本手算、JOIN 重复、分母、缓存 key | 修聚合 SQL 与统计口径、刷新缓存 | T09 统计/权限回归 |
| 关闭后还能提交 | 查服务端时钟、计划/实例锁顺序、时间判断 | 事务内锁与时间校验；限制非法转换 | T08 边界/并发 |

修复步骤：复现 → 添加失败测试 → 根因分析 → 最小修复 → 单元/集成/E2E → 必要性能复测 → PR 自审 → CI → 测试环境验证 → 关闭缺陷。临时绕过不应标记根治。无法复现时保留日志并记录缺失证据，不宣称已解决。任何修复涉及数据变更都需 migration 或可审计补偿脚本，禁止直接删行掩盖问题。

## 12. 研发协作、CI/CD、部署与运维

### 12.1 企业式研发流程（个人项目适配）

产品需求评审（需求 ID、优先级、验收）→ 技术方案评审（ADR、接口、表、状态、风险）→ Issue 拆解 → feature branch → 编码与自测 → PR 自审/有协作者时 Review → CI 通过 → 合并 main → 构建不可变镜像 → 测试环境 → UAT/发布确认 → 生产部署 → 冒烟与复盘。个人项目明确是自审，不伪造多团队审批或客户 UAT。

分支策略：main 保持可交付；短分支如 `feat/plan-approval`、`fix/editor-save-race`、`refactor/employee-schema`。M0 打旧版 tag；每个里程碑合并可运行代码。Issue 模板包含需求 ID、背景、范围/非目标、设计链接、验收条件、测试、迁移/回滚。PR 描述影响范围、截图、测试证据、DB/接口变更、潜在风险；保护 main，能配置时启用必须通过的 CI 检查，不直接 push 未验证代码。

提交示例：`feat(training): implement plan approval state transitions`、`test(jobs): verify publish recovery after worker restart`。ADR 至少记录：001 保留模块化单体、002 阶段编排取代 DAG、003 DB 作业记录解决双写、004 版本快照、005 轮询而非 WebSocket。

### 12.2 CI/CD 设计

PR 检查：锁定依赖安装 → 前端 lint/typecheck/unit/build → 后端 lint（若已有或补充）/typecheck/unit/build → MySQL/Redis 集成 → migration 验证 → E2E 关键闭环 → 保存测试产物。CI 用隔离服务和测试凭证；检查 secret 与依赖漏洞，记录实际风险。性能与破坏性故障注入在专用测试环境执行，不要求每次 PR 跑全量压测。已有 npm scripts 以 M0 核对为准，缺失命令由对应 PR 新增，不能假装已存在。

合并 main 或打 release tag 后构建 Web/API 镜像并推送 GHCR，使用 commit SHA/tag/digest，不以 `latest` 作为唯一发布标识。Worker 与 API 共用同一镜像版本。部署流水线将 CI 构建和生产发布分离；通过 GitHub 环境保护或手动 workflow dispatch 控制上线，SSH 密钥、GHCR read 权限和 DB secret 放安全位置，不写入仓库、前端 bundle 或日志。部署账户最小权限；限制并发发布。

### 12.3 部署拓扑与资源约束

结合你当前已有的 Nginx、Docker、子域名部署方式，建议 `eltd.whwust.com`（尚未创建 DNS/验证证书）。宿主 Nginx 终止 HTTPS，转发至 ELTD Web 容器的回环地址端口（例如 8083，实际先确认空闲）；Web 容器将 `/api/` 转发到内部 API。MySQL、Redis、API、Worker 不暴露公网。沿用已有 WordPress、question、AI Workspace 的独立 Compose project，不与其复用数据库密码、Redis key 空间或数据卷；不覆盖其 Nginx 配置。

开发 Compose 推荐包含独立 MySQL、Redis 便于复现；原仓库 Compose 连接宿主 MySQL，不应直接覆盖。生产可选独立 MySQL/Redis 服务或已有受控实例的独立数据库/ACL（按资源审计决定），队列 Redis 建议专用实例及 `noeviction`、持久化与内存预算，避免普通缓存逐出导致队列丢失。现有 2 vCPU/2GB 机器若同时运行 WordPress、AI Workspace 与 ELTD，可能无法可靠承载全部进程和压测；部署前 `free -h`、`docker stats`、磁盘检查，限制并发/连接池，必要时升级或另用机器。不要在该生产机直接执行 10 万数据压测。

目标 Compose 服务（示意，不是可直接运行的配置）：

```yaml
services:
  web:
    image: ${ELTD_WEB_IMAGE}
    ports: ["127.0.0.1:8083:80"]
    restart: unless-stopped
  api:
    image: ${ELTD_API_IMAGE}
    env_file: .env.prod
    command: ["node", "dist/main.js"]
    restart: unless-stopped
    volumes: ["uploads:/app/data"]
  worker:
    image: ${ELTD_API_IMAGE}
    env_file: .env.prod
    command: ["node", "dist/worker.js"]
    restart: unless-stopped
    volumes: ["uploads:/app/data"]
volumes:
  uploads:
```

此片段假定 DB/Redis 的受控网络与连接配置已另行完成、镜像命令已按实际 build 路径核实；完整 compose 必须增加网络、健康检查、启动依赖/重试、资源与日志约束、持久化和备份配置。生产数据库 migration 由单次受控命令运行，API/Worker 不同时抢跑 migration。

### 12.4 发布与回滚 Runbook

1. 确认 P0 UAT、CI、迁移演练、备份恢复已通过，记录旧镜像 digest、数据库版本和配置。检查可用空间、依赖与目标端口。
2. 备份数据库、上传文件与部署配置（密钥单独安全保存）；涉及不兼容变更先停止写入与 Worker，等待当前作业检查点。
3. 拉取目标镜像，执行单次迁移并核对 schema；失败不继续部署。保留旧镜像，确认新旧兼容。
4. `docker compose -p eltd up -d`（实际目录和 env 文件需核对）；检查容器健康和日志；宿主 Nginx `nginx -t` 成功后再 reload。
5. 验证 HTTPS、登录、权限、计划列表、任务中心，使用独立测试组织或不污染真实业务的冒烟操作；观察错误率、内存、作业和磁盘。
6. 发布失败先停止有问题的新写入，判断是镜像/配置还是数据库兼容问题。兼容 schema 可切回旧 digest 并重启；不兼容时按事先演练的前向修复/恢复计划处理，不能直接覆盖新数据。记录发布失败原因、影响和修复 PR。

常见故障处置：Redis 不可用时检查连接/磁盘/内存，DB 中待派发作业保留；恢复 Redis 后巡检重派。Worker 崩溃检查容器日志与作业 heartbeat，启动后恢复未完成项；不能为让界面好看手工设置 SUCCEEDED。磁盘满先暂停导入导出、排查日志及过期临时文件，保留业务文件与备份，不执行无范围的 Docker prune。DB 不可用时 API 返回明确不可用，停止写入并检查连接与恢复，禁止切换到虚构数据。

## 13. 开发任务拆解与里程碑验收

| Issue | 需求 | 主要任务 | 依赖/出口条件 |
|---|---|---|---|
| ELTD-00 | 全部 | M0 基线、备份、测试、ADR、schema/API 清单 | 原版可复现；风险记录 |
| ELTD-01 | ORG-01/AUTH-01 | 员工/部门/岗位/绑定、权限范围、数据迁移 | T01 |
| ELTD-02 | RES-01 | 课程版本、资源安全、旧资料迁移 | T02 资源部分 |
| ELTD-03 | PATH-01/02 | 编辑器、状态、草稿接口、版本发布 | T02/T03 |
| ELTD-04 | PLAN-01 | 人员选择、冻结、一级审核、状态机 | T04/T12 |
| ELTD-05 | PLAN-02/JOB-01 | DB 作业、调度器、Worker、下发、任务中心 | T05/T14 |
| ELTD-06 | LEARN-01/REVIEW-01 | 员工端、阶段解锁、实践审核与完成证据 | T06/T07 |
| ELTD-07 | RESULT-01/DASH-01 | 结业/关闭、真实看板、统计权限 | T08/T09 |
| ELTD-08 | JOB-01 | 复用/重构导入、导出、文件权限 | T10/T15 |
| ELTD-09 | AUTH/工程质量 | 登录回归、状态拆分、性能基准与缺陷修复 | T11、P01–P06 |
| ELTD-10 | 交付 | CI/CD、迁移、部署、Runbook、演示与复盘 | T13/全部 P0 UAT |

推荐先完成小规模模板→计划→员工任务的垂直切片，在集成环境中实现最终异步发布，再完成容量、统计与交付。不要先写满所有 CRUD 再联调核心链路。每个 Issue 的完成定义：代码、测试、接口/文档更新、权限、错误处理、CI 与验收证据齐备。

## 14. 面试亮点与可证明的成果

### 14.1 核心亮点对应业务，而不是技术清单

| 方向 | 实际问题 | 方案与可展示证据 |
|---|---|---|
| 前端 1 复杂交互 | HR 配置多阶段培养计划费力，易丢草稿 | dnd-kit、规范化状态、撤销/重做、自动保存/冲突；演示与 T03/P04 |
| 前端 2 数据管理 | 搜索竞态、跨页批量选择、重复请求 | Query/Zustand 分工、AbortSignal、URL 状态、预览/快照；T12/P01 |
| 前端 3 工程交付 | 多角色复杂流程难维护和回归 | 权限路由、OpenAPI 类型、Vitest/Playwright、CI、包体报告 |
| 后端 1 业务一致性 | 重复审批、课程变更、阶段并发完成 | 状态机、事务/版本、快照、锁、唯一约束；T02/T04/T06–08 |
| 后端 2 异步可靠性 | 大量下发、导入导出、进程崩溃 | BullMQ + DB 持久作业、独立 Worker、检查点、幂等；T05/T10/T14/P03 |
| 后端 3 权限与性能 | 跨部门访问、看板重复查询、旧 JSON 关联 | 组织级数据范围、关系表/索引、真实统计、缓存版本；T01/T09/P01–02 |

### 14.2 高频追问及答题思路

| 问题 | 回答主线 |
|---|---|
| 为什么不做 React Flow？ | 首版只有顺序阶段、阶段内并行；嵌套拖拽已覆盖需求，降低定义与执行复杂度；未来有任意依赖再引入图模型 |
| Zustand 和 Query 为什么同时使用？ | 服务器资源有缓存失效与请求生命周期；编排器是客户端编辑状态；表单与 URL 各司其职 |
| 如何避免自动保存覆盖新内容？ | editSeq、单请求在途、最新快照排队、revision 条件更新，409 保留本地数据 |
| 为什么人员全选不拉全量 ID？ | 前端表达范围，后端校验并重新计算；预览防变化、提交冻结名单；不是单纯省流量 |
| 如何防重复审批？ | 条件更新/行锁、版本校验、同事务审批记录；并发测试验证只产生一个有效结果 |
| 为什么发布用队列？ | 受理与重计算解耦、批处理、限流和恢复；小批次可同步但统一入口便于可靠性，队列不是为了提高单条写入速度 |
| DB 提交成功而入队失败怎么办？ | DB 作业同事务保存，调度器重试、租约与稳定 ID、唯一约束；说明最终一致而非 exactly-once |
| Worker 中断后如何恢复？ | 业务数据与 checkpoint 同批事务、未完成项重试、旧 attempt 防护、完整性核对后激活 |
| 如何防越权？ | JWT 只是身份，操作权限、数据范围、资源关系三层检查；详情/导出/审核同样约束 |
| Redis 挂了还能运行吗？ | 权限安全回源或拒绝；看板可回源/降级；作业记录留 DB，队列恢复再派发；不承诺所有功能完全可用 |
| 为什么不使用微服务？ | 单企业、单开发者、共享事务需求，模块化单体 + 独立 Worker 足够；微服务会引入网络一致性与运维成本 |
| 如何证明优化有效？ | 同环境、数据、commit、固定负载对比，P95/错误率/Profiler/SQL 计划；记录失败与权衡，不报未经测量的数字 |

### 14.3 建议交付演示与简历目标

演示约 5–8 分钟：展示旧版问题与新核心流程，HR 编排和草稿恢复，审批后下发，员工学习、导师审核、结业和真实统计，最后展示故障恢复测试和 CI。若现场资源有限，使用录制的压测/故障报告，不在线上演示库破坏系统。简历只写已经实现且能解释的功能；性能优化用实测结果替换下面占位符，不预先填写百分比。

- 复杂交互：实现阶段式培养模板编排器，通过稳定 ID、规范化状态与局部订阅管理多层拖拽、撤销重做、草稿恢复及并发冲突；以 `[实测场景与指标]` 验证渲染优化。
- 高性能数据管理：分离服务端与客户端状态，支持请求去重/取消、跨页批量选择及授权名单冻结，优化员工管理体验。
- 业务可靠性：基于固定状态机、版本快照、事务与并发控制，构建审核发布、阶段执行与培养结果归档闭环。
- 异步任务：采用 BullMQ 与持久作业记录实现批量任务下发、导入导出、检查点和失败恢复，通过 `[实测人数/任务数/异常注入结果]` 验证幂等与完整性。
- 企业级工程：组织数据权限、OpenAPI 契约、自动化测试、数据库迁移、容器部署与 CI/CD，交付可追踪版本和测试报告。

## 15. 风险登记与最终评审

| 风险 | 应对 |
|---|---|
| 首版范围失控 | 固定两种任务、顺序阶段、单级审核；考试/规则/多租户后续迭代 |
| 旧代码实际实现与文档不符 | M0 运行审计；先验证复用能力，再修改技术设计 |
| 历史账号/课程关系不清 | 保留旧库及来源映射，人工确认，不自动伪造绑定 |
| 复杂并发和权限错误 | 事务、统一授权、唯一约束、真实集成与故障测试 |
| 2GB 机器资源不足 | 本地压测，生产资源审计、独立部署或升级 |
| 独立开发缺少真实用户反馈 | 使用明确 UAT、模拟角色和可用性测试；如有同学试用则如实记录反馈 |
| 指标不达标 | 记录基线、根因、修复及复测；目标调整须更新 PRD/TDD |

文档评审通过后从 ELTD-00 开始，不直接从新 UI 页面开工。若需要修改核心规则（例如升级考试、并行分支、已发布计划人员调整），先修订 PRD 与 TDD 再实施。

## 16. 参考资料

- [EduFlow 公开仓库](https://github.com/3129758446/eduFlow-course-admin)：现状参考，实际 commit 待 M0 固定。
- [React 文档](https://react.dev/)、[Zustand](https://zustand.docs.pmnd.rs/)、[TanStack Query](https://tanstack.com/query/latest/docs/framework/react/overview)、[dnd-kit](https://dndkit.com/)：实现时按 lockfile 兼容版本核查 API。
- [NestJS](https://docs.nestjs.com/)、[TypeORM](https://typeorm.io/)、[BullMQ](https://docs.bullmq.io/)、[MySQL 8.0](https://dev.mysql.com/doc/refman/8.0/en/)、[Redis](https://redis.io/docs/latest/)：事务、队列与缓存实现参考。
- [Playwright](https://playwright.dev/)、[Vitest](https://vitest.dev/)、[k6](https://grafana.com/docs/k6/latest/)、[GitHub Actions](https://docs.github.com/en/actions)、[Docker Compose](https://docs.docker.com/compose/)：质量与交付参考。

配套产品设计：[ELTD-PRDv0.1.md](ELTD-PRDv0.1.md)。
