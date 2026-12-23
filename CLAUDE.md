# ELTD 项目开发说明

ELTD 是企业培训平台。前端使用 React、Ant Design 和 RTK Query，后端使用 NestJS、MySQL 和 BullMQ。

- 前端入口在 `client/src`，页面路由在 `client/src/app/routes.tsx`，按组织、资源、培训和学习拆分业务目录。
- 后端入口在 `server/src/main.ts`，数据库迁移在 `server/src/database/migrations`。
- 本地启动、迁移、管理员初始化见 [开发文档](docs/ELTD-DEV-PLAN.md)。
- 业务规则以 [PRD](docs/ELTD-PRDv0.3.md) 和 [TDD](docs/ELTD-TDDv0.3.md) 为主，接口与表结构参见 [API](docs/ELTD-API.md) 和 [数据库设计](docs/ELTD-DATABASE.md)。
- 权限改动需要核对操作权限、部门范围与数据归属。涉及状态流转、异步恢复或截止时间的改动，使用隔离数据库运行 ELTD 集成测试。
