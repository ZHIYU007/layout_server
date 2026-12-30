# 第一期（MVP）详细设计

> 版本：v0.5｜日期：2026-12-17
> 依据：《01-需求梳理与顶层架构设计》v0.6 与 2026-12-16 确认的四项决策。
> 范围：内部使用、局域网部署。供应商门户、EQ 问题单、变更单、外部通知渠道、客户门户不在本期。
> v0.2 修订说明：按已实现的代码回改角色与权限、状态机守卫、数据模型、接口清单、文件管理、技术实现与目录结构。设计里有、代码里还没有的部分保留原设计并标注 **【未实现】**；实施进度见第 10 章。
> v0.3 修订说明：新增设计师角色（第 2 章）；去掉设计公司模块，设计师是个人账号，整单一个设计师，设计公司名称由设计师本人填写；审核人只看得到指派给自己的环节及其上下游，看不到客户信息；退回时必须给设计师写说明；审核通过前所有意见都要关闭；最终交付在前面的环节全部完成后才能提交。
> v0.4 修订说明：取消环节 ① 原理图定稿确认，流程从 Layout 前数据确认开始，共 4 个环节；客户提供的原理图作为订单资料上传；旧订单里未完成的环节 ① 标记为已跳过。文中 ①②③④ 按界面上显示的序号。
> v0.5 修订说明：新增变更单（画到一半改原理图或需求）：管理员登记即生效，受影响且已结束的环节重开为整改中，计划日期重排并给出延期提醒；新增关联订单，已完成的订单不重开，新开改版订单并关联原订单。

---

## 0. 运行环境（已核实）

| 项 | 情况 |
|---|---|
| Node.js | v24.16.0（`backend/package.json` 要求 ≥ 22） |
| Python / Docker / PostgreSQL | 未安装 |
| Git | 2.56.1，已安装 |
| 数据库 | SQLite（better-sqlite3，WAL 模式） |
| 磁盘 | D 盘剩余约 302 GB（2026-12-16 核实） |
| 项目位置 | `D:\BaiduSyncdisk\selfgame\01claude`，在百度同步盘目录下 |

**两个注意事项**

- **运行时数据必须放在同步盘目录之外**：`D:\pcb-oms-data`（SQLite 数据库、上传文件、备份）。同步盘在文件写入时会同步，数据库文件被同步软件锁住或复制到一半时可能损坏。`backend/.env` 里的 `DATA_DIR` 已指向该目录。
- **代码仓库就放在同步盘目录下**（已定）。同步盘不擅长同步 Git 的 `.git` 目录（大量小文件、频繁改动），目前可用；如果同步变慢或占用空间过大，再把仓库迁到同步盘之外。

---

## 1. 本期范围与验收标准

### 1.1 做什么

| 模块 | 本期内容 | 状态 |
|---|---|---|
| 账号与权限 | 登录、用户、角色（管理员 / 销售 / 审核工程师 / 设计师）、功能权限、数据范围 | 已实现 |
| 客户 | 客户档案、联系人、跟进记录、客户订单历史 | 部分：档案列表与新建已实现；联系人、跟进记录、订单历史有接口，界面未做 |
| 设计师 | 设计师账号（管理员在用户管理里创建）、设计公司名称由设计师本人在"个人资料"里填写 | 已实现 |
| 订单 | 一单 = 一块板；录入、编辑、派单、挂起 / 恢复、取消、筛选、导出 | 部分：录入、派单、挂起 / 恢复、取消、筛选已实现；编辑有接口，界面未做；导出未实现 |
| 审核点 | 4 个环节的状态机、提交、审核、退回、客户确认（含代录）、审核意见、轮次、计划日期、预警 | 已实现（环节级预警未实现，见 4.4） |
| 变更 | 变更单（原理图变更 / 需求变更 / 其他）、重开已结束的环节、计划日期重排、延期提醒、关联订单（改版） | 已实现 |
| 文件（重点） | 分类归档、版本、批量上传、重复检测、单文件与打包下载、在线预览、交付清单、下载日志、回收站，详见第 8 章 | 部分：打包下载、交付清单、回收站恢复未实现 |
| 工作台 | 我的待办、到期与超期预警、最近动态 | 【未实现】 |
| 留痕 | 订单时间轴、系统操作日志 | 部分：时间轴已实现；操作日志只写入数据库，无查询接口和界面 |
| 统计 | 订单状态分布、环节分布、超期清单（基础） | 【未实现】 |
| 运维 | 局域网部署、每日自动备份 | 部分：前端构建产物由后端托管；启动脚本与备份未实现 |

### 1.2 不做什么（后续阶段）

外部设计公司协作、EQ 问题单、变更单、邮件 / 企业微信通知、甘特图与深度报表、报价与结算、客户门户。

### 1.3 验收标准

| # | 标准 | 状态 |
|---|---|---|
| 1 | 一笔订单能从录入、派单、4 个环节（含一次退回整改）、客户确认走到完成，全程留痕 | 已达成：接口测试覆盖 4 个环节走到订单完成；端到端冒烟测试在浏览器里走通环节 ① 的"上传交付物—审核通过（说明里粘贴截图）"，以及环节 ② 由设计师提交、被退回（必须给设计师说明、意见里粘贴截图）后整改重提、审核通过、代录客户确认；还走通了登记变更后环节重开与提醒消失、订单走到完成、新建关联原订单的改版订单；另有新建订单时上传文件、退出登录 |
| 2 | 四种角色登录后看到的菜单、数据和可执行的操作符合第 2 章的权限矩阵 | 后端接口测试已覆盖；界面按权限显示菜单和按钮 |
| 3 | 环节与订单的到期预警计算正确 | 部分：订单预警已实现，超期筛选有测试，"已超期 / 即将到期"两个取值没有专门的测试；环节预警未实现 |
| 4 | 同一文件重复上传产生新版本，历史版本可下载，下载有日志 | 已达成：接口测试覆盖 |
| 5 | 备份脚本能恢复出完整的数据和文件 | 未实现 |

---

## 2. 角色与权限

### 2.1 角色

管理员和项目经理合并为一个角色：管理员既管系统，也负责派单、盯进度、提交和代录客户确认。设计师是个人账号，不按设计公司建账号。

| 角色 | 代码 | 数据范围 | 典型用户 |
|---|---|---|---|
| 管理员 | admin | 全部 | 负责人 / 跟单 |
| 销售 | sales | 本人负责的客户及其订单（可配置为全部） | 销售 |
| 审核工程师 | reviewer | 指派给自己的环节所在的订单（4 个环节都能看，上下游只读） | 资深 Layout 工程师 |
| 设计师 | designer | 分配给自己的订单（4 个环节都能看，① 只读） | Layout 工程师 |

补充规则：

- 一个用户可以同时拥有多个角色。
- 数据范围只在用户只有某一个角色时生效：只有销售 → `sales`；只有审核工程师 → `reviewer`；只有设计师 → `designer`。兼有多个角色的用户看全部。配置项 `sales_data_scope` 取 `own`（默认）或 `all`，只影响销售。
- 管理员角色拥有全部权限，不依赖权限点表；其他角色的权限点可以调整。种子数据只在角色首次创建时写入权限，之后不会被覆盖。
- 订单的"负责人"从管理员角色中选；默认审核人从审核工程师或管理员中选，派单时可以给每个环节单独指定审核人；设计师从设计师角色中选，整单一个设计师。
- 设计师看不到客户、联系人、销售、金额、成本、备注、挂起 / 取消原因、客户确认记录与凭证、仅内部可见的意见及其附件、内部审核的补充说明。
- 审核人看不到客户、联系人、客户确认的说明与凭证；只能对指派给自己且处于待审核 / 整改中的环节提意见、关闭意见。

### 2.2 权限矩阵

✓ = 允许；– = 不允许。

| 模块 | 操作 | admin | sales | reviewer | designer |
|---|---|---|---|---|---|
| 客户 | 查看 | ✓ | 仅自己的 | – | – |
| 客户 | 新建 / 编辑 | ✓ | 仅自己的 | – | – |
| 客户 | 删除 | ✓ | – | – | – |
| 客户 | 联系人、跟进记录维护 | ✓ | 仅自己的 | – | – |
| 订单 | 查看 | ✓ | 仅自己的 | 指派给自己的环节所在的订单 | 分配给自己的订单 |
| 订单 | 新建 | ✓ | ✓ | – | – |
| 订单 | 编辑基本信息（项目名、联系人、备注、金额） | ✓ | 仅自己的 | – | – |
| 订单 | 编辑交期 | ✓ | 仅草稿 / 待派单 | – | – |
| 订单 | 派单（设计师、负责人、审核人、计划日期） | ✓ | – | – | – |
| 订单 | 挂起 / 恢复 | ✓ | – | – | – |
| 订单 | 取消 | ✓ | – | – | – |
| 订单 | 查看回收站、从回收站恢复 | ✓ | – | – | – |
| 订单 | 彻底删除（回收站里的订单） | ✓ | – | – | – |
| 订单 | 登记变更（重开环节、改交期） | ✓ | – | – | – |
| 订单 | 新建时关联原订单（改版） | ✓ | ✓ | – | – |
| 订单 | 导出 | ✓ | ✓ | – | – |
| 环节 | 开始 | ✓ | – | – | 仅 ②③④ |
| 环节 | 跳过 | ✓ | – | – | – |
| 环节 | 提交 | ✓ | – | – | 仅 ②③④ |
| 环节 | 审核（通过 / 退回） | ✓（可代审） | – | 仅指派给自己 | – |
| 环节 | 代录客户确认 | ✓ | ✓ | – | – |
| 意见 | 提审核意见 | ✓ | – | 仅指派给自己且待审核 / 整改中的环节 | – |
| 意见 | 填写整改说明 | ✓ | ✓ | – | 对设计师可见的意见 |
| 意见 | 关闭意见 | ✓ | – | 仅指派给自己且待审核 / 整改中的环节 | – |
| 文件 | 上传 | ✓ | ✓ | ✓ | 仅 ②③④ 的交付物与整改截图 |
| 文件 | 下载 / 预览 | ✓ | ✓ | ✓（不含确认凭证） | ✓（不含确认凭证和内部意见的附件） |
| 文件 | 删除（尚未归档的文件） | ✓ 任何人的 | ✓ 仅本人上传的 | ✓ 仅本人上传的 | ✓ 仅本人上传的 |
| 金额 | 订单金额（客户侧） | ✓ | ✓ | – | – |
| 金额 | 设计成本 | ✓ | – | – | – |
| 统计 | 查看 | ✓ | 仅自己的 | – | – |
| 系统 | 用户、角色、配置 | ✓ | – | – | – |
| 系统 | 操作日志 | ✓ | – | – | – |

说明：

- 销售可改的订单字段：联系人、项目名、板卡名、层数、尺寸、器件数、网络数、复杂度、EDA 工具、设计要求、叠层要求、优先级、订单金额、承诺交期（仅草稿 / 待派单）、备注。设计成本和"布线需客户确认"只有管理员能改。
- 设计师看得到订单的技术信息（项目、板卡、层数、尺寸、器件数、网络数、EDA 工具、设计要求、叠层要求、承诺交期、各环节计划日期、负责人、审核人）和完整的上游环节 ①（只读），可以开始、提交自己负责的 ②③④。
- 销售不再提交任何环节（环节 ① 已取消），只负责建客户、录订单、代录客户确认。
- 变更单登记后，受影响环节上的意见对设计师可见；设计师在订单的"变更"页签看得到变更说明和附件。
- 审核人看得到指派给自己的环节及其上下游（只读），可以审核、提意见、关闭意见、上传意见附件。
- 意见的可见范围有三种：内部（`internal`）、对设计师可见（`designer`）、对客户可见（`customer`）。退回时新增的意见默认对设计师可见。
- 退回时必须填写"给设计师的说明"；设计师只看得到这一句和意见内容，看不到内部审核的补充说明。
- 审核通过前，本环节所有意见（任何级别）都要关闭。
- 订单创建后不能换客户；销售不能把客户转给他人。
- 有未取消订单的客户不能删除。
- 已取消的订单进入回收站：有取消权限（`order:cancel`）的用户在订单列表里看不到它们，在"回收站"里查看、恢复或彻底删除；没有回收站的其他角色照常在列表里看到"已取消"的订单。
- 从回收站恢复：订单回到取消前的状态（取消前是挂起的，回到挂起），环节记录原样保留；已开始（进行中、待验收、已挂起）的订单只有管理员能恢复。
- 彻底删除（`order:purge`）：只针对回收站里已取消的订单，环节、提交、审核、意见、变更、文件记录、时间轴和物理文件一并删除，操作日志保留；被改版订单关联的订单不能删除。
- 回收站和彻底删除默认只有管理员可用（权限点可另行授予其他角色）。
- "导出、统计、系统配置、操作日志"四个权限点已预留，对应功能【未实现】。

**关于文件删除**：文件一旦随环节提交，或关联到审核意见、确认记录，就不可删除，只能上传新版本。这样每个轮次提交了什么始终可查。

### 2.3 权限点清单

| 模块 | 权限点 |
|---|---|
| 客户 | `customer:view` `customer:create` `customer:edit` `customer:delete` `contact:manage` `followup:manage` |
| 订单 | `order:view` `order:create` `order:edit` `order:assign` `order:suspend` `order:cancel` `order:purge` `order:export` `order:view_amount` `order:view_cost` |
| 审核点 | `stage:start` `stage:skip` `stage:submit` `stage:review` `stage:confirm` `finding:create` `finding:resolve` `finding:close` |
| 文件 | `file:upload` `file:download` `file:delete` `file:restore` |
| 统计 | `report:view` |
| 系统 | `system:users` `system:roles` `system:config` `system:audit` |

默认分配：

- **admin**：全部。
- **sales**：客户（查看 / 新建 / 编辑 / 联系人 / 跟进）、订单（查看 / 新建 / 编辑 / 导出 / 金额）、`stage:submit` `stage:confirm` `finding:resolve`、文件（上传 / 下载 / 删除）、`report:view`。
- **reviewer**：`order:view` `stage:review` `finding:create` `finding:close`、文件（上传 / 下载 / 删除）。
- **designer**：`order:view` `stage:start` `stage:submit` `finding:resolve`、文件（上传 / 下载 / 删除）。

---

## 3. 页面清单与线框

### 3.1 页面清单

| 页面 | 路由 | 可见角色 | 状态 |
|---|---|---|---|
| 登录 | `/login` | 全部 | 已实现 |
| 修改密码 | `/change-password` | 首次登录或密码被重置的用户 | 已实现 |
| 工作台 | `/` | 全部 | 【未实现】，目前跳转到订单列表 |
| 订单列表 | `/orders` | 全部 | 已实现 |
| 新建订单 | `/orders/new` | admin / sales | 已实现（可关联原订单） |
| 订单详情 | `/orders/:id` | 全部（按数据范围） | 已实现（进度与审核、文件、时间轴、变更四个页签；无编辑表单） |
| 回收站 | `/orders/trash` | 有取消权限的用户（默认 admin） | 已实现（恢复、彻底删除） |
| 待办中心 | `/todos` | 全部 | 【未实现】 |
| 客户列表 | `/customers` | admin / sales | 已实现（仅新建，无编辑与详情） |
| 客户详情 | `/customers/:id` | admin / sales | 【未实现】 |
| 个人资料 | `/profile` | designer | 已实现（填写设计公司） |
| 用户 | `/users` | admin | 已实现（新建、重置密码、停用 / 启用；分配角色与角色权限的界面未做） |
| 统计 | `/reports` | admin / sales | 【未实现】 |
| 系统管理 | `/system/*` | admin | 【未实现】 |

导航栏现有四个入口：订单、回收站、客户、用户，按权限显示；设计师在右上角有"个人资料"入口。

### 3.2 工作台【未实现】

```
┌─ 导航 ──────────────────────────────────────────────────────────────
│  订单   待办   客户   统计   系统                          张工（管理员）
│
│  欢迎回来，张工                                    2026-12-16 周三
│
│  待我审核 5  │  待我提交 3  │  待客户确认 4  │  已超期 2  │  3 天内到期 6
│
│  我的待办
│   ● 待审核    SO-20261201-003  电机驱动板   ③ 布局完成确认   已超期 2 天
│   ● 待提交    SO-20261205-007  采集板 V2    ② 数据确认       剩 1 天
│   ● 待确认    SO-20261202-004  电源板       ④ 最终交付       剩 4 天
│
│  订单状态分布                         最近动态
│   进行中   ████████████ 18             10:23 李工 审核通过 SO-20261201-003 ③
│   待验收   ████ 6                       09:41 王销售 代录客户确认 SO-20261130-001 ②
│   已完成   ██████ 9                     昨天  张工 派单 SO-20261205-007 → 王设计
│   已挂起   ██ 2
└─────────────────────────────────────────────────────────────────────
```

### 3.3 订单列表

```
┌─ 订单 ──────────────────────────────────────────────────────────────
│  订单                                                          [+ 新建订单]
│  [订单号 / 项目 / 板卡 / 客户 🔍]  [状态 ▾]  [当前环节 ▾]  [ ] 仅看超期  [ ] 仅看我的  [重置]
│
│  订单号           客户      项目 / 板卡     当前环节               状态    交期    预警      销售    设计师    加急
│  SO-20261201-003  某某科技  电机驱动 / 驱动板  3. 布局完成确认 待审核  进行中  12-20  超期 2 天  王销售  王设计    加急
│  SO-20261128-002  某某电子  采集板 V2       4. 布线完成确认 整改中  进行中  12-10  超期 6 天  …
│
│  共 42 条                                      < 1 2 3 >   每页 20 ▾
└─────────────────────────────────────────────────────────────────────
```

接口还支持按客户、销售、负责人、设计师、交期区间筛选，以及按交期排序，界面暂未提供。导出【未实现】。审核人看不到客户列；设计师看不到客户、销售、设计师三列。

### 3.4 订单详情（核心页面）

```
┌─ 订单详情 ──────────────────────────────────────────────────────────
│  ← 返回   SO-20261201-003 · 电机驱动板   [进行中] [加急] [超期 2 天]
│                                          [提交] [派单 / 重新派单] [挂起] [取消订单]
│  客户 某某科技 │ 联系人 张工 │ 销售 王销售 │ 负责人 张工 │ 设计师 王设计（某某设计工作室） │ 审核 李工
│  承诺交期 2026-12-20 │ 项目名称 电机驱动 │ 层数 4 │ 尺寸 120×80 mm │ 器件数 320 │ 网络数 410
│  EDA 工具 Allegro │ 订单金额 ¥8,000.00 │ 设计成本 ¥5,000.00 │ 布线需客户确认 否
│  设计要求 …… │ 叠层与工艺 …… │ 备注 ……
│
│  ① 数据确认 ✓ ── ② 布局 ● 待审核 ── ③ 布线 ○ ── ④ 交付 ○
│     12-06 完成       12-12           未排期        未排期
│
│  [进度与审核]   [文件]   [时间轴]
│
│  2. 布局完成确认  [待审核] [第 2 轮]                  [通过] [退回] [添加意见]
│  计划日期 12-12 │ 客户确认 必须 │ 开始时间 … │ 最近提交 … │ 内部审核 … │ 客户确认 …
│  ▸ 必交交付物（3）   ▸ 审核检查项（7）
│
│  审核说明（选填）
│  提交记录    第 2 轮  张工  12-11 14:30   按意见调整了电源模块位置   文件：电机驱动板_v2.pcb（v2）…
│              第 1 轮  张工  12-08 10:05   ……
│  审核与确认记录   [内部审核] [退回]  李工  原因：设计错误  12-09   ……
│  审核意见
│   严重   电源模块距离接口过远，请移至板边   [截图]  待整改   —          李工   [填写整改] [关闭]
│   建议   丝印 L3 与过孔重叠                      已关闭   已补丝印  李工
└─────────────────────────────────────────────────────────────────────
```

- 顶部是订单基本信息（不是页签）；订单金额和设计成本按权限显示。审核人看不到客户和联系人；设计师还看不到销售、金额、成本、备注。
- 四个环节的步骤条可点击，下方显示所选环节的详情（不限于当前环节），默认选中当前环节。
- "文件"页签：订单资料一张卡片，四个环节各一张卡片。文件表显示类别、轮次、版本、大小、上传人、上传时间，可预览、下载、删除未归档文件。
- "时间轴"页签：订单与环节的状态变更记录，按时间倒序。
- "变更"页签：变更单列表（类型、说明、附件、影响的环节、交期变化、登记人）；管理员可登记变更。有变更未完成返工时，订单顶部显示延期提醒。

操作区随状态和角色变化：

| 环节状态 | 谁操作 | 操作区内容 |
|---|---|---|
| 未开始 | 管理员；设计师（②③④） | [开始] [跳过]（跳过需填原因；设计师不能跳过） |
| 进行中 | 管理员；设计师（②③④） | 拖拽上传交付物、上传输入资料、提交说明、[提交审核]；没有交付物时按钮禁用并提示 |
| 待审核 | 审核人 | 审核说明（可直接粘贴截图）、[通过] [退回]；退回弹窗里选原因分类、填写给设计师的说明、逐条填意见，意见也可粘贴截图；截图显示在这条审核记录下面 |
| 待客户确认 | 销售 / 管理员 | [代录客户确认]：结论、客户确认人、渠道、说明、凭证（邮件 / 微信必传） |
| 整改中 | 管理员；设计师（②③④） | 逐条填写整改说明、重新上传、[重新提交] |
| 已完成 / 已跳过 | – | 只读 |

管理员在任何状态下都可以 [添加意见]；审核人只能在自己负责的待审核 / 整改中环节添加。意见可填写整改说明、关闭。

### 3.5 其他页面

| 页面 | 内容 |
|---|---|
| 新建订单 | 客户、项目名称、板卡名称、优先级、层数、尺寸、器件数、网络数、复杂度、EDA 工具、订单金额（按权限）、承诺交期、设计要求、叠层与工艺、备注、相关文件（保存时一并上传为订单资料）、关联原订单（选填，改版订单用）；[保存草稿] [保存并提交] |
| 客户 | 列表（编号、名称、行业、等级、销售负责人、订单数、状态、创建时间）、关键词搜索、[新建客户] 弹窗 |
| 用户 | 列表（用户名、姓名、角色、设计公司、状态、最近登录）、[新建用户]（首次登录须改密）、[重置密码]、[停用 / 启用] |
| 个人资料 | 设计师查看自己的账号信息，填写设计公司名称（派单和订单里显示在设计师名字后面） |
| 登录 / 修改密码 | 账号密码登录；首次登录或密码被重置后强制改密 |

---

## 4. 状态机

### 4.1 订单状态

| 状态 | 含义 | 进入方式 |
|---|---|---|
| draft 草稿 | 信息未录完 | 新建 |
| pending_assign 待派单 | 已录入，未派单 | 销售 / 管理员提交 |
| in_progress 进行中 | 环节在推进 | 派单后；随环节动作自动维护 |
| pending_accept 待验收 | ④ 已通过内部审核，等客户确认 | ④ 审核通过 |
| completed 已完成 | ④ 客户确认 | ④ 客户确认 |
| suspended 已挂起 | 暂停 | 挂起（记录挂起前状态与原因） |
| cancelled 已取消 | 终止，进入回收站 | 取消（记录原因） |

`in_progress` / `pending_accept` / `completed` 不是手工设置的，而是每次环节状态变更后按环节情况回写：没有未完成环节 → 已完成；第一个未完成环节是 ④ 且处于待客户确认 → 待验收；否则 → 进行中。

订单级操作：

| 操作 | 允许的起始状态 | 权限 | 必填 |
|---|---|---|---|
| 编辑 | 除已完成、已取消外的任何状态 | order:edit；字段按 2.2 限制 | – |
| 提交 | 草稿 | sales / admin | – |
| 派单 / 重新派单 | 待派单、进行中 | admin | 设计师、负责人、审核人；各环节计划日期可留空 |
| 挂起 | 进行中、待验收 | admin | 原因 |
| 恢复 | 已挂起 | admin | – |
| 取消 | 除已完成、已取消外的任何状态 | admin | 原因 |
| 从回收站恢复 | 已取消 | order:cancel；已开始订单仅管理员 | – |
| 彻底删除 | 已取消 | order:purge | – |
| 登记变更 | 进行中、待验收 | admin | 类型、说明；受影响的环节（已完成 / 已跳过 / 待客户确认）；新交期选填 |

环节的推进（开始、跳过、提交、审核、确认）只在订单处于进行中或待验收时允许；草稿、待派单、已挂起、已取消、已完成的订单不能推进环节。

### 4.2 环节状态

| 状态 | 含义 |
|---|---|
| not_started 未开始 | 尚未开始 |
| in_progress 进行中 | 设计师在做（管理员可代为操作） |
| pending_review 待审核 | 已提交，等内部审核 |
| pending_confirm 待客户确认 | 内部审核通过，等客户确认 |
| rework 整改中 | 被退回 |
| completed 已完成 | 通过（含客户确认，如需要） |
| skipped 已跳过 | 不适用 |

### 4.3 环节流转

| 当前状态 | 操作 | 触发人 | 下一状态 | 守卫条件 |
|---|---|---|---|---|
| 未开始 | 开始 | admin；designer（②③④） | 进行中 | 后面的环节要求前面的环节都已完成或跳过 |
| 未开始 | 跳过 | admin | 已跳过 | 必填原因；④ 不允许跳过 |
| 进行中 | 提交 | admin；designer（②③④） | 待审核 | 本环节至少有一份尚未归档的交付物文件；④ 提交前 ①②③ 都要已完成或跳过 |
| 整改中 | 重新提交 | admin；designer（②③④） | 待审核，轮次 +1 | 不存在"待整改"状态的审核意见（设计师重新提交时只检查对设计师可见的意见）；交付物要求同上 |
| 待审核 | 审核通过 | reviewer / admin | 待客户确认 或 已完成 | 本环节所有意见都已关闭；通过时不能附带新意见 |
| 待审核 | 退回 | reviewer / admin | 整改中 | 必填退回原因分类和给设计师的说明；本次新增意见与本环节未关闭意见合计至少一条 |
| 待客户确认 | 客户确认 | sales / admin | 已完成 | 必填客户确认人；邮件 / 微信渠道必传凭证 |
| 待客户确认 | 客户退回 | sales / admin | 整改中 | 必填退回原因 |
| 已完成 / 已跳过 / 待客户确认 | 变更重开 | admin（登记变更单） | 整改中 | 登记时自动挂一条对设计师可见的意见；计划日期从当天起重新排 |

审核通过后的去向由"客户确认模式"决定：

| 模式 | 环节 | 去向 |
|---|---|---|
| required 必须 | ② ④ | 待客户确认 |
| on_issue 有缺项时 | ① | 勾选"有缺项需客户确认"→ 待客户确认；否则 → 已完成 |
| optional 可选 | ③ | 订单勾选了"布线需客户确认"→ 待客户确认；否则 → 已完成 |

① 的"有缺项"由提交人在提交时勾选，审核人审核时可改。

【未实现】按模板校验必交交付物、缺件时强制填写缺件说明；目前"缺件说明"只是选填字段。

### 4.4 派生信息与预警

- **当前环节**：序号最小的未完成、未跳过的环节（每次环节变更后回写订单）。
- **订单预警**：已完成 / 已取消 → 无；承诺交期早于今天 → 已超期；距交期不超过 `due_soon_days`（默认 2 天）→ 即将到期；否则正常。
- **计划日期**：派单时没给计划日期的环节按模板工期自动排——第一个环节从当天起算，之后从上一环节的计划日期顺延。
- **派单提示**：④ 的计划日期晚于承诺交期时，接口返回提示，前端弹出。
- **变更提醒**：变更单生效后，受影响环节及其后未完成环节的计划日期从当天起重新排；重排后晚于承诺交期、或没填新交期，登记时给出提示。变更未完成返工期间，订单顶部显示提醒，订单列表显示"返工 N"并可筛选。
- 已完成的订单不能登记变更：变更另开新订单，新建时关联原订单。
- 【未实现】**等待方**（进行中 / 整改中 → 设计师；待审核 → 审核人；待客户确认 → 客户）。
- 【未实现】**进度**：已完成与已跳过的环节数 ÷ 4。
- 【未实现】**环节预警**：按环节计划日期判断即将到期 / 已超期。

### 4.5 事务规则

每次状态变更在同一个数据库事务内完成：状态更新 → 状态历史 → 订单进度回写 → 审计日志 → 通知。任一步失败则整体回滚。

状态更新带条件（当前状态必须与读取时一致）。两个人同时操作同一个环节时，后提交的一方收到"环节状态已变化，请刷新后重试"。

---

## 5. 环节模板初始数据

系统预置 4 条模板，代码不写死环节。模板存放在 `stage_templates` 表，订单创建时按启用中的模板生成 4 个环节实例；应用启动时按种子数据同步模板内容。目前没有模板维护界面。

| # | 代码 | 名称 | 提交人 | 客户确认 | 默认工期 | 必交交付物 |
|---|---|---|---|---|---|---|
| ① | data_check | Layout 前数据确认 | admin | 有缺项时 | 2 天 | Layout 输入核对表 |
| ② | placement | 布局完成确认 | designer / admin | 必须 | 7 天 | PCB 文件、布局图、3D 预览图 |
| ③ | routing | 布线完成确认 | designer / admin | 可选 | 7 天 | PCB 文件、DRC 报告 |
| ④ | delivery | 最终交付审核 | designer / admin | 必须 | 2 天 | Gerber、钻孔文件、坐标文件、装配图、BOM、原理图 PDF、PCB 源文件、DRC 报告、制造说明 |

表里的序号是界面上显示的序号。库里的模板序号 `seq` 是 2–5：原环节 ① 原理图定稿确认已取消，模板保留但停用，旧订单里未完成的环节 ① 标记为已跳过。界面上按订单里环节的先后顺序从 1 开始显示。

审核检查项（模板内置）。界面在环节详情里以只读清单展示，供审核人对照；【未实现】逐项勾选与留痕。

**① Layout 前数据确认**

- 原理图、网表、BOM 版本一致
- 封装与 datasheet 一致，3D 模型齐全
- 板框、安装孔、禁布区、结构图明确
- 接口位置与结构约束明确
- 叠层、阻抗、特殊工艺要求明确
- 缺项已列出并通知客户

**② 布局完成确认**

- 结构件与接口位置符合结构图
- 发热器件分布合理，散热路径可行
- 数字 / 模拟 / 电源分区清晰
- 关键器件就近，去耦电容靠近引脚
- 3D 无干涉
- 可制造、可装配（间距、方向、拼板）
- 布局说明已填写

**③ 布线完成确认**

- DRC 通过，无致命与严重错误
- 差分、等长、阻抗满足要求
- 电源与地线宽、过孔数量满足载流
- 高速信号回流路径连续
- EMC 处理（包地、滤波）到位
- 丝印、阻焊、钢网符合要求

**④ 最终交付审核**

- 交付包文件齐全，版本与源文件一致
- Gerber、钻孔、坐标与 PCB 源文件对应
- BOM、装配图、坐标三者器件一致
- 叠层与阻抗说明齐全
- 客户特殊要求逐条核对
- 文件命名与打包规范

---

## 6. 数据模型

### 6.1 约定

- 第一期用 SQLite。类型写法：`integer`（自增主键、布尔 0/1、UTC 毫秒时间戳、金额分）、`text`（字符串、日期、JSON）。
- 日期存 `YYYY-MM-DD` 文本；时间戳存 UTC 毫秒，展示按东八区。
- 金额以"分"为单位存整数，避免浮点误差。
- 不使用触发器和存储过程。
- 状态字段用字符串枚举，取值见第 4 章。
- 迁移用 Drizzle 生成（`backend/drizzle/`），应用启动时自动执行。
- 上云换 PostgreSQL 时按语义映射：自增主键 → `bigserial`，布尔 → `boolean`，时间戳 → `timestamptz`，JSON 文本 → `jsonb`。

### 6.2 账号与权限

```
users
  id                    integer PK 自增
  username              text(50) UNIQUE NOT NULL
  password_hash         text NOT NULL                  -- scrypt$<盐>$<哈希>
  real_name             text(50) NOT NULL
  phone                 text(20)
  email                 text(100)
  status                text NOT NULL DEFAULT 'active' -- active | disabled
  must_change_password  integer NOT NULL DEFAULT 0     -- 首次登录或密码被重置后为 1
  last_login_at         integer                        -- UTC 毫秒
  designer_company     text(200)                      -- 设计师自己填写的设计公司名称
  is_deleted            integer NOT NULL DEFAULT 0
  created_at, updated_at
  索引：status

roles
  id              integer PK 自增
  code            text(20) UNIQUE NOT NULL       -- admin | sales | reviewer | designer
  name            text(50) NOT NULL
  description     text
  is_system       integer NOT NULL DEFAULT 1

permissions
  id              integer PK 自增
  code            text(50) UNIQUE NOT NULL       -- 如 order:create
  name            text(50) NOT NULL
  module          text(20) NOT NULL

user_roles        (user_id FK users, role_id FK roles)  PK(user_id, role_id)        -- 删除用户或角色时级联删除
role_permissions  (role_id FK roles, permission_id FK permissions)  PK(role_id, permission_id)
```

### 6.3 客户

```
customers
  id                integer PK 自增
  code              text(20) UNIQUE NOT NULL       -- C-0001
  name              text(200) NOT NULL
  short_name        text(50)
  industry          text(50)
  level             text                            -- A | B | C
  sales_owner_id    integer FK users NOT NULL
  settlement_terms  text(100)
  nda_flag          integer NOT NULL DEFAULT 0
  status            text NOT NULL DEFAULT 'active'  -- active | inactive
  remark            text
  created_by        integer FK users
  is_deleted        integer NOT NULL DEFAULT 0
  created_at, updated_at
  索引：sales_owner_id, name

contacts
  id              integer PK 自增
  customer_id     integer FK customers NOT NULL     -- 删除客户时级联删除
  name            text(50) NOT NULL
  title           text(50)
  phone           text(20)
  email           text(100)
  wechat          text(50)
  is_primary      integer NOT NULL DEFAULT 0
  remark          text
  is_deleted      integer NOT NULL DEFAULT 0
  created_at, updated_at
  索引：customer_id

customer_followups
  id              integer PK 自增
  customer_id     integer FK customers NOT NULL     -- 删除客户时级联删除
  contact_id      integer FK contacts               -- 删除联系人时置空
  content         text NOT NULL
  followed_at     integer NOT NULL                  -- UTC 毫秒
  created_by      integer FK users NOT NULL
  created_at
  索引：customer_id
```

### 6.4 订单

```
orders                                           -- 一单 = 一块板
  id                integer PK 自增
  order_no          text(32) UNIQUE NOT NULL      -- SO-20261216-001
  customer_id       integer FK customers NOT NULL
  contact_id        integer FK contacts
  -- 项目与板卡
  project_name      text(200) NOT NULL
  board_name        text(200) NOT NULL
  layer_count       integer                        -- 层数
  board_size        text(50)                       -- 如 120×80 mm
  component_count   integer                        -- 器件数
  net_count         integer                        -- 网络数
  complexity        text                           -- low | medium | high
  eda_tool          text(50)                       -- Allegro | AD | PADS | KiCad | 其他
  design_requirements text                         -- 布局与设计要求
  stackup_requirements text                        -- 叠层、阻抗、特殊工艺
  -- 商务
  priority          text NOT NULL DEFAULT 'normal' -- normal | urgent
  order_amount_cents integer                       -- 客户金额（分）
  cost_amount_cents  integer                       -- 设计成本（分）
  payment_status    text NOT NULL DEFAULT 'unpaid' -- unpaid | partial | paid
  promised_date     text                           -- YYYY-MM-DD
  -- 人员与派单
  sales_owner_id    integer FK users NOT NULL      -- 取客户的销售负责人
  pm_owner_id       integer FK users               -- 项目负责人
  reviewer_id       integer FK users               -- 默认审核人
  designer_id       integer FK users               -- 设计师（整单一个）
  related_order_id  integer FK orders              -- 改版订单关联的原订单
  -- 状态
  status            text NOT NULL DEFAULT 'draft'  -- 取值见 4.1
  current_stage_seq integer
  resume_status     text                           -- 挂起前的状态
  suspend_reason    text
  cancel_reason     text
  routing_needs_customer_confirm integer NOT NULL DEFAULT 0
  remark            text
  created_by        integer FK users
  is_deleted        integer NOT NULL DEFAULT 0
  created_at, updated_at
  索引：customer_id, status, promised_date, sales_owner_id, designer_id
```

### 6.5 环节与审核

```
stage_templates
  id                    integer PK 自增
  code                  text(30) UNIQUE NOT NULL
  seq                   integer NOT NULL
  name                  text(50) NOT NULL
  description           text
  submit_role           text NOT NULL             -- sales | admin | designer
  customer_confirm_mode text NOT NULL             -- required | optional | on_issue | none
  default_days          integer NOT NULL
  deliverables_json     text NOT NULL             -- JSON 字符串数组
  checklist_json        text NOT NULL             -- JSON 字符串数组
  is_active             integer NOT NULL DEFAULT 1

order_stages
  id                    integer PK 自增
  order_id              integer FK orders NOT NULL          -- 删除订单时级联删除
  template_id           integer FK stage_templates NOT NULL
  seq                   integer NOT NULL                    -- 2..5（原 ① 已取消）
  name                  text(50) NOT NULL
  status                text NOT NULL DEFAULT 'not_started' -- 取值见 4.2
  round                 integer NOT NULL DEFAULT 0          -- 当前轮次
  customer_confirm_mode text NOT NULL
  planned_date          text                                -- YYYY-MM-DD
  reviewer_id           integer FK users
  started_at            integer
  last_submitted_at     integer
  internal_reviewed_at  integer
  customer_confirmed_at integer
  completed_at          integer
  has_open_issues       integer NOT NULL DEFAULT 0          -- ② 是否有缺项
  issue_note            text
  skip_reason           text
  created_at, updated_at
  UNIQUE(order_id, seq)
  索引：status

stage_submissions
  id                integer PK 自增
  order_stage_id    integer FK order_stages NOT NULL   -- 删除环节时级联删除
  round             integer NOT NULL
  submitted_by      integer FK users NOT NULL
  submit_note       text
  missing_note      text                               -- 缺件说明
  submitted_at      integer NOT NULL
  UNIQUE(order_stage_id, round)

reviews
  id                integer PK 自增
  order_stage_id    integer FK order_stages NOT NULL   -- 删除环节时级联删除
  submission_id     integer FK stage_submissions NOT NULL
  review_type       text NOT NULL                      -- internal | customer
  decision          text NOT NULL                      -- approved | rejected
  reviewer_user_id  integer FK users                   -- 内部审核人；客户确认时是代录人
  reviewer_name     text(50) NOT NULL                  -- 内部审核人姓名；客户确认时是客户确认人
  channel           text                               -- system | email | wechat | phone | meeting | other
  reason_category   text                               -- design_error | unclear_requirement | customer_change | spec_violation | other
  comment           text
  designer_note     text                               -- 退回时给设计师的说明
  evidence_file_id  integer                            -- 客户确认凭证；与 files 互相引用，不加外键
  reviewed_at       integer NOT NULL
  created_at
  索引：order_stage_id, submission_id

review_findings                                 -- 审核意见条目
  id                integer PK 自增
  order_stage_id    integer FK order_stages NOT NULL
  submission_id     integer FK stage_submissions      -- 删除提交时置空
  review_id         integer FK reviews                -- 删除审核记录时置空
  severity          text NOT NULL                     -- critical | major | minor
  content           text NOT NULL
  visibility        text NOT NULL DEFAULT 'internal'  -- internal | customer | designer
  status            text NOT NULL DEFAULT 'open'      -- open | resolved | closed
  resolution_note   text
  created_by        integer FK users NOT NULL
  created_at
  resolved_by       integer FK users
  resolved_at       integer
  closed_by         integer FK users
  closed_at         integer
  索引：order_stage_id, status

stage_histories
  id                integer PK 自增
  order_id          integer FK orders NOT NULL        -- 删除订单时级联删除
  order_stage_id    integer FK order_stages           -- 删除环节时置空
  from_status       text(20)
  to_status         text(20) NOT NULL
  action            text(30) NOT NULL                 -- create | submit | assign | suspend | resume | cancel | start | skip | resubmit | approve | reject | confirm | customer_reject | reopen | change
  operator_id       integer FK users NOT NULL
  remark            text
  created_at
  索引：(order_id, created_at)

order_changes                                    -- 变更单
  id                    integer PK 自增
  order_id              integer FK orders NOT NULL          -- 删除订单时级联删除
  seq                   integer NOT NULL                    -- 订单内第几次变更
  type                  text NOT NULL                       -- schematic | requirement | other
  description           text NOT NULL
  previous_promised_date text
  new_promised_date     text
  created_by            integer FK users NOT NULL
  created_at, updated_at
  UNIQUE(order_id, seq)

order_change_stages                               -- 变更影响到的环节
  change_id            integer FK order_changes NOT NULL   -- 删除变更时级联删除
  order_stage_id       integer FK order_stages NOT NULL    -- 删除环节时级联删除
  PK(change_id, order_stage_id)
```

### 6.6 文件

```
files
  id                integer PK 自增
  order_id          integer FK orders NOT NULL          -- 删除订单时级联删除
  order_stage_id    integer FK order_stages             -- 订单级资料为空；删除环节时置空
  submission_id     integer FK stage_submissions        -- 随提交归档后绑定到轮次；删除提交时置空
  finding_id        integer FK review_findings          -- 意见附件；删除意见时置空
  review_id         integer                             -- 审核记录的截图附件、客户确认凭证；与 reviews 互相引用，不加外键
  change_id         integer FK order_changes            -- 变更单附件；删除变更时置空
  category          text NOT NULL                       -- input | deliverable | evidence | attachment | other
  original_name     text(255) NOT NULL
  relative_path     text(500)                           -- 预留：文件夹上传时的相对路径；当前写入的值与 storage_key 相同
  file_ext          text(20)
  file_size         integer NOT NULL
  sha256            text(64) NOT NULL
  storage_key       text(500) NOT NULL
  version           integer NOT NULL DEFAULT 1
  is_latest         integer NOT NULL DEFAULT 1
  uploaded_by       integer FK users NOT NULL
  uploaded_at       integer NOT NULL
  is_deleted        integer NOT NULL DEFAULT 0
  deleted_by        integer FK users
  deleted_at        integer

索引：
  (order_id, sha256)                               -- 重复检测
  (order_id, order_stage_id, category, original_name)   -- 版本键
  submission_id
```

### 6.7 系统

```
audit_logs
  id            integer PK 自增
  actor_id      integer FK users                    -- 删除用户时置空
  actor_name    text(50)
  action        text(50) NOT NULL                   -- 如 order.assign、stage.approve、file.download
  entity_type   text(30) NOT NULL
  entity_id     integer
  before_json   text                                -- JSON
  after_json    text                                -- JSON
  ip            text(45)
  user_agent    text(300)
  created_at    integer NOT NULL
  索引：(entity_type, entity_id), actor_id, created_at

notifications
  id            integer PK 自增
  user_id       integer FK users NOT NULL           -- 删除用户时级联删除
  type          text(30) NOT NULL
  title         text(200) NOT NULL
  content       text
  link_url      text(300)
  is_read       integer NOT NULL DEFAULT 0
  read_at       integer
  created_at
  索引：(user_id, is_read)

sys_configs
  key           text PK
  value         text NOT NULL
  description   text(200)
  updated_by    integer FK users
  updated_at

sequences
  seq_key       text PK                             -- 如 SO-20261216、C、V
  current_value integer NOT NULL DEFAULT 0
```

初始配置：`sales_data_scope=own`、`max_upload_mb=1024`、`due_soon_days=2`、`order_no_prefix=SO`（`order_no_prefix` 目前没有被读取，订单号前缀写死为 `SO`）。

---

## 7. 接口清单

约定：前缀 `/api`；JSON；分页返回 `{ items, total, page, pageSize }`（默认每页 20，最大 200）；错误返回 `{ error: { code, message, details? } }`；未登录 401，无权限 403。

通用规则：

- 登录态是 httpOnly Cookie `oms_token`（JWT），默认 12 小时。
- 写操作必须带请求头 `X-Requested-With`，否则 403。
- 首次登录或密码被重置后，除 `/auth/me`、`/auth/password`、`/auth/profile`、`/auth/logout` 外的接口都返回 403 `MUST_CHANGE_PASSWORD`。
- 错误代码：`VALIDATION_ERROR`（400）、`BAD_REQUEST`（400）、`UNAUTHORIZED`（401）、`FORBIDDEN`（403）、`NOT_FOUND`（404）、`CONFLICT`（409）、`FILE_TOO_LARGE`（413）、`TOO_MANY_ATTEMPTS`（429）、`INTERNAL_ERROR`（500）。

| 分类 | 方法与路径 | 说明 | 权限 | 状态 |
|---|---|---|---|---|
| 认证 | POST `/auth/login` | 登录；连续 5 次失败锁定 15 分钟 | 公开 | 已实现 |
| 认证 | POST `/auth/logout` | 登出 | 登录用户 | 已实现 |
| 认证 | GET `/auth/me` | 当前用户、角色与权限点 | 登录用户 | 已实现 |
| 认证 | PUT `/auth/password` | 修改密码 | 登录用户 | 已实现 |
| 认证 | PUT `/auth/profile` | 设计师填写设计公司名称 | designer | 已实现 |
| 用户 | GET / POST `/users` | 用户列表 / 新建（首次登录须改密） | system:users | 已实现 |
| 用户 | PUT `/users/{id}` | 编辑、停用 / 启用、重置密码 | system:users | 已实现 |
| 用户 | PUT `/users/{id}/roles` | 分配角色 | system:users | 已实现 |
| 角色 | GET `/roles` | 角色与权限点 | 登录用户 | 已实现 |
| 角色 | PUT `/roles/{id}/permissions` | 配置角色权限 | system:roles | 已实现 |
| 客户 | GET / POST `/customers` | 列表 / 新建 | customer:view / create | 已实现 |
| 客户 | GET / PUT / DELETE `/customers/{id}` | 详情 / 编辑 / 删除（有未取消订单时不可删） | 按数据范围 | 已实现 |
| 客户 | GET / POST `/customers/{id}/contacts` | 联系人 | 按数据范围 | 已实现 |
| 客户 | PUT / DELETE `/contacts/{id}` | 编辑 / 删除联系人 | contact:manage | 已实现 |
| 客户 | GET / POST `/customers/{id}/followups` | 跟进记录 | 按数据范围 | 已实现 |
| 客户 | GET `/customers/{id}/orders` | 客户订单历史 | order:view | 已实现 |
| 订单 | GET / POST `/orders` | 列表（筛选、分页、排序）/ 新建 | order:view / create | 已实现 |
| 订单 | GET `/orders/export` | 导出 Excel | order:export | 未实现 |
| 订单 | GET / PUT `/orders/{id}` | 详情 / 编辑 | order:view / edit | 已实现 |
| 订单 | POST `/orders/{id}/submit` | 草稿提交 | order:edit | 已实现 |
| 订单 | POST `/orders/{id}/assign` | 派单 / 重新派单（设计师、负责人、默认审核人、各环节审核人、计划日期），返回 `warnings` | order:assign | 已实现 |
| 订单 | POST `/orders/{id}/suspend` | 挂起 | order:suspend | 已实现 |
| 订单 | POST `/orders/{id}/resume` | 恢复 | order:suspend | 已实现 |
| 订单 | POST `/orders/{id}/cancel` | 取消 | order:cancel | 已实现 |
| 订单 | GET `/orders/trash` | 回收站列表（已取消的订单，含取消原因、取消人、取消时间；关键词、分页） | order:cancel | 已实现 |
| 订单 | POST `/orders/{id}/restore` | 从回收站恢复，回到取消前的状态 | order:cancel | 已实现 |
| 订单 | DELETE `/orders/{id}` | 彻底删除回收站里的订单，物理文件一并删除 | order:purge | 已实现 |
| 订单 | GET `/orders/{id}/timeline` | 时间轴（最近 200 条） | order:view | 已实现 |
| 订单 | GET / POST `/orders/{id}/changes` | 变更单列表 / 登记变更（只有管理员），返回 `warnings` | order:view / 管理员 | 已实现 |
| 环节 | GET `/orders/{id}/stages` | 各环节及提交、审核、意见、文件 | order:view | 已实现 |
| 环节 | POST `/orders/{id}/stages/{seq}/start` | 开始 | stage:start | 已实现 |
| 环节 | POST `/orders/{id}/stages/{seq}/skip` | 跳过 | stage:skip | 已实现 |
| 环节 | POST `/orders/{id}/stages/{seq}/submit` | 提交 / 重新提交 | stage:submit | 已实现 |
| 环节 | POST `/orders/{id}/stages/{seq}/review` | 内部审核（可带截图附件；退回时必填给设计师的说明，可附意见） | stage:review | 已实现 |
| 环节 | POST `/orders/{id}/stages/{seq}/confirm` | 代录客户确认 | stage:confirm | 已实现 |
| 意见 | GET / POST `/stages/{stageId}/findings` | 意见列表 / 新增（可带附件） | order:view / finding:create | 已实现 |
| 意见 | PUT `/findings/{id}/resolve` | 填写整改说明 | finding:resolve | 已实现 |
| 意见 | PUT `/findings/{id}/close` | 关闭 | finding:close | 已实现 |
| 文件 | POST `/orders/{id}/files` | 上传（multipart；字段 `category`、`stageSeq`，文件字段 `files`，单次最多 20 个） | file:upload | 已实现 |
| 文件 | GET `/orders/{id}/files` | 订单全部文件（含历史版本） | file:download | 已实现 |
| 文件 | POST `/orders/{id}/files/copy` | 把关联订单的一份最新输入资料或交付物复制到本订单 | file:upload | 已实现 |
| 文件 | GET `/files/{id}/download` | 下载（记日志） | file:download | 已实现 |
| 文件 | GET `/files/{id}/preview` | 在线预览（图片、PDF；记日志） | file:download | 已实现 |
| 文件 | GET `/files/{id}/versions` | 同一文件的全部版本 | order:view | 未实现（版本信息已含在文件列表里） |
| 文件 | GET `/submissions/{id}/zip` | 按轮次打包 | file:download | 未实现 |
| 文件 | GET `/orders/{id}/zip` | 整单打包 | file:download | 未实现 |
| 文件 | GET `/orders/{id}/stages/{seq}/manifest` | 导出交付清单 | order:view | 未实现 |
| 文件 | DELETE `/files/{id}` | 删除未归档文件（软删除） | file:delete | 已实现 |
| 文件 | POST `/files/{id}/restore` | 从回收站恢复 | file:restore | 未实现 |
| 待办 | GET `/todos` | 待办统计与列表 | 登录用户 | 未实现 |
| 通知 | GET `/notifications` | 站内消息 | 登录用户 | 未实现（消息已在流程中写入表） |
| 通知 | PUT `/notifications/{id}/read` | 已读 | 登录用户 | 未实现 |
| 通知 | PUT `/notifications/read-all` | 全部已读 | 登录用户 | 未实现 |
| 统计 | GET `/reports/overview` | 状态分布、环节分布、超期清单 | report:view | 未实现 |
| 系统 | GET `/audit-logs` | 操作日志 | system:audit | 未实现 |
| 系统 | GET / PUT `/configs` | 系统配置 | system:config | 未实现 |
| 系统 | GET `/stage-templates` | 环节模板 | 登录用户 | 未实现（模板内容随订单和环节详情返回） |
| 系统 | GET `/health` | 健康检查 | 公开 | 已实现 |

订单列表的查询参数：`keyword`、`status`、`stage`、`customerId`、`salesOwnerId`、`pmOwnerId`、`designerId`、`promisedFrom`、`promisedTo`、`overdue`、`mine`、`changed`（有变更未完成返工）、`sort`（`created_desc` | `promised_asc` | `promised_desc`）、`page`、`pageSize`。

订单、环节、文件三个接口按数据范围裁剪返回内容：审核人和设计师看不到客户信息；设计师看不到销售、金额、备注、客户确认记录和内部意见；文件列表和下载按 2.2 的"文件"行过滤。

---

## 8. 编号规则与文件管理

文件管理是本期重点。目标：所有设计资料找得到、分得清版本、交付有依据、下载有记录。

### 8.1 编号规则

| 对象 | 规则 | 示例 | 流水键 |
|---|---|---|---|
| 订单 | `SO-` + 创建日期 + `-` + 当日 3 位流水 | SO-20261216-001 | `SO-20261216` |
| 客户 | `C-` + 4 位流水 | C-0001 | `C` |

流水号存在 `sequences` 表，在事务里原子递增。

### 8.2 文件分类与归档

| 类别 | 代码 | 归属 | 界面入口 | 说明 |
|---|---|---|---|---|
| 输入资料 | input | 订单级，或任一环节 | "文件"页签的"上传资料"；环节提交区的"上传输入资料" | 客户提供的原理图、网表、BOM、封装、结构图、要求 |
| 交付物 | deliverable | 环节 | 环节提交区拖拽上传；"文件"页签各环节卡片 | 设计师产出，管理员可代为上传 |
| 确认凭证 | evidence | 客户确认记录 | 代录客户确认弹窗（粘贴截图或添加图片） | 邮件截图、聊天记录 |
| 意见附件 | attachment | 审核意见、审核记录 | 内部审核说明、退回弹窗、添加意见弹窗（粘贴截图或添加图片） | 截图标注 |
| 其他 | other | 订单级 | 暂无 | 合同、报价等 |

设计师只能在自己负责的环节上传交付物和整改截图；其他角色不按类别限制。设计师看不到确认凭证和内部意见的附件，审核人看不到确认凭证。

订单详情的"文件"页签：

```
订单资料                                        [上传资料]
  原理图.pdf            输入资料  未提交    v2  最新    3.2 MB   12-02 16:40  王销售
1. Layout 前数据确认                           [上传交付物]
  输入核对表.xlsx       交付物    第 1 轮  v1          0.2 MB   12-02 16:40  张工
2. 布局完成确认                                [上传交付物]
  电机驱动板_v1.pcb     交付物    第 1 轮  v1  旧版本  5.1 MB   12-08 10:05  张工
  电机驱动板_v2.pcb     交付物    第 2 轮  v2  最新    5.4 MB   12-11 14:30  张工
  布局图.png            交付物    第 2 轮  v1  最新    1.1 MB   12-11 14:30  张工
  截图-20261209.png     意见附件  —        v1  最新    0.3 MB   12-09 09:12  李工
4. 最终交付审核                                [上传交付物]
  …
```

每张卡片列出该环节下的全部文件：已随提交归档的、尚未提交的、意见附件和确认凭证。回收站不显示。

### 8.3 版本规则

- **版本键** = 订单 + 环节 + 类别 + 原始文件名。同一版本键再次上传，版本号 +1，旧版本保留并标记为非最新。
- 不提供覆盖上传。文件内容一旦落盘不再修改。
- 跨轮次延续：第 2 轮上传同名文件时版本号继续递增（如 v3），同时绑定到第 2 轮。
- 文件随环节提交时绑定到当轮提交（交付物、输入资料、其他三类），绑定后不可删除；未绑定的文件可由上传人删除，管理员可删任何人的。
- 列表中显示版本号和"最新 / 旧版本"标记，可下载任意版本。

### 8.4 上传

- 支持多文件选择与拖拽上传。前端每次请求只传一个文件，单个失败不影响其他文件；失败时弹出原因，重新选择即可重试。没有进度条，按钮显示上传中。
- 单文件上限由配置项 `max_upload_mb` 控制（默认 1024 MB），启动时读取；空文件拒绝；禁止可执行扩展名（exe、bat、cmd、ps1、msi、vbs、js、dll、com、scr、jar、reg、sh）。
- 流程：流式写入临时文件并计算 sha256 → 移到正式存储位置 → 写元数据。任一步失败则清理临时文件，不留半成品；启动时清理上次中断留下的临时文件。
- 文件名只取基本名，去掉路径分隔符、控制字符和 `<>:"|?*`，最长 200 字符。
- **重复检测**：同一订单内已存在相同 sha256 的未删除文件时拒绝上传（409），并提示已有文件的名称。
- 【未实现】文件夹上传（保留相对路径）、大文件分片续传。

### 8.5 下载与打包

| 方式 | 内容 | 用途 | 状态 |
|---|---|---|---|
| 单文件 | 1 个文件 | 日常查看 | 已实现 |
| 按轮次打包 | 该轮全部交付物 + `文件清单.txt` + `提交说明.txt` | 给审核人或客户看 | 未实现 |
| 整单打包 | 输入资料 + 各环节各轮次，按目录分层 | 订单归档、交接 | 未实现 |
| 交付包 | ④ 的交付物 + `交付清单.xlsx` | 正式交付，命名 `{订单号}_{板名}_交付包_{日期}.zip` | 未实现 |

`文件清单.txt` 内容：文件名、版本、大小、sha256、上传人、上传时间。

### 8.6 预览

- 图片（png、jpg、jpeg、gif、webp、bmp）和 PDF 在浏览器内直接预览；其他类型只提供下载。SVG 能内嵌脚本，不在预览之列。
- 预览同样经过后端鉴权，响应头 `Cache-Control: private, no-store`、`X-Content-Type-Options: nosniff`。
- 【未实现】Gerber 与 3D 在线预览、预览水印（用户名 + 时间）。

### 8.7 交付清单【未实现】

环节 ④ 提交时生成交付清单（Excel）：文件名、版本、大小、sha256、上传人、提交时间。客户确认记录关联到该轮提交，所以清单就是"客户确认了哪些文件"的证据。

### 8.8 权限与保密

- 下载与预览都要通过订单查看权限和 `file:download` 校验。
- 每次下载、预览写审计日志：人、时间、IP、文件名、版本。
- 文件存储目录不作为静态目录对外暴露，所有文件都经后端读取；下载一律用附件方式（`Content-Disposition: attachment`）。
- 存储键来自文件名等外部输入，落盘前校验不越出存储根目录。

### 8.9 回收站

- 删除是软删除，记录删除人和时间；已删除的文件不再出现在文件列表和重复检测里。
- 【未实现】回收站列表与恢复（`file:restore` 权限点已预留）。

### 8.10 存储与备份

- 存储键：环节文件 `orders/{订单号}/stage-{n}/r{轮次}/v{版本}/{随机串}_{原文件名}`；订单级资料 `orders/{订单号}/order/v{版本}/{随机串}_{原文件名}`。`r{轮次}` 为文件上传时该环节的下一轮。
- 上传临时文件放在数据目录的 `tmp/` 下。
- 存储接口：`commit`（临时文件移到正式位置）、`createReadStream`、`exists`、`remove`。现在只有本地磁盘实现。
- 【未实现】文件目录每日增量备份（与数据库备份同一任务）、容量统计（总量、按订单）、跨订单文件名搜索。

---

## 9. 技术实现

### 9.1 依赖

| 端 | 选型 |
|---|---|
| 后端 | Node.js 24、TypeScript 7、Fastify 5、Zod 4、Drizzle ORM、better-sqlite3（预编译二进制） |
| 后端辅助 | `@fastify/cookie`、`@fastify/jwt`、`@fastify/multipart`、`@fastify/static` |
| 前端 | React 18.3、TypeScript、Vite 8、Ant Design 5、TanStack Query 5、React Router 6、dayjs |
| 测试 | Vitest（状态机单元测试、接口集成测试）；端到端冒烟测试用 playwright-core 驱动本机 Edge |

- 密码哈希用 Node 内置 `crypto.scrypt`，不引入原生依赖。
- 【未实现】Excel 导出（exceljs）、打包下载（archiver）。

### 9.2 目录结构

```
01claude/
├─ docs/
├─ backend/
│  ├─ src/
│  │  ├─ server.ts                 启动入口
│  │  ├─ app.ts                    Fastify 装配（迁移、种子、插件、路由、托管前端）
│  │  ├─ config.ts                 环境变量
│  │  ├─ db/
│  │  │  ├─ schema/                Drizzle 表定义（按模块）
│  │  │  ├─ index.ts               连接
│  │  │  ├─ migrate.ts
│  │  │  ├─ seed.ts                权限点、角色、环节模板、系统配置、管理员账号
│  │  │  └─ seed-cli.ts
│  │  ├─ core/
│  │  │  ├─ auth.ts                JWT 校验与登录用户
│  │  │  ├─ rbac.ts                权限守卫
│  │  │  ├─ scope.ts               数据范围
│  │  │  ├─ audit.ts               审计
│  │  │  ├─ notify.ts              站内消息
│  │  │  ├─ errors.ts              统一异常
│  │  │  ├─ pagination.ts          分页
│  │  │  ├─ password.ts            scrypt 哈希
│  │  │  ├─ sequence.ts            编号流水
│  │  │  ├─ config.ts              系统配置读取
│  │  │  ├─ datetime.ts            东八区日期计算
│  │  │  └─ storage.ts             存储接口 + 本地实现
│  │  ├─ modules/
│  │  │  ├─ auth/  iam/  customer/  order/
│  │  │  ├─ workflow/              环节、提交、审核、确认、意见、状态机
│  │  │  └─ file/                  上传、下载、预览、版本、归档绑定
│  │  └─ （待建）notification/  report/  system/  jobs/
│  ├─ drizzle/                     迁移文件
│  ├─ tests/
│  └─ package.json
├─ frontend/
│  ├─ src/
│  │  ├─ api/                      接口封装（client.ts、index.ts）
│  │  ├─ components/               AppLayout、FileTable、FileUploader、CommentInput
│  │  ├─ pages/                    登录、改密、订单、客户、用户、个人资料；order/StagePanel
│  │  ├─ auth.tsx                  登录状态与权限判断
│  │  ├─ format.ts                 字典文案与格式化
│  │  ├─ types.ts                  接口数据类型
│  │  └─ App.tsx  main.tsx  index.css
│  ├─ e2e/                         端到端冒烟测试（run.ts、smoke.mjs）
│  └─ package.json
└─ README.md

运行时数据（不入代码仓库）：D:\pcb-oms-data\
  ├─ db/oms.sqlite
  ├─ files/orders/...
  ├─ tmp/                          上传临时文件
  ├─ backups/                      （备份脚本未实现）
  └─ .jwt-secret                   自动生成的 JWT 密钥
```

### 9.3 关键实现约定

- **认证**：JWT 放在 httpOnly Cookie `oms_token`，`SameSite=Strict`；会话时长取 `SESSION_HOURS`（默认 12 小时）。写操作要求请求头带 `X-Requested-With`，防跨站请求伪造。登录连续失败 5 次锁定 15 分钟（进程内计数，重启清零）。首次登录或密码被重置后强制改密。JWT 密钥取 `JWT_SECRET`，未设置时在数据目录生成并保存 `.jwt-secret`。
- **权限**：每个路由声明所需权限点（`requirePerm`），统一守卫检查；数据范围在查询层注入过滤条件；资源级校验（如"只能审核分配给自己的环节""只能删除自己上传的文件"）在服务层完成。
- **状态机**：`state-machine.ts` 是纯函数（当前状态 + 操作 + 上下文 → 下一状态），前置条件、权限、数据写入在服务层。业务代码不允许直接改状态字段。
- **审计**：登录、用户与角色变更、客户、订单、变更、环节动作、审核意见、文件上传 / 下载 / 预览 / 删除 / 复制都写 `audit_logs`。动作名形如 `order.assign`、`order.change`、`stage.approve`、`file.download`。
- **迁移**：应用启动时自动执行 `backend/drizzle/` 下的迁移。0002 迁移要重建 `orders` 表（去掉设计公司字段）；SQLite 在事务内重建表会级联删除子表数据，所以这份迁移先提交当前事务、关闭外键，重建后再打开外键。0004 停用已取消的环节 ① 并把旧订单里未完成的环节 ① 标记为已跳过；0005 新增变更单两张表和两个字段。
- **文件存储**：接口 `FileStorage`（`commit` / `createReadStream` / `exists` / `remove`），本地实现按存储键落盘；第二期加 S3 / OSS 实现，业务代码不动。
- **通知**：提交、审核、客户确认时在同一事务里写 `notifications` 表，不通知操作人自己。【未实现】查询接口、界面、到期提醒定时任务。
- **备份**：【未实现】SQLite 在线备份 + 文件目录增量复制到备份目录，保留 30 天；Windows 任务计划每日执行。
- **配置**：`.env` 存放端口、数据目录、数据库与文件路径、备份路径、会话时长、Cookie 安全、JWT 密钥、管理员初始密码。

---

## 10. 实施进度

| 步骤 | 内容 | 状态 | 说明 |
|---|---|---|---|
| 1 | 环境准备：安装 Git，初始化仓库 | 已完成 | |
| 2 | 后端骨架：配置、数据库、迁移、种子数据 | 已完成 | |
| 3 | 认证与权限：登录、当前用户、权限守卫、数据范围、审计 | 已完成 | |
| 4 | 主数据：用户、角色、客户、联系人 | 大部分完成 | 联系人、跟进记录有接口无界面；设计公司模块已去掉，改为设计师角色 |
| 5 | 订单：新建、编辑、列表筛选、详情、派单、挂起、取消 | 大部分完成 | 编辑有接口无界面；导出未做 |
| 6 | 审核点：状态机、提交、审核、确认、意见、历史 | 已完成 | |
| 7 | 文件：批量上传与重复检测、版本、预览、打包下载、交付清单、回收站、下载日志 | 大部分完成 | 打包下载、交付清单、回收站恢复未做 |
| 8 | 工作台、待办、通知、统计、时间轴 | 部分 | 时间轴已完成；工作台、待办、通知、统计未做 |
| 9 | 前端：按第 3 章页面实现并联调 | 大部分完成 | 已有登录、改密、订单、客户、用户、个人资料页面；工作台、待办、统计、系统管理、客户详情未做 |
| 10 | 部署：前端打包由后端托管、启动脚本、备份脚本、多机访问验证 | 部分 | 前端已由后端托管；启动脚本、备份脚本未做 |
| 11 | 验收：用真实订单走一遍，修复问题 | 未开始 | |

第一期剩余工作：

1. 订单编辑、客户编辑与详情、用户角色分配界面（接口已就绪）。
2. 文件打包下载、交付清单、回收站恢复。
3. 工作台与待办、站内通知、统计、操作日志查询。
4. 启动脚本与自动备份。
5. 用真实订单验收。

---

## 11. 待确认（细节，不影响开工）

| # | 问题 | 默认做法 |
|---|---|---|
| B1 | 用户规模 | 按内部 50 人、年 2000 单、单文件 1 GB 设计 |
| B2 | 金额与成本 | 订单金额（销售可见）与设计成本（仅管理员）两个字段，不做报价流程 |
| B3 | 设计师用的 EDA 工具 | 不限定，上传不按工具校验，只拦截可执行文件 |
| B4 | 通知渠道 | 本期仅站内消息 |
| B5 | 编号规则 | SO-YYYYMMDD-NNN；客户 C-NNNN |
| B6 | 历史数据 | 本期不导入；如需要，可加客户 Excel 导入 |
| B7 | 审核意见附件 | 意见可附图片 |
| B8 | 部署主机 | 编码完成后确认；数据目录默认 `D:\pcb-oms-data` |
| B9 | 第一期范围 | 含审核点进度与文件管理（你尚未明确回复，按此执行） |
