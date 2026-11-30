# AGENTS.md · 弈灵诀项目代理操作手册

> 给在本仓库中工作的 AI 代理（或新接手的开发者）看的操作手册。
> 权威约束见 `plan.md`；本文件只讲「怎么干活」，不改任何项目约定。

## 1. 项目定位与硬边界

- 项目：弈灵诀，软件工程课设，单机自走棋（1 真人 + 7 AI），**不做 WebSocket / 多人联机**。
- 技术栈：UniApp 微信小程序（Vue3）+ Vue3 Web 后台 + Express(Node.js) + MySQL 8.0。
- **后端一套接口**，小程序与 Web 后台共用，靠 JWT `role` 区分权限，不拆双份 API。
- **数值逻辑正确优先于动画表现**，动画从简。
- engine 纯函数内核（`server/src/engine/`）禁止 DB / Express / req-res / `Math.random()`，由 `engine.purity.test.js` 静态守卫。
- 明确裁剪：选秀回合、装备系统、观战、多人匹配、跨端打包、技能系统；不得自行恢复。

## 2. 工作回路（每轮必须按这个顺序）

1. **先读 `plan.md`**，确认当前阶段、禁止项、交付门禁；再读 `docs/03-项目目录结构.md` 的进度表确认现状。
2. **一轮只做一个用户明确指定的模块**。完成后停下等待用户确认，不自动连做下一个模块。
3. 实施顺序：检查现状 → 实现 → 补测试 → 跑自检 → 交付代码与说明 → 等待下一步指令。
4. 涉及数据、表结构、公开接口、核心架构或开发顺序时，**先说明原因与影响面，等用户明确确认**再动手。
5. 回复按 plan.md §5.3 的格式：本轮范围 / 产物 / 自检 / 注意项 / 下一步。

## 3. 必跑命令

在仓库根目录：

```bash
npm run check          # 全部检查（需要 MySQL）
npm run check:offline  # 不依赖 MySQL 的部分
```

`npm run check` 串起：server 全部测试 + 配置自检、小程序契约测试 + mp-weixin 构建、admin-web 纯逻辑测试 + 构建。
`npm run check:offline` 只跑 server 纯单测（10 套件 / 212 用例）、契约测试与两端构建。
Node 版本由根目录 `.nvmrc` 锁定为 22（三个子工程均要求 ≥ 18）。
**任何代码改动后都要跑一遍，不要只跑自己改的那个包。**

分发命令（需要定位问题时用）：

```bash
cd server && npm test              # Jest，含真实 MySQL 集成测试
cd server && npm run config:check  # 真实库配置校验 + engine 冒烟
cd miniapp && npm run test:contract
cd miniapp && npm run build:mp-weixin
cd admin-web && npm test                     # 纯逻辑测试（概率合计 / 差量提交 / 错误识别）
cd admin-web && npm run build
```

初始化数据库（仅首次或重建环境时）：

```bash
mysql -u root -proot < database/schema.sql
mysql -u root -proot < database/seed.sql
```

## 4. 环境陷阱（踩过坑的地方）

- **后端默认端口 3001**。3000 曾被遗留 node 进程占用，新进程 EADDRINUSE 静默失败、请求打到旧代码上。验证前先确认监听端口。
- **H5 浏览器调试**：Vite dev server 在 5173，后端靠 `CORS_ORIGINS` 放行该 Origin；否则浏览器报 `Failed to fetch`（小程序模拟器不受此限制）。
- **微信开发者工具加载的是 `miniapp/dist/build/mp-weixin`**，改了 `src/` 必须 `npm run build:mp-weixin` 重建，否则改的代码不生效。
- **真机预览**不能填 `localhost`，要改成电脑局域网 IP，并同步加入后端 `CORS_ORIGINS`。
- 后台配置页 `admin-web` 默认端口 5174；改端口同样要更新 CORS 白名单。
- 后台管理账号 seed 为 `admin` / `admin123`（仅本地开发）。
- Git 推送：两端远程分别是 `github` 与 `origin(Gitee)`。SSL 只用 `-c http.sslBackend=openssl`，不要带 `sslCAInfo`（代理证书更换后反而会失败）。

## 5. 代码约定

- 后端分层：`engine`（纯函数） → `services`（业务编排、事务） → `dao`（SQL 集中） → `controllers`（解析请求） → `routes`（路径映射）。新代码按这一层序放，不要跨层写裸 SQL 到 service。
- 新增 DAO 字段必须先同步字段白名单，否则会被静默过滤。
- 新增配置项必须登记到 `balance.loader.GAME_CONFIG_SPEC`，并补校验与文档。
- 后台前端：`src/api.js` 统一请求；写接口必须带 `clientRequestId`；页面只展示后端返回值，不做数值计算。
- 测试必须实际运行；“静态看起来对”不算验证通过。

## 6. 需要用户确认的动作

以下改动**必须先询问用户，不得自行执行**：

- 改数据库表结构、seed 数据或核心数值口径
- 改公开接口路径/字段/错误码，或核心架构、开发顺序
- 提交并推送到 GitHub / Gitee
- 删除或重置用户数据、停止/重启用户正在运行的服务

## 7. 完成定义

一轮工作只有同时满足以下条件才算完成：

- 代码与测试实际跑通，`npm run check` 全绿
- 相关文档（README、docs/02~04、plan.md）同步更新，没有过期数字或标记
- 交付说明写清本轮范围、产物、自检结果、注意项与下一步建议
- 等待用户确认后才进入下一模块
