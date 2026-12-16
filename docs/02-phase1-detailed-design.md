# 第一期（MVP）详细设计

> 版本：v0.1｜日期：2026-12-16
> 依据：《01-需求梳理与顶层架构设计》v0.2 与当日确认的四项决策。
> 范围：内部使用、局域网部署。供应商门户、EQ 问题单、变更单、外部通知渠道、客户门户不在本期。

---

## 0. 运行环境（已核实）

| 项 | 情况 |
|---|---|
| Node.js | v24.16.0，已安装 |
| Python / Docker / PostgreSQL | 未安装 |
| Git | 未安装，编码前需要先装 |
| 磁盘 | D 盘剩余约 302 GB |
| 项目位置 | 百度同步盘目录下 |

**两个注意事项**

- **运行时数据必须放在同步盘目录之外**，例如 `D:\pcb-oms-data`（SQLite 数据库、上传文件、备份）。同步盘在文件写入时会同步，数据库文件被同步软件锁住或复制到一半时可能损坏。
- 同步盘不擅长同步 Git 的 `.git` 目录（大量小文件、频繁改动）。建议代码仓库放在同步盘之外，开始写代码前再定。

---

## 1. 本期范围与验收标准

### 1.1 做什么

| 模块 | 本期内容 |
|---|---|
| 账号与权限 | 登录、用户、角色（管理员 / 销售 / PM / 审核工程师）、功能权限、数据范围 |
| 客户 | 客户档案、联系人、跟进记录、客户订单历史 |
| 设计公司 | 简单档案（名称、联系人、能力备注），不登录 |
| 订单 | 一单 = 一块板；录入、编辑、派单、挂起 / 恢复、取消、筛选、导出 |
| 审核点 | 5 个环节的状态机、提交、审核、退回、客户确认（含代录）、审核意见、轮次、计划日期、预警 |
| 文件（重点） | 分类归档、版本、批量上传、重复检测、单文件与打包下载、在线预览、交付清单、下载日志、回收站，详见第 8 章 |
| 工作台 | 我的待办、到期与超期预警、最近动态 |
| 留痕 | 订单时间轴、系统操作日志 |
| 统计 | 订单状态分布、环节分布、超期清单（基础） |
| 运维 | 局域网部署、每日自动备份 |

### 1.2 不做什么（后续阶段）

设计公司门户、EQ 问题单、变更单、邮件 / 企业微信通知、甘特图与深度报表、报价与结算、客户门户、在线预览。

### 1.3 验收标准

1. 一笔订单能从录入、派单、5 个环节（含一次退回整改）、客户确认走到完成，全程留痕。
2. 四种角色登录后看到的菜单、数据和可执行的操作符合第 2 章的权限矩阵。
3. 环节与订单的到期预警计算正确。
4. 同一文件重复上传产生新版本，历史版本可下载，下载有日志。
5. 备份脚本能恢复出完整的数据和文件。

---

## 2. 角色与权限

### 2.1 角色

| 角色 | 代码 | 数据范围 | 典型用户 |
|---|---|---|---|
| 系统管理员 | admin | 全部 | 负责人 / IT |
| 销售 | sales | 本人负责的客户及其订单（可配置为全部） | 销售 |
| 项目经理 | pm | 全部 | 跟单 / PM |
| 审核工程师 | reviewer | 全部（只读），仅可审核分配给自己的环节 | 资深 Layout 工程师 |

### 2.2 权限矩阵

✓ = 允许；– = 不允许。

| 模块 | 操作 | admin | sales | pm | reviewer |
|---|---|---|---|---|---|
| 客户 | 查看 | ✓ | 仅自己的 | ✓ | ✓ |
| 客户 | 新建 / 编辑 | ✓ | 仅自己的 | ✓ | – |
| 客户 | 删除 | ✓ | – | – | – |
| 客户 | 联系人、跟进记录维护 | ✓ | 仅自己的 | ✓ | – |
| 订单 | 查看 | ✓ | 仅自己的 | ✓ | ✓ |
| 订单 | 新建 | ✓ | ✓ | ✓ | – |
| 订单 | 编辑基本信息（项目名、联系人、备注、金额） | ✓ | 仅自己的 | ✓ | – |
| 订单 | 编辑交期 | ✓ | 仅草稿 / 待派单 | ✓ | – |
| 订单 | 派单（设计公司、PM、审核人、计划日期） | ✓ | – | ✓ | – |
| 订单 | 挂起 / 恢复 | ✓ | – | ✓ | – |
| 订单 | 取消 | ✓ | – | 仅草稿 / 待派单 | – |
| 订单 | 导出 | ✓ | ✓ | ✓ | – |
| 环节 | 开始 / 跳过 | ✓ | – | ✓ | – |
| 环节 | 提交 | ✓ | 仅环节 ① | ✓ | – |
| 环节 | 审核（通过 / 退回） | ✓ | – | – | 仅分配给自己 |
| 环节 | 代录客户确认 | ✓ | ✓ | ✓ | – |
| 意见 | 提审核意见 | ✓ | – | ✓ | ✓ |
| 意见 | 填写整改说明 | ✓ | ✓ | ✓ | – |
| 意见 | 关闭意见 | ✓ | – | ✓ | ✓ |
| 文件 | 上传 | ✓ | ✓ | ✓ | ✓ |
| 文件 | 下载 | ✓ | ✓ | ✓ | ✓ |
| 文件 | 删除（仅本人上传且尚未提交） | ✓ | ✓ | ✓ | ✓ |
| 设计公司 | 查看 / 维护 | ✓ / ✓ | ✓ / – | ✓ / ✓ | ✓ / – |
| 金额 | 订单金额（客户侧） | ✓ | ✓ | ✓ | – |
| 金额 | 设计成本 | ✓ | – | ✓ | – |
| 统计 | 查看 | ✓ | 仅自己的 | ✓ | – |
| 系统 | 用户、角色、配置 | ✓ | – | – | – |
| 系统 | 操作日志 | ✓ | – | ✓ | – |

**关于文件删除**：文件一旦随环节提交就不可删除，只能上传新版本覆盖。这样每个轮次提交了什么始终可查。

---

## 3. 页面清单与线框

### 3.1 页面清单

| 页面 | 路由 | 可见角色 |
|---|---|---|
| 登录 | `/login` | 全部 |
| 工作台 | `/` | 全部 |
| 订单列表 | `/orders` | 全部 |
| 新建订单 | `/orders/new` | admin / sales / pm |
| 订单详情 | `/orders/:id` | 全部（按数据范围） |
| 待办中心 | `/todos` | 全部 |
| 客户列表 | `/customers` | admin / sales / pm |
| 客户详情 | `/customers/:id` | admin / sales / pm |
| 设计公司 | `/vendors` | 全部（销售与审核只读） |
| 统计 | `/reports` | admin / sales / pm |
| 系统管理 | `/system/*` | admin（操作日志 pm 可见） |

### 3.2 工作台

```
┌─ 导航 ──────────────────────────────────────────────────────────────
│  订单管理   待办   客户   设计公司   统计   系统            张工（PM）
│
│  欢迎回来，张工                                    2026-12-16 周三
│
│  待我审核 5  │  待我提交 3  │  待客户确认 4  │  已超期 2  │  3 天内到期 6
│
│  我的待办
│   ● 待审核    SO-20261201-003  电机驱动板   ③ 布局完成确认   已超期 2 天
│   ● 待提交    SO-20261205-007  采集板 V2    ② 数据确认       剩 1 天
│   ● 待确认    SO-20261202-004  电源板       ⑤ 最终交付       剩 4 天
│
│  订单状态分布                         最近动态
│   进行中   ████████████ 18             10:23 李工 审核通过 SO-20261201-003 ③
│   待验收   ████ 6                       09:41 王销售 代录客户确认 SO-20261130-001 ①
│   已完成   ██████ 9                     昨天  张工 派单 SO-20261205-007 → 某某设计
│   已挂起   ██ 2
└─────────────────────────────────────────────────────────────────────
```

### 3.3 订单列表

```
┌─ 订单管理 ──────────────────────────────────────────────────────────
│                                                   [导出]  [+ 新建订单]
│  状态 [全部 ▾]  环节 [全部 ▾]  客户 [______]  销售 [全部 ▾]  设计公司 [全部 ▾]
│  交期 [起 ~ 止]   [ ] 仅看超期   [ ] 仅看我的              [查询]  [重置]
│
│  订单号           客户       项目 / 板卡    当前环节        状态    交期      预警
│  SO-20261201-003  某某科技   电机驱动板    ③ 布局 待审核   进行中  12-20    超期 2 天
│  SO-20261128-002  某某电子   采集板 V2     ④ 布线 整改中   进行中  12-10    超期 6 天
│  SO-20261205-007  某某科技   电源板        ② 数据 未开始   进行中  12-25    正常
│
│  共 42 条                                      < 1 2 3 >   每页 20 ▾
└─────────────────────────────────────────────────────────────────────
```

### 3.4 订单详情（核心页面）

```
┌─ 订单详情 ──────────────────────────────────────────────────────────
│  ← 返回   SO-20261201-003   电机驱动板               [编辑] [挂起] [更多]
│  客户 某某科技 │ 销售 王销售 │ PM 张工 │ 设计公司 某某设计 │ 审核 李工
│  状态 进行中 │ 承诺交期 2026-12-20（剩 4 天）│ 加急
│
│  ① 原理图定稿 ✓ ── ② 数据确认 ✓ ── ③ 布局 ● 待审核 ── ④ 布线 ○ ── ⑤ 交付 ○
│     12-03 完成       12-06 完成      第 2 轮
│
│  [基本信息]   [进度与审核]   [文件]   [时间轴]
│
│  当前环节：③ 布局完成确认      第 2 轮      计划 12-12（已超期 2 天）
│  提交：张工（代设计公司）  12-11 14:30
│  说明：按意见调整了电源模块位置
│  交付物：电机驱动板_v2.pcb   布局图.pdf   3D预览.png         [打包下载]
│
│  审核人：李工                                        [通过]  [退回]
│
│  审核意见
│   严重   电源模块距离接口过远，请移至板边        待整改   李工  12-11
│   建议   丝印 L3 与过孔重叠                      待整改   李工  12-11
│   [+ 添加意见]
│
│  历史轮次：第 1 轮  12-08 提交 → 12-09 退回（3 条意见）         [展开]
└─────────────────────────────────────────────────────────────────────
```

"进度与审核"页签列出全部 5 个环节，当前环节展开，其余折叠显示结果摘要。操作区随状态和角色变化：

| 环节状态 | 谁操作 | 操作区内容 |
|---|---|---|
| 未开始 | PM | [开始] [跳过] |
| 进行中 | PM（环节 ① 销售也可） | 上传交付物、提交说明、[提交审核]；缺少必交件时提示并要求填写缺件说明 |
| 待审核 | 审核人 | 意见列表、[通过] [退回]；非审核人看到"等待某某审核" |
| 待客户确认 | 销售 / PM | [代录客户确认]：结论、客户确认人、渠道、凭证、备注 |
| 整改中 | PM（环节 ① 销售也可） | 逐条填写整改说明、重新上传、[重新提交] |
| 已完成 / 已跳过 | – | 结论、审核人、时间、意见关闭情况 |

---

## 4. 状态机

### 4.1 订单状态

| 状态 | 含义 | 进入方式 |
|---|---|---|
| draft 草稿 | 信息未录完 | 新建 |
| pending_assign 待派单 | 已录入，未派单 | 销售 / PM 提交 |
| in_progress 进行中 | 环节在推进 | 派单后；随环节动作自动维护 |
| pending_accept 待验收 | ⑤ 已通过内部审核，等客户确认 | ⑤ 审核通过 |
| completed 已完成 | ⑤ 客户确认 | ⑤ 客户确认 |
| suspended 已挂起 | 暂停 | 挂起（记录挂起前状态与原因） |
| cancelled 已取消 | 终止 | 取消（记录原因） |

订单级操作：

| 操作 | 允许的起始状态 | 权限 | 必填 |
|---|---|---|---|
| 提交 | 草稿 | sales / pm / admin | – |
| 派单 | 待派单 | pm / admin | 设计公司、PM、审核人、各环节计划日期 |
| 挂起 | 进行中、待验收 | pm / admin | 原因 |
| 恢复 | 已挂起 | pm / admin | – |
| 取消 | 草稿、待派单（pm）；任何未完成状态（admin） | pm / admin | 原因 |

### 4.2 环节状态

| 状态 | 含义 |
|---|---|
| not_started 未开始 | 尚未开始 |
| in_progress 进行中 | 设计方在做（PM 代为标记） |
| pending_review 待审核 | 已提交，等内部审核 |
| pending_confirm 待客户确认 | 内部审核通过，等客户确认 |
| rework 整改中 | 被退回 |
| completed 已完成 | 通过（含客户确认，如需要） |
| skipped 已跳过 | 不适用 |

### 4.3 环节流转

| 当前状态 | 操作 | 触发人 | 下一状态 | 守卫条件 |
|---|---|---|---|---|
| 未开始 | 开始 | pm | 进行中 | ③ 需 ①② 都已完成或跳过；④ 需 ③ 完成；⑤ 需 ④ 完成 |
| 未开始 | 跳过 | pm | 已跳过 | 必填原因；⑤ 不允许跳过 |
| 进行中 | 提交 | pm（① 允许 sales） | 待审核 | 至少一个交付物；缺必交件时必填缺件说明 |
| 整改中 | 重新提交 | pm（① 允许 sales） | 待审核，轮次 +1 | 不存在"待整改"状态的审核意见 |
| 待审核 | 审核通过 | reviewer / admin | 待客户确认 或 已完成 | 不存在未关闭的致命 / 严重意见 |
| 待审核 | 退回 | reviewer / admin | 整改中 | 必填退回原因分类和至少一条审核意见 |
| 待客户确认 | 客户确认 | sales / pm / admin | 已完成 | 必填客户确认人；邮件 / 微信渠道必传凭证 |
| 待客户确认 | 客户退回 | sales / pm / admin | 整改中 | 必填退回原因 |

审核通过后的去向由"客户确认模式"决定：

| 模式 | 环节 | 去向 |
|---|---|---|
| required 必须 | ① ③ ⑤ | 待客户确认 |
| on_issue 有缺项时 | ② | 审核人勾选"有缺项需客户确认"→ 待客户确认；否则 → 已完成 |
| optional 可选 | ④ | 订单勾选了"布线需客户确认"→ 待客户确认；否则 → 已完成 |

### 4.4 派生信息与预警

- **当前环节**：序号最小的未完成、未跳过的环节。
- **等待方**：进行中 / 整改中 → 设计公司；待审核 → 审核人；待客户确认 → 客户。
- **进度**：已完成与已跳过的环节数 ÷ 5。
- **环节预警**：距计划日期 ≤ 2 天且未完成 → 即将到期；已过计划日期且未完成 → 已超期。
- **订单预警**：对承诺交期用同一规则。
- 派单时若 ⑤ 的计划日期晚于承诺交期，弹出提示。

### 4.5 事务规则

每次状态变更在同一个数据库事务内完成：状态更新 → 状态历史 → 审计日志 → 通知。任一步失败则整体回滚。

---

## 5. 环节模板初始数据

系统预置 5 条模板，代码不写死环节。默认工期为自然日，可在系统配置中调整。

| # | 代码 | 名称 | 提交人 | 客户确认 | 默认工期 | 必交交付物 |
|---|---|---|---|---|---|---|
| ① | schematic_confirm | 原理图定稿确认 | sales / pm（代客户） | 必须 | 2 天 | 原理图源文件、原理图 PDF |
| ② | data_check | Layout 前数据确认 | pm | 有缺项时 | 2 天 | Layout 输入核对表 |
| ③ | placement | 布局完成确认 | pm（代设计公司） | 必须 | 7 天 | PCB 文件、布局图、3D 预览图 |
| ④ | routing | 布线完成确认 | pm（代设计公司） | 可选 | 7 天 | PCB 文件、DRC 报告 |
| ⑤ | delivery | 最终交付审核 | pm | 必须 | 2 天 | Gerber、钻孔文件、坐标文件、装配图、BOM、原理图 PDF、PCB 源文件、DRC 报告、制造说明 |

审核检查项（模板内置，审核时逐项勾选）：

**① 原理图定稿确认**

- 是客户定稿版本，版本号与日期已标注
- 与项目需求一致，无缺页
- 器件封装齐全，Layout 可实现
- ERC 无致命错误
- 疑问已向客户提出并得到答复

**② Layout 前数据确认**

- 原理图、网表、BOM 版本一致
- 封装与 datasheet 一致，3D 模型齐全
- 板框、安装孔、禁布区、结构图明确
- 接口位置与结构约束明确
- 叠层、阻抗、特殊工艺要求明确
- 缺项已列出并通知客户

**③ 布局完成确认**

- 结构件与接口位置符合结构图
- 发热器件分布合理，散热路径可行
- 数字 / 模拟 / 电源分区清晰
- 关键器件就近，去耦电容靠近引脚
- 3D 无干涉
- 可制造、可装配（间距、方向、拼板）
- 布局说明已填写

**④ 布线完成确认**

- DRC 通过，无致命与严重错误
- 差分、等长、阻抗满足要求
- 电源与地线宽、过孔数量满足载流
- 高速信号回流路径连续
- EMC 处理（包地、滤波）到位
- 丝印、阻焊、钢网符合要求

**⑤ 最终交付审核**

- 交付包文件齐全，版本与源文件一致
- Gerber、钻孔、坐标与 PCB 源文件对应
- BOM、装配图、坐标三者器件一致
- 叠层与阻抗说明齐全
- 客户特殊要求逐条核对
- 文件命名与打包规范

---

## 6. 数据模型

### 6.1 约定

- 类型用数据库中立写法：`bigint`、`varchar(n)`、`text`、`bool`、`date`、`timestamp`、`json`。
- 所有主表带 `created_at`、`updated_at`；业务主表带 `is_deleted`（软删除）。
- 时间存 UTC，展示按东八区。
- 金额以"分"为单位存整数，避免浮点误差。
- 不使用触发器和存储过程。
- 状态字段用字符串枚举，取值见第 4 章。

### 6.2 账号与权限

```
users
  id              bigint PK
  username        varchar(50) UNIQUE NOT NULL
  password_hash   text NOT NULL                     -- scrypt
  real_name       varchar(50) NOT NULL
  phone           varchar(20)
  email           varchar(100)
  status          varchar(10) NOT NULL DEFAULT 'active'    -- active | disabled
  last_login_at   timestamp
  created_at, updated_at, is_deleted

roles
  id              bigint PK
  code            varchar(20) UNIQUE NOT NULL       -- admin | sales | pm | reviewer
  name            varchar(50) NOT NULL
  description     text
  is_system       bool NOT NULL DEFAULT true

permissions
  id              bigint PK
  code            varchar(50) UNIQUE NOT NULL       -- 如 order:create
  name            varchar(50) NOT NULL
  module          varchar(20) NOT NULL

user_roles        (user_id FK, role_id FK)  PK(user_id, role_id)
role_permissions  (role_id FK, permission_id FK)  PK(role_id, permission_id)
```

### 6.3 客户与设计公司

```
customers
  id              bigint PK
  code            varchar(20) UNIQUE NOT NULL       -- C-0001
  name            varchar(200) NOT NULL
  short_name      varchar(50)
  industry        varchar(50)
  level           varchar(5)                        -- A | B | C
  sales_owner_id  bigint FK users NOT NULL
  settlement_terms varchar(100)
  nda_flag        bool NOT NULL DEFAULT false
  status          varchar(10) NOT NULL DEFAULT 'active'    -- active | inactive
  remark          text
  created_by, created_at, updated_at, is_deleted

contacts
  id              bigint PK
  customer_id     bigint FK customers NOT NULL
  name            varchar(50) NOT NULL
  title           varchar(50)
  phone           varchar(20)
  email           varchar(100)
  wechat          varchar(50)
  is_primary      bool NOT NULL DEFAULT false
  remark          text
  is_deleted

customer_followups
  id              bigint PK
  customer_id     bigint FK customers NOT NULL
  contact_id      bigint FK contacts
  content         text NOT NULL
  followed_at     timestamp NOT NULL
  created_by      bigint FK users NOT NULL
  created_at

vendors                                          -- 设计公司
  id              bigint PK
  code            varchar(20) UNIQUE NOT NULL       -- V-001
  name            varchar(200) NOT NULL
  contact_name    varchar(50)
  contact_phone   varchar(20)
  contact_email   varchar(100)
  capabilities    text                              -- 擅长领域、工具、层数等
  status          varchar(10) NOT NULL DEFAULT 'active'
  remark          text
  created_at, updated_at, is_deleted
```

### 6.4 订单

```
orders                                           -- 一单 = 一块板
  id                bigint PK
  order_no          varchar(32) UNIQUE NOT NULL    -- SO-20261216-001
  customer_id       bigint FK customers NOT NULL
  contact_id        bigint FK contacts
  -- 项目与板卡
  project_name      varchar(200) NOT NULL
  board_name        varchar(200) NOT NULL
  layer_count       int                            -- 层数
  board_size        varchar(50)                    -- 如 120×80 mm
  component_count   int                            -- 器件数
  net_count         int                            -- 网络数
  complexity        varchar(10)                    -- low | medium | high
  eda_tool          varchar(50)                    -- Allegro | AD | PADS | KiCad | 其他
  design_requirements text                         -- 布局与设计要求
  stackup_requirements text                        -- 叠层、阻抗、特殊工艺
  -- 商务
  priority          varchar(10) NOT NULL DEFAULT 'normal'   -- normal | urgent
  order_amount_cents bigint                        -- 客户金额（分）
  cost_amount_cents  bigint                        -- 设计成本（分）
  payment_status    varchar(10) NOT NULL DEFAULT 'unpaid'  -- unpaid | partial | paid
  promised_date     date                           -- 承诺交期
  -- 人员与派单
  sales_owner_id    bigint FK users NOT NULL
  pm_owner_id       bigint FK users
  reviewer_id       bigint FK users                -- 默认审核人
  vendor_id         bigint FK vendors              -- 设计公司
  -- 状态
  status            varchar(20) NOT NULL DEFAULT 'draft'
  current_stage_seq int
  resume_status     varchar(20)                    -- 挂起前的状态
  suspend_reason    text
  cancel_reason     text
  routing_needs_customer_confirm bool NOT NULL DEFAULT false
  remark            text
  created_by, created_at, updated_at, is_deleted

索引：customer_id, status, promised_date, sales_owner_id, vendor_id
```

### 6.5 环节与审核

```
stage_templates
  id                    bigint PK
  code                  varchar(30) UNIQUE NOT NULL
  seq                   int NOT NULL
  name                  varchar(50) NOT NULL
  description           text
  submit_role           varchar(20) NOT NULL       -- sales | pm
  customer_confirm_mode varchar(10) NOT NULL       -- required | optional | on_issue | none
  default_days          int NOT NULL
  deliverables_json     json NOT NULL              -- 必交交付物清单
  checklist_json        json NOT NULL              -- 审核检查项
  is_active             bool NOT NULL DEFAULT true

order_stages
  id                    bigint PK
  order_id              bigint FK orders NOT NULL
  template_id           bigint FK stage_templates NOT NULL
  seq                   int NOT NULL               -- 1..5
  name                  varchar(50) NOT NULL
  status                varchar(20) NOT NULL DEFAULT 'not_started'
  round                 int NOT NULL DEFAULT 0     -- 当前轮次
  customer_confirm_mode varchar(10) NOT NULL
  planned_date          date
  reviewer_id           bigint FK users
  started_at            timestamp
  last_submitted_at     timestamp
  internal_reviewed_at  timestamp
  customer_confirmed_at timestamp
  completed_at          timestamp
  has_open_issues       bool NOT NULL DEFAULT false   -- ② 是否有缺项
  issue_note            text
  skip_reason           text
  created_at, updated_at
  UNIQUE(order_id, seq)

stage_submissions
  id                bigint PK
  order_stage_id    bigint FK order_stages NOT NULL
  round             int NOT NULL
  submitted_by      bigint FK users NOT NULL
  submit_note       text
  missing_note      text                            -- 缺件说明
  submitted_at      timestamp NOT NULL

reviews
  id                bigint PK
  order_stage_id    bigint FK order_stages NOT NULL
  submission_id     bigint FK stage_submissions NOT NULL
  review_type       varchar(10) NOT NULL            -- internal | customer
  decision          varchar(10) NOT NULL            -- approved | rejected
  reviewer_user_id  bigint FK users                 -- 客户确认人可能不是系统用户
  reviewer_name     varchar(50) NOT NULL
  channel           varchar(10)                     -- system | email | wechat | phone | meeting | other
  reason_category   varchar(30)                     -- 退回原因：design_error | unclear_requirement | customer_change | spec_violation | other
  comment           text
  evidence_file_id  bigint FK files
  reviewed_at       timestamp NOT NULL
  created_at

review_findings                                 -- 审核意见条目
  id                bigint PK
  order_stage_id    bigint FK order_stages NOT NULL
  submission_id     bigint FK stage_submissions
  review_id         bigint FK reviews
  severity          varchar(10) NOT NULL            -- critical | major | minor
  content           text NOT NULL
  visibility        varchar(10) NOT NULL DEFAULT 'internal'   -- internal | customer | vendor
  status            varchar(10) NOT NULL DEFAULT 'open'       -- open | resolved | closed
  resolution_note   text
  created_by        bigint FK users NOT NULL
  created_at
  resolved_by       bigint FK users
  resolved_at       timestamp
  closed_by         bigint FK users
  closed_at         timestamp

stage_histories
  id                bigint PK
  order_id          bigint FK orders NOT NULL
  order_stage_id    bigint FK order_stages
  from_status       varchar(20)
  to_status         varchar(20) NOT NULL
  action            varchar(30) NOT NULL
  operator_id       bigint FK users NOT NULL
  remark            text
  created_at
```

### 6.6 文件

```
files
  id                bigint PK
  order_id          bigint FK orders NOT NULL
  order_stage_id    bigint FK order_stages          -- 订单级资料为空
  submission_id     bigint FK stage_submissions     -- 提交后绑定到轮次
  finding_id        bigint FK review_findings       -- 意见附件
  review_id         bigint FK reviews               -- 客户确认凭证
  category          varchar(20) NOT NULL            -- input | deliverable | evidence | attachment | other
  original_name     varchar(255) NOT NULL
  relative_path     varchar(500)                    -- 文件夹上传时的相对路径（第二优先级）
  file_ext          varchar(20)
  file_size         bigint NOT NULL
  sha256            varchar(64) NOT NULL
  storage_key       varchar(500) NOT NULL
  version           int NOT NULL DEFAULT 1
  is_latest         bool NOT NULL DEFAULT true
  uploaded_by       bigint FK users NOT NULL
  uploaded_at       timestamp NOT NULL
  is_deleted        bool NOT NULL DEFAULT false
  deleted_by        bigint FK users
  deleted_at        timestamp

索引：
  (order_id, sha256)                               -- 重复检测
  (order_id, order_stage_id, category, original_name)   -- 版本键
  (order_id, submission_id)
```

### 6.7 系统

```
audit_logs
  id            bigint PK
  actor_id      bigint FK users
  actor_name    varchar(50)
  action        varchar(50) NOT NULL
  entity_type   varchar(30) NOT NULL
  entity_id     bigint NOT NULL
  before_json   json
  after_json    json
  ip            varchar(45)
  user_agent    varchar(300)
  created_at    timestamp NOT NULL

notifications
  id            bigint PK
  user_id       bigint FK users NOT NULL
  type          varchar(30) NOT NULL
  title         varchar(200) NOT NULL
  content       text
  link_url      varchar(300)
  is_read       bool NOT NULL DEFAULT false
  created_at, read_at

sys_configs
  key           varchar(50) PK
  value         text NOT NULL
  description   varchar(200)
  updated_by    bigint FK users
  updated_at

sequences
  seq_key       varchar(50) PK                     -- 如 SO-20261216
  current_value int NOT NULL DEFAULT 0
```

---

## 7. 接口清单

约定：前缀 `/api`；JSON；分页返回 `{ items, total, page, pageSize }`；错误返回 `{ error: { code, message } }`；权限不足返回 403。

| 分类 | 方法与路径 | 说明 | 权限 |
|---|---|---|---|
| 认证 | POST `/auth/login` | 登录 | 公开 |
| 认证 | POST `/auth/logout` | 登出 | 登录用户 |
| 认证 | GET `/auth/me` | 当前用户与权限 | 登录用户 |
| 认证 | PUT `/auth/password` | 修改密码 | 登录用户 |
| 用户 | GET / POST `/users` | 用户列表 / 新建 | admin |
| 用户 | PUT `/users/{id}` | 编辑、停用、重置密码 | admin |
| 用户 | PUT `/users/{id}/roles` | 分配角色 | admin |
| 角色 | GET `/roles` | 角色与权限点 | 登录用户 |
| 角色 | PUT `/roles/{id}/permissions` | 配置角色权限 | admin |
| 客户 | GET / POST `/customers` | 列表 / 新建 | customer:view / create |
| 客户 | GET / PUT / DELETE `/customers/{id}` | 详情 / 编辑 / 删除 | 按数据范围 |
| 客户 | GET / POST `/customers/{id}/contacts` | 联系人 | 按数据范围 |
| 客户 | PUT / DELETE `/contacts/{id}` | 编辑 / 删除联系人 | 按数据范围 |
| 客户 | GET / POST `/customers/{id}/followups` | 跟进记录 | 按数据范围 |
| 客户 | GET `/customers/{id}/orders` | 客户订单历史 | 按数据范围 |
| 设计公司 | GET / POST `/vendors` | 列表 / 新建 | vendor:view / manage |
| 设计公司 | PUT `/vendors/{id}` | 编辑 | vendor:manage |
| 订单 | GET / POST `/orders` | 列表（筛选、分页）/ 新建 | order:view / create |
| 订单 | GET `/orders/export` | 导出 Excel | order:export |
| 订单 | GET / PUT `/orders/{id}` | 详情 / 编辑 | order:view / edit |
| 订单 | POST `/orders/{id}/submit` | 草稿提交 | order:edit |
| 订单 | POST `/orders/{id}/assign` | 派单 | order:assign |
| 订单 | POST `/orders/{id}/suspend` | 挂起 | order:suspend |
| 订单 | POST `/orders/{id}/resume` | 恢复 | order:suspend |
| 订单 | POST `/orders/{id}/cancel` | 取消 | order:cancel |
| 订单 | GET `/orders/{id}/timeline` | 时间轴 | order:view |
| 环节 | GET `/orders/{id}/stages` | 5 个环节及历史 | order:view |
| 环节 | POST `/orders/{id}/stages/{seq}/start` | 开始 | stage:start |
| 环节 | POST `/orders/{id}/stages/{seq}/skip` | 跳过 | stage:skip |
| 环节 | POST `/orders/{id}/stages/{seq}/submit` | 提交 / 重新提交 | stage:submit |
| 环节 | POST `/orders/{id}/stages/{seq}/review` | 内部审核 | stage:review |
| 环节 | POST `/orders/{id}/stages/{seq}/confirm` | 代录客户确认 | stage:confirm |
| 意见 | GET / POST `/stages/{stageId}/findings` | 意见列表 / 新增 | finding:create |
| 意见 | PUT `/findings/{id}/resolve` | 填写整改说明 | finding:resolve |
| 意见 | PUT `/findings/{id}/close` | 关闭 | finding:close |
| 文件 | POST `/orders/{id}/files` | 上传（multipart；参数：环节、类别、关联对象） | file:upload |
| 文件 | GET `/orders/{id}/files` | 文件树（按环节、轮次分组） | order:view |
| 文件 | GET `/files/{id}/download` | 下载（记日志） | file:download |
| 文件 | GET `/files/{id}/preview` | 在线预览（图片、PDF） | file:download |
| 文件 | GET `/files/{id}/versions` | 同一文件的全部版本 | order:view |
| 文件 | GET `/submissions/{id}/zip` | 按轮次打包 | file:download |
| 文件 | GET `/orders/{id}/zip` | 整单打包 | file:download |
| 文件 | GET `/orders/{id}/stages/{seq}/manifest` | 导出交付清单 | order:view |
| 文件 | DELETE `/files/{id}` | 删除未提交文件 | 本人 |
| 文件 | POST `/files/{id}/restore` | 从回收站恢复 | admin |
| 待办 | GET `/todos` | 待办统计与列表 | 登录用户 |
| 通知 | GET `/notifications` | 站内消息 | 登录用户 |
| 通知 | PUT `/notifications/{id}/read` | 已读 | 登录用户 |
| 通知 | PUT `/notifications/read-all` | 全部已读 | 登录用户 |
| 统计 | GET `/reports/overview` | 状态分布、环节分布、超期清单 | report:view |
| 系统 | GET `/audit-logs` | 操作日志 | admin / pm |
| 系统 | GET / PUT `/configs` | 系统配置 | admin |
| 系统 | GET `/stage-templates` | 环节模板 | 登录用户 |
| 系统 | GET `/health` | 健康检查 | 公开 |

---

## 8. 编号规则与文件管理

文件管理是本期重点。目标：所有设计资料找得到、分得清版本、交付有依据、下载有记录。

### 8.1 编号规则

| 对象 | 规则 | 示例 |
|---|---|---|
| 订单 | `SO-` + 创建日期 + `-` + 当日 3 位流水 | SO-20261216-001 |
| 客户 | `C-` + 4 位流水 | C-0001 |
| 设计公司 | `V-` + 3 位流水 | V-001 |

### 8.2 文件分类与归档

| 类别 | 代码 | 归属 | 上传人 | 说明 |
|---|---|---|---|---|
| 输入资料 | input | 订单级，或环节 ①② | sales / pm | 客户提供的原理图、网表、BOM、封装、结构图、要求 |
| 交付物 | deliverable | 环节 + 轮次 | pm（环节 ① 销售也可） | 设计公司产出，PM 代为上传 |
| 确认凭证 | evidence | 客户确认记录 | sales / pm | 邮件截图、聊天记录 |
| 意见附件 | attachment | 审核意见 | reviewer / pm | 截图标注 |
| 其他 | other | 订单级 | 全部 | 合同、报价等 |

订单详情的"文件"页签按下面的结构展示：

```
订单资料
 ├─ 输入资料（3）                                   [上传]
 ├─ 环节 ① 原理图定稿确认
 │    └─ 第 1 轮（12-03 提交）                      [打包下载]
 │         原理图.pdf              v2  最新   3.2 MB   12-03 10:12  王销售
 │         原理图源文件.zip        v1         8.1 MB   12-02 16:40  王销售
 ├─ 环节 ③ 布局完成确认
 │    ├─ 第 1 轮（12-09 退回）                      [打包下载]
 │    └─ 第 2 轮（12-11 提交，待审核）              [打包下载]
 ├─ 凭证与附件（5）
 └─ 回收站（管理员可见）
```

### 8.3 版本规则

- **版本键** = 订单 + 环节 + 类别 + 原始文件名。同一版本键再次上传，版本号 +1，旧版本保留并标记为非最新。
- 不提供覆盖上传。文件内容一旦落盘不再修改。
- 跨轮次延续：第 2 轮上传同名文件时版本号继续递增（如 v3），同时绑定到第 2 轮。
- 文件随环节提交时绑定到当轮提交，绑定后不可删除；未绑定的文件可由上传人删除。
- 列表中显示版本号和"最新"标记，可查看同一文件的全部版本并下载任意版本。

### 8.4 上传

- 支持多文件选择与拖拽上传，显示进度，失败可重试。
- 单文件上限 1 GB（配置项）；禁止可执行扩展名（exe、bat、cmd、ps1、msi、vbs、js、dll 等）。
- 流程：写入临时文件 → 计算 sha256 → 移到正式存储位置 → 写元数据。任一步失败则清理临时文件，不留半成品。
- **重复检测**：同一订单内已存在相同 sha256 的文件时拒绝上传，并提示已有文件的位置和版本。
- 第二优先级：文件夹上传（保留相对路径）、大文件分片续传。

### 8.5 下载与打包

| 方式 | 内容 | 用途 |
|---|---|---|
| 单文件 | 1 个文件 | 日常查看 |
| 按轮次打包 | 该轮全部交付物 + `文件清单.txt` + `提交说明.txt` | 给审核人或客户看 |
| 整单打包 | 输入资料 + 各环节各轮次，按目录分层 | 订单归档、交接 |
| 交付包 | ⑤ 的交付物 + `交付清单.xlsx` | 正式交付，命名 `{订单号}_{板名}_交付包_{日期}.zip` |

`文件清单.txt` 内容：文件名、版本、大小、sha256、上传人、上传时间。

### 8.6 预览

- 图片（png、jpg）和 PDF 在浏览器内直接预览；其他类型只提供下载。
- 预览同样经过后端鉴权，响应头 `Cache-Control: private, no-store`。
- 第二优先级：Gerber 与 3D 在线预览、预览水印（用户名 + 时间）。

### 8.7 交付清单

环节 ⑤ 提交时生成交付清单（Excel）：文件名、版本、大小、sha256、上传人、提交时间。客户确认记录关联到该轮提交，所以清单就是"客户确认了哪些文件"的证据。

### 8.8 权限与保密

- 下载与预览都要通过订单查看权限校验。
- 每次下载写审计日志：人、时间、IP、文件。
- 文件存储目录不作为静态目录对外暴露，所有文件都经后端读取；响应带 `X-Content-Type-Options: nosniff`，下载一律用附件方式。

### 8.9 回收站

删除是软删除。已删除文件进入回收站，管理员可恢复；订单详情默认不显示已删除文件。

### 8.10 存储与备份

- 存储键：环节文件 `orders/{订单号}/stage-{n}/r{轮次}/v{版本}/{随机串}_{原文件名}`；订单级资料 `orders/{订单号}/order/v{版本}/{随机串}_{原文件名}`。`r{轮次}` 为文件所属的提交轮次，未提交时取下一轮。
- 文件目录每日增量备份，与数据库备份同一任务。
- 第二优先级：容量统计（总量、按订单）、跨订单文件名搜索。

---

## 9. 技术实现

### 9.1 依赖

| 端 | 选型 |
|---|---|
| 后端 | Node.js 24、TypeScript、Fastify、Zod、Drizzle ORM、better-sqlite3（预编译二进制）。安装失败时改用 Node 内置 `node:sqlite` 加 Drizzle `sqlite-proxy` 驱动，并补事务互斥锁 |
| 后端辅助 | `@fastify/cookie`、`@fastify/jwt`、`@fastify/multipart`、`@fastify/static`、exceljs（导出）、archiver（打包） |
| 前端 | React 18.3（与 Ant Design 5 兼容最稳）、TypeScript、Vite、Ant Design 5、TanStack Query、React Router、dayjs |
| 测试 | Vitest（状态机单元测试、接口集成测试） |

版本以安装时的稳定版为准。密码哈希用 Node 内置 `crypto.scrypt`，不引入原生依赖。

### 9.2 目录结构

```
01claude/
├─ docs/
├─ backend/
│  ├─ src/
│  │  ├─ server.ts                 启动入口
│  │  ├─ app.ts                    Fastify 装配
│  │  ├─ config.ts                 环境变量
│  │  ├─ db/
│  │  │  ├─ schema/                Drizzle 表定义（按模块）
│  │  │  ├─ index.ts               连接
│  │  │  ├─ migrate.ts
│  │  │  └─ seed.ts                角色、权限、环节模板、管理员账号
│  │  ├─ core/
│  │  │  ├─ auth.ts                JWT 校验
│  │  │  ├─ rbac.ts                权限守卫、数据范围
│  │  │  ├─ audit.ts               审计
│  │  │  ├─ errors.ts              统一异常
│  │  │  └─ storage/               存储接口 + 本地实现（+ S3，第二期）
│  │  ├─ modules/
│  │  │  ├─ auth/  iam/  customer/  vendor/  order/
│  │  │  ├─ workflow/              环节、提交、审核、确认、意见、状态机
│  │  │  ├─ file/  notification/  report/  system/
│  │  └─ jobs/                     到期提醒、备份
│  ├─ drizzle/                     迁移文件
│  ├─ tests/
│  └─ package.json
├─ frontend/
│  ├─ src/
│  │  ├─ api/  components/  pages/  hooks/  stores/  router/  types/
│  └─ package.json
├─ deploy/
│  ├─ lan/                         启动脚本、备份脚本、注册 Windows 服务
│  └─ cloud/                       Dockerfile、docker-compose.yml、nginx.conf
└─ README.md

运行时数据（不入代码仓库）：D:\pcb-oms-data\
  ├─ db/oms.sqlite
  ├─ files/orders/...
  └─ backups/
```

### 9.3 关键实现约定

- **认证**：JWT 放在 httpOnly Cookie，`SameSite=Strict`；写操作要求请求头带 `X-Requested-With`，防跨站请求伪造。
- **权限**：每个路由声明所需权限点，统一守卫检查；数据范围在查询层注入过滤条件；资源级校验（如"只能审核分配给自己的环节"）在服务层完成。
- **状态机**：写成纯函数（当前状态 + 操作 + 上下文 → 下一状态），守卫条件单独成函数，便于单元测试。业务代码不允许直接改状态字段。
- **审计**：状态变更、审核决定、文件上传下载、导出、登录都写 `audit_logs`。
- **文件存储**：接口 `put / get / delete / stat`，本地实现按存储键落盘；第二期加 S3 / OSS 实现，业务代码不动。
- **通知**：本期只写 `notifications` 表，前端轮询未读数；到期提醒由每日定时任务生成。
- **备份**：SQLite 在线备份 API + 文件目录增量复制到备份目录，保留 30 天；Windows 任务计划每日执行。
- **配置**：`.env` 存放端口、数据目录、JWT 密钥、备份路径。

---

## 10. 实施步骤

| 步骤 | 内容 | 产出 |
|---|---|---|
| 1 | 环境准备：安装 Git，初始化仓库 | 可提交代码的仓库 |
| 2 | 后端骨架：配置、数据库、迁移、种子数据 | 可启动的服务，管理员可登录 |
| 3 | 认证与权限：登录、当前用户、权限守卫、数据范围、审计 | 权限矩阵落地 |
| 4 | 主数据：用户、角色、客户、联系人、设计公司 | 可维护基础档案 |
| 5 | 订单：新建、编辑、列表筛选、详情、派单、挂起、取消 | 订单台账可用 |
| 6 | 审核点：状态机、提交、审核、确认、意见、历史 | 核心流程跑通 |
| 7 | 文件：批量上传与重复检测、版本、预览、打包下载、交付清单、回收站、下载日志 | 文件管理可用 |
| 8 | 工作台、待办、通知、统计、时间轴 | 日常可用 |
| 9 | 前端：按第 3 章页面实现并联调 | 可操作的界面 |
| 10 | 部署：前端打包由后端托管、启动脚本、备份脚本、多机访问验证 | 局域网可用 |
| 11 | 验收：用真实订单走一遍，修复问题 | 通过验收标准 |

步骤 9 与 4–8 并行。状态机在步骤 6 之前先写单元测试。

---

## 11. 待确认（细节，不影响开工）

| # | 问题 | 默认做法 |
|---|---|---|
| B1 | 用户规模 | 按内部 50 人、年 2000 单、单文件 1 GB 设计 |
| B2 | 金额与成本 | 订单金额（销售可见）与设计成本（仅管理员 / PM）两个字段，不做报价流程 |
| B3 | 设计公司用的 EDA 工具 | 不限定，上传不按工具校验，只拦截可执行文件 |
| B4 | 通知渠道 | 本期仅站内消息 |
| B5 | 编号规则 | SO-YYYYMMDD-NNN；客户 C-NNNN；设计公司 V-NNN |
| B6 | 历史数据 | 本期不导入；如需要，可加客户 Excel 导入 |
| B7 | 审核意见附件 | 意见可附图片 |
| B8 | 部署主机 | 编码完成后确认；数据目录默认 `D:\pcb-oms-data` |
| B9 | 第一期范围 | 含审核点进度与文件管理（你尚未明确回复，按此执行） |
