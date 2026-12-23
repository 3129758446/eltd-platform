# ELTD 前端

在 `client` 运行 `npm run dev`，访问 `http://127.0.0.1:5174`。通过 `localhost:5174` 打开页面也会跳转到这个地址。Vite 将 ELTD API 和健康检查代理到本机 3001 端口。前端随服务端一起运行，初始化和数据库设置见 [开发文档](../docs/ELTD-DEV-PLAN.md)。

- `src/app/routes.tsx` 定义页面入口和按需加载。
- `src/app/Workspace.tsx` 提供业务导航、权限入口和登录会话操作。
- `src/organization`、`resources`、`training`、`learning` 按业务模块组织页面和组件。
- `src/api` 维护 RTK Query 接口契约与请求流程。

运行 `npm run lint` 检查前端，运行 `npm run build` 构建到 `client/dist`。
