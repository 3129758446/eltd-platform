# ELTD API 设计

依据 [PRD v0.3](ELTD-PRDv0.3.md) 和 [TDD v0.3 §6](ELTD-TDDv0.3.md)。接口按 [开发阶段](ELTD-DEV-PLAN.md) 交付。完整的路径、查询、请求头、请求体、响应、错误与枚举 DTO 见 [OpenAPI 3.1](ELTD-OPENAPI.json)。本页补充鉴权、时间、事务和跨层映射。数据库证据见 [数据库设计](ELTD-DATABASE.md)。

## 1. 公共规范

| 项目 | 约定 |
| --- | --- |
| 路径与字段 | 业务统一 `/api/v1`。以下表格省略此前缀。JSON 字段采用 camelCase，ID 为 UUID 字符串，日期为 UTC ISO 8601，状态为大写枚举 |
| 响应 | JSON 为 `{code,msg,data,requestId}`，成功 `code: 0`。创建返回 HTTP 201，异步受理返回 202，查询和其他成功命令返回 200。文件成功下载返回二进制及 `Content-Disposition`，失败使用统一 JSON |
| 授权 | Bearer Access Token。刷新和登出按认证设计使用 HttpOnly Cookie。后端逐次检查当前权限和范围，敏感命令还需校验归属、状态和时间。列表、详情、导出使用一致授权 |
| 列表 | `page=1&pageSize=20` 为实施默认值，最大 100。返回 `{items,total,page,pageSize}`。使用排序白名单和 ID 兜底排序，空集返回空数组 |
| 冲突 | 编辑和状态命令携带 `revision`，服务端以锁或条件更新核对版本。UI 使用返回的 `allowedCommands` 控制按钮，提交时重新授权。冲突保留用户输入并刷新相关状态 |
| 重放 | 要求幂等标识的命令通过 `Idempotency-Key` 传入。相同调用者、命令、资源和键复用已提交结果，同键不同 payload 返回 409。先重新校验调用者访问权。已受理发布另按计划业务唯一键查找原作业 |
| 时间 | 将时区输入转成 UTC。客户端只用 `serverNow` 和 `nextBoundaryAt` 安排刷新，服务端以当前时间判定执行权。统计 `asOf` 由服务端产生 |
| OpenAPI | 每阶段由 Nest Swagger DTO 生成 OpenAPI，契约测试验证响应与错误，前端根据规范生成类型并由 RTK Query 管理请求 |

```json
{
  "code": 40901,
  "msg": "计划版本已变化，请刷新后重试",
  "data": {"reason": "VERSION_CONFLICT", "currentRevision": 7},
  "requestId": "req-789"
}
```

| HTTP | 稳定 reason 示例 | 客户端动作 |
| --- | --- | --- |
| 401 | `UNAUTHENTICATED`, `SESSION_REVOKED` | 按认证策略刷新或退出，写请求重放须具备幂等或明确未执行保障 |
| 403 / 404 | `FORBIDDEN`, `NOT_FOUND` | 无操作权限 403，需隐藏存在性的越权资源与不存在统一 404 |
| 409 | `VERSION_CONFLICT`, `STATE_CONFLICT`, `SELECTION_CHANGED`, `PREVIEW_EXPIRED`, `RESOURCE_UNAVAILABLE`, `OWNER_STILL_ELIGIBLE`, `REVIEW_WINDOW_CLOSED`, `TRAINING_WINDOW_CLOSED`, `PUBLISH_DEADLINE_EXCEEDED`, `IDEMPOTENCY_KEY_REUSED` | 按原因刷新、重新预览、替换资源或停止过期操作 |
| 422 | `VALIDATION_FAILED`, `INVALID_NEW_OWNER`, `APPROVER_OWNER_CONFLICT` | 提示字段或目标人员，保留输入 |
| 429 / 500 / 503 | `RATE_LIMITED`, `INTERNAL_ERROR`, `DEPENDENCY_UNAVAILABLE` | 展示可追踪错误，按接口幂等规则重试 |

数值错误码由服务端注册表管理，40901 保留给 `VERSION_CONFLICT`。业务枚举变动同步 OpenAPI 和契约测试。

## 2. M1 认证、组织和培训资源

| 方法与路径 | 请求与响应要点 | 授权或业务限制 |
| --- | --- | --- |
| POST `/auth/login` | `username,password` → `accessToken,user` + Refresh Cookie。员工填写工号，初始密码为工号 | 系统管理员继续填管理员用户名；已停用员工无法登录 |
| POST `/auth/refresh` | Cookie → 新 `accessToken,user` 和轮换 Cookie | 同源策略和当前会话校验 |
| GET `/auth/me` · POST `/auth/logout` · PATCH `/auth/password` | 读取当前用户、撤销会话、更改密码 | 当前有效会话，注销时清 Cookie |
| GET `/departments/tree` · POST `/departments` · PATCH `/departments/:id` | 树、创建、更新 `name,parentId,status` | 部门管理权限，禁止构环，受限制时拒绝停用 |
| GET / POST `/positions` · PATCH `/positions/:id` | 分页、创建、修改岗位字典 | 组织权限，编码唯一 |
| GET / POST `/employees` · GET / PATCH `/employees/:id` | 员工维护及停用。创建员工时自动开通工号登录 | 当前数据范围，工号唯一。手工新增、Excel 导入和演示数据使用同一开户规则 |
| DELETE `/employees/:id` | 成功返回 `{id}`，停用对应登录并撤销会话 | 仅系统管理员可用。已经被培训成员或导出范围引用时返回 409，应停用该员工 |
| GET / POST `/system/roles` · PATCH `/system/roles/:id` · GET `/system/permissions` | 角色及权限字典；角色更新指定 `permissionCodes` | 受授权操作，变更后重新计算有效权限 |
| GET / PUT `/system/users/:id/role-grants` · GET `/system/audit-logs` | 读取或替换 `{revision,grants}`，每项授予包含 `roleId,scopes`；按授权查询审计 | 授予者有权委派相应权限和数据范围。旧版本返回 `40901 / VERSION_CONFLICT` |
| GET / POST `/course-categories` · PATCH `/course-categories/:id` | 分类分页、名称搜索、状态筛选、创建、修改与启停 | 查询需 `resource:read`，维护需全组织 `resource:category:manage` |
| GET / POST `/courses` · GET / PATCH `/courses/:id` | 课程列表、卡片元数据、分类 | 查询需 `resource:read`，维护需全组织 `resource:course:manage` |
| GET / POST `/courses/:id/versions` · GET `/course-versions/:id` | 版本列表、新草稿/复制和版本详情 | 需 `resource:read`，新建及复制需全组织 `resource:course:manage`，待发布草稿也可由全组织发布人员只读查看 |
| PUT `/course-versions/:id/draft` | `revision,title,summary,content,estimatedMinutes,fileIds` → 新 revision | 仅草稿可编辑，需 `resource:read` 和全组织 `resource:course:manage` |
| POST `/course-versions/:id/publish` · POST `/course-versions/:id/unpublish` | 两项命令均需 `revision`，下架还须提供 `reason` | 需 `resource:read` 及全组织 `resource:course:publish`。发布人员可只读待发布草稿和关联附件。已发布正文不可变 |
| POST `/files` · GET `/files/:id` · GET `/files/:id/download` | 上传 multipart，返回 `File`；查看元数据和下载 | M1 仅接受 `COURSE_RESOURCE`。文件大小、类型、用途和版本访问权在服务端校验 |

M1.1 的登录、刷新和退出要求请求 `Origin` 与 `ELTD_WEB_ORIGIN` 一致。Access Token 有效期为 15 分钟，只保存在前端内存。刷新 Cookie 使用 `HttpOnly` 和 `SameSite=Lax`，HTTPS 下启用 `Secure`。登录和刷新响应均返回固定的 `sessionExpiresAt`，会话到期后客户端自动回到登录页。刷新凭据随请求轮换，原有 7 天会话期限保持固定，前端同一页面内的并发请求共享刷新结果。服务端发现已轮换的凭据被再次使用时撤销该会话，账号停用和改密也会使旧会话失效。`/auth/me` 返回当前权限，`workspace:admin` 控制管理端入口。员工绑定及部门数据范围随 M1.2 交付。

M1.2 的员工列表和详情使用 `employee:read`，新增和修改使用 `employee:manage`。跨部门调动同时校验原部门和目标部门，列表中的范围外筛选返回空页，读取或修改范围外的已存在员工返回 403。按当前操作的权限码查询角色范围，树型范围随部门结构实时计算，祖先节点只用于导航。停用员工时同事务撤销已绑定账号的会话。

员工列表返回已分配且在用的角色名称与编码。每条员工记录的 `canReadTrainingProfile` 表示当前操作者是否可以打开该员工的培训档案，使用与档案接口相同的部门权限校验。部门树和岗位列表返回 `activeEmployeeCount`，只统计当前读取范围内的在职员工。部门人数包含有权限查看的下级部门，仅用于导航的祖先返回 `null`。无员工读取权限时人数也返回 `null`。

系统培训管理员的 `org:read` 与 `employee:read` 使用全组织范围，可通过 `GET /departments/tree`、`GET /positions`、`GET /employees` 和 `GET /employees/:id` 查看全部部门、岗位、员工基本资料及在职人数。培训选人仍须同时覆盖计划授权范围，档案、统计和写操作分别校验各自权限。

`/auth/me` 返回不透明的 `authorizationVersion`。角色、授权范围、相关部门树或员工绑定变化后，客户端重新读取该版本并清理旧查询结果。

部门、岗位写入使用全组织 `org:manage`。岗位可由具备 `org:read` 的用户读取，作为公共字典用于员工筛选。有权限在当前部门新增员工即可自动开户。删除需系统管理员身份和全组织 `employee:manage`，已获角色授权的员工仍受账号控制与委派范围校验。角色维护需要全组织 `system:roles`。内置管理员角色由初始化命令管理。部门循环、删除冲突及重复唯一值返回 `40902 / STATE_CONFLICT`。

员工端根据当前在职身份开放本人学习，`/auth/me` 中员工的 `username` 返回工号。员工在个人中心修改密码后，使用修改后的密码登录。

员工启停或删除会影响登录。目标账号持有角色权限时，操作者还须具备全组织 `system:users` 以及目标账号各权限码的显式全组织授权。当前账号和内置管理员账号受账号控制保护。HR 的全组织目录读取属于有效查询范围，转授权仍要求显式的全组织授权。

分类是全组织共享字典。名称在去掉首尾空白后保存，唯一性按数据库排序规则校验，重复名称返回 `40902 / STATE_CONFLICT`。新建分类默认在用。停用保留原 ID，可通过状态查询并重新启用。名称查询按字面子串匹配，默认按名称分页。

当前用户 DTO 包含 `globalPermissionCodes`，仅列出通过当前有效角色获得全组织范围的权限。课程分类页面据此显示新增和编辑操作，提交时服务端重新校验范围。

新建课程、改挂分类和重新启用课程时，目标分类须在用。新建版本要求课程和分类均在用，已有草稿可以继续编辑。省略 `sourceVersionId` 或传入 `null` 时创建空草稿，传入版本 ID 时仅能复制同一课程的可用版本。版本号在课程内递增，新草稿修订从 1 开始。草稿保存成功后修订递增，旧修订返回 `40901 / VERSION_CONFLICT`，前端保留未保存正文并允许加载最新稿。

旧标签续期或退出时发送期望账号 `X-ELTD-Account`，服务端发现 Cookie 属于另一个账号时返回 `401 / SESSION_CHANGED`。客户端中止当前操作，新账号的 Cookie 保持有效。

课程附件仅支持单个不超过 5 MiB 的 PDF、PNG、JPEG。上传要求资源查看及全组织课程维护权限。未绑定文件仅上传者可取，绑定后按关联课程版本鉴权，停用、过期或被阻断的附件拒绝下载。草稿可引用自己上传的文件并保留原有引用，复制继承来源版本附件。草稿引用的更新与修订同事务提交，发布时复验附件，发布后的附件关系随正文冻结。普通下架保留授权历史下载。

审计查询需要全组织 `system:audit:read`。可按动作、操作者、资源、时间分页筛选。角色、授权、员工删除、批量重置登录和课程发布下架均记录审计，查询仅返回摘要字段。

发布要求版本处于草稿状态、课程和分类均在用，且保存的正文去掉首尾空白后非空。发布和下架均锁定版本并递增修订，旧修订返回 `40901 / VERSION_CONFLICT`。普通下架保留发布时间、正文及授权查看，补记下架时间。下架后需要新内容时可复制为新草稿，旧版本保留原状态。状态变更和审计同事务提交，审计记录的请求 ID 与成功响应一致。

## 3. M2 计划与学习主线

### 3.1 模板和选人

| 方法与路径 | 请求与响应要点 |
| --- | --- |
| GET / POST `/templates` | 按岗位、状态、名称分页。按最新已发布版本计算 `usableForNewPlan` 和 `unavailableResourceVersionIds`。创建返回模板和草稿版本 ID |
| GET `/templates/course-options` | 按版本标题搜索可引用的课程，仅返回已发布、未阻断、课程启用的版本 ID、标题和版本号 |
| GET `/templates/position-options` | 按岗位名称分页，仅返回岗位 ID、名称、启停状态，供模板筛选和编辑读取 |
| GET `/templates/:id/versions` | 按版本号倒序分页，返回版本基本信息，详情单独获取 |
| GET `/template-versions/:id` | 返回结构、revision 和状态。私有定义通过相关计划授权读取 |
| PUT `/template-versions/:id/draft` | `revision`、完整基本信息与 `stages[]`，每阶段含稳定 ID、顺序、标题与 `tasks[]`，任务按 READ/PRACTICE 校验字段 |
| POST `/template-versions/:id/publish` | `revision`，检查任务结构与资源可用性并冻结 |
| POST `/templates/:id/versions` | `sourceVersionId`，复制为新草稿，重建阶段与任务 ID |
| POST `/templates/draft-import` | `name,positionId,description,stages`，用于将冲突时保留的编辑内容复制到独立模板。需要全局读、管理权限；同事务校验岗位及课程版本、生成新的阶段任务 ID 并返回 `templateId,versionId,revision` |

模板库和岗位选项使用全局 `training:template:read`。创建、保存和复制另需 `training:template:manage`，发布另需 `training:template:publish`。草稿可为空，最多 10 个阶段和总计 100 项任务。存在的阶段至少含一项任务，阶段与任务序号从 1 连续排列。同一任务 ID 可保留原有下架引用供修订，无论该任务是否移动阶段。新增任务或更换课程版本时须重新校验，发布前复验全部课程引用。
| POST `/employees/selection-preview` | `planId,revision,selection` → `previewId,count,expiresAt,sample`，样本只包含授权可见字段 |

`selection` 使用 `{mode:"EXPLICIT",ids:[员工ID]}` 或 `{mode:"ALL_MATCHING",filter:{deptId,positionId,status,keyword},excludedIds:[]}`。筛选字段可省略，部门筛选匹配本部门及全部下级，并与员工授权范围取交集，`status` 仅接受 `ACTIVE`，参与员工还须绑定启用账号。全选保存时记录该筛选的授权部门上限，接管或仅修改排除项不扩大范围。预览最多接受 1000 人。提交时重算摘要并校验当前授权、资源版本、预览归属和过期时间，名单变化返回 `SELECTION_CHANGED`。工作台展示最终冻结人数。

### 3.2 计划查询与命令

| 方法与路径 | 请求 | 结果和限制 |
| --- | --- | --- |
| GET / POST `/training-plans` | 列表按模式、状态与负责范围筛选；创建传 `name,mode` | 列表受范围约束；创建返回 `PlanDetail` |
| GET `/training-plans/employee-options` | `planId,deptId,positionId,status,keyword,page,pageSize` 均可选，按部门或岗位筛选，员工名与工号搜索 | 返回当前计划创建权限范围内的在职员工，且须绑定启用账号。传入本人草稿的 `planId` 且沿用已保存的全选筛选时，分页与预览使用同一部门授权上限。默认每页 20 人 |
| GET `/training-plans/:id/definition-options` | 版本标题搜索与分页 | 按本人草稿模式返回可引用的课程或模板版本，每项含版本 ID、标题与版本号 |
| GET `/training-plans/quick-course-options` | 可选 `keyword,page,pageSize` | 无需已有草稿，仅返回可引用的已发布课程版本，每项含版本 ID、标题与版本号。需要计划创建、快速下发和资源读取权限 |
| GET `/training-plans/:id/assignee-options` | `kind=APPROVER\|MENTOR`，可按姓名或登录标识搜索、分页 | 返回本人阶段培养草稿可选的有效登录身份。有已保存名单时按全部目标部门筛选，无名单时按计划创建者当前范围提供候选 |
| GET `/training-plans/employee-filters` | 无查询参数 | 返回当前计划管理权限内的部门树节点和可选员工的岗位 |
| PUT `/training-plans/:id/draft` | `revision,name,startAt,dueAt,selection`，再按落库 mode 使用 `QuickPlanDraft` 或 `PhasedPlanDraft` | 仅 DRAFT 可完整替换。未填写的字段用 `null`，空课程列表用 `[]`。冻结后禁止编辑 |
| GET `/training-plans/:id` · GET `/training-plans/:id/members` | 查询计划、审批时间线、成员和进度 | 返回 `ownerId,status,revision,allowedCommands`，成员分页和摘要均受当前授权约束 |
| POST `/training-plans/:id/submit` | `revision,previewId` | PHASED DRAFT → PENDING，事务校验资源、冻结配置和人员、写入提交事实 |
| GET `/plan-approvals` | `group=PENDING\|HISTORY`，可选 `planId,keyword,page,pageSize` | 审核人的可操作待审及授权审批历史。回到草稿的计划只按可见审批快照名称搜索 |
| POST `/training-plans/:id/approve` · `/training-plans/:id/reject` · `/training-plans/:id/withdraw` | `revision`，拒绝和撤回另需 `reason` | 通过为 APPROVED，否则按允许状态回 DRAFT。拒绝原提交人和当前负责人的自审 |
| POST `/training-plans/:id/publish` | `revision`、幂等标识 | 仅 PHASED APPROVED。校验当前范围、员工及导师可用性，保留受普通下架影响之前已冻结的版本 |
| POST `/training-plans/:id/direct-publish` | `revision,previewId`、幂等标识 | 仅 QUICK DRAFT，独立直接发布权限，1–10 个有效版本，原子写入私有定义、名单和作业 |
| POST `/training-plans/:id/close` | `revision` | ACTIVE 且全员完成或审核窗口已结束，原子归档未达标者后关闭 |

新发布返回 HTTP 202 和 `data: {id,status:"PUBLISHING",revision,jobId,jobStatus}`。重放重新校验负责人、计划管理范围及对应下发范围。同一发布请求更换幂等键后仍返回 HTTP 200、原 jobId 及当前状态。员工只可访问 ACTIVE/CLOSED 的本人计划，ACTIVE 在开放前只展示安排。

#### 草稿保存与冻结

- `POST /training-plans` 只接收必填 `name,mode`，返回 `PlanDetail`。服务端生成 `id,createdBy,ownerId,status=DRAFT,revision=1`。日期、选择、模板、审核人、导师均可为空，QUICK 的 `courseVersionIds` 初始为空数组。创建阶段无需人员、日期和资源齐备。
- `PUT /training-plans/:id/draft` 是完整替换。两种 mode 都必传 `revision,name,startAt,dueAt,selection`，后三项允许显式 `null`。QUICK 额外必传 `courseVersionIds`，可暂存 0–10 项。PHASED 额外必传 `templateVersionId,approverId,mentorId,reviewGraceDays`，均可显式 `null`。拒绝提交 `mode` 或另一模式专用字段。两个日期都具备时必须 `startAt < dueAt`。覆盖或清空配置均递增 revision 并使旧预览失效。草稿保存可保留下架引用供用户修正。
- 预览请求带当前 revision，`selection` 必须与该版已保存的选择表达式等价。PHASED 提交与 QUICK 直接发布都要求配置齐备，重算当前授权名单，并校验资源有效性、时间和所需审核人/导师。纯阅读宽限为 0；实践默认 3 天，可在草稿指定天数，冻结事务计算并固定 `reviewUntil`。PHASED 发布沿用已冻结字段。
- 已实现的草稿列表、详情、写入和选项查询按 `training:plan:create` 的数据范围执行。草稿只有负责人可访问，已选名单越出当前范围时不再显示。显式选人的员工 ID 用排序后的规范表示参与预览摘要，预览有效期为 10 分钟，返回最多 20 条样本。
- 阶段培养提交时，将当前授权名单、部门和岗位写入成员快照，并记录审批轮次。审批人必须有 `training:plan:approve`，导师必须有 `practice:review`，对应权限须覆盖所有目标员工。审批命令在事务内按数据库 UTC 时间校验，达到计划 `dueAt` 后拒绝通过和驳回。负责人仍可撤回修订。驳回或撤回后，重新提交须生成新的预览并复验课程版本。

- `PlanDetail.expectedTaskCount` 为可见冻结成员数乘以冻结模板的任务数。快速培训使用下发时创建的私有模板。草稿、未绑定冻结模板或当前账号不可读冻结名单时返回 `null`。下发中的实际生成数及课程下架均不改变预计量。

#### 发布截止时间处理

| 场景 | API 与页面行为 |
| --- | --- |
| 未受理，当前时间达到 `dueAt` | 发布或直接发布返回 409 `PUBLISH_DEADLINE_EXCEEDED`，留在原 APPROVED/DRAFT，响应含 `dueAt`。页面提示撤回修改或修正草稿 |
| 已受理，排队、执行批次或完成校验时到期 | 作业终态 `FAILED`，计划 `PUBLISH_FAILED`，`failureReason=PUBLISH_DEADLINE_EXCEEDED`，`retryable=false`。保留进度和失败证据，仅显示符合权限的取消入口，员工不可见 |
| 截止前已激活 | 仍为 `ACTIVE`，到期关闭员工执行窗口；已提交实践按审核宽限规则处理 |
| 到期后重放或重试 | 对已受理且可见的同一发布请求返回原作业及当前状态。独立的重试请求返回 409，含 `dueAt,jobId`，不得创建新 attempt |

服务端锁内按 UTC 时间判定，`now == dueAt` 即到期。最终激活使用同事务最后一次带时间条件的计划更新，以落库 `activatedAt` 作为激活时间。作业超时收敛及域状态变化见 [数据库设计](ELTD-DATABASE.md#publish-deadline-and-recovery)。

### 3.3 员工学习、导师审核与基础作业

| 方法与路径 | 请求与响应要点 |
| --- | --- |
| GET `/me/training-plans` · GET `/me/training-plans/:id` | 从登录用户推导员工。列表同时返回 `nextTask` 和服务端时间边界。详情返回阶段及任务进度 |
| GET `/me/learning-tasks/:id` | 任务和授权内容，含 `status,displayStatus,revision,allowedCommands,serverNow,nextBoundaryAt`。`lockedReason` 也用于说明关闭归档时最新实践提交仍未审核的未结业原因 |
| POST `/me/learning-tasks/:id/start` · `/me/learning-tasks/:id/complete` | 携带 revision；完成 READ 携带幂等标识。仅在员工窗口，返回任务和实例进度 |
| POST `/me/learning-tasks/:id/submissions` | `revision,content,attachmentId?` + 幂等标识，创建实践提交；REWORK 可在截止前重提 |
| GET `/me/learning-tasks/:id/submissions` | 本人任务的提交及审核历史，按提交轮次倒序分页 |
| GET `/reviews` · GET `/submissions/:id` | 当前导师读取授权范围内的待审、到期、通过、退回和历史。导师替换后，原审核人仅可只读自己已处理的提交、结论及关联附件，仍需通过当前部门授权 |
| GET `/reviews/plan-options` | 分页返回 `{items:[{id,name}],total,page,pageSize}`，可用 `keyword` 按计划名称搜索，最长 120 个字符。返回当前部门范围内存在本人负责或本人已审核提交的已生效或已关闭计划 |
| POST `/submissions/:id/review` | `revision` 指任务 revision，`decision` 为 `APPROVE` 或 `RETURN`。通过时 `reason` 可省略或为 `null`，退回时必填非空原因。仅最新合法提交可审 |
| GET `/jobs/:id` · POST `/jobs/:id/retry` | 作业详情返回 `attempt,failureReason,retryable,allowedCommands` 及持久进度。普通重试接收 `expectedAttempt` 和 `Idempotency-Key`，只受理可恢复的终态 FAILED。首次返回 202，重放返回 200，回执均只含 `id,attempt,status`。重试按作业所属业务鉴权，详情按作业读取权限独立鉴权 |
| GET `/jobs` · GET `/jobs/:id/items` | 列表支持状态、计划和分页，当前类型为 `PLAN_PUBLISH`。详情和列表含 `planName`。检查点按执行结果分页，返回成员记录标识、结果、错误码和更新时间。三个读接口均按当前负责人及冻结成员所属部门复验 |
| POST `/jobs/batch-retry` | `Idempotency-Key` 与 1–20 个不同的 `{jobId,expectedAttempt}`。返回 HTTP 200 和同顺序的逐项 `ACCEPTED`、`REPLAYED` 或 `REJECTED`。成功项含当前 `attempt,status`，拒绝项含 `reason,message`。每项独立事务；同一键按作业和尝试轮次核对 |

员工学习权限由启用的员工账号绑定和已激活的本人计划共同确定。审核操作要求 `practice:review`、当前导师身份及员工当前部门范围。关闭计划须为负责人并具备 `training:plan:close`，且覆盖全部冻结成员的当前部门。实践附件经 `POST /files` 上传并指定 `PRACTICE_ATTACHMENT`。未绑定至提交的实践附件在 24 小时后失效，绑定后的读取复验员工归属、当前导师授权或原审核人的单次审核记录和部门范围。

员工首页的 `nextTask` 按本人所有已激活计划的培训截止时间选出，同一计划内按阶段及任务顺序排列。结果不受计划列表翻页或状态筛选影响。候选任务须在学习窗口内且可执行，排除内容已阻断的阅读任务。没有候选任务时返回 `null`。任务距培训截止不超过 24 小时时，`dueSoon` 为 `true`。列表同时返回 `serverNow,nextBoundaryAt`，用于在计划开放、截止或进入提醒时段时刷新。

## 4. M3 专项完善

M3-A 复用 M2 的保存、预览、发布契约。手动与自动保存共用草稿 PUT，客户端仅允许一个保存请求在途。保存响应返回服务器 revision，冲突后暂停、保留本地内容。发布时携带最新已保存的 revision。

| M3-B 端点 | 请求与业务约束 |
| --- | --- |
| GET `/training-plans/transfer-candidates` · GET `/training-plans/:id/owner-options` | 独立接管权限下按名称分页查找符合接管条件的计划及目标账号。空草稿要求全组织接管权限 |
| POST `/training-plans/:id/transfer-owner` | `revision,newOwnerId,reason`。原负责人须失权。目标账号须启用，并具备计划管理权限和当前状态所需操作权限。ACTIVE 需要关闭归档权限，其余可接管状态需要对应模式的下发权限。两项权限各自覆盖全部目标。待审或已批准计划排除本轮审核人及有效批准人。更新 owner、revision、审计并返回当前操作者的 `allowedCommands` |
| POST `/training-plans/:id/cancel` | `revision,reason`，原因去除首尾空白后为 1–500 字符。仅限拥有 `training:plan:cancel` 且具备对应人员范围的计划负责人。DRAFT/PENDING/APPROVED 必须尚未产生下发作业，PUBLISH_FAILED 必须关联终态 FAILED 作业。成功返回 CANCELLED 的 PlanDetail，含 `cancellationReason`；记审计并保留历史、冻结名单和作业。撤回后取消草稿时，历史名单按原冻结成员的当前部门单独授权。状态或版本冲突返回 409，取消后禁止发起新下发或重试 |
| GET `/training-plans/mentor-assignments` | 按 `page,pageSize,planId,keyword` 读取授权范围内可替换导师的成员。仅返回有实践且未结业的进行中成员，按审核截止排序 |
| GET `/training-plans/:id/members/:memberId/mentor-options` | 按 `page,pageSize,keyword` 返回候选导师的 `id,displayName`。候选须为有效账号，具备覆盖成员当前部门的实践审核权限，并且与当前导师及员工不同 |
| POST `/training-plans/:id/members/:memberId/reassign-mentor` | `revision,mentorUserId,reason`。要求独立的 `training:plan:reassign-mentor` 权限覆盖该成员，计划 ACTIVE、成员未结业且有实践，严格早于审核截止。返回 `id,memberId,mentorUserId,revision`，历史审核人及提交证据保留 |
| GET `/me/training-profile` · GET `/employees/:id/training-profile` | 分页返回 ACTIVE/CLOSED 的两种培训经历、进度、结果记录时间及任务证据 ID。员工使用本人有效绑定，管理端同时需要 `employee:read` 和 `training:profile:read` 覆盖员工当前部门。已完成培训标签仅由结业记录的岗位快照与已完成课程版本派生 |
| GET 档案路径下的 `/plans/:planId/tasks` · `/plans/:planId/tasks/:taskId/submissions` | 按相同权限分页读取计划任务、实践各次提交和审核事实。服务端校验员工、计划、任务归属。已绑定附件沿用文件下载入口，下载时重新校验当前人员范围 |
| GET `/workbench/todos` | 支持 `planId,deptId`，按同一个服务端 `asOf` 返回待审批、待审核、审核已截止和待关闭计数。审批和审核按当前操作权限、归属及部门计算；已截止明细面向当前导师或有范围权限的计划负责人，重合时只计一次。待关闭计划必须由有计划管理和关闭权限的负责人负责，且全员结业或审核窗口已结束 |
| GET `/workbench/expired-reviews` · GET `/workbench/closures` | 支持 `planId,deptId,page,pageSize`，分别返回同口径的已截止实践和待关闭计划明细及 `asOf`。部门筛选使用员工当前部门，计划级动作仍需覆盖全部成员。已截止明细按已授权的资源关系提供计划或实践详情入口 |
| GET `/analytics/training` | `analytics:read` 按员工当前部门授权，`planId,deptId` 分别筛选计划与冻结部门。一次 `asOf` 返回总览和部门汇总，分母为 ACTIVE/CLOSED 计划授权冻结成员的人次。按冻结部门 ID 合并，部门名称取筛选范围内最近激活的快照。没有参与人次时结业率为 `null` |
| GET `/analytics/training/members` · GET `/analytics/training/plan-options` | 成员明细接受 `planId,deptId,metric,page,pageSize`，使用汇总的相同范围和状态定义，返回该次查询的 `asOf`。逾期区分审核窗口开放与待归档，关闭后才计入已归档未结业。计划选项按同一权限分页搜索，只返回有范围内成员的 ACTIVE/CLOSED 计划 |
| GET `/jobs` · GET `/jobs/:id/items` | 按类型、状态和当前归属分页，逐项进度及脱敏错误 |
| GET `/jobs/employee-import/template` | 返回 XLSX 模板，包含填报页、授权范围内启用的部门 ID 和启用的岗位 ID |
| POST `/jobs/employee-import` | 先向 `POST /files` 上传 `EMPLOYEE_IMPORT`，再发送 `{fileId}` 与 `Idempotency-Key`。新作业 202，重复提交同一文件 200，同键改用其他文件 409 |
| GET `/jobs/employee-import` · GET `/jobs/employee-import/:id` | 列表接受 `page,pageSize`，返回创建人、文件名、状态和处理行数。详情返回可访问的 `errorFileId`，使用通用文件下载接口取 XLSX 失败明细 |
| POST `/jobs/employee-import/:id/retry` | 原申请人按 `expectedAttempt` 重试可恢复的派发或处理失败，202 返回原作业 ID 和新轮次。永久错误修正后重新上传，部分成功作业保留已新增员工 |
| POST `/jobs/result-export` | 请求体 `{ filter: { planId?, deptId?, metric? } }`，`metric` 默认 ALL，完整枚举见 OpenAPI。必传 `Idempotency-Key`，202 返回 `jobId,status,attempt`，同一申请人同键同筛选返回原作业 200，同键异筛选返回 409 |
| GET `/jobs/result-export` · GET `/jobs/result-export/:id` | 列表按 `page,pageSize` 分页，展示状态、轮次、生成行数、失败原因和时间。详情仅在文件有效且当前范围覆盖全部导出成员时返回 `resultFileId,fileName` |
| POST `/jobs/result-export/:id/retry` | 原申请人传入 `expectedAttempt`，仅可重试调度耗尽或生成中断的终态失败作业。轮次冲突返回 409，202 使用原作业 ID 并递增轮次 |

计划发布作业按当前计划归属和作业权限访问。接管后，有资格的新负责人可查看和重试原作业。失联的发布作业通过 [受控运维 CLI](ELTD-DATABASE.md#publish-deadline-and-recovery) 处理，页面重试只处理终态失败。

员工导入要求 `employee:manage` 与 `employee:import` 的部门范围交集。使用模板填报工号、姓名、部门 ID 和岗位 ID，最多 5 MiB、5000 行，工号按文本填写。源文件仅可由本人提交，Worker 按申请时记录的部门上限与当前授权复验。作业查询和报告下载还要求 `job:read` 覆盖申请记录的范围。失败明细标明行号和原因，下载有效期为 30 天。

结果导出要求同时具备 `analytics:read` 和 `analytics:export`。Worker 按执行时的单一数据库快照读取与统计成员明细相同的范围和指标，并按当前范围复验。查询和下载还需 `job:read`，只读本人作业。具备 `analytics:export:manage` 的系统管理员可受控查看他人作业，下载仍逐次确认文件的全部成员均在当前授权范围内。导出为带 BOM 的 UTF-8 CSV，最多 50,000 条成员记录，下载有效期 30 天。

审核到期后，历史 API 仍返回原 SUBMITTED 及证据，活动计划的展示状态为 `REVIEW_EXPIRED_PENDING_ARCHIVE`，可操作待审查询排除它。审核命令返回 409 `REVIEW_WINDOW_CLOSED`。待关闭仍计入 ACTIVE 统计，只有关闭后才读取未结业结果。

## 5. 契约验收

| 契约场景 | 预期 |
| --- | --- |
| 新冻结、普通下架与旧计划使用 | 下架先完成则冻结返回 409；冻结先完成则后续 PHASED 审核和发布继续 |
| 部门越权、负责人接管、旧导师在途审核 | 路由、详情、写命令、作业与导出均按当前授权复验。接管或替换只改变允许的责任关系 |
| 发布、重试、Worker 中断 | 202 后只指向一个持久作业，旧 attempt 无写入权限，激活前员工不可见 |
| 时间边界 | `now == dueAt` 禁止员工执行；`now == reviewUntil` 禁止审核。到期待归档、导师待办和统计口径一致 |
| 异常输入与冲突 | DTO 字段校验、版本冲突、同键异内容、预览过期和取消后重试均返回可测试的稳定原因 |
| M4 公开演示 | 公开只读用户拒绝写入，受控四角色使用相同 v1 契约完成真实写入，验证数据隔离及恢复 |

健康检查使用独立的 `/health/live` 和 `/health/ready` 运维路由。前端生成类型同步与线上契约冒烟分别在 CI 和受控环境验收。

