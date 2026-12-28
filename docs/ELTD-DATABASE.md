# ELTD 数据库设计

依据 [PRD v0.3](ELTD-PRDv0.3.md) 和 [TDD v0.3 §5、§8](ELTD-TDDv0.3.md)。本文将逻辑模型细化为字段、约束、事务和迁移顺序。关联文档：[分阶段开发](ELTD-DEV-PLAN.md) · [API 设计](ELTD-API.md)。

## 1. 数据库与类型约定

本地开发库为 `eltd_platform_db`，使用 MySQL 8.0、字符集 `utf8mb4` 和排序规则 `utf8mb4_0900_ai_ci`。测试按次创建 `eltd_platform_db_test_<随机标识>`，正常结束后由测试清理。演示和生产使用独立的 MySQL 配置和授权。

```sql
CREATE DATABASE IF NOT EXISTS eltd_platform_db
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
```

- 使用 InnoDB。设计选择 UUID，主键及对应外键统一为 `CHAR(36) CHARACTER SET ascii COLLATE ascii_bin`。应用生成 UUID，API 以字符串传输。
- 时间使用 UTC `DATETIME(3)`，API 使用 ISO 8601。连接与 DTO 映射显式统一 UTC。业务变更在拿到锁后由服务端 Clock 判断。
- 版本和计数使用 `INT UNSIGNED`，版本从 1 起。状态使用 `VARCHAR(32)` 与明确的枚举约束。名称初始上限 120 字符，短编码 64 字符，原因 500 字符，Markdown 使用 `MEDIUMTEXT`，结构化草稿和审计摘要使用 `JSON`。
- 下表省略常规创建/更新时间。用 `?` 标记可空字段，`UQ` 表示唯一键，`IDX` 表示普通索引。历史关联默认使用 `ON DELETE RESTRICT`；草稿删除由服务按依赖顺序执行。需保留历史的对象使用停用或下架。
- 当前后端使用 ELTD DataSource，关闭 `synchronize` 和 `migrationsRun`。由部署流程显式执行迁移，完成记录存放在 `eltd_migrations`，`/health/ready` 检查当前镜像要求的迁移是否齐全。

## 2. M1 组织、授权与资源

权限 V2 使用现有授权表保存系统角色、独立作业读取及员工导入能力。升级按已知预置权限差集更新关联，并记录审计和授权版本，同时保留账号、角色 ID、既有授权范围与自定义角色。授权口径见 [角色权限分配与鉴权实施规范](ELTD角色权限分配与鉴权实施规范.md)。

| 表 | 字段与关联 | 约束与查询 |
| --- | --- | --- |
| `departments` | `id,parent_id?,name,status`，父节点自关联 | IDX `(parent_id,status,id)`，移动写操作串行校验防环 |
| `positions` | `id,code,name,status` | UQ `code` |
| `users` | `id,username,password_hash,display_name,status,authz_revision` | UQ `username`。管理员以此登录，员工用 `employees.employee_no`。自动开户以默认凭据标识关联工号，员工改密后保存普通 bcrypt 摘要 |
| `roles` / `permissions` | `id,code,name`，角色带 `status,authz_revision` | 各表 UQ `code` |
| `user_roles` / `role_permissions` | 分别为账号与角色、角色与权限的关联 | UQ `(user_id,role_id)`、`(role_id,permission_id)`，配反向索引 |
| `role_scopes` | `id,user_role_id,scope_type,department_id?` | 范围归属单次角色授予。以类型和部门组合生成非空 `scope_key`，UQ `(user_role_id,scope_key)`，避免 MySQL 唯一键允许多个 NULL |
| `refresh_tokens` | `id,user_id,family_id,token_hash,status,issued_at,expires_at,revoked_at?,replaced_by_id?` | UQ `token_hash`，IDX `(family_id,status)`、`(user_id,status)`，轮换和撤销同事务 |
| `employees` | `id,employee_no,display_name,user_id?,dept_id,position_id,status,created_at` | UQ `employee_no`、`user_id`，IDX `(dept_id,status,id)`、`(position_id,status,id)`，创建时间用于员工列表排序 |
| `organization_write_lock` | 单行 `id=1` | 组织、员工、账号和授权写入在同一事务中锁定该行，部门移动校验提交后的祖先链和 32 层上限 |
| `course_categories` | `id,name,status` | UQ `name`，IDX `(status,name,id)`，状态限制为 `ACTIVE/INACTIVE`，停用保留 ID |
| `courses` | `id,category_id,title,status,created_by` | IDX `(category_id,status,id)` |
| `course_versions` | `id,course_id,version_no,revision,title,summary,content,estimated_minutes,status,published_at?,unpublished_at?,content_blocked_at?` | UQ `(course_id,version_no)`。事务锁课程后分配版本号，草稿保存用 `id,status,revision` 作更新条件。已发布正文不可变。普通下架改变新引用资格，独立的受控阻断字段影响历史内容访问，操作留痕 |
| `files` | `id,owner_id,object_key,original_name,mime,size_bytes,purpose,status,expires_at?` | UQ `object_key`，IDX `(status,expires_at,id)`，对象键不作为下载凭证 |
| `course_version_files` | `course_version_id,file_id` | 联合主键，发布后冻结引用 |
| `audit_logs` | `id,actor_id?,action,resource_type,resource_id,request_id,safe_detail,created_at` | IDX `(resource_type,resource_id,created_at,id)`、`(actor_id,created_at,id)`，系统作业可无用户 actor。课程版本发布和下架随状态更新写入同一事务，记录旧状态、新状态、修订及下架原因 |

范围类型首版采用 `ALL`、`DEPARTMENT`、`DEPARTMENT_TREE`。全组织范围的部门为空，部门范围必须关联部门。对具体操作仅合并授予该权限的角色范围。员工自有资料、导师分派和计划负责人身份由资源关系额外约束。授权变更按 TDD 更新授权版本并使旧结果失效。对敏感命令使用当前有效授权。

系统 HR 的 `org:read` 和 `employee:read` 由鉴权规则解析为全组织查询范围。计划、档案与统计仍按各自的权限范围计算，转授权要求显式的 `ALL`。系统角色与权限由数据库迁移预置，管理员初始化仅创建账号及其角色授权。

## 3. M2 培训、学习与持久作业

| 表 | 字段与关联 | 约束与索引 |
| --- | --- | --- |
| `templates` | `id,name,position_id?,status,visibility,owner_plan_id?` | UQ `owner_plan_id`，`REUSABLE` 无私有归属，`PLAN_PRIVATE` 绑定唯一计划 |
| `template_versions` | `id,template_id,version_no,revision,status,name_snapshot,position_snapshot?,description,published_at?` | UQ `(template_id,version_no)` |
| `template_stages` / `template_tasks` | 阶段含 `id,template_version_id,sort_order,title,suggested_days?`。任务含 `id,stage_id,sort_order,type,title,course_version_id?,instructions?,acceptance_criteria?` | 各自父键与序号组成 UQ。READ 引用课程版本，PRACTICE 要求说明和验收条件。移动阶段和任务保留 ID，复制版本产生新 ID |
| `training_plans` | `id,name,mode,template_version_id?,draft_config,created_by,owner_id,approver_id?,mentor_id?,start_at?,due_at?,review_until?,status,revision,submitted_revision?,activated_at?,closed_at?` | IDX `(owner_id,id)`、`(approver_id,status,id)`、`(status,due_at,id)`、`(status,review_until,id)`。冻结后的时间必填且 `start_at < due_at <= review_until`，接管保留创建人和本轮提交版本 |
| `employee_selection_previews` | `id,actor_id,plan_id,plan_revision,selection_hash,member_hash,member_count,expires_at,created_at` | IDX `(expires_at,id)`。绑定用户、计划、草稿版本和选择表达式，冻结时复算授权名单摘要 |
| `plan_members` | `id,plan_id,employee_id,dept_snapshot_id,dept_snapshot_name,position_snapshot?,position_snapshot_name?,mentor_user_id?` | UQ `(plan_id,employee_id)`，IDX `(plan_id,dept_snapshot_id,id)`、`(employee_id,plan_id)`、`(mentor_user_id,plan_id,id)`。新计划冻结岗位名称，旧记录从原岗位读取不可编辑的岗位编码 |
| `plan_approvals` | `id,plan_id,submission_revision,actor_id,action,reason?,created_at` | IDX `(plan_id,submission_revision,created_at,id)`。每轮仅一个 SUBMIT 及一个审批结论，由计划锁和条件转换保护 |
| `learning_instances` | `id,plan_member_id,status,completed_count,total_count,completed_at?` | UQ `plan_member_id`，完成数不得超总数 |
| `learning_tasks` | `id,instance_id,template_task_id,stage_order,task_order,status,revision,completed_at?` | UQ `(instance_id,template_task_id)`，IDX `(instance_id,stage_order,status,id)` |
| `practice_submissions` | `id,task_id,attempt_no,content,attachment_id?,submitted_at` | UQ `(task_id,attempt_no)`，重提保留历史 |
| `practice_reviews` | `id,submission_id,reviewer_id,decision,reason?,reviewed_at` | UQ `submission_id`，退回原因必填 |
| `training_results` | `id,instance_id,outcome,recorded_at,evidence_summary` | UQ `instance_id`，结果为 `GRADUATED` 或 `NOT_GRADUATED`，与任务及审核证据关联，写入后只读 |
| `async_jobs` | `id,type,business_key,requester_id,plan_id?,input_json,input_file_id?,result_file_id?,error_file_id?,status,attempt,expected_count?,success_count,failed_count,next_dispatch_at?,started_at?,finished_at?,last_error_code?` | UQ `(type,business_key)`，IDX `(status,next_dispatch_at,id)`、`(requester_id,created_at,id)`；发布业务键为 `publish:<planId>` |
| `job_items` | `id,job_id,item_key,status,error_code?,updated_at` | UQ `(job_id,item_key)`，IDX `(job_id,status,id)`。下发按成员，导入按源文件行号 |
| `idempotency_records` | `id,actor_id,command,resource_key,idempotency_key,payload_hash,response_ref,created_at` | UQ `(actor_id,command,resource_key,idempotency_key)`。无现存资源的创建命令使用固定非空资源键，避免 NULL 绕过唯一性 |

私有模板和计划的外键形成环，先创建两表，再添加 `templates.owner_plan_id` 外键。QUICK 从可空模板引用的草稿开始，冻结时建立私有定义并回填引用。已冻结部门、岗位快照用于历史统计；访问控制按员工当前组织归属判断。PHASED 把本轮提交版本单独存储，避免负责人接管递增计划 revision 后丢失本轮审批依据。

### 3.1 写入边界和统计口径

| 状态字段 | 持久化值 |
| --- | --- |
| `training_plans.status` | `DRAFT`、`PENDING`、`APPROVED`、`PUBLISHING`、`PUBLISH_FAILED`、`ACTIVE`、`CLOSED`、`CANCELLED` |
| `learning_tasks.status` | `LOCKED`、`READY`、`IN_PROGRESS`、`SUBMITTED`、`REWORK`、`DONE` |
| `async_jobs.status` | `QUEUED`、`RETRY_PENDING`、`RUNNING`、`SUCCEEDED`、`PARTIAL_SUCCESS`、`FAILED`，仅员工导入支持 `PARTIAL_SUCCESS` |

这些枚举限定值域，合法转换由命令 Service 和行版本共同守护。

| 场景 | 同一事务内的要点 |
| --- | --- |
| 发布模板、冻结名单及下架 | 先锁计划或模板，再按 ID 排序锁课程版本。新冻结验证资料可引用，已冻结计划普通下架后可继续。撤回后重新冻结须重验 |
| 审批与负责人接管 | 锁计划并核对 revision，读取固定提交轮次。审批排除原提交者及当前负责人；接管仅变更负责人、revision 和审计，旧执行身份不能绕过当前授权 |
| 请求发布 | 锁计划，写 PUBLISHING、持久作业、审计。QUICK 同事务写私有版本和名单。提交后由调度器入队 |
| 处理批次及最终激活 | 锁计划再锁作业，按 attempt 拦截旧任务。实例、任务、检查点和计数同批提交。最终核对每个成员任务集合与模板一致且未截止，同时写作业 SUCCEEDED 和计划 ACTIVE |
| 完成、审核、替换导师、关闭 | 计划 → 实例/成员 → 任务 → 提交，锁内读取 UTC 时钟与现行归属。完成最后任务与结业同事务。关闭使用排他计划锁并补写未结业；M2 可用排他锁，M3-B 用 P07 对照再选取锁粒度 |
| 重试与导入修正 | 临时错误重试原作业，复用已完成项并递增 attempt。文档建议修正业务错误行后提交新文件，原始作业结果保留；重复工号仍受唯一键保护 |

审核可操作需 `ACTIVE`、最新合法 `SUBMITTED`、当前导师有权、`submitted_at < due_at` 且现在位于 `[start_at, review_until)`。到期后的 `REVIEW_EXPIRED_PENDING_ARCHIVE` 是派生展示值。原任务状态和证据保留，HR 关闭计划才补写未结业。待办、明细、看板与导出共用授权查询及单次查询的 `asOf`。按冻结成员计算完成率，待归档仍包含在 ACTIVE 分母中，CLOSED 才统计未结业。


## 4. 值域、草稿约束和 API 映射

| 表或列 | 数据库约束及事务校验 |
| --- | --- |
| 基础资料与账号 `status` | `ACTIVE`、`INACTIVE`。账号停用和会话撤销须在后续受保护请求生效 |
| `refresh_tokens.status` | `ACTIVE`、`ROTATED`、`REVOKED`。过期由 `expires_at` 派生；`expires_at > issued_at`；已轮换记录关联下一凭证 |
| `role_scopes` | `ALL`、`DEPARTMENT`、`DEPARTMENT_TREE`。ALL 要求部门为空，其余要求有部门；组合唯一键使用非空生成键 |
| `courses/course_versions` | 课程元数据为 `ACTIVE/INACTIVE`。版本为 `DRAFT/PUBLISHED/UNPUBLISHED`，发布/下架时间与状态匹配。草稿不能有发布时间，下架必须有下架及发布时间。历史正文和附件引用在首次发布后冻结 |
| `templates/template_versions` | 模板元数据为 `ACTIVE/INACTIVE`，`REUSABLE` 要求 `owner_plan_id IS NULL`，`PLAN_PRIVATE` 要求非空且唯一。版本为 `DRAFT/PUBLISHED`，公开模板组筛选 REUSABLE，私有模板随计划授权读取 |
| `template_stages/template_tasks` | 序号为正整数，同父级内唯一；READ 要求 `course_version_id` 且实践专有字段为空；PRACTICE 要求 `instructions`、`acceptance_criteria` 非空且无课程版本引用。完整阶段、任务数量与连续排序在模板发布事务校验 |
| `plan_approvals.action` | `SUBMIT/APPROVE/REJECT/WITHDRAW`，拒绝与撤回需要理由。以本轮提交 revision 归并，使用计划行锁保证每轮单个审批结论，允许已批准后撤回 |
| `learning_instances.status` | `IN_PROGRESS/COMPLETED`，计数满足 `0 <= completed_count <= total_count`、`total_count >= 1`。COMPLETED 要求全数完成与 `completed_at`；未结业由独立结果行描述 |
| `learning_tasks.status` | `LOCKED/READY/IN_PROGRESS/SUBMITTED/REWORK/DONE`，DONE 与 `completed_at` 同时有效。任务类型取不可变模板，转换校验由 Service 完成 |
| `practice_submissions/practice_reviews` | `attempt_no >= 1`；审核 `APPROVE/RETURN`，RETURN 必填理由，每提交最多一个结论；仅最新、授权、窗口内的合法提交可处理 |
| `training_results.outcome` | `GRADUATED/NOT_GRADUATED`，每实例最多一个结果。结业与最后任务同事务，未结业由关闭事务补齐 |
| `files` | 状态 `AVAILABLE/BLOCKED/EXPIRED`，用途 `COURSE_RESOURCE/PRACTICE_ATTACHMENT/EMPLOYEE_IMPORT/RESULT_EXPORT/ERROR_REPORT`，`size_bytes > 0`；文件用途与对象归属在引用和下载时复核 |
| `async_jobs` | 类型 `PLAN_PUBLISH/EMPLOYEE_IMPORT/RESULT_EXPORT`；发布与非空 plan_id 对应。PARTIAL_SUCCESS 仅员工导入；终态必须设置 finished_at，FAILED 必有 last_error_code，attempt ≥ 1。若已知 expected_count，则成功与失败之和不超过该值；调度只扫描活动且可派发状态 |
| `result_export_employees` | 主键 `(job_id,employee_id)`，分别外键关联 `async_jobs` 与 `employees`。每次导出对员工去重记录用于下载时重新核对当前员工部门。它与文件登记和作业成功状态在同一事务提交 |
| `job_items` 员工导入检查点 | `item_key` 保存原始 Excel 行号，`(job_id,item_key)` 唯一。新增员工和成功检查点同一事务提交，行校验失败记录稳定错误码。源文件 ID 同时用于 `async_jobs.input_file_id` 和业务幂等键，失败明细通过 `error_file_id` 关联 |
| `job_items.status` | `SUCCEEDED/FAILED`，失败有 error_code，成功项不可重写为失败。发布批次逐成员检查点，完成度从持久事实计算 |
| `idempotency_records` | `idempotency_key` 用区分大小写的 ASCII 规则，长度 1–128；`payload_hash` 用 SHA-256 摘要存储。作用域唯一键全部非空，能识别同键异内容 |

### 草稿与冻结映射

| API 字段 | 存储与可空语义 |
| --- | --- |
| `PlanCreate.name/mode` | `training_plans.name/mode`，POST 必填；服务端设 `created_by/owner_id,status=DRAFT,revision=1`，其余配置按空草稿初始化 |
| `startAt/dueAt` | `start_at/due_at` 可空。两个值均存在时检查 `start_at < due_at`；PENDING、APPROVED、PUBLISHING、PUBLISH_FAILED、ACTIVE、CLOSED 三个时间字段都必填。CANCELLED 可来自未填完的 DRAFT，也可能保留已冻结三日期 |
| `cancelled_from_status/cancellation_reason` | 同一事务记录取消前状态与非空原因。取消草稿仍按草稿选择校验人员范围，下发失败取消保留冻结人员及原作业。原记录可为空，不回填未知原因 |
| `plan_members.mentor_user_id` | 进行中计划的导师替换按计划、学习实例、成员顺序锁定。更新当前导师及计划修订，在同一事务记录前后导师与原因，保留历史 `practice_reviews.reviewer_id` |
| `selection` | `draft_config.selection` 保存显式 ID 或筛选与排除项。`null` 表示尚未选择。筛选全选额外保存 `draft_config.selectionDeptIds` 作为授权部门上限，`null` 代表全组织。相同筛选继续使用原上限。预览与冻结绑定草稿 revision，实际冻结人员记录于 `plan_members` |
| QUICK `courseVersionIds` | `draft_config.courseVersionIds`，初始 `[]`。只有直接发布时建私有模板并回填 `template_version_id`；审核人和导师始终为空 |
| PHASED `templateVersionId/approverId/mentorId` | `template_version_id/approver_id/mentor_id` 关系字段，草稿允许空，提交前模板与审核人必有，含 PRACTICE 必须有导师 |
| PHASED `reviewGraceDays` 和输出 `reviewUntil` | 草稿规则存 `draft_config.reviewGraceDays`，NULL 表示默认。纯阅读为 0，有实践默认 3 天，冻结时计算服务端字段 `review_until`，从 DRAFT 回退后允许重新计算 |
| `submitted_revision` | PHASED 提交保存本轮 revision，后续接管变更计划 revision 但保留本轮编号；撤回或驳回转 DRAFT 时清除当前轮次引用并保留审批历史。QUICK 无审批轮次 |
| `PlanDetail/PublishAccepted/Job` | `status/revision` 分别取计划持久字段，`jobId/jobStatus/attempt` 取作业。Job 的 `failureReason` 映射 `last_error_code`，`retryable` 与 `allowedCommands` 派生于当前授权、计划状态、错误分类及截止时间 |
| `File/LearningTask/Submission/ReviewQueueItem` | `fileId` 引用 `files.id`。任务 revision 来自 `learning_tasks.revision`，提交以 `attempt_no` 区分。审核到期展示及下一刷新边界由 UTC Clock 派生，持久状态仍是 SUBMITTED |
| `EmployeeFilter/AnalyticsFilter` | 员工列表的 `deptId` 使用当前部门外键；培训报表中的 `deptId` 筛选对应历史部门快照，查询前仍按当前授权裁剪数据 |
| `ResultExportFilter` | 沿用统计的计划、冻结部门和指标枚举。筛选和提交时的统计部门范围持久化在 `async_jobs.input_json`，`idempotency_records` 记录申请人、请求摘要及作业 ID |

约束必须显式判断可空字段。MySQL CHECK 表达式涉及 NULL 时可能得到 UNKNOWN，因此状态必填规则用 `IS NOT NULL` 明写。冻结模板的实际任务类型、角色覆盖、作业与计划状态联动等跨表规则由事务检查，不能只依赖列级 CHECK。

计划迁移至少包含以下列级约束，命令层再校验状态转换和关系权限。

```sql
CHECK (mode IN ('QUICK', 'PHASED')),
CHECK (status IN ('DRAFT', 'PENDING', 'APPROVED', 'PUBLISHING',
                  'PUBLISH_FAILED', 'ACTIVE', 'CLOSED', 'CANCELLED')),
CHECK (revision >= 1),
CHECK (JSON_TYPE(draft_config) = 'OBJECT'),
CHECK (start_at IS NULL OR due_at IS NULL OR start_at < due_at),
CHECK (review_until IS NULL OR (due_at IS NOT NULL AND due_at <= review_until)),
CHECK (status IN ('DRAFT', 'CANCELLED') OR (
  start_at IS NOT NULL AND due_at IS NOT NULL AND review_until IS NOT NULL
  AND template_version_id IS NOT NULL
)),
CHECK (mode <> 'QUICK' OR (
  approver_id IS NULL AND mentor_id IS NULL AND submitted_revision IS NULL
  AND status NOT IN ('PENDING', 'APPROVED')
)),
CHECK (mode <> 'PHASED' OR status IN ('DRAFT', 'CANCELLED') OR (
  approver_id IS NOT NULL AND submitted_revision IS NOT NULL
)),
CHECK (status NOT IN ('ACTIVE', 'CLOSED') OR (
  activated_at IS NOT NULL AND due_at IS NOT NULL AND activated_at < due_at
)),
CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL))
```

`draft_config`、mode、status 和 revision 列自身均为 NOT NULL。作业失败码使用同一稳定值域。`DISPATCH_EXHAUSTED`、`TRANSIENT_DEPENDENCY_FAILURE` 在依赖恢复且未截止时可手动重试。`PUBLISH_DEADLINE_EXCEEDED`、`OPERATOR_TERMINATED`、`INVALID_INPUT`、`RESOURCE_UNAVAILABLE`、`INTEGRITY_MISMATCH`、`PROCESSING_FAILED` 需要处置原因或重新建业务请求，普通重试不开放。逐项错误码独立于作业级失败原因。

<a id="publish-deadline-and-recovery"></a>

## 5. 发布截止与受控恢复

### 截止的判定与收敛

1. 首次受理发布时，锁定计划再读取 UTC 时间。若 `now >= due_at`，拒绝本次请求且不创建作业。PHASED 保持 APPROVED，QUICK 保持 DRAFT。
2. 已受理的 `QUEUED/RETRY_PENDING/RUNNING` 发布作业由 P0 Worker 定期检查是否到期。调度器先检查到期，再决定入队。Worker 在领取及每个批次写入前按「计划 → 作业」锁顺序重验状态和 attempt。没有运行中的 Worker 时，未完成作业保持不可见，Worker 重启后的首轮扫描或受控 CLI 完成收敛。
3. 批次开始前尚有时间，但批次执行期间越界时，在提交生成记录和检查点前再次判时。发现到期则回滚该批的业务写入，再在独立终结事务内重验当前 attempt 和状态。已提交批次保留。最终激活只有完整性校验通过，且计划更新时 `UTC_TIMESTAMP(3) < due_at` 才能写 `ACTIVE/activated_at`，同事务将作业置 SUCCEEDED。以这次数据库条件更新的时间为准。恰好等于 `due_at` 时走失败分支。
4. 到期终结事务设置计划 `PUBLISH_FAILED`、作业 `FAILED`、`last_error_code=PUBLISH_DEADLINE_EXCEEDED`、`finished_at`，递增计划 revision、清空派发时间并写审计。随后旧 attempt 通过计划/作业状态校验失去写权限。未完成学习记录保留排查，员工不可见，也不进入完成率或培训结果。已 ACTIVE 的计划按学习窗口关闭规则处理。
5. 已是可恢复 FAILED 的发布在截止后自然失去重试资格，读取时保留原失败原因供排查，重试命令返回截止错误。未激活计划只有定义好的取消或后续新建计划路径。取消保持原作业和检查点。

到期扫描用计划 `(status,due_at,id)` 索引限定 PUBLISHING，再查其唯一发布作业。该扫描是 P0 的业务截止收敛。自动识别任意失联 Worker、租约和多副本调度仍属于 P1。

派发扫描只自动创建 QUEUED/RETRY_PENDING 的缺失 Redis 记录。每次 Redis 派发访问失败后，在计划及作业锁内核对轮次、截止时间和作业状态。未开始执行的同一轮次累计三次失败后，计划进入 `PUBLISH_FAILED`，作业以 `DISPATCH_EXHAUSTED` 终结并写入审计。`async_jobs.dispatch_failures` 持久化计数，新轮次清零。已截止时以 `PUBLISH_DEADLINE_EXCEEDED` 终结。RUNNING 缺失派发且尚未到期时，保留数据库状态与检查点，由受控恢复命令递增 attempt 后重派。

### 受控 CLI 设计

M2 交付独立命令入口 `node dist/eltd-job-ops.js`。CLI 只对运维人员开放，读取与 Worker 相同的 MySQL 和 `ELTD_REDIS_URL` 配置。部署环境须显式启用 `ELTD_JOB_OPS_ENABLED=true` 并绑定 `ELTD_JOB_OPS_ACTOR_ID`。入口查验该账号启用并持有全局管理员角色。审计身份从受控配置读取，`--reason` 只记录处置理由。CLI 在独立进程运行。

```text
node dist/eltd-job-ops.js inspect --job-id <uuid>
node dist/eltd-job-ops.js pause
node dist/eltd-job-ops.js recover --job-id <uuid> --expected-attempt <n> --action requeue --reason "<说明>"
node dist/eltd-job-ops.js recover --job-id <uuid> --expected-attempt <n> --action fail --reason "<说明>" --apply
node dist/eltd-job-ops.js resume
```

| 步骤或命令 | 契约 |
| --- | --- |
| `inspect` | 只读。输出脱敏环境名、DB 作业类型/状态/attempt、计划状态/截止时间、计数及 BullMQ 当前派发 ID 和状态，必要时返回队列状态未知 |
| `pause` / `resume` | 暂停或恢复本环境下发队列，暂停不取消正在处理的任务 |
| `recover` 默认预检 | 要求 jobId、expectedAttempt、action、非空 reason。返回可执行性和拒绝原因，无数据库或队列写入 |
| 执行前确认 | 暂停单 Worker 的消费和派发，确认无其他消费者、当前派发不存在或无运行中/可恢复执行，且能读取队列状态；状态无法确认时拒绝 apply。保存当前部署版本与 inspect 输出 |
| `requeue --apply` | 仅允许已确认失联且可恢复的 RUNNING 作业。锁计划/作业重查状态和 expectedAttempt，截止前递增 attempt、回到 QUEUED、设置 next_dispatch_at、清除本次执行的结束及错误标记，保留原成功项和审计。发布的计划仍为 PUBLISHING。重启 Worker 用新派发 ID 投递，旧派发充当无效执行 |
| `fail --apply` | 对已确认不能继续执行的失联或滞留作业终结并保留检查点。截止原因优先使用 `PUBLISH_DEADLINE_EXCEEDED`，其他永久处置记录 `OPERATOR_TERMINATED`；发布计划进入 PUBLISH_FAILED。相同订单的普通重试按失败分类及截止规则过滤 |
| 输出与并发 | 执行输出 jobId、前后 attempt、状态、审计 ID 及稳定拒绝原因。exit 0 表示成功/预检可执行，2 为参数或状态冲突，3 为环境或依赖不可验证，1 为其他错误。重复 apply 被状态或 expectedAttempt 拦截 |
| 恢复后验证 | 启动单 Worker，确认只有新 attempt 写入。检查成功项复用、最终逐成员任务集或明确终态、计划可见性与审计。恢复命令通过 Service 事务更新，不直接修改数据库或清空队列 |

API 与 Worker 分开运行时，API 设置 `ELTD_PUBLISH_WORKER_ENABLED=false`，Worker 通过 `npm run start:eltd:worker` 启动。两者使用同一环境的数据库名作为 BullMQ 命名空间。派发 ID 使用「作业 UUID-执行轮次」。[BullMQ 作业 ID 与去重规则](https://docs.bullmq.io/guide/jobs/job-ids)

普通业务重试仍通过 `POST /jobs/:id/retry`，仅可恢复且已进入终态 FAILED 的作业可用。CLI 不替代公开 API，也不允许强制激活或绕过发布时间。

### 结果导出派发与文件留存

结果导出复用相同 Worker 启动入口和命名空间，使用独立的 `training-result-export` 队列。MySQL 保留调度检查点，同一轮只允许一次领取。Redis 丢失派发记录或任务提前终结时，Worker 在前三轮内推进到下一轮，旧轮次提交结果时会被拒绝。达到自动恢复上限或派发连续失败后，原申请人可通过导出作业详情按当前轮次发起重试。

生成的 CSV 保存到 `ELTD_FILE_DIR/<数据库名>/result-exports`。独立部署 API 与 Worker 时，两进程须访问同一存储目录。下载在到期瞬间失效，Worker 每小时清扫已到期文件和超过 24 小时未登记的导出对象。导出作业、审计和员工范围清单保留在数据库中。

员工导入使用独立的 `employee-import` 队列并复用文件作业的派发与轮次隔离。每 25 行持锁处理并持久化检查点，恢复时跳过已记录的行。导入源文件与失败明细保存在 `ELTD_FILE_DIR/<数据库名>/employee-import`。源文件有效期 7 天，已受理且仍在执行中的源文件保留至结束，失败明细文件有效期 30 天。

## 6. Migration 切分与验收

| 批次 | 迁移范围 | 验收 |
| --- | --- | --- |
| M1 | 组织/认证/权限 → 文件与审计 → 课程分类、课程版本与附件 | 空库建表，UUID 映射、唯一键、组织防环、跨部门隔离、停用和冻结版本约束 |
| M2 | 模板和计划 → 人员预览/成员/审批 → 学习实例/任务/提交/结果 → 作业与幂等表 | 双模式、快照、两人任务完整性、重复发布、终态保护、时间边界 |
| M3-A | 先复用 M2 草稿 revision 和稳定 ID，实际需要新增字段时再做增量迁移 | 两窗口冲突、撤销重做和自动保存回归，测试已有草稿 |
| M3-B | 在真实查询计划和样本上补索引及导入导出字段，沿用接管/审核到期对应字段 | 增量迁移、真实并发、导入逐行对账、权限过滤、备份与恢复 |
| M4 | 固定发布 migration 版本，通过独立受控命令部署 | 空库及升级路径测试，受控演示库冒烟，记录数据库版本和恢复证据 |

DDL 由 M1 起的 TypeORM Migration 交付，按版本维护。开发库、测试库和现有 EduFlow 库之间无需复制历史数据。

