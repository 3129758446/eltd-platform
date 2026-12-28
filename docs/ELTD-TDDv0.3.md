# ELTD 企业培训与人才发展一体化平台

## 技术设计与研发交付方案（TDD）

| 属性 | 内容 |
|---|---|
| 项目 | ELTD / `eltd-platform` |
| 文档版本 | V1.3 春招交付设计基线（待评审，目标产品 V1.0） |
| 日期 | 2026-12-17 |
| 需求依据 | [ELTD 产品需求与设计文档](ELTD-PRDv0.3.md) |
| 代码来源 | [EduFlow 原仓库](https://github.com/3129758446/eduFlow-course-admin) |
| 架构 | React SPA + NestJS 模块化单体 + 独立 Worker + MySQL + Redis |
| 用途 | 方案评审、开发、接口联调、测试、部署、运维、项目复盘 |

> 本文是拟实施的技术设计，所有新接口、表、测试和部署配置是目标方案，不代表原仓库已具备这些实现。原仓库未在本次任务中完整克隆运行或检查数据库；M0 必须固定 commit、核实依赖和代码后再实施。性能数字均为验收目标，实际结果必须由测试报告提供。

## 0. 本次修订决策与实施边界

配套 PRD V1.3 春招交付设计基线（目标产品 V1.0）。用户确认 Redux 技术路线：Redux Toolkit（RTK）+ React Redux + RTK Query，保留 Axios 并适配 baseQuery，不再引入 Zustand 或 TanStack Query。以春招前端/全栈面试为主、真实服务器上线为硬交付目标。本版是设计方案，不是代码审计或已经完成的功能。新仓库 `eltd-platform`、独立数据库和独立接口，不承担 EduFlow 数据迁移、旧 API 兼容或 Koa/SQLite 适配。

| 能力 | P0 发布要求 | P1/P2 增强 |
|---|---|---|
| 业务模式 | 快速培训仅 READ 单阶段且授权直接发布；阶段培养固定一级审批 | 更多审批政策、个人延期/补人/已激活取消 |
| 前端 | 双布局、RTK、拖拽、手动/自动保存/revision、撤销重做、跨页选择、真实进度 | 未保存本地恢复 |
| 异步 | BullMQ、单 Worker、MySQL 持久作业、定期派发与人工恢复、检查点、幂等、完整性 | 自动失联巡检、分布式租约/心跳、多 Worker 自动恢复 |
| 业务结果 | 结业/未结业、个人培养档案与完成培训标签 | 能力模型/考试 |
| 缓存 | 优先验证字典与统计读性能；权限实时校验，队列 Redis 独立预算 | 实测后增加缓存与版本化策略 |
| 工程 | 业务安全/事务/故障恢复、CI、E2E、至少三项实测优化对照、HTTPS 部署 | 更大规模基准、完整性能和故障矩阵 |

M0–M2 为内部及受控线上 MVP；M2 必须使用真实 MySQL/Redis/BullMQ 完成小批量可靠异步发布与首次受控 HTTPS 部署，M3-A/B 深化前后端技术，M4 正式发布、实测和面试交付。同步下发仅作隔离本地性能对照，不是 M2/正式 API 的替代入口。涉及正确性、安全、权限或数据不丢失的测试不能因为高级机制延期而省略。

## 1. 设计目标与原则

核心业务为快速培训（授权直接发布）或阶段培养（模板及固定一级审核）→ 统一异步批量下发 → 员工阅读与实践 → 必要的导师审核 → 结业与培养档案。以业务正确性、权限、恢复能力和可测试性为先，不引入为了技术而技术的复杂度。

- 复用原 EduFlow 的登录认证、RBAC、CRUD、Markdown、新项目数据库 Migration 经验、Redis/BullMQ（经验证后；此前公开依赖抽查未确认）、UI 布局与部署经验。
- 不开发 DAG、通用工作流、多租户、微服务集群、Kafka、Kubernetes、AI、考试引擎；仅用固定顺序阶段执行，阶段内任务并行。
- MySQL 是业务事实与作业记录的来源；Redis 是按需缓存及队列基础设施（刷新会话事实由 MySQL 保存），不将队列状态当作唯一业务状态。
- 业务状态变更只经 Service 显式命令，禁止直接开放任意 status 的通用更新接口。
- 先构建小规模可运行闭环，再扩展容量、质量、上线交付；不能用 mock 接口或伪造图表代替最终验收。

## 2. 旧代码复用审计与新工程初始化

### 2.1 已知事实与待验证项

公开 README 显示原项目采用 React 19、TS、Vite、React Router、Zustand、Axios、Ant Design、ECharts；默认后端为 NestJS、TypeORM、MySQL 8，列出 Redis 与 BullMQ。API 入口为 `client/src/api.ts`，请求封装为 `client/src/utils/request.ts`；业务 store 按 auth/course/student/summary/dashboard 划分；数据库关闭 synchronize，使用 migrations；旧 `server` 和 SQLite 迁移脚本保留。原 Compose 使用宿主机 MySQL，前端 Nginx 代理 `/api`。这些是公开文档描述，实际提交与环境以 M0 审计为准。

| 对象 | 初步判断 | M0 实际验证事项 |
|---|---|---|
| 登录与 RBAC | 复用优先 | Access/Refresh 生命周期、存储位置、并发刷新、撤销、账号禁用测试 |
| 员工/课程旧关系 | README 明示 JSON 关系技术债 | 仅理解旧实现；新业务重新设计关系表，不读取或转换旧业务数据 |
| 旧 Zustand 与 API | 重建状态层 | 原 store 仅作逻辑参考，提取可复用纯函数及组件；新项目统一 RTK/RTK Query |
| 学习记录与看板 | 改为真实业务数据 | 核对来源、统计口径、是否有补齐逻辑 |
| Redis/BullMQ | 简历与 README 提及 | 检查队列注册、Worker、重试、并发、幂等、进度和 Redis 持久化配置 |
| 文件上传 | 存在安全改进空间 | 校验文件类型、大小、路径、防越权下载、数据卷 |
| 测试与 Migration | README 记录后端契约等测试 | 核对存在的 scripts，验证可复用测试及新库建表方法；不运行旧数据迁移 |
| Compose | 延续反代思想 | 核查现有端口、宿主机 DB、Redis 连接、网络与启动顺序 |

### 2.2 最新静态审计线索（待本地复核）

根据用户提供的后续本地代码评审报告（本次未访问 D:/DeskTop 工作区），有以下更具体的线索。记录为“评审报告所述”，不得当作本次已独立验证或已运行通过的结论。M0 固定当前新旧 commit，核对路径与代码，并记录静态证据及实际运行结果。

| 报告所述能力 | 复用决策 | 必做验证 |
|---|---|---|
| Axios 共享 refreshPromise | 复用认证机制；改造为 RTK Query 自定义 Axios baseQuery | 同标签并发 401、失败重放限制、取消与切换账号 |
| MySQL 刷新会话（报告指向 server/src/auth/auth.service.ts） | 保留 MySQL 会话事实；验证哈希、轮换、撤销 | 并发刷新、会话禁用、重放、过期 |
| Redis 缓存代码存在 | 仅复用经验证的基础设施，不复制无效缓存策略 | TTL、失效、断连降级、权限隔离 |
| 后端 package.json 暂未见 BullMQ | 默认按新功能开发，不承诺已有实现 | 核对依赖、队列注册及消费者；记录实际发现 |
| recent-learning-activity.service.ts 存在随机活动补齐（报告所述） | 不复用此统计逻辑；新看板只使用真实业务记录 | 空数据、分母为零、手算核对 |

审计结果模板：来源仓库及 commit / 文件与行号 / 静态发现 / 是否运行 / 命令与结果 / 复用或重建决策 / 缺陷及风险。保存到 docs/baseline，不记录密钥。历史 README 与用户本地报告可能对应不同版本，不强行合并成一个事实。

### 2.3 M0 操作清单

当前已有独立 ELTD 工作区和相邻 EduFlow 参考仓库。已固定两个本地 commit，实际值与待完成的 CI 出口见 [M0 开发记录](ELTD-DEV-LOG.md)。下列命令适用于尚未建立工作区的环境。

```bash
# 在开发机将旧仓库检出为只读参考工作区（已有则复用，不覆盖）
git clone https://github.com/3129758446/eduFlow-course-admin.git eduflow-reference
git -C eduflow-reference rev-parse HEAD
# 在相邻位置初始化真正的新仓库
mkdir eltd-platform
cd eltd-platform
git init -b main
# 在此处生成新工程 client/ 与 server/，创建新仓库后设置其 remote
```

固定旧参考 commit，检查实际 package.json、lockfile、路由、认证、权限、组件、测试及依赖。仅复制通过复用审计的代码到新工程，记录来源路径/commit、依赖、必要改动和测试；不把旧 `.git`、Koa、SQLite、旧数据、旧环境密钥或完整历史接口复制到新项目。先确认旧仓库授权及第三方依赖许可。新项目独立 `.env.example`、`eltd_platform_db`/`eltd_test` 数据库、Compose project、CI、lockfile；不连接旧项目数据库。候选组件测试失败先登记再修复或重写，禁止凭文档声称可复用。基线证据保存于 `docs/baseline/`（脱敏）。

| 候选来源 | 复用策略 | 最低验证 |
|---|---|---|
| 登录、Axios、RBAC | 选择性复制并重构新权限范围 | 20 并发 401、登出、禁用、跨部门访问 |
| 布局、表格、表单、Markdown | 复用通用组件及样式 | 新工程 build、交互与 XSS 检查 |
| 分类与课程管理 | 复用 CRUD 思路，重建版本实体及 API | 新库 migration、历史版本不变 |
| 学生、选课、学习记录、看板 | 不复制业务数据与旧业务逻辑；只选通用组件 | 新模型与真实统计 |
| Redis/BullMQ | 检查实际实现和依赖；不存在则按新方案搭建 | 持久化、重试、断连和重复消费 |
| 旧 Koa/SQLite | 不纳入 | 新仓库无对应依赖及运行入口 |

## 3. 总体架构与技术选型

```mermaid
flowchart TD
 U[HR / 主管 / 导师 / 员工] --> N[宿主机 Nginx HTTPS]
 N --> W[Web 容器 Nginx + React SPA]
 W -->|/api| A[NestJS API]
 A --> M[(MySQL 8 业务 / 作业 / 审计)]
 A --> R[(Redis 按需缓存 / BullMQ)]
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
| 客户端状态 | Redux Toolkit + React Redux | createSlice、Immer、createEntityAdapter、Selector、Listener Middleware；认证、编排器、必要共享 UI |
| 服务端状态 | RTK Query（@reduxjs/toolkit/query/react） | 单 baseApi、injectEndpoints、查询缓存、Tag 失效、轮询及分页；不重复引入其他查询库 |
| 交互 | dnd-kit（新增） | 阶段/任务拖拽及键盘交互，使用稳定 ID |
| HTTP | Axios + RTK Query 自定义 baseQuery + NestJS Swagger/OpenAPI | 经审计复用双 Token；统一错误、AbortSignal、类型、重放保护 |
| 数据可视化 | ECharts | 使用真实统计；图表模块按需加载 |
| 后端 | NestJS + TypeORM + MySQL 8 | 现有模块化单体，显式事务和 migration |
| 缓存与队列 | Redis + BullMQ | 权限/字典/看板缓存与持久异步处理 |
| 文件 | 本地持久化卷 + 授权下载 | 首版单机够用，后续再迁移 OSS/MinIO |
| 测试 | Vitest、React Testing Library、Playwright；现有 Nest 测试框架 + Supertest（核查后接入）；k6 | 单元、集成、E2E、性能、故障恢复 |
| 交付 | GitHub Actions、GHCR、Docker Compose、Nginx | 延续已有部署方式 |

不指定未经核实的最新依赖版本。新工程生成并提交独立 lockfile，按核实的 Node 兼容范围选择依赖版本；每项依赖的引入由单独 PR 验证 build、测试和包体变化。

## 4. 目标工程结构与模块职责

设计以 `client/` 与 `server/` 分离交付。当前前端入口位于 `client/src/main.tsx`，后端入口位于 `server/src/main.ts`。以下目录树用于说明设计分工，实际启动、迁移及部署入口见 [开发文档](ELTD-DEV-PLAN.md)。

```text
eltd-platform/
├── client/
│   ├── src/
│   │   ├── main.tsx
│   │   ├── api/                 # 单 baseApi、axiosBaseQuery、按领域注入 endpoints
│   │   │   ├── baseApi.ts
│   │   │   ├── axiosBaseQuery.ts
│   │   │   ├── http/             # Axios client、认证续期、错误转换
│   │   │   ├── organization/
│   │   │   ├── resources/
│   │   │   ├── training/
│   │   │   ├── learning/
│   │   │   └── jobs/             # 其余 auth/system/analytics 依同样方式拆分
│   │   ├── router/              # 路由、权限元信息、守卫
│   │   ├── layouts/             # AdminLayout / LearningLayout / 角色切换
│   │   ├── pages/               # dashboard/organization/resources/training/learning/tasks/system
│   │   ├── components/          # common/organization/training/learning/tasks
│   │   ├── hooks/               # query hooks、草稿保存、权限及交互 hooks
│   │   ├── store/               # Redux store 与客户端状态
│   │   │   ├── index.ts         # configureStore、root reducer、middleware
│   │   │   ├── hooks.ts         # typed useAppDispatch/useAppSelector
│   │   │   ├── slices/          # authSlice、editorSlice、uiSlice（按需）
│   │   │   ├── selectors/       # 按 ID 与派生 selector
│   │   │   └── listeners/       # 编辑自动保存与会话清理
│   │   ├── schemas/             # 业务表单校验（不替代后端）
│   │   ├── types/
│   │   ├── styles/
│   │   └── utils/
│   └── tests/
├── server/
│   ├── src/
│   │   ├── auth/                # 经审计复用的登录认证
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

目录为目标示意，不代表新仓库已经建立。前端页面只编排业务，组件负责交互和展示，hook 负责生命周期、API 负责通信和 RTK Query 缓存，普通 slice 不复制服务端列表或表单状态。后端 Controller 负责 DTO 和响应，Service 负责规则与事务，Repository/TypeORM 负责持久化；不把权限逻辑散落成每个页面各自实现。

## 5. 数据库设计（核心）

以下是新项目逻辑表设计。统一选用一种主键策略（建议 UUID；复用认证代码时确认类型并适配），不受旧数据库主键和旧表结构约束。所有时间以 UTC 存储；API 返回 ISO 8601，页面按组织/用户时区格式化。日期边界以服务端时间判断。外键删除策略默认 RESTRICT，历史记录禁止级联删除。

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
 TEMPLATE_VERSIONS o|--o{ TRAINING_PLANS : defines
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
| users/roles/permissions | 经审计复用的认证字段与会话/授权版本 | 在新库重新建立约束 |
| user_roles/role_scopes | user_id, role_id, scope_type, department_id | 联合唯一键；按新模型建立，避免重复关系表 |
| courses | id, category_id, status | 复用现有实体，限制历史引用删除 |
| course_versions | id, course_id, version_no, title, summary, estimated_minutes, content, status | (course_id,version_no) UNIQUE；已发布不可修改内容 |
| templates | id, name, position_id, status, visibility, owner_plan_id | REUSABLE/PLAN_PRIVATE；owner_plan_id UNIQUE（可空），私有定义不进入模板库 |
| template_versions | id, template_id, version_no, name_snapshot, position_snapshot, description, status, revision | (template_id,version_no) UNIQUE；草稿 revision 并发控制 |
| template_stages | id, template_version_id, sort_order, title, suggested_days | (template_version_id,sort_order) UNIQUE |
| template_tasks | id, stage_id, sort_order, type, course_version_id, title, instructions, acceptance_criteria | (stage_id,sort_order) UNIQUE；READ/PRACTICE 字段条件校验 |
| training_plans | id, name, mode, template_version_id, draft_config, created_by, owner_id, approver_id, mentor_id, start_at, due_at, review_until, status, revision | (status,due_at,id)、(owner_id,id)；revision 并发控制；created_by 不可变，owner_id 可受控接管；mode=QUICK/PHASED；快速草稿允许定义版本为空，发布后必填 |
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
| idempotency_records | actor_id, command, resource_id, key, payload_hash, response_ref, created_at | (actor_id,command,resource_id,key) UNIQUE；请求重放结果关联业务事实 |
| audit_logs | id, actor_id, action, resource_type, resource_id, request_id, safe_detail, created_at | (resource_type,resource_id,created_at)、(actor_id,created_at) |

逻辑表名、字段长度及索引需在 M0 按实际数据类型细化成 TypeORM Migration；不假装本表已经可直接执行。`template_tasks`、`template_stages` 属于不可变已发布版本，草稿编辑时整体事务保存并重建必要排序，不逐个临时更新造成唯一序号冲突（可用两阶段临时序号或删除后按稳定 ID 重插未引用草稿）。发布时锁定对应版本并校验引用；课程版本下架/模板发布需在事务中按稳定顺序锁定关联记录，避免竞态。

### 5.3 历史快照与事实来源

课程内容和任务定义采用已发布不可变版本；计划引用模板版本，不复制全部课程正文。阶段计划提交审核时、快速计划直接发布时冻结人员 ID、部门与岗位名称、导师分配及计划时间（导师允许按 PRD 受限替换并审计）；驳回回到 DRAFT 后才能重新计算名单。学习实例保存计划成员，任务引用模板任务；历史结果从不可变版本和审核记录追溯。部门调动不改历史统计维度；当前数据权限仍根据实时授权判断。新项目不读取或迁移 EduFlow 的 `learning_records`；历史仅指 ELTD 自身已经产生的记录。保留 `plan_members` 与 `learning_instances` 拆分，前者冻结安排，后者在发布后才产生执行状态。

### 5.4 新库初始化与结构演进（不做旧数据迁移）

- 建立独立 `eltd_platform_db`、`eltd_test`、生产 `eltd` 数据库及最小权限账号；不复用 EduFlow 数据库、Redis key 空间和数据卷。
- 新项目从首个 TypeORM Migration 建表，`synchronize: false`；CI 在空库验证迁移，再验证已存在 ELTD 数据的增量迁移。
- 初始化只写授权字典、角色权限与虚构 UAT 数据；测试 seed 严禁运行于生产，初始管理员由部署 secret 注入。
- 每次 schema 修改提供 migration、约束/索引测试、备份恢复或前向修复方案。MySQL DDL 可能隐式提交，不能假设自动回滚；生产只由一次受控命令运行 migration。
- 不做旧学生/课程/笔记/账号映射，不保留 legacy 表，不连接旧库。后续 ELTD 发布版本之间的数据库兼容与恢复仍须评审。

### 5.5 快速培训与培养档案模型

`training_plans.mode` 创建后不可修改。创建只需名称和模式，日期和其他配置可暂空。QUICK 草稿以空课程列表开始，直接发布时校验 1–10 个有效版本；PHASED 的模板、审核人和导师使用关系字段。人员选择等草稿配置与冻结成员分离。字段可空性及冻结规则见 [数据库设计](ELTD-DATABASE.md)。

QUICK 直接发布时，在同一事务内锁定计划及资源版本、复算名单摘要、验证独立直接发布权限，创建 `visibility=PLAN_PRIVATE` 的 templates 行（owner_plan_id=当前计划）、其唯一已发布版本、一个阶段和对应 READ 任务，设置 plan.template_version_id，冻结 plan_members、置 PUBLISHING、插入 async_jobs 与 DIRECT_PUBLISH audit_logs。私有定义不允许复制、编辑、复用或从公共模板接口读取；计划详情与个人任务按资源关系读取。`owner_plan_id` 的外键需在两表创建后添加，草稿先存在避免循环插入。PHASED 不生成私有定义，审批后使用原版本；只允许 REUSABLE。取消保留相关记录。

`training_plans.approver_id` 对 QUICK 为空；纯阅读计划 review_until=due_at，有实践时默认 due_at+3天（创建时固定）。两种模式均在有 PRACTICE 时要求导师（QUICK 无实践）。`plan_members.mentor_user_id` 是当前导师分配，替换时审计保留原值及原因；`practice_reviews.reviewer_id` 是历史事实，不修改。岗位快照与已结业任务所引用的课程版本作为培养档案标签来源；标签是已完成培训的描述，不建立能力认证分数。课程/模板标题等展示字段也需放入不可变版本或必要快照，避免改名影响历史。

## 6. API 契约与权限设计

### 6.1 接口规范

统一新接口 `/api/v1/...` 和 `{code,msg,data,requestId}` 响应契约（可复用拦截器思路）；不兼容旧 API。HTTP 200/201/202 表示成功或已受理；401 未登录，403 无权限，404 不可见/不存在，409 版本或状态冲突，422 业务校验失败，429 限流，500 意外异常。旧拦截器仅作为复用候选，按新契约测试。全局 DTO 白名单、类型验证、分页上限、排序字段白名单；错误码稳定，前端不依赖中文 msg 进行业务判断。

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
| POST /course-versions/:id/unpublish | 普通下架，保留历史；锁版本并记录审计 | RES-01 |
| GET /templates | 可按岗位筛选；返回 usableForNewPlan 与授权可见的不可用原因 | PATH-02/PLAN-01 |
| POST /templates | 创建逻辑模板及初始草稿 | PATH-01 |
| GET /template-versions/:id | 返回阶段与任务结构、revision | PATH-01 |
| PUT /template-versions/:id/draft | 完整草稿结构 + revision；返回新版 revision | PATH-01 |
| POST /template-versions/:id/publish | 校验结构、资源、revision；发布 | PATH-02 |
| POST /templates/:id/versions | 从指定版本复制草稿 | PATH-02 |
| POST /training-plans | 创建 QUICK/PHASED 计划草稿（返回 id,mode,revision） | PLAN-01 |
| PUT /training-plans/:id/draft | 编辑草稿；保存人员选择条件 | PLAN-01 |
| POST /training-plans/:id/submit | 仅 PHASED；revision + previewId；事务校验资源有效性、冻结名单，PENDING | PLAN-01 |
| POST /training-plans/:id/approve | revision，审核权限与范围校验 | PLAN-01 |
| POST /training-plans/:id/reject | revision + reason，回 DRAFT | PLAN-01 |
| POST /training-plans/:id/withdraw | revision + reason，回 DRAFT | PLAN-01 |
| POST /training-plans/:id/publish | 仅 PHASED/APPROVED；revision；202 + jobId；重复请求返回原作业 | PLAN-02 |
| POST /training-plans/:id/direct-publish | 仅 QUICK/DRAFT；revision + previewId，独立权限；事务校验资源有效性、创建私有定义和作业；202 + jobId | PLAN-01/02 |
| POST /training-plans/:id/transfer-owner | revision + newOwnerId + reason；仅非终态且原负责人失权；独立权限、范围、职责分离、审计 | PLAN-01/AUTH-01 |
| POST /training-plans/:id/cancel | revision + reason；仅未发布或终态失败；作业围栏、审计、CANCELLED | PLAN-01 |
| POST /training-plans/:id/members/:memberId/reassign-mentor | revision + mentorUserId + reason；仅 ACTIVE 未结业成员；事务重验导师权限 | REVIEW-01 |
| GET /training-plans/:id | 计划详情、服务器计算允许的 commands、授权审批与成员摘要 | PLAN-01/02 |
| GET /training-plans/:id/members | 进度、状态、分页与数据范围 | DASH-01 |
| GET /me/training-profile | 本人培养经历、相关培训标签与证据摘要 | RESULT-01 |
| GET /employees/:id/training-profile | 当前授权范围内员工培养档案 | RESULT-01 |
| POST /training-plans/:id/close | revision；全员完成或宽限结束后关闭，未结业归档 | RESULT-01 |
| GET /me/training-plans | 当前员工计划与进度，隐藏未激活计划 | LEARN-01 |
| GET /me/learning-tasks/:id | 本人授权任务及资源版本，锁定时不返回受限资料内容 | LEARN-01 |
| POST /me/learning-tasks/:id/start | 合法状态转换 | LEARN-01 |
| POST /me/learning-tasks/:id/complete | READ，revision + 请求幂等标识 | LEARN-01 |
| POST /me/learning-tasks/:id/submissions | PRACTICE，revision、content、附件 ID、幂等标识 | REVIEW-01 |
| GET /reviews | 导师授权待审/历史；可操作待审按服务端审核窗口过滤；返回派生显示状态 | REVIEW-01 |
| POST /submissions/:id/review | revision、decision、reason；仅当前待审提交 | REVIEW-01 |
| GET /analytics/training | planId/deptId 等过滤，返回明确口径的汇总 | DASH-01 |
| POST /jobs/employee-import | 文件 ID、幂等标识；202 + jobId | JOB-01 |
| POST /jobs/result-export | 筛选条件、幂等标识；202 + jobId | JOB-01 |
| GET /jobs/:id | 持久作业状态与计数、可下载结果信息 | JOB-01 |
| POST /jobs/:id/retry | 仅可恢复失败、授权复验、返回原 jobId | JOB-01 |
| GET /files/:id/download | 每次校验权限、文件状态、当前归属 | JOB-01/RES-01 |

完整路径及 DTO 以 [OpenAPI 3.1](ELTD-OPENAPI.json) 为准。[API 设计](ELTD-API.md) 补充草稿、发布、错误与授权规则。状态按钮 `allowedCommands` 由后端根据当前身份、范围和资源状态计算，提交时仍重新验证。受控运维恢复使用独立 CLI 或受限管理命令，非普通 HR 重试接口。

新增接口按 Nest Swagger DTO 生成 OpenAPI，前端生成类型（例如 openapi-typescript），仅生成类型而非一开始重写 Axios。CI 检查规范文件与生成类型是否同步。错误码与状态枚举保留文档和契约测试。

### 6.3 人员全选与预览防竞态

```json
{
  "mode": "ALL_MATCHING",
  "filter": {"deptId": "8ed1007a-417c-4327-9843-53919e0769d1", "status": "ACTIVE"},
  "excludedIds": ["90e285a6-bfe3-49d0-8daa-76f251647623", "2a1b82bf-c2e5-48e1-9873-b7242371bc14"]
}
```

另一模式为 `EXPLICIT` + ids。首版设置操作上限（如 1000 员工，压测通过后调整）；预览存服务端受权限约束的短期名单摘要，绑定用户、过滤条件和过期时间。提交时重新计算排序后的有效名单，比较摘要；变化返回 409 SELECTION_CHANGED 要求重新预览。冻结实际 `plan_members`，不可只保存 filter。所有显式 IDs 也须经过权限校验，不能直接信任前端。

### 6.4 授权体系

默认角色、能力分组和实际权限码见 [角色权限分配与鉴权实施规范](ELTD角色权限分配与鉴权实施规范.md)。共享内容写权限使用独立的全组织授权。多项必要权限对同一数据目标取范围交集。异步作业读取使用 `job:read` 并校验原业务范围，批量导入同时要求 `employee:manage` 与 `employee:import`。本人学习仍通过在职员工绑定、任务关系及业务状态鉴权。

权限码示例 `training:plan:create`、`training:plan:approve`、`training:plan:publish`、`training:plan:direct-publish`、`training:plan:cancel`、`training:plan:transfer-owner`、`training:plan:reassign-mentor`、`learning:self:complete`、`practice:review`、`analytics:export`。授权顺序：JWT/会话校验 → 权限码 → 数据范围 → 资源关系 → 状态及时间。对于多个角色，以授予该操作的角色所拥有的数据范围求并集，不能把某个角色的操作权限与另一个无该权限角色的全量数据范围随意拼接。

部门树首版使用邻接表；组织规模较小，可递归 CTE 或基于已加载树求后代集合（部门层级上限、循环检查）。组织修改串行化，避免两个并发移动造成环；组织范围变更主动失效。统一 `DataScopeService` 构造 QueryBuilder 条件；列表、详情、更新、审核和导出都使用相同策略。员工接口由已绑定 userId 推导 employeeId，不接受请求中任意 employeeId 作为身份。历史部门快照用于报表分组，不替代当前访问权限。计划审核/发布以当前有权覆盖冻结人员的范围为准；若人员调动导致权限不再覆盖，拒绝操作并引导撤回重审。导出 Worker 执行与下载时再次校验授权；权限变化时拒绝旧文件访问。

### 6.5 资源下架与新计划引用契约（RES-01/PATH-02/PLAN-01）

普通下架设置课程版本不可新引用；已有不可变模板、已冻结计划与学习内容不删除。模板列表、资源选择器提示不可用及原因，草稿可以保存但不可发布模板或冻结计划。最终校验以 PHASED submit、QUICK direct-publish 的事务为准。失败返回 HTTP 409 + 稳定错误原因 RESOURCE_UNAVAILABLE，附当前授权可见的失效课程版本 ID/名称（不泄露其他资源）；UI 定位受影响定义，保留草稿，引导复制模板新版或更换课程，不自动切换。已冻结 PHASED 仍按原定义审核/发布，撤回后必须重新校验；不能在普通发布阶段再次套用新引用校验。安全事件阻断内容访问独立审计，不修改历史数据。

### 6.6 负责人接管及审核窗口 API 契约（PLAN-01/REVIEW-01/DASH-01）

接管请求 `POST /training-plans/:id/transfer-owner`，输入 `{newOwnerId, reason, revision}`，成功返回当前计划摘要、ownerId、revision、allowedCommands；403 无权限/范围，409 VERSION_CONFLICT 或 OWNER_STILL_ELIGIBLE/STATE_CONFLICT，422 INVALID_NEW_OWNER 或 APPROVER_OWNER_CONFLICT。接管授权须独立于普通管理权限，不允许仅凭原创建人身份执行。计划发布作业的详情及重试以当前计划归属和操作权限授权（另有受控运维权限），不以旧 `requester_id` 为必要条件；导入/导出仍按原作业授权策略，不因计划接管改变。已持久受理的发布由 Worker 以系统执行身份按冻结定义处理；原请求者不再有效不等于作业失效。审计保留原 requester_id。

学习详情、导师待办、统计明细返回服务端派生字段（逻辑契约）：`displayStatus`、`allowedCommands`、`serverNow`、`nextBoundaryAt`（UTC ISO 字符串，若无下一边界则 null）。`REVIEW_EXPIRED_PENDING_ARCHIVE` 是 ACTIVE 且审核到期的未处理 SUBMITTED 展示值，不是数据库任务状态；CLOSED 时以实际个人结果与原证据展示。`REVIEW_WINDOW_CLOSED` 为过期审核命令稳定 409 原因。`GET /reviews` 可操作列表、工作台及报表共享 8.3/8.4 谓词；历史列表保留到期提交。时间参数由服务端 Clock 注入，不接受客户端传入当前时间来绕过校验。

## 7. 前端详细设计与亮点

### 7.1 Redux 技术选型与状态职责分离

选择 Redux Toolkit + React Redux + RTK Query：旧 EduFlow 的 Zustand 逻辑仅作为参考；AI Workspace 已有 Zustand 实践，ELTD 有明确的业务命令、规范化实体、历史状态、自动保存副作用与共享查询，适合用 RTK 组织。不是因为 Zustand 不能用于大型应用，也不为增加框架而混用两套状态库。Redux 的统一 Action/Reducer、Immer、DevTools、测试和 Listener Middleware 对编排器尤其有价值；代价是学习成本、状态边界与中间件维护。RTK Query 专门负责服务端状态，不用 createAsyncThunk 手工重复实现查询缓存。

| 状态 | 存放位置 | 示例 |
|---|---|---|
| 服务端资源 | RTK Query 的 API reducer/cache | 员工列表、计划详情、任务进度、课程列表 |
| 客户端全局 | createSlice | authSlice（身份/授权、内存 access token 或认证模块引用）、editorSlice（编排/历史/保存元数据）、少量共享 UI |
| 表单 | Ant Design Form | 计划基本信息、任务属性输入缓冲 |
| URL | React Router search params | 页码、筛选、排序、计划 tab |
| 组件本地 | useState/useRef | 弹窗、焦点、拖拽预览、单页选人状态 |

同一个 API base URL 优先一个 `createApi`，使用 `injectEndpoints` 按业务模块拆分，共享 tagTypes、中间件与缓存。不在 slice 保存一份员工列表或计划详情，不将 AntD Form 全量同步到 Redux；编辑器打开时从查询数据初始化独立可编辑 draft，后台 refetch 不覆盖 dirty 草稿。`configureStore` 开启默认不可序列化/不可变检查；不把 Promise、AbortController、File、Date 对象或 Axios Error 原对象放入 store。生产关闭 Redux DevTools，开发调试对 token 和敏感字段脱敏。认证清理以 session generation 为边界。

以下为结构示意，模块路径与类型在实现时补齐，非可直接运行代码：

```ts
// 示例文件：store/index.ts
export const listenerMiddleware = createListenerMiddleware();
export const store = configureStore({
  reducer: {
    auth: authReducer,
    editor: editorReducer,
    [baseApi.reducerPath]: baseApi.reducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware().prepend(listenerMiddleware.middleware)
      .concat(baseApi.middleware),
  devTools: import.meta.env.DEV, // 实际配置需脱敏认证字段及动作
});
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
// store/hooks.ts：导出类型化 useAppSelector / useAppDispatch
// main.tsx：Provider store={store}；setupListeners(store.dispatch) 启用焦点/联网监听
```

RTK Query 设计示例（结构伪代码，类型及 axiosBaseQuery 见下文）：

```ts
export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: axiosBaseQuery(),
  tagTypes: ['Employee', 'Course', 'Template', 'Plan', 'Learning',
    'Job', 'Analytics', 'Review', 'Profile', 'Todo'],
  endpoints: () => ({}),
});
export const trainingApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getPlan: build.query<Plan, string>({
      query: (id) => ({ url: `/training-plans/${id}` }),
      providesTags: (_r, _e, id) => [{ type: 'Plan', id }],
    }),
    approvePlan: build.mutation<Plan, { id: string; revision: number }>({
      query: ({ id, revision }) => ({
        url: `/training-plans/${id}/approve`, method: 'POST', data: { revision },
      }),
      invalidatesTags: (result, error, { id }) => error ? [] : [
        { type: 'Plan', id }, { type: 'Plan', id: 'LIST' },
      ],
    }),
  }),
});
```

Axios baseQuery 负责把 `{url, method, data, params}` 与 RTK Query 提供的 `api.signal` 传递给经审计的 Axios client，统一解包 `{code,msg,data,requestId}`，把 HTTP/业务错误转成可序列化 `{status, code, message, reason, requestId}`，返回 `{data}` 或 `{error}`，不直接 throw 原 Axios Error。认证失败仅一处负责刷新（Axios 或 baseQuery，不能双重拦截），共享 Promise、单请求最多一次安全重放；signal 已取消的请求不得重放。Axios 支持 signal，但 RTK Query 不保证换参数就取消所有在途请求；需要明确取消时由 lazy query/受控 initiate 保存 handle 并调用 abort，避免误取消其他订阅者的共享请求。新参数使用 `currentData` 或明确加载状态，旧参数缓存不写入当前列表。

缓存 key 由 endpoint + 序列化参数决定，包含分页、过滤与排序；账号/授权变化时先阻断旧会话请求，取消或隔离旧响应，执行 `baseApi.util.resetApiState()` 与清理编辑器、权限和跨页选择，再开始新会话；避免旧请求跨会话覆盖认证状态。服务端权限仍逐请求强制校验。查询使用精细 tag（实体 ID、LIST、过滤/范围按需），mutation 成功后精准失效；不对审批、发布等关键业务进行无条件乐观更新。权限变化及时刷新身份与授权相关缓存。列表数据的 `keepUnusedDataFor` 与 `refetchOnMountOrArgChange`、焦点/重连按场景选择，不等同 TanStack Query 的 staleTime。RTK Query 按 query cache key 缓存响应，不自动跨 endpoint 归一化去重。

### 7.2 阶段式编排器：主技术亮点（PATH-01）

#### 7.2.1 规范化状态与业务 Action

稳定 stageId/taskId，不使用数组索引作为 React key 或业务 ID；阶段顺序和任务顺序与实体分离。使用 createEntityAdapter 提供实体存取与常用 selector，业务顺序由 stageOrder 与 taskIds 明确维护，不同时使用 adapter.sortComparer 和第二套排序规则。类型示意：

```ts
type TaskKind = 'READ' | 'PRACTICE';
interface Stage { id: string; title: string; suggestedDays: number; taskIds: string[] }
interface Task { id: string; type: TaskKind; title: string; courseVersionId?: string; instructions?: string }
const stageAdapter = createEntityAdapter<Stage>();
const taskAdapter = createEntityAdapter<Task>();
const emptyContent = {
  stageOrder: [] as string[],
  stages: stageAdapter.getInitialState(),
  tasks: taskAdapter.getInitialState(),
};
type Content = typeof emptyContent;
interface EditorState {
  draftId: string | null;
  present: Content;
  past: Content[];
  future: Content[];
  revision: number;
  editSeq: number;
  savedSeq: number;
  saveStatus: 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
}
```

`createSlice` 明确定义 addStage/removeStage/moveStage/addTask/moveTask/updateTask/undo/redo 等 Action。利用 Immer 进行原子更新；跨阶段 moveTask 在一个 reducer 内维护源/目标 taskIds，验证 ID、目标、位置与重复项；删除阶段同步删除其任务，未引用实体不可残留。dnd-kit 使用稳定 ID 的 SortableContext，拖拽过程的预览/hover 只在局部状态，drop 时一次提交业务变更；取消拖拽不写历史。键盘或上下移动提供替代交互。通过 reducer 测试验证移动、删除、排序、无效操作与 ID 集合一致性。

撤销重做为 P0：使用有界不可变内容快照（初始 30 步，100 任务上限）；快照保存纯内容，不存 Promise、revision、认证、保存状态；避免把 Immer draft proxy 作为历史保存，可用 reducer 包装层或安全快照方式保证历史不可变。连续属性输入按一次编辑操作合并，新增编辑清空 future。undo/redo 增加 editSeq 并触发保存，不回退 revision、savedSeq，不改变已发布版本；加载其他 draft 清空历史。选择器按 stageId/taskId 订阅实体，父列表只订阅顺序，避免 `selectAll` 或整个 editor 作为每个任务行的订阅；派生数组使用 createSelector 缓存或稳定引用，必要时 React.memo。

#### 7.2.2 自动保存、竞态与版本冲突（P0）

手动保存与 Listener Middleware 自动保存共用每个 draft 一条保存通道，不在多个 React 组件各写 useEffect。编辑 Action → 同步 reducer → listener 调度防抖（初始 800ms）→ 最新快照 → PUT 草稿 → revision 更新 → 若仍 dirty 则继续最新快照。监听明确的编辑 Action，排除保存元数据更新，防止循环。单飞协调器与防抖定时器保留在 middleware/模块内；取消旧防抖仅取消未发请求，不假定取消 HTTP 可以撤销服务器已提交写入。

| 事件 | 必须行为 |
|---|---|
| 编辑/撤销/重做 | editSeq 单调递增；标记 dirty，合并连续编辑 |
| 发起保存 | 截取不可变内容、draftId、session/editor generation、editSeq、revision；最多一条在途请求 |
| 保存中再次编辑/手动保存 | 合并为最新待提交快照；仍允许编辑，不启动第二条同 draft 写请求 |
| 成功 | 只接受同 generation/draft 的响应；更新 revision 与已确认 savedSeq，不以返回正文覆盖新编辑；若 editSeq > savedSeq 继续保存 |
| 网络失败/超时 | 保留 dirty；如果无法确定服务器是否已提交，先查询最新 revision/内容或用同请求幂等键核对，禁止盲目覆盖；给出重试/冲突提示 |
| 409 REVISION_CONFLICT | 暂停自动保存、保留本地内容，选择重新加载或复制为新草稿；不直接覆盖他人修改 |
| 发布 | 禁止新的编辑/撤销，等待当前保存队列清空且 editSeq=savedSeq；用最新 revision 发布；冲突或保存失败不发布 |
| 离开/切换账号或 draft | dirty 时离页确认；清理定时器、失效 generation；服务端已提交仍以服务端为准，过期响应不得更新其他 draft/账号 |

PUT draft 在服务端按 `revision` 条件更新，同一事务保存整个定义和递增 revision；409 时返回当前版本。序列化生成连续排序号、校验资源、类型、数量与 ID。前端状态图：

```mermaid
stateDiagram-v2
  [*] --> Saved
  Saved --> Dirty: 编辑
  Dirty --> Saving: 防抖或手动保存
  Saving --> Dirty: 成功但有新编辑
  Saving --> Saved: 成功且最新
  Saving --> Error: 网络失败
  Error --> Saving: 核对后重试
  Saving --> Conflict: revision 冲突
  Conflict --> Saved: 确认重载
  Conflict --> Dirty: 复制为新草稿
```

P0 刷新恢复最近成功保存的服务器版本，未保存内容跨刷新恢复不承诺；离页提示使用路由阻塞与 beforeunload，不在卸载时依赖网络保存。P1 可选按 userId+draftId 隔离的本地恢复，只保存允许的编排配置，不含凭证、敏感资料；退出时清除，恢复前校验 revision 并让用户确认。P0 冲突保留当前内存内容并允许复制，不等同于持久本地恢复。

#### 7.2.3 性能与验证

10 阶段 100 任务下用 React Profiler 对比整体订阅与实体级 selector，记录属性修改、拖拽、撤销的 commit 次数/实际耗时、重渲染组件数；固定数据、浏览器、构建方式（需要 Profiler 的测试构建配置）与操作脚本，不把 React StrictMode 开发双调用当生产回归。使用 Performance 排查长任务与布局；不默认虚拟化小规模编排器。补充保存竞态测试：虚拟时钟、延迟响应、连续编辑、手动保存与自动保存并发触发、冲突、切换 draft/账号、发布等待；核对最终服务器内容与 revision。

### 7.3 大数据表格、跨页选择与任务中心

员工表格服务端分页，默认每页 20/50，最大 100；普通分页不盲目加虚拟列表。搜索 debounce、明确取消旧请求、endpoint + args 隔离缓存、URL 恢复；不同筛选显示 `currentData`，不要用旧参数结果冒充新结果。跨页全选维护 `EXPLICIT ids` 或 `ALL_MATCHING filter+excludedIds`（只用可序列化数组/对象）；组件局部状态或确需跨页共享时用 selectionSlice，不将整个员工实体复制到 Redux。筛选条件变化时清空/重新确认选择；后端 previewId 与摘要、最终名单冻结是事实来源。复杂单元格按需拆分，避免订阅整个 store。

任务中心 `getJob(jobId)` 使用 RTK Query query，活跃作业 `pollingInterval: 2000`，配置 setupListeners 与 `skipPollingIfUnfocused`；终态设 interval=0、卸载取消订阅，刷新按 jobId 重建查询。发生网络错误保留最后已确认进度并显式标记陈旧，采用有界退避或用户重试，不能误标失败/成功。多个页面使用同一 endpoint + jobId 共享查询；统一轮询策略，避免多处不同 interval/手工定时器叠加。只在观察到作业终态变化时一次性失效计划、员工任务、待办及统计 tag（用按 jobId 去重的监听/协调逻辑），避免每次轮询重复失效。显示服务端完成项/总项，无法确定总量的导出显示阶段，不虚构百分比。

| 变更命令 | 成功后更新或失效 |
|---|---|
| 员工增改/停用 | Employee 实体及 LIST；选择预览按需重算 |
| 保存草稿 | 只更新编辑器保存元数据；不覆盖 dirty draft；模板列表摘要按需刷新 |
| 发布模板/资源下架 | Template、Course 及可选模板列表 |
| 提交/审批/撤回计划 | Plan ID、LIST、Todo（审批待办） |
| 负责人接管 | Plan ID/LIST、Todo、关联发布 Job（授权视图）；清除草稿人员预览 |
| 时间窗口跨界 | 重新查询 Learning、Review、Todo、Plan、Analytics；不在客户端直接改业务状态 |
| 作业成功激活 | Job、Plan、Learning、Analytics（按范围）；终态停止轮询 |
| 阅读完成/导师审核 | Learning ID/计划进度、Review、Analytics、Profile、Todo |

### 7.4 前端安全与质量

保留共享刷新 Promise（原实现须审计，接入统一 Axios baseQuery；单一刷新责任），所有并发 401 请求等待同一次 refresh，refresh 路径不再次进入刷新拦截，单请求最多重放一次；对写请求只有服务器提供幂等或明确未执行保障时才自动重放。刷新失败统一清理、跳登录；账号切换/登出后旧刷新响应不得写回新会话，使用会话 generation。跨标签页首版可广播登出、权限失效；若要支持跨标签并发 token 轮换，需单独验证 Web Locks 或服务端防误判方案，不能认为单标签 Promise 已解决跨标签竞态。

前端权限只是体验控制。Markdown 禁止未清洗 HTML 与危险链接；附件下载走授权 API。路由级 lazy load，ECharts 和编辑器按需加载，使用 Lighthouse/Network/Profiler 实测 gzip 与交互，原简历的 52KB 等数字仅作为历史待复测指标，不继承为新版本成果。

### 7.5 两套布局、页面控制与可复用组件

PRD 6.1–6.4 是前端页面和按钮的权威业务契约。路由分 `/admin/*` 和 `/learning/*`，两套 Layout 共用认证、API、权限、设计 token；多角色可切换但不会扩大数据范围。管理端优先桌面密集操作，员工端移动适配，任务卡片、进度和提交反馈优先可读性。

| 组件/模块 | 边界与复用方式 |
|---|---|
| EmployeeSelector | 独立选择状态、部门树/分页、显式 ID 或 filter+excludedIds、预览确认 |
| TemplateEditor | 规范化阶段任务数据、dnd-kit、属性面板、保存/发布命令、Listener Middleware 自动保存及撤销重做 |
| DataTable | 通用分页筛选与空/错/加载态；先复用 AntD，不预建庞大组件库 |
| PermissionButton / StatusTag | 服务端 commands 与权限控制交互；不可代替后端授权 |
| ApprovalTimeline / TaskProgress | 只展示实际审批日志和真实完成计数 |
| MarkdownViewer / FileUploader | 安全渲染、上传校验、失败保留表单；下载走授权 API |
| JobProgressDrawer / PageErrorBoundary | 统一进度、失败重试与异常隔离 |

页面命令处理：详情查询返回当前状态/revision/allowedCommands；按钮仅是提示，提交携带 revision，403/409/422 分别提示无权、冲突刷新、业务错误；关键审批/发布/取消不做无条件乐观更新。返回 202 保存 jobId 并跳任务中心；终态后失效计划、成员、看板和员工查询。员工提交保留未完成输入，导师退回显示历史意见，不从客户端自行解锁任务。组件先在真实页面落地，再在第二个复用场景提取。接管按钮依赖服务端 allowedCommands；选择新负责人、填写原因、确认后提交 revision，成功刷新计划和待办；409 保留原因并刷新，403 不继续执行。审核页使用服务端 displayStatus；依据 serverNow/nextBoundaryAt 安排一次边界 refetch，窗口重新聚焦/恢复网络时也 refetch，清理定时器。网络失败标记信息陈旧，禁用已知到期/无法确认的审核动作；不以浏览器时间或缓存决定授权，服务端拒绝后提示并更新列表。

## 8. 后端核心业务设计

### 8.1 计划状态机与并发控制（PLAN-01/02）

状态枚举与 PRD 一致：PHASED 为 DRAFT → PENDING → APPROVED → PUBLISHING → ACTIVE → CLOSED；QUICK 为 DRAFT → PUBLISHING → ACTIVE → CLOSED（独立直接发布权限，冻结和作业同事务）。驳回/撤回返回 DRAFT，PUBLISHING 可失败为 PUBLISH_FAILED，重试回 PUBLISHING；DRAFT/PENDING/APPROVED/终态 PUBLISH_FAILED 可按规则取消至 CANCELLED。只允许定义好的命令触发变化。使用条件更新或锁定记录后校验版本；状态更新、审批记录和审计日志在同一事务。提交事务包括冻结成员；撤回后保留审批历史，旧冻结成员在下一次提交时重建。仅未发布的计划允许重建成员。

```sql
-- 示意：在同一事务内，先验证操作者权限、资源范围与计划条件
UPDATE training_plans
SET status = 'APPROVED', revision = revision + 1
WHERE id = :plan_id AND status = 'PENDING' AND revision = :expected_revision;
-- affectedRows=0 -> 查询当前状态，返回 409；成功才插入审批记录并提交
```

TypeORM 使用 `DataSource.transaction()` 中的 manager 或 QueryRunner，禁止事务中混用全局 Repository 写入。重复发布以 `publish:<planId>` 作为业务唯一键；在检查 revision 前识别同一已受理发布并返回已存在 job（仍校验权限）。未受理的陈旧请求返回冲突。阶段发布前验证冻结名单与必要导师可用性、计划尚未截止；失败不改变 APPROVED。快速直接发布在同一事务中创建私有模板和冻结名单（5.5），失败保持 DRAFT。两种发布入口共用作业 service；重放返回原作业须先校验权限，已取消计划拒绝新发布/重试。发布事务只变更计划为 PUBLISHING、创建作业与必要审计，不直接同步生成 8000 任务，也不在事务内等待 Redis。

取消命令：锁计划行 → 对失败计划再锁作业行，确认作业 FAILED 且无有效执行 → 条件更新计划 CANCELLED/revision → 写审计（原因、操作者、原状态）；不删部分任务，不创建结业/未结业记录。Worker 每批及最终提交前校验计划 PUBLISHING 与当前 attempt，取消后旧执行无法写回；取消与重试争用同一锁顺序。PUBLISHING/ACTIVE/CLOSED 不允许取消。

资源有效性校验：在新模板发布、PHASED submit、QUICK direct-publish 中先按已确定的业务锁顺序锁计划/模板（若有）与所有引用课程版本（ID 排序），检查版本仍可新引用，再冻结或发布；普通下架同样锁课程版本并更新状态，保证与新引用互斥。审核及 PHASED publish 只读取已冻结不可变定义，不因普通下架拒绝已冻结计划。撤回重提重新校验。明确锁顺序，所有同时涉及模板和资源的写命令保持一致；死锁有界重试。API 返回 409 RESOURCE_UNAVAILABLE，见 6.5。测试覆盖下架/提交两种事务先后顺序。

导师替换命令：锁计划 → 学习实例及成员关系（按固定顺序）→ 校验 ACTIVE、尚未结业、严格早于 review_until、存在实践、HR 授权及新导师可用且具备实践审核权限 → 更新 plan_members.mentor_user_id、计划 revision → 写前后导师审计。审核同样锁计划/实例后重读当前导师；旧导师不能通过在途请求绕过权限。历史 reviewer_id 保持不变。截止延期等其他变更留 P1。

负责人接管命令（P0）：事务锁计划行（排他），校验 revision、非终态、原负责人已失去必要权限/范围，接管操作者具有独立权限及全目标范围，新负责人有效且拥有该模式所需权限及全部目标范围。冻结名单按当前组织数据授权；草稿重新计算当前选择，未明确目标时要求全组织接管授权。对 PENDING/APPROVED 检查本轮指定审核人/有效批准人不等于新负责人；审批命令也须重读当前 owner_id 和本轮原 SUBMIT 事件 actor_id，拒绝任一自审。接管 revision 不改变原审批轮次标识（由对应 SUBMIT 事件确定）；需要换审核人走撤回重提。更新 owner_id + revision 并写 audit_logs（原、新、操作者、原因、状态、请求 ID），不改 created_by、plan_approvals、plan_members、作业 requester_id。草稿预览须由新负责人重新生成；旧 previewId 绑定原身份不可用。接管与审批、取消、重试、发布、关闭使用相同计划锁顺序，所有写入在锁内重验当前归属及授权；Worker 不依赖 owner revision，而依赖状态与 attempt，接管 PUBLISHING 不重派。没有合格接管人则通过正常授权管理解决，不临时绕开数据权限。

### 8.2 可靠异步作业（JOB-01，后端主亮点）

MySQL 持久 `async_jobs` 作为轻量 outbox，不再增加独立消息表。API 只写数据库；P0 在单 Worker 进程内以单飞调度器定期扫描 `QUEUED/RETRY_PENDING`，向 BullMQ 提交；异常作业经受控人工恢复入口重新派发。P1 再自动扫描失联作业。业务唯一键与数据库约束是幂等最终保障，BullMQ jobId 是第一层去重，不声称 exactly-once。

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
 D->>DB: 查待派发作业(单飞)
 D->>Q: add(稳定派发 ID)
 Q->>W: 执行批次
 W->>DB: 单批事务: upsert 实例/任务 + checkpoint
 W->>DB: 完整性核查，原子激活或失败
 UI->>API: 轮询持久作业状态
 API->>DB: 读取状态/计数
 API-->>UI: 真实进度
```

作业状态：QUEUED → RUNNING → SUCCEEDED 或 PARTIAL_SUCCESS（仅员工导入）或 FAILED；可恢复 FAILED 经授权重试重新进入 QUEUED。`RETRY_PENDING` 表示暂时性派发失败；计划下发不允许 PARTIAL_SUCCESS 激活。

**P0 必须实现的可靠性：** 单 Worker 实例，单飞调度；每次业务重试增加 DB attempt；BullMQ jobId 使用 `${jobId}-${attempt}`（安全字符、同 attempt 稳定）。调度只入队已持久化的作业，入队成功后仍可重复扫描，由稳定 ID 与数据库约束去重；不得在数据库事务内等待 Redis。Redis 断连时保留 QUEUED 并定期重试。DB 的 RUNNING 由处理器更新，进度来自 job_items。每批事务先按计划→作业顺序核验状态与 attempt（其他作业锁自身）；失效执行不能写 checkpoint 或终态。失败/终态也遵守相同锁和 attempt 检查。

运维入口、执行条件与退出码见 [发布截止与受控恢复](ELTD-DATABASE.md#publish-deadline-and-recovery)。

Worker 中断后的 P0 恢复：BullMQ 自带 stalled 检测和有限重试；若队列丢失或 DB RUNNING 无有效执行，运维先停止旧 Worker、确认没有仍执行的消费者及对应队列状态，再用受控恢复命令（事务记录原因、递增 attempt、恢复 QUEUED、计划保持 PUBLISHING）重派未完成项。UI 显示恢复待处理，严禁直接修改数据库或强行 ACTIVE。永久错误经受控命令确认 FAILED/PUBLISH_FAILED 后才允许取消。失败重试复用原业务 jobId，旧执行围栏始终有效。单实例部署明确禁止多副本和重叠调度。

**P1 扩展（非 P0 发布门槛）：** 在单实例可靠性经测试后，引入 `dispatch_attempt`、`lease_until`、`heartbeat_at`、条件领取租约、自动失联巡检、稳定派发 ID 与多副本竞争/过期保护；补充时钟偏差、租约续期和自动再派发测试。不承诺 exactly-once，数据库唯一约束始终是最终保障。

计划发布执行：按冻结名单稳定排序分页处理，初始每批 50 员工（实际压测调节），Worker 并发初始 1–2，数据库连接池预算需与 API 协调。每批事务创建/查找学习实例与所有任务、写 job_items 完成检查点。使用唯一键和有选择的 upsert，禁止 `INSERT IGNORE` 吞掉非重复错误或重写已完成业务记录。失败重试仅处理未完成项；进度由已完成 item 计数或同事务增量计数得到，避免重试累加。作业最终核对每个成员存在且任务数、任务 ID 集合与模板一致；最终事务重验状态、attempt 及服务端时间；若判定时间已达截止，以 PUBLISH_DEADLINE_EXCEEDED 置作业 FAILED、计划 PUBLISH_FAILED 并禁止后续重试，保留部分数据供取消与审计；否则同一事务更新作业 SUCCEEDED、计划 ACTIVE 与日志。未激活计划对员工完全不可见，失败部分数据保留用于恢复。

故障分类：连接短暂失败/死锁使用有界指数退避（例如 3 次），业务校验/外键缺失等永久错误记录并终止，不无限重试。Worker 优雅关闭，停止领新作业并在合理超时内结束当前批；强杀后依靠检查点恢复。队列终态记录保留足够时间（首版拟 30 天），数据库中的业务与审计记录不随 Redis job 删除。运维恢复步骤见第 12 节。

导入：先验证文件格式与上限，再解析逐行校验、重复工号和权限；按批写入，每行结果持久化；插入与 item 成功标记同事务。相同 job 重试不会重复插入，另一个 job 遇重复工号报告冲突。导出保存筛选条件和提交时的统计部门范围。Worker 执行时重新鉴权，并使用单一 MySQL 一致性快照分页写入 CSV 临时文件。文件改名后登记文件和员工范围清单，连同作业成功状态在同一数据库事务提交。失败清理临时文件。下载时再次检查员工当前部门授权，文件有效期 30 天。完整契约见 [API 设计](ELTD-API.md)。

### 8.3 阶段执行、实践审核与结业（LEARN-01/REVIEW-01/RESULT-01）

不开发通用流程引擎。每个员工学习实例的所有阶段和任务在发布时生成，首阶段 READY，其余 LOCKED。执行逻辑只需要检查阶段所有必修任务是否 DONE。所有完成/审核/关闭命令在事务内遵守固定锁顺序：计划行（普通完成可共享锁，关闭取排他锁）→ 学习实例行（排他锁）→ 任务行 → 提交记录。内部 MVP 可用计划行排他锁简化。P0 在 P07 实验中比较计划行排他锁与计划共享锁 + 实例排他锁，实测后选择；后者普通任务完成不得升级或写计划行，需读取当前值（事务锁定读，避免旧快照计数），计划关闭/导师替换仍取排他锁，遵守统一锁顺序。关闭不与完成操作在同一事务内升级锁；全员完成提示由独立关闭命令复查。禁止无序锁导致死锁。关闭同样锁定计划，避免与最后一个任务完成竞态。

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

READ 完成必须在 IN_PROGRESS 且资源版本授权；PRACTICE 提交允许 IN_PROGRESS 或 REWORK，提交号在任务锁内生成并保持历史；导师只审核最新 SUBMITTED 提交，审核通过唯一约束与 revision 防双结论。请求幂等可使用资源状态/唯一约束结合 `Idempotency-Key`（按用户、命令、资源、key 保存请求摘要和结果；不同 payload 使用同 key 返回冲突）。过期与时间判断严格遵循 PRD：员工执行窗口 `[start_at, due_at)`；导师审核窗口 `[start_at, review_until)`，最新提交的 submitted_at < due_at；锁内通过服务端 UTC Clock 取当前时间，达到 review_until 即拒绝审核；宽限期内退回不允许再次提交。所有任务完成后立即生成个人结业记录，不需等待其他成员。

关闭计划是有权限的显式操作，先校验全员完成或宽限已结束，再归档未结业成员并设 CLOSED。首版计划人数上限 1000，先用一条事务中批量 INSERT ... SELECT 生成缺失结果和更新状态，压测锁时间与回滚；不合格再改成持久关闭作业与 CLOSING 状态并更新 PRD，不私自改变状态机。

审核窗口谓词（逻辑示例，实际还需授权、最新提交与有效导师条件）：

```ts
const canReview = plan.status === 'ACTIVE' &&
  task.status === 'SUBMITTED' && submission.isLatest &&
  submission.submittedAt < plan.dueAt &&
  now >= plan.startAt && now < plan.reviewUntil;
const expiredPendingArchive = plan.status === 'ACTIVE' &&
  task.status === 'SUBMITTED' && now >= plan.reviewUntil;
```

将相同时间条件封装为学习命令规则及查询谓词，使用同一 `asOf` 生成一次响应/导出；不能只用 SUBMITTED 判断待审。到期不写任务状态，不生成虚假审核记录；HR 关闭后才生成未结业结果。导出中记录统计 asOf，历史仍可追溯。关闭命令仍在锁内重新判断真实时间及完成情况；命令不使用统计缓存。边界测试见 T23。

### 8.4 缓存、统计与数据库性能

新业务直接采用规范关系，不移植原 `course_ids` JSON；新业务统计由计划成员、实例、任务与结果计算。优先正确 SQL 与索引，再决定 Redis 是否必要。示意：

```sql
SELECT pm.dept_snapshot_id,
       COUNT(*) AS member_count,
       SUM(CASE WHEN tr.outcome = 'GRADUATED' THEN 1 ELSE 0 END) AS graduated_count
FROM plan_members pm
LEFT JOIN learning_instances li ON li.plan_member_id = pm.id
LEFT JOIN training_results tr ON tr.instance_id = li.id
WHERE pm.plan_id = :plan_id
   AND EXISTS (SELECT 1 FROM training_plans p WHERE p.id = pm.plan_id AND p.status IN ('ACTIVE','CLOSED'))
  AND /* DataScopeService 生成的授权过滤条件，参数绑定 */ 1 = 1
GROUP BY pm.dept_snapshot_id;
```

上例 `1=1` 仅表示待替换的权限条件，不允许照抄成生产全量查询。统计避免多对多 JOIN 导致人数重复；缓存 key 包含计划、过滤、授权范围摘要和授权版本。Cache Aside：查询 miss 回源，TTL 加抖动（统计初值 30–60 秒），写事务成功后删除相关缓存或递增版本。并发 miss 与写后旧值回填可造成短暂陈旧，使用版本化 key 避免旧请求写入新版本，失效失败记录日志并靠短 TTL 或补偿收敛。看板允许明确的短暂延迟；审核、发布和授权判断必须使用数据库真实状态，不依赖看板缓存。

P0 缓存边界：审核可操作待办、审核已截止及待关闭等时间敏感统计首版不缓存，按服务端 asOf 计算；若后续缓存须使有效期不跨越最近业务时间边界并实测正确性。普通完成率分母仍含 ACTIVE 待归档计划，未结业仅 CLOSED。部门树/岗位/分类可按需缓存，变更后失效；看板先通过索引与 SQL 实测后再引入短 TTL。员工任务进度、审批和状态机直接读取数据库。Redis/BullMQ 队列不是普通缓存，禁止随业务缓存清空。

权限缓存与普通统计不同：敏感操作实时检查账号/权限版本及授权范围，Redis 不可用时安全回源；无法确认授权则拒绝。更新角色和数据范围时事务内更新 authz revision，提交后清缓存；缓存 key 按新 revision 构建，不能继续信任过期 JWT 中的权限声明。深分页首版用稳定排序 + offset；性能报告证明需要时再为导出/后台批处理使用 keyset pagination，不强行破坏前端跳页功能。

## 9. 安全、文件与可观测性

### 9.1 登录与会话

核查原双 Token 实现。目标是 Access Token 短时有效、Refresh Token 轮换与会话撤销；具体 TTL 以安全评审为准（例如 access 15min，refresh 7d）。Refresh Token 推荐 HttpOnly、Secure、SameSite Cookie，Access Token 内存存储；同源反代减少 CORS，refresh/logout 校验 Origin/CSRF 防护。若旧代码使用本地持久化，复用时在新工程按目标方案改造并独立测试，不承担旧客户端兼容。服务端按会话 ID 保存刷新凭证哈希/版本、轮换原子化，处理并发、重放与撤销。密码使用已有安全哈希机制并核验配置，禁止明文日志；登录限流、默认演示密码不用于公开环境，初始化账号从部署 secret 注入并要求更改。

### 9.2 文件与输入安全

Excel/附件限制大小、扩展名、MIME 与实际格式；解析时限制行数、解压大小、列数，防止 zip bomb；拒绝危险路径，不执行宏或公式。首版导入 xlsx，拟上限 5MB/5000 行，压测后调整。导出使用安全字符串单元格处理 `= + - @` 等公式注入风险；HTML/Markdown 需清洗、限制链接协议；上传随机对象键、目录不可执行、权限下载，不公开目录列表。不保存真实员工身份证、手机号等非必要信息。日志仅记录脱敏必要字段。文件保留期限拟 30 天（导出）、原始导入按运维策略清理；历史课程与审核附件保留至关联业务归档策略允许删除。

### 9.3 日志、健康与监控

API 生成 requestId（不信任未验证的客户端值），传播至日志、作业与审核事件；JSON 日志包含 route、status、duration、actorId（脱敏/必要）、jobId、planId、errorCode；不含 Token、密码、员工文件正文。关键日志保留轮换；业务审计持久保存。`/health/live` 仅检查进程，`/health/ready` 检查数据库、迁移状态及必要依赖；Redis 故障下允许已定义的数据库回源与作业持久化，健康状态与降级状态需明确，不能让全部功能误判为正常。P0 通过日志、作业更新时间、最老排队时间及失败数检查；P1 再增加自定义 heartbeat 及自动失联检测。

首版监控 API 错误率、P95、数据库连接池、容器 CPU/内存、Redis 内存、作业队列等待和执行时长、磁盘容量。可先用结构化日志、Docker stats、数据库慢查询和健康检查，之后再增加专门指标栈。无需为了“企业级”立刻部署整套 Prometheus/Grafana。

## 10. 测试策略与可验收性能实验

### 10.1 测试分层与需求追踪

| 层级 | 工具/环境 | 必测内容 |
|---|---|---|
| 前端单元/组件 | Vitest + Testing Library | reducer、拖拽、校验、手动/自动保存队列、revision、撤销重做、请求竞态、RTK reducer/listener、权限显示 |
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
| T03 | UAT-03 PATH-01 | reducer 单测 + E2E 排序、跨阶段、撤销重做、手动/自动保存、刷新、网络失败、两窗冲突 | ID、顺序、结构、revision 正确，无静默丢失 |
| T04 | UAT-04 PLAN-01 | 驳回/撤回/通过，20 并发审批同一 revision | 仅一次成功状态与审批记录，其他明确冲突 |
| T05 | UAT-05 PLAN-02/JOB | 1000×8，重复发布，处理中停止 Worker，再启动 | 1000 实例、8000 任务；集合一致；ACTIVE 前员工不可见 |
| T06 | UAT-06 LEARN | 跳过阶段、重复确认、访问他人任务、并发完成同阶段最后两项 | 非法操作拒绝；下一阶段只正确解锁；进度准确 |
| T07 | UAT-07 REVIEW | 退回重提、审核旧提交、并发两个审核、重放 | 最新提交一次结论；历史保留；不重复 DONE |
| T08 | UAT-08 RESULT | 模拟截止和宽限前后、最后完成与关闭并发 | 结业/未结业每实例最多一条；关闭后不修改 |
| T09 | UAT-09 DASH | 固定小样本手算与 SQL 核对；若启用缓存则验证失效；空数据 | 分子分母准确；符合授权；短时延迟符合约定 |
| T10 | UAT-10 JOB | 5000 行含非法值/重复工号，导出与授权下载 | 成功与失败行可核对，重试不重复，文件无越权 |
| T11 | AUTH 基础 | 20 个并发 401、刷新失败、登出与在途请求、写操作重放 | 单标签一次有效续期；状态清理；无重复写入 |
| T12 | 查询与体验 | 快速切换过滤、反序网络响应、翻页全选、预览变化 | 最新筛选结果正确、范围清晰、名单冻结无误 |
| T13 | UAT-12 交付 | CI、数据库迁移、健康检查、冒烟、恢复演练 | 版本可追踪；恢复路径有效 |
| T14 | JOB 异常 | 入队前断连、退出、旧 attempt 重放、受控恢复、排队/批次/激活截止边界 | DB 保留作业，CLI 预检零写入，恢复命令仅执行一次；到期作业不可重试，旧执行无法覆盖终态 |
| T15 | 输入安全 | XSS Markdown、超大/伪装文件、公式注入、SQL 排序非法字段 | 拒绝或安全呈现；日志无秘密 |
| T16 | UAT-13 | QUICK 直接发布、重复请求、资源下架/名单变化、权限拒绝、PHASED 禁止直接发布 | 20×2=40 项；私有定义唯一、不可复用；无导师/普通审批 |
| T17 | UAT-14 | 取消与重试并发、终态失败旧 attempt 重放；导师替换与旧导师审核并发 | 取消不可重开或激活；保留历史；替换后旧导师拒绝 |
| T18 | UAT-15 | 个人档案、已完成标签、两个布局、跨部门及本人访问 | 仅 ACTIVE/CLOSED；标签有来源；无能力认证或越权 |
| T19 | UAT-16 | 下架后旧模板不可新冻结；已冻结计划仍发布；撤回重提；下架/冻结并发 | 事务先后决定结果；明确 409 与 UI 提示；历史不变 |
| T20 | UAT-17/PATH-01 | Redux reducer/listener + 受控响应：自动/手动保存、撤销、超时、409、发布等待、账号切换 | 单飞、最新快照与 revision 对应；无串账号、无静默覆盖 |
| T21 | LEARN-01/RESULT-01 | 同计划多员工完成、最后任务与关闭并发；两个锁方案的真实 MySQL 集成测试 | 实例计数、阶段解锁、唯一结果、关闭边界正确；锁等待见 P07 |
| T22 | UAT-18/PLAN-01/AUTH-01 | 真 MySQL 事务：停用/撤权、PENDING/APPROVED/PUBLISHING 接管，双接管/审批/发布竞争，旧 previewId、旧负责人请求、范围不足与自审冲突 | 仅合法新负责人；原创建/提交/审批与 job requester 不变；单次 revision 与审计；无重复作业；新负责人授权查/重试原发布 job |
| T23 | UAT-19/REVIEW-01/RESULT-01/DASH-01 | 注入 Clock：due_at 和 review_until 前一毫秒/相等/后一毫秒；ACTIVE 未关闭时对比导师待办、员工展示、看板、导出、审核命令、关闭后历史；含纯阅读宽限 0 | 同一 asOf 口径；到期拒绝；无虚假审核、无提前未结业；保留提交；前端时间跨界 refetch |
| T24 | UAT-20/交付 | M2 受控 HTTPS、真实 DB/Redis/Worker 小批量全链路，M4 公开只读及受控线上写入（或安全公开写入）；验证权限、隔离、重置、版本与健康 | 真实任务集合匹配、非 mock、访客无越权写入、受控角色全流程通过；保存部署证据 |

测试优先级：T01–T24 的 P0 业务断言全部通过才发布；M1 每个切片验证真实 DB、API、UI 和测试。M2 验证已开放接口严格鉴权、显式名单及 previewId 摘要、过期审核拒绝、当前导师归属、基础幂等/完整性、状态与结果并发正确、受控恢复 CLI 和 T24 首次部署。M3 继续补齐跨页选人、完整权限矩阵、故障矩阵、接管/导师替换、审核到期待办及统计等扩展和锁粒度实测。T14 P0 覆盖 Redis 断连、旧 attempt 重放、Worker 停机及受控恢复，不要求自动租约/心跳；自动保存与撤销为 P0（T03/T20）；多实例租约、未保存本地恢复与自动恢复单独在 P1 加测试。大规模性能实验分批执行，未执行不得宣称达标。

### 10.2 性能目标、数据与测量规则

以下为初始验收假设，必须在固定环境实测后调整。开发机建议记录 CPU/RAM、Node、MySQL/Redis 版本、镜像和 commit；数据库生成 10 万历史员工、1000 人活跃计划、3 阶段 8 任务，编排器单独 10 阶段 100 任务。10 万员工用于列表与统计测试，不代表真实部署用户量。固定数据集、请求路径、并发、预热与采样窗口，在 ELTD 同一功能基线与优化版本间对照，至少 3 轮；记录 P50/P95/P99、失败率、吞吐、CPU/RAM 和数据库查询计划。不要只报告最佳一次。

| 实验 | 初始通过条件（待实测） | 方法与证据 |
|---|---|---|
| P01 员工查询 | 10 万行，20 VU 持续 2 分钟，P95 ≤ 500ms、错误率 <1%（非故意业务错误） | k6、慢查询、EXPLAIN ANALYZE，对比联合索引前后 |
| P02 看板 | 同一计划/授权过滤、固定数据与 20 VU 持续 2 分钟：无缓存优化 SQL P95 ≤ 500ms；若引入缓存，冷缓存满足无缓存目标，热缓存 P95 ≤ 300ms，结果符合约定延迟 | 先无缓存基线、EXPLAIN ANALYZE、索引对照；启用缓存才测冷热、命中率、失效与权限 |
| P03 发布作业 | API 受理 P95 ≤ 1s（已冻结名单）；1000×8 下发总耗时初始目标 ≤120s，最终无重复或漏发 | 作业日志、CPU/连接池、DB 核对、杀 Worker 重试 |
| P04 编排交互 | 100 任务下属性修改无明显长任务，Profiler 优化后 commit 与耗时改善，目标单次常用更新 P95 ≤ 50ms（约定测量环境） | 保存 trace，对比整体订阅和局部订阅；拖拽人工/自动化回归 |
| P05 首屏 | 测量冷/热缓存 LCP、JS gzip、请求数；目标相较 ELTD 首个可运行版本基线不无理由退化 | Chrome/Lighthouse 固定网络与 CPU；报告新功能增加的包体及取舍 |
| P06 导入 | 5000 行导入返回 202，最终所有有效行与失败行可核对；无长时间阻塞 API | 同时跑普通查询和导入，比较 API P95/内存 |
| P07 学习并发与锁粒度 | 同计划 10/50/100 个并发完成请求，初始目标 50 并发 P95 ≤ 800ms（待固定环境实测）；业务零重复/漏写、死锁可控重试；100 并发为容量探索 | A 计划排他锁 vs B 计划共享锁+实例排他锁，记录吞吐、P95/P99、锁等待、死锁/超时、连接池；逐实例验证并覆盖关闭竞态 |

P95 表示 95% 请求耗时不超过该值，不等于每个请求都满足。上线机器配置和本地基准不同，不能将本地数据直接宣称为生产指标。每个未达标实验先分析根因，再决定优化或合理调整范围；若目标改变，记录 ADR、原因和最终实际结果。

P07 实验规程：为每轮重新初始化相同计划与不同员工的可执行 READ 任务（并发请求使用不同员工/幂等键，另设同一实例并发完成场景）；两方案保持事务边界、索引、业务规则、连接池一致。用 MySQL performance_schema 锁等待/事务指标或可用的数据库监控、API 日志与 k6 输出记录等待，注明监控是否可用。另测最后一次完成与关闭、导师替换与审核并发，确保共享锁方案不写/升级计划锁。根据实际性能和正确性选型，不为简历预设优化比例。

### 10.3 优化对照矩阵（未测量，不是成果）

| 场景 | 基线/优化 | 指标与工具 |
|---|---|---|
| 编辑器单项修改 | 整体 store 订阅 / ID selector 局部订阅 | Profiler commit、重渲染组件数、P95 耗时 |
| 员工快速搜索 | 每次输入请求 / debounce + AbortSignal + endpoint/args 缓存隔离 | Network 请求数、最终结果正确性 |
| 多处作业查询 | 每页独立轮询 / RTK Query 共享 endpoint/args、终态停止 | 单位时间请求数、刷新恢复 |
| 首屏资源 | 编辑器/ECharts 直接加载 / 路由 lazy load | gzip 包体、LCP、请求 waterfall |
| 批量下发 | 小规模同步开发基线 / 异步分批 | API 受理 P95、总耗时、错误率、逐成员完整性 |
| 统计查询 | 无索引或重复聚合 / 联合索引与实测后缓存 | EXPLAIN ANALYZE、无缓存 P95（启用缓存才测冷热及失效） |
| 跨页人员选择 | 同名单逐个传 ID / filter+excludedIds | 请求体字节数、状态条目数、权限与名单正确性 |
| 并发学习 | 计划排他锁 / 计划共享锁+实例排他锁 | P07 锁等待、P95、吞吐、正确性 |

春招必交至少三项有真实结果的优化对照，优先 P04 编排器局部订阅、跨页选人或搜索请求、P03 同步/异步下发；P07 必测并发正确性及锁等待对照（可作为额外面试案例）。即使无提升或出现退化也如实记录。固定数据、机器、负载、commit 与采样规则；不为了获得好看的比例故意制造低质量基线。结果低于目标时记录瓶颈及取舍。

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
| 列表搜索闪回旧结果 | DevTools Network 比较请求/响应顺序、endpoint/args、AbortSignal | 参数包含完整筛选条件；必要时显式取消旧请求，使用 currentData；禁止旧响应写入新页面 | 反序响应测试 T12 |
| 拖拽卡顿 | Performance 长任务、React Profiler 看 commit 和渲染范围 | 稳定 ID、局部订阅、拆组件，减少高频全树变更 | 同数据 P04 + 排序回归 |
| 草稿保存丢失 | 比对 editSeq、revision、请求日志与返回顺序 | 单飞保存、后续合并、冲突暂停、恢复机制 | T03 网络失败/两窗冲突 |
| 多次刷新 Token | 检查请求拦截器、refresh 调用次数、会话版本 | 共享 Promise、重放限制、失败清理，跨标签单独验证 | T11 并发/登出 |
| 接口慢 | Network TTFB、API trace、慢 SQL、EXPLAIN ANALYZE | 先修 N+1/索引/查询，再考虑缓存；分别测冷/热 | P01/P02，数据一致性核对 |
| 重复发布或重复任务 | 追踪业务 key、job attempt、事务、唯一索引 | 条件更新、业务幂等、唯一约束、事务检查点 | T04/T05/T14 并发与重放 |
| 作业卡住 | 查 DB job 状态/attempt、更新时间、Redis 队列、Worker 日志（P1 增加 lease/heartbeat） | 恢复依赖、P0 受控停机重派、有限重试，不手改 ACTIVE；P1 过期租约自动恢复 | T05/T14，逐成员核对 |
| 权限越界 | 对比权限码、授权范围、资源归属，检查详情/导出漏过滤 | 统一授权服务，权限版本更新，删除绕过路径 | T01 全操作覆盖 |
| 看板数字不正确 | 固定小样本手算、JOIN 重复、分母、缓存 key | 修聚合 SQL 与统计口径、刷新缓存 | T09 统计/权限回归 |
| 关闭后还能提交 | 查服务端时钟、计划/实例锁顺序、时间判断 | 事务内锁与时间校验；限制非法转换 | T08 边界/并发 |

修复步骤：复现 → 添加失败测试 → 根因分析 → 最小修复 → 单元/集成/E2E → 必要性能复测 → PR 自审 → CI → 测试环境验证 → 关闭缺陷。临时绕过不应标记根治。无法复现时保留日志并记录缺失证据，不宣称已解决。任何修复涉及数据变更都需 migration 或可审计补偿脚本，禁止直接删行掩盖问题。

## 12. 研发协作、CI/CD、部署与运维

### 12.1 企业式研发流程（个人项目适配）

产品需求评审（需求 ID、优先级、验收）→ 技术方案评审（ADR、接口、表、状态、风险）→ Issue 拆解 → feature branch → 编码与自测 → PR 自审/有协作者时 Review → CI 通过 → 合并 main → 构建不可变镜像 → 测试环境 → UAT/发布确认 → 生产部署 → 冒烟与复盘。个人项目明确是自审，不伪造多团队审批或客户 UAT。

分支策略：main 保持可交付；短分支如 `feat/plan-approval`、`fix/editor-save-race`、`refactor/employee-schema`。M0 记录旧参考 commit，新项目独立提交及里程碑 tag；每个里程碑合并可运行代码。Issue 模板包含需求 ID、背景、范围/非目标、设计链接、验收条件、测试、迁移/回滚。PR 描述影响范围、截图、测试证据、DB/接口变更、潜在风险；保护 main，能配置时启用必须通过的 CI 检查，不直接 push 未验证代码。

提交示例：`feat(training): implement plan approval state transitions`、`test(jobs): verify publish recovery after worker restart`。ADR 至少记录：001 保留模块化单体、002 阶段编排取代 DAG、003 DB 作业记录解决双写、004 版本快照、005 轮询而非 WebSocket、006 RTK + RTK Query、007 锁粒度（待 P07 实测）、008 演示安全边界。

### 12.2 CI/CD 设计

PR 检查：锁定依赖安装 → 前端 lint/typecheck/unit/build → 后端 lint（若已有或补充）/typecheck/unit/build → MySQL/Redis 集成 → migration 验证 → E2E 关键闭环 → 保存测试产物。CI 用隔离服务和测试凭证；检查 secret 与依赖漏洞，记录实际风险。性能与破坏性故障注入在专用测试环境执行，不要求每次 PR 跑全量压测。已有 npm scripts 以 M0 核对为准，缺失命令由对应 PR 新增，不能假装已存在。

合并 main 或打 release tag 后构建 Web/API 镜像并推送 GHCR，使用 commit SHA/tag/digest，不以 `latest` 作为唯一发布标识。Worker 与 API 共用同一镜像版本。部署流水线将 CI 构建和生产发布分离；通过 GitHub 环境保护或手动 workflow dispatch 控制上线，SSH 密钥、GHCR read 权限和 DB secret 放安全位置，不写入仓库、前端 bundle 或日志。部署账户最小权限；限制并发发布。

### 12.3 部署拓扑与资源约束

结合你当前已有的 Nginx、Docker、子域名部署方式，建议 `eltd.whwust.com`（尚未创建 DNS/验证证书）。宿主 Nginx 终止 HTTPS，转发至 ELTD Web 容器的回环地址端口（例如 8083，实际先确认空闲）；Web 容器将 `/api/` 转发到内部 API。MySQL、Redis、API、Worker 不暴露公网。沿用已有 WordPress、question、AI Workspace 的独立 Compose project，不与其复用数据库密码、Redis key 空间或数据卷；不覆盖其 Nginx 配置。

开发 Compose 推荐包含独立 MySQL、Redis 便于复现；不复制旧仓库 Compose 或连接其宿主 MySQL；新项目独立配置。生产可选独立 MySQL/Redis 服务或已有受控实例的独立数据库/ACL（按资源审计决定），队列 Redis 建议专用实例及 `noeviction`、持久化与内存预算，避免普通缓存逐出导致队列丢失。现有 2 vCPU/2GB 机器若同时运行 WordPress、AI Workspace 与 ELTD，可能无法可靠承载全部进程和压测；部署前 `free -h`、`docker stats`、磁盘检查，限制并发/连接池，必要时升级或另用机器。不要在该生产机直接执行 10 万数据压测。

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

### 12.4 春招上线验收与演示安全

最终部署是 V1.0 硬门槛，不只是 Dockerfile 或本地 Compose。建议沿用已有项目的 GitHub Actions → GHCR SHA 镜像 → SSH/受控发布 → Docker Compose → 宿主 Nginx HTTPS 的路径，独立 project、端口、目录、数据库及卷。DNS A 记录和现有泛域名证书覆盖情况现场验证；目标域名 eltd.whwust.com 未确认开通，不宣称已上线。2 vCPU/2GB 先记录现有容器基线与可用内存、磁盘和峰值负载，控制 Node/DB 连接与 Worker 并发；若无法稳定承载，选择独立实例或升级（不默认购买），不要破坏其他服务。大数据实验在隔离测试环境执行。

上线证据：可访问 HTTPS 地址、部署 commit/digest、CI 成功记录、健康检查与低并发冒烟（快速/阶段计划、学习、审核、作业状态、越权拒绝）、日志和备份恢复/回滚记录。公开演示使用固定虚构数据、独立演示组织、最小权限的 HR/主管/导师/员工账号（无系统管理权限），限流、文件大小限制、必要的演示数据受控重置与隔离；不公开真实账号凭证和可跨组织操作的管理员密码。公开演示与测试/生产管理账号分离；公开只读在线体验加受控线上完整写入演示账号即满足正式发布门槛；安全条件不足时不得开放公众写入。受控写入必须使用真实部署的 Web/API/MySQL/Redis/Worker 并通过多角色全链路，公开只读界面也读取真实固定演示数据，不用 mock 冒充线上功能。访问凭证按需私下提供，不写入公开仓库；重置仅限演示数据且受控，不暴露普通访客重置接口。README 记录体验方式、版本、限制与故障联系途径。

M2 首次上线是硬里程碑：独立受保护环境（访问控制、演示数据、最小权限、无公网 DB/Redis/API 端口）、HTTPS、受控 migration、CI 镜像 SHA、两名员工一次真实发布（标准 8 项任务时为 16 项），核对逐成员任务 ID 集合、员工学习和导师审核、个人结业；同时验证重复发布与基础失败恢复（破坏性实验只在隔离测试环境）。记录实际 URL、版本、日志、健康检查、资源消耗及失败问题；不能以静态前端、模拟 API 或本地同步下发替代。如果现有服务器不够，先审计再调整资源/独立实例，未部署则 M2 标 BLOCKED，禁止声称已上线。M4 再进行正式发布与全部回归。

### 12.5 发布与回滚 Runbook

1. 确认 P0 UAT、CI、迁移演练、备份恢复已通过，记录旧镜像 digest、数据库版本和配置。检查可用空间、依赖与目标端口。
2. 备份数据库、上传文件与部署配置（密钥单独安全保存）；涉及不兼容变更先停止写入与 Worker，等待当前作业检查点。
3. 拉取目标镜像，执行单次迁移并核对 schema；失败不继续部署。保留旧镜像，确认新旧兼容。
4. `docker compose -p eltd up -d`（实际目录和 env 文件需核对）；检查容器健康和日志；宿主 Nginx `nginx -t` 成功后再 reload。
5. 验证 HTTPS、登录、权限、计划列表、任务中心，使用独立测试组织或不污染真实业务的冒烟操作；观察错误率、内存、作业和磁盘。
6. 发布失败先停止有问题的新写入，判断是镜像/配置还是数据库兼容问题。兼容 schema 可切回旧 digest 并重启；不兼容时按事先演练的前向修复/恢复计划处理，不能直接覆盖新数据。记录发布失败原因、影响和修复 PR。

常见故障处置：Redis 不可用时检查连接/磁盘/内存，DB 中待派发作业保留；恢复 Redis 后巡检重派。Worker 崩溃检查容器日志、持久作业和队列，按 P0 受控恢复流程重派未完成项（P1 heartbeat 自动恢复）；不能为让界面好看手工设置 SUCCEEDED。磁盘满先暂停导入导出、排查日志及过期临时文件，保留业务文件与备份，不执行无范围的 Docker prune。DB 不可用时 API 返回明确不可用，停止写入并检查连接与恢复，禁止切换到虚构数据。

## 13. 开发任务拆解与里程碑验收

| Issue | 需求 | 主要任务 | 依赖/出口条件 |
|---|---|---|---|
| ELTD-00 | 全部 | M0 复用审计、新仓库初始化、ADR、schema/API 清单 | 固定参考 commit、新库及风险记录 |
| ELTD-01 | ORG-01/AUTH-01 | 员工/部门/岗位/绑定、权限范围、新库 migration | T01 |
| ELTD-02 | RES-01 | 课程版本、资源安全、新资源管理 | T02 资源部分 |
| ELTD-03 | PATH-01/02 | RTK 编排器、自动保存、撤销重做、草稿接口、版本发布 | T02/T03/T19/T20 |
| ELTD-04 | PLAN-01 | 两种模式、人员选择、冻结、一级审核、取消、负责人接管、状态机 | T04/T12/T16/T17/T19/T22 |
| ELTD-05 | PLAN-02/JOB-01 | DB 作业、单飞调度器、Worker、下发、任务中心 | T05/T14/T16/T17 |
| ELTD-06 | LEARN-01/REVIEW-01 | 员工端、阶段解锁、实践审核、导师替换与完成证据、审核到期展示 | T06/T07/T17/T21/T23 |
| ELTD-07 | RESULT-01/DASH-01 | 结业/关闭、个人档案、真实看板、统计权限及时间口径 | T08/T09/T18/T23 |
| ELTD-08 | JOB-01 | 复用/重构导入、导出、文件权限 | T10/T15 |
| ELTD-09 | AUTH/工程质量 | 登录回归、状态拆分、性能基准与缺陷修复 | T11/T21、P01–P07、至少三项实测对照 |
| ELTD-10 | 交付 | CI/CD、新库迁移、部署、Runbook、演示与复盘 | T13/T24/全部 P0 UAT（含 UAT-18–20）、HTTPS 线上冒烟 |
| ELTD-11（P1） | 增强 | 未保存本地恢复、自动失联恢复；其他业务变更须重新评审 | 不阻塞 P0；独立测试与版本 |

推荐先完成小规模模板→计划→员工任务的垂直切片，在集成环境中实现最终异步发布，再完成容量、统计与交付。不要先写满所有 CRUD 再联调核心链路。每个 Issue 的完成定义：代码、测试、接口/文档更新、权限、错误处理、CI 与验收证据齐备。

| 阶段 | 建议窗口（可调整） | 春招出口 |
|---|---|---|
| M0/M1 | 2026 年 12 月下旬 | 两个 Git 基线和独立 CI；首个业务页前完成 Redux Store、RTK Query、Axios baseQuery；认证、组织人员和资源分别纵向交付 |
| M2 / MVP | 2027 年 1 月上旬 | 显式选人与服务端预览、真实 MySQL/Redis/BullMQ 及基础 CLI、严格权限与截止并发校验、首次受控 HTTPS；保留 T24 证据 |
| M3-A 前端重点 | 1 月中下旬 | 编排器、撤销/保存竞态、RTK Query、跨页选择及前端测试证据 |
| M3-B 后端重点 | 1 月下旬至 2 月上旬 | 完善可靠异步发布、任务中心/导入导出、接管及审核时间口径、档案、权限、并发正确性 |
| M4 | 2 月中下旬 | 至少三项实测优化、全量回归、CI/CD 正式 HTTPS 发布、演示和面试材料 |

按 [分阶段开发文档](ELTD-DEV-PLAN.md) 推进纵向模块。M3-A/B 作为技术跟踪标签，配合交付同一模块。P01–P07 按有关切片收集基线，执行优化后复测，M4 负责汇总和复验。

按实际论文与求职安排滚动评估。若工期紧，先简化普通 CRUD 视觉、统计图表或导入映射，不删减核心正确性；正式范围变更需同步 PRD/测试。不要拖到所有增强做完才部署；M2 首次受控线上部署与真实异步发布是必须完成的里程碑，最终正式上线须满足 P0。DoD 额外要求核心技术点可独立解释、测试或性能证据可复现、线上运行与版本可追踪。

## 14. 面试亮点与可证明的成果

### 14.1 核心亮点对应业务，而不是技术清单

| 方向 | 实际问题 | 方案与可展示证据 |
|---|---|---|
| 前端 1 复杂交互 | HR 配置多阶段培养计划费力，易丢草稿 | dnd-kit、RTK createSlice/entity adapter、Immer、局部 selector、Listener Middleware 自动保存/撤销/revision；T03/T20/P04 |
| 前端 2 数据管理 | 搜索竞态、跨页批量选择、重复请求 | RTK slice 与 RTK Query 分工、Tag 失效、AbortSignal、URL 状态、预览/快照；T12/P01 |
| 前端 3 工程交付 | 多角色复杂流程难维护和回归 | 权限路由、OpenAPI 类型、Vitest/Playwright、CI、包体报告 |
| 后端 1 业务一致性 | 重复审批、课程变更、阶段并发完成 | 状态机、事务/版本、快照、锁、唯一约束；T02/T04/T06–08 |
| 后端 2 异步可靠性 | 大量下发、导入导出、进程崩溃 | BullMQ + DB 持久作业、独立 Worker、检查点、幂等；T05/T10/T14/P03 |
| 后端 3 权限与性能 | 跨部门访问、看板重复查询、旧 JSON 关联 | 组织级数据范围、关系表/索引、真实统计、缓存版本；T01/T09/P01–02 |

### 14.2 高频追问及答题思路

| 问题 | 回答主线 |
|---|---|
| 为什么不做 React Flow？ | 首版只有顺序阶段、阶段内并行；嵌套拖拽已覆盖需求，降低定义与执行复杂度；未来有任意依赖再引入图模型 |
| 为什么 RTK + RTK Query 而不是 Zustand + TanStack Query？ | 两者均适合；新仓库无兼容压力，Action/reducer/DevTools/Listener 与编排器的显式业务动作契合，RTK Query 统一查询缓存；AI Workspace 已有 Zustand 实践，说明学习成本和取舍 |
| createEntityAdapter 与 selector 如何优化？ | ids/entities 与显式排序分离，Immer 保持未变引用，按 ID 订阅；Profiler 实证，不说自动无重渲染 |
| RTK Query 缓存、Tag 和轮询机制？ | endpoint+args 共享缓存，订阅计数与保留期，mutation 成功失效活跃查询；终态停止轮询、会话切换清缓存；不重复存到 slice |
| Listener Middleware 是否自动解决竞态？ | 不会；防抖调度、单飞、最新快照、generation、revision 及冲突处理是业务设计 |
| 如何避免自动保存覆盖新内容？ | editSeq、单请求在途、最新快照排队、revision 条件更新，409 保留本地数据 |
| 为什么人员全选不拉全量 ID？ | 前端表达范围，后端校验并重新计算；预览防变化、提交冻结名单；不是单纯省流量 |
| 如何防重复审批？ | 条件更新/行锁、版本校验、同事务审批记录；并发测试验证只产生一个有效结果 |
| 为什么发布用队列？ | 受理与重计算解耦、批处理、限流和恢复；小批次可同步但统一入口便于可靠性，队列不是为了提高单条写入速度 |
| DB 提交成功而入队失败怎么办？ | DB 作业同事务保存，单飞调度器重试、稳定 ID、唯一约束；P1 租约；说明最终一致而非 exactly-once |
| Worker 中断后如何恢复？ | 业务数据与 checkpoint 同批事务、受控恢复未完成项、旧 attempt 防护、完整性核对后激活；P1 自动巡检 |
| 如何防越权？ | JWT 只是身份，操作权限、数据范围、资源关系三层检查；详情/导出/审核同样约束 |
| Redis 挂了还能运行吗？ | 权限安全回源或拒绝；看板可回源/降级；作业记录留 DB，队列恢复再派发；不承诺所有功能完全可用 |
| 为什么不使用微服务？ | 单企业、单开发者、共享事务需求，模块化单体 + 独立 Worker 足够；微服务会引入网络一致性与运维成本 |
| 计划锁为什么影响吞吐？ | 同计划排他锁导致不同员工排队；共享计划锁加实例排他锁允许不同员工并发；关闭排他、固定顺序，P07 证明正确性与实际效果 |
| 如何证明优化有效？ | 同环境、数据、commit、固定负载对比，P95/错误率/Profiler/SQL 计划；记录失败与权衡，不报未经测量的数字 |

### 14.3 建议交付演示与简历目标

演示约 5–8 分钟：展示旧版问题与新核心流程，HR 编排、撤销与自动保存竞态、跨页选人，审批后下发，员工学习、导师审核、结业和真实统计，最后展示故障恢复测试和 CI。若现场资源有限，使用录制的压测/故障报告，不在线上演示库破坏系统。简历只写已经实现且能解释的功能；性能优化用实测结果替换下面占位符，不预先填写百分比。

- 复杂交互：实现阶段式培养模板编排器，通过 RTK/createEntityAdapter、稳定 ID、局部 selector 管理多层拖拽与撤销重做，Listener Middleware 与单飞保存处理自动保存竞态和版本冲突；以 `[实测场景与指标]` 验证渲染优化。
- 高性能数据管理：分离服务端与客户端状态，支持请求去重/取消、跨页批量选择及授权名单冻结，优化员工管理体验。
- 业务可靠性：基于固定状态机、版本快照、事务与并发控制，构建审核发布、阶段执行与培养结果归档闭环。
- 异步任务：采用 BullMQ 与持久作业记录实现批量任务下发、导入导出、检查点和失败恢复，通过 `[实测人数/任务数/异常注入结果]` 验证幂等与完整性。
- 企业级工程：组织数据权限、OpenAPI 契约、自动化测试、数据库迁移、容器部署与 CI/CD，交付可追踪版本和测试报告。

### 14.4 真实开发证据与个人理解验收

配套 [ELTD-DEV-CASES.md](ELTD-DEV-CASES.md) 定义五个专项：C01 编排器渲染（P04）、C02 自动保存（T20）、C03 跨页选人（T12）、C04 下发恢复（P03/T14）、C05 锁粒度（P07/T21）。它们是待验证实验/面试准备，不是预先写好的项目经历。优先交付 C01、C03、C04 三项真实对照；C02 必须通过正确性测试，C05 必测并发正确性及锁对照。记录负结果，不为证明技术优越而构造低质量基线。每个核心 PR 由开发者实际阅读、修改或验证关键逻辑，能够从 UI 追到请求、Service、数据库及测试；如借助 AI，记录工具辅助范围与本人审查、验证部分，不虚构贡献。

使用 [ELTD-DEV-LOG.md](ELTD-DEV-LOG.md) 的记录模板关联 Issue、ADR、commit、日志/trace、测试报告及部署版本；真实缺陷与受控故障实验分开，尚无结果填 NOT_RUN，不事后捏造事故。完成定义：代码和测试真实存在，至少一个可复现证据链接，能解释选择/替代方案/局限，并通过关键追问；未完成的功能不写为已实现。代码、结果与文档不同步时以可复现事实为准，更新设计与简历。

## 15. 风险登记与最终评审

| 风险 | 应对 |
|---|---|
| 首版范围失控 | 快速单阶段 READ 与固定顺序阶段培养；保留前端核心技术，未保存本地恢复/高级调度、延期/补人/考试等后续迭代 |
| 旧代码实际实现与文档不符 | M0 运行审计；先验证复用能力，再修改技术设计 |
| 新旧代码边界混淆 | 独立仓库、新库、新 API；仅复制经验证的通用代码，不迁移历史数据 |
| 复杂并发和权限错误 | 事务、统一授权、唯一约束、真实集成与故障测试 |
| M3 集中风险 / 线上交付阻塞 | M2 提前真实异步闭环及受控 HTTPS，M3-A/B 分开验证，M4 只做正式交付与回归；未部署标 BLOCKED |
| 负责人失权及审核到期 | T22/T23、统一接管授权与派生时间口径；不增加复杂交接工作流 |
| 2GB 机器资源不足 | 本地压测，生产资源审计、独立部署或升级 |
| 独立开发缺少真实用户反馈 | 使用明确 UAT、模拟角色和可用性测试；如有同学试用则如实记录反馈 |
| 指标不达标 | 记录基线、根因、修复及复测；目标调整须更新 PRD/TDD |

文档评审通过后从 ELTD-00 开始，不直接从新 UI 页面开工。若需要修改核心规则（例如升级考试、并行分支、已发布计划人员调整），先修订 PRD 与 TDD 再实施。

## 16. 参考资料

- [EduFlow 公开仓库](https://github.com/3129758446/eduFlow-course-admin)：现状参考，实际 commit 待 M0 固定。
- [React 文档](https://react.dev/)、[Redux Toolkit](https://redux-toolkit.js.org/)、[React Redux](https://react-redux.js.org/)、[RTK Query](https://redux-toolkit.js.org/rtk-query/overview)、[dnd-kit](https://dndkit.com/)：实现时按 lockfile 兼容版本核查 API。
- [NestJS](https://docs.nestjs.com/)、[TypeORM](https://typeorm.io/)、[BullMQ](https://docs.bullmq.io/)、[MySQL 8.0](https://dev.mysql.com/doc/refman/8.0/en/)、[Redis](https://redis.io/docs/latest/)：事务、队列与缓存实现参考。
- [Playwright](https://playwright.dev/)、[Vitest](https://vitest.dev/)、[k6](https://grafana.com/docs/k6/latest/)、[GitHub Actions](https://docs.github.com/en/actions)、[Docker Compose](https://docs.docker.com/compose/)：质量与交付参考。

配套产品设计：[ELTD-PRDv0.3.md](ELTD-PRDv0.3.md)。
