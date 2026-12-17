# PCB Layout 设计外包订单管理系统

管理"接单—派单—审核—交付"全流程的 Web 系统。第一期开发中，已可用的部分：账号与权限（管理员 / 销售 / 审核工程师 / 设计师）、客户、订单与派单、五个审核点的流转与审核意见、文件上传与版本管理。

## 文档

| 文档 | 内容 |
|---|---|
| [01 需求梳理与顶层架构](docs/01-requirements-and-architecture.md) | 业务模式、审核点设计、模块划分、技术选型、部署与安全 |
| [02 第一期详细设计](docs/02-phase1-detailed-design.md) | 权限矩阵、页面线框、状态机、表结构、接口清单、文件管理、实施步骤 |

## 目录

- `docs/` 设计文档
- `backend/` 后端（Node.js + TypeScript + Fastify + SQLite）
- `frontend/` 前端（React + Ant Design + Vite）
- `frontend/e2e/` 端到端冒烟测试

## 开发环境

- Node.js 24
- Git 2.56
- 运行时数据目录：`D:\pcb-oms-data`，不在代码仓库内（数据库、上传的文件、备份）

## 运行

```powershell
npm install --prefix backend
npm install --prefix frontend
Copy-Item backend\.env.example backend\.env   # 改好 DATA_DIR 和 ADMIN_INIT_PASSWORD
npm run build --prefix frontend               # 前端构建产物由后端一并托管
npm run dev --prefix backend                  # 浏览器打开 http://localhost:8000
```

首次启动会创建管理员账号 `admin`，初始密码取自 `.env` 里的 `ADMIN_INIT_PASSWORD`，首次登录时必须修改。

## 测试

```powershell
npm test --prefix backend       # 后端接口测试，使用内存数据库
npm run e2e --prefix backend    # 端到端冒烟测试
```

端到端冒烟测试会在临时目录起一个独立的后端实例，用本机 Edge 走一遍"登录—建客户—建设计师账号—建订单（顺带上传文件）—派单—上传交付物—审核通过（说明里粘贴截图）—设计师登录提交布局环节—退回（意见里粘贴截图，必须给设计师说明）—整改重提—审核通过—代录客户确认—登记变更—返工后提醒消失—订单完成—新建关联原订单的改版订单—退出登录"，截图存到 `frontend/e2e/shots/`。它不读写正式数据目录。
