# EduFlow Redis 缓存接入指南

本文以项目默认后端 `server` 为例，按接入 Redis、缓存看板、缓存角色权限的顺序实施。MySQL 保存登录会话、授权关系和业务数据。React 端继续调用现有接口，沿用 Bearer JWT 和 HttpOnly Refresh Cookie。

## 1. 先确定缓存什么

| 对象 | 当前读取入口 | Redis 内容 | 初始 TTL 和一致性 |
| --- | --- | --- | --- |
| 看板统计 | `DashboardService.getDashboard()` | 现有 `{ stats, charts }` 聚合结果 | 5 分钟。业务写入后切换缓存版本。Redis 故障时重新查询 MySQL |
| 角色权限 | `PermissionService.getPermissionsByRole()` | 按角色和 MySQL 权限版本保存 `string[]` | 300 秒用于回收旧键。新请求读取 MySQL 当前版本，撤权提交后立即生效 |

## 2. 接入 Redis 客户端

在 `server` 安装依赖，提交生成的 `package.json` 和 `package-lock.json`。

```powershell
Set-Location server
npm install redis@5 --legacy-peer-deps
```

在 [`.env.example`](../.env.example) 加入下面两个变量，模板里的 `REDIS_URL` 留空，避免只读取模板时自动启用缓存。要在本机启用缓存，把以下取值写入实际使用的 `.env`。

```dotenv
REDIS_URL=redis://127.0.0.1:6379
REDIS_KEY_PREFIX=eduflow:local:v1
```

| 文件 | 怎么改 |
| --- | --- |
| `src/cache/redis-cache.module.ts`（新增） | 声明 `@Global()` 模块，注册并导出一个 `RedisCacheService` |
| `src/cache/redis-cache.service.ts`（新增） | 创建进程内单例客户端，统一处理前缀、连接、命令超时和降级 |
| [`src/app.module.ts`](../src/app.module.ts) | 在 `imports` 注册 `RedisCacheModule` |
| [`src/main.ts`](../src/main.ts) | 注册 `app.enableShutdownHooks()`，让进程退出时触发客户端清理 |
| [根目录 `docker-compose.yml`](../../docker-compose.yml) 和 [`docker-compose.nest.yml`](../docker-compose.nest.yml) | 按实际启动入口添加 `redis` 服务和后端连接地址。根目录的后端服务叫 `server`，独立配置里叫 `server` |

给 `RedisCacheService` 定义下面的接口，后续步骤都通过它访问 Redis。键参数传业务键，服务统一加 `REDIS_KEY_PREFIX` 和 `:`。

```ts
interface RedisCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  setVersion(key: string, value: string, onlyIfMissing?: boolean): Promise<boolean>;
}
```

- 从 `process.env` 读取配置。空 `REDIS_URL` 表示关闭缓存。配置 URL 时要求显式设置部署专用前缀，给不同环境及不同 MySQL 数据库使用不同前缀。
- 用 `createClient({ url, disableOfflineQueue: true, socket: { connectTimeout: 1000 } })`，先注册 `error` 监听，再在 `onModuleInit()` 发起 `connect()` 并捕获失败。启动时 Redis 连不上也允许 NestJS 提供服务。在 `onModuleDestroy()` 检查 `isOpen` 后调用 `destroy()`。
- 请求中先看 `isReady`，并为读写加应用层等待上限，例如 100 毫秒。`connectTimeout` 只限制连接阶段。应用层超时意味着调用方放弃等待，底层已经发出的命令仍可能执行。为持续超时设置短暂冷却，避免大量请求继续堆积。日志记录操作类型和错误类别，避免记录连接串、原始令牌或用户信息。
- `set()` 用 `setEx(key, ttlSeconds, value)` 原子写入值和 TTL。`setVersion()` 默认用普通 `SET`，第三个参数为 `true` 时用 `SET ... NX`。读失败返回 `null`，写失败返回 `false`。JSON 解析和结构校验失败也按缓存未命中处理。Redis 错误捕获放在缓存调用内部，MySQL 的业务异常按项目现有逻辑抛出。

本机开发时可以启动只监听本机的 Redis，然后照常启动 NestJS。

```powershell
docker run --name eduflow-redis -d -p 127.0.0.1:6379:6379 redis:7-alpine
docker exec eduflow-redis redis-cli PING
npm run dev
```

整套服务在同一 Compose 网络时，在 `services` 下添加以下服务，在对应后端服务现有的 `environment` 列表中追加 `- REDIS_URL=redis://redis:6379` 和 `- REDIS_KEY_PREFIX=${REDIS_KEY_PREFIX:-eduflow:compose:v1}`。可用 Compose 环境变量设置部署前缀。容器通过服务名连接 Redis，并沿用现有 MySQL 地址。

```yaml
redis:
  image: redis:7-alpine
  restart: unless-stopped
  healthcheck:
    test: ["CMD", "redis-cli", "ping"]
    interval: 10s
    timeout: 3s
    retries: 5
```

Compose 示例使用内部网络，Redis 服务无需映射宿主机端口。生产环境根据实际部署使用私有网络和 Redis ACL，托管服务要求 TLS 时使用 `rediss://`。缓存可从 MySQL 重建，所以后端启动无需等待 Redis 健康检查通过。更多客户端选项见官方文档。 [连接配置](https://redis.io/docs/latest/develop/clients/nodejs/connect/) · [生产环境连接与超时](https://redis.io/docs/latest/develop/clients/nodejs/produsage/)

## 3. 缓存看板统计

`GET /api/dashboard` 先经过 `JwtAuthGuard` 和 `PermissionsGuard`，再进入 [`DashboardController`](../src/dashboard/dashboard.controller.ts)。在 Service 内做缓存，权限检查仍然在每次请求上执行。目前看板返回全站统计且没有查询参数，所以同一部署可以共用一份结果。

### 改造读取入口

修改 [`src/dashboard/dashboard.service.ts`](../src/dashboard/dashboard.service.ts)。把现有 `getDashboard()` 方法体移到私有的 `queryDashboard()`，将 `getDashboard()` 改成缓存入口。新增 `src/cache/dashboard-cache.service.ts`，由 `RedisCacheModule` 提供并导出，让读写入口共用键和失效方法，避免业务模块为调用失效方法互相依赖。

```ts
async getDashboard() {
  const day = formatLocalDate(new Date());
  const key = await this.dashboardCache.currentKey(day);
  if (key) {
    const cached = await this.dashboardCache.read(key);
    if (cached !== null) return cached;
  }

  const startedAt = Date.now();
  const data = await this.queryDashboard();
  if (key && day === formatLocalDate(new Date())) {
    const elapsedSeconds = Math.ceil((Date.now() - startedAt) / 1000);
    await this.dashboardCache.write(key, data, DASHBOARD_CACHE_TTL_SECONDS - elapsedSeconds);
  }
  return data;
}
```

`DashboardCacheService` 按以下规则实现。

1. 版本键为 `dashboard:version`。有值就使用，无值就用 `SET NX` 写入 `randomUUID()` 并重新读取。Redis 不可用或仍取不到版本时，`currentKey()` 返回 `null`，直接查库。
2. 数据键为 `dashboard:data:<自然日>:<版本>`。日期使用 [`date.util.ts`](../src/database/date.util.ts) 中的 `formatLocalDate()`，和近 7 天活跃数据采用同一时区口径。多实例使用相同的服务端时区。缓存内容沿用 `stats` 与 `charts` 结构，包含 `enrollment`、`activity`、`statusDist`、`categoryDist`。
3. `invalidate()` 在 MySQL 提交后用 `SET` 将版本键写成新的 UUID。正在运行的旧查询只能写回它起初读到的旧版本，新请求会读新版本。`DASHBOARD_CACHE_TTL_SECONDS` 为 `5 * 60`，回填时扣除聚合查询耗时。如果切换版本失败，旧数据键在 TTL 内自然过期。

### 找到所有写入后的失效位置

| 修改文件 | 方法和插入位置 |
| --- | --- |
| [`courses.service.ts`](../src/courses/courses.service.ts) | `create`、`update`、`delete` 等待 `dataSource.transaction()` 完成后调用 `invalidate()`。`toggleStatus` 在 `save` 后调用。统计依赖课程总数、上架状态、报名榜和分类计数 |
| [`students.service.ts`](../src/students/students.service.ts) | `create`、`update`、`delete` 在学员写入和 `recalculateCourseStudentCounts()` 后失效。当前学员写入和人数重算分别提交，学员写入成功但重算抛错时也要失效。可把重算放在 `try` 并在 `finally` 调用可降级的 `invalidate()` |
| [`course-categories.service.ts`](../src/course-categories/course-categories.service.ts) | `update` 等重命名事务提交再失效。`delete` 如修正了 `course_count`，即使随后因分类仍有课程返回 400，也要在修正提交后失效。创建空分类和删除计数为零的分类目前都不影响图表 |
| [`recent-learning-activity.service.ts`](../src/database/recent-learning-activity.service.ts) | 启动和定时任务实际插入 `learning_records` 后失效。可以让 `refreshRecentLearningActivity()` 返回是否插入，在启动和定时入口判断。`listRecentActivity()` 本身也会补齐记录，由看板缓存未命中时的同一次聚合读取并填充结果 |

[`summary.service.ts`](../src/summary/summary.service.ts) 写的是学习总结，当前看板的活跃度来自 `learning_records`。缓存失效位置随看板实际依赖的数据调整。 [Redis cache-aside 示例](https://redis.io/docs/latest/develop/use-cases/cache-aside/nodejs/)

## 4. 缓存角色权限

当前 `PermissionsGuard` 每次都查询用户，以其当前 `role` 取权限。继续保留这次用户读取，使 `SystemService.updateUserRole()` 提交后，旧 JWT 会按新角色鉴权。Redis 只缓存角色的权限数组，`admin` 继续直接获得常量中的全部权限。

1. 在 [`src/database/entities/role.entity.ts`](../src/database/entities/role.entity.ts) 加 `permission_revision` 列，例如 `varchar(36) NOT NULL DEFAULT ''`。新增 TypeORM migration，为已存在角色回填各自独立的 UUID，在 [`src/database/typeorm.config.ts`](../src/database/typeorm.config.ts) 显式注册 migration。本项目禁用了 `synchronize`，生产启动默认也不自动跑 migration，按现有部署方式先执行迁移再启用新代码。部署期间让旧写入实例退出后再启用权限缓存，确保所有映射写入都会更新版本。
2. 改 [`src/permissions/permission.service.ts`](../src/permissions/permission.service.ts) 的 `replaceRolePermissions()`。同一 MySQL 事务内，先更新对应角色的 `permission_revision` 为 `randomUUID()`，以该角色行锁串行化同角色写入，再替换 `role_permissions`。`createRole()` 和 `updateRolePermissions()` 都经过这个方法。删除角色后，主库读不到它的版本，旧键自动失去入口。
3. 同步改 [`src/database/database.init.ts`](../src/database/database.init.ts) 的默认映射初始化逻辑。它现在遇到零条映射会补默认权限。新方案只初始化版本为空的内置角色，事务内锁住角色行、按现有规则补齐、写入 UUID。迁移回填后，历史角色即使权限为空也能保留现状。若用 [`migrate-sqlite-to-mysql.mjs`](../scripts/migrate-sqlite-to-mysql.mjs) 重新导入角色权限，在停写期间完成导入，并在启用缓存前为导入的角色重新生成版本。
4. 在 `getPermissionsByRole()` 中先从 MySQL 主库读取角色版本。版本不存在时直接查询权限映射。键为 `rbac:role:<roleCode>:<permissionRevision>`。Redis 命中且能校验为权限码数组时返回，`[]` 也属于有效命中。缓存未命中时，用一条 SQL 读取已排序的权限映射，再读一次角色版本。两次版本一致才回填，TTL 为 300 秒。若版本在读取过程中变化，本次返回查询到的权限，后续请求读取新版本。关闭 Redis 时直接使用映射查询。
5. 第一版让 `getPermissionsByRoles()` 继续走现有的批量 SQL，避免账号列表逐角色查缓存。`permission_revision` 在实体中使用 `select: false`，以保留 `listRoles()` 的响应字段。登录、刷新、`GET /api/auth/me` 和权限守卫通过现有 `getEffectivePermissions()` 共用单角色缓存。`permissions.guard.ts`、`system.service.ts` 和客户端接口都能沿用当前实现。

例如，角色 `teacher` 从版本 `a` 撤掉 `dashboard:view`，事务同时写入版本 `b`。事务提交后的新请求读到 `b`，只会使用 `b` 对应的权限。Redis 里的 `a` 即使暂时存在也不会授予旧权限。数据库发生回档时，使用新缓存前缀，避免旧数据集的键继续匹配。

## 5. 本地验证

先确认已有测试可连本地 MySQL。在 `server` 目录执行以下命令，测试使用单独的数据库和缓存前缀。查看 Redis 键时用 `SCAN`。

```powershell
npm run build
npm test
docker exec eduflow-redis redis-cli --scan --pattern 'eduflow:local:v1:*'
```

| 场景 | 实施后的预期结果 |
| --- | --- |
| 同一天连续打开两次看板 | 第一次查询 MySQL 并写 Redis，第二次返回相同结构且跳过看板聚合 SQL。无 `dashboard:view` 的账号仍返回 403 |
| 上下架课程、调整学员选课、重命名有课程的分类 | 写操作提交后刷新看板，统计和图表反映新数据。跨自然日时，活跃趋势用新日期键 |
| 已登录的教师被撤掉 `dashboard:view` | 保持同一个 Access Token，下一次直接请求看板返回 403。给账号换角色后也按新角色检查。将角色权限设为 `[]` 并重启，仍然为空 |
| Redis 断开和恢复 | 看板和权限回源。已撤回权限继续返回 403。恢复连接后缓存可重新填充 |
| 使用测试屏障控制并发 | 让一次权限读取先载入旧快照，再提交撤权，最后释放旧读取回填。后续请求仍读取新版本。对看板重复这个顺序，确认旧聚合只能写到旧数据键 |

看板和权限缓存行为由 [`redis-cache.e2e-spec.ts`](../test/redis-cache.e2e-spec.ts) 覆盖，接口契约可通过 [`api-contract.e2e-spec.ts`](../test/api-contract.e2e-spec.ts) 验证。空权限和重复初始化行为可检查 [`database-init.e2e-spec.ts`](../test/database-init.e2e-spec.ts)。看板收益可用聚合 SQL 次数衡量，权限缓存可检查命中时是否跳过权限映射查询。
