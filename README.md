# 店中店 3D 陈列品效分析与 H5 分享系统

> **致拉取本仓库重建的腾讯云 Agent / 开发工程师**：
> 本仓库前端核心（**Three.js 3D 店中店沙盘、2D 合并缸格图、品效计算引擎、Excel/CSV 解析与模板、手机 H5 分享页**）均已完整实现并通过编译验证，且**与云厂商完全解耦**。
>
> 本仓库当前示例运行在 Firebase 上；**你在腾讯云重建时，只需重写唯一的数据与认证适配层（2 个文件），对接你自己的数据库（腾讯云 CloudBase 文档库 或 MySQL/PostgreSQL）与登录体系即可，严禁破坏或重写上层 3D/2D 与计算逻辑。**

---

## 一、快速定位：哪些代码原样保留，哪些必须重写

```
┌───────────────────────────────────────────────────────────────────────────┐
│ ✅ 100% 原样保留（零云厂商依赖，严禁删减功能）                              │
├───────────────────────────────────────────────────────────────────────────┤
│ src/components/StoreScene3D.tsx      Three.js 多货架 3D 沙盘与点击聚焦     │
│ src/components/ShelfPlanogram2D.tsx  2D 平面缸格图（同码合并边框+批量选）  │
│ src/components/AnalyticsPanel.tsx    筛选条 · 品类汇总 · SKU升序排行       │
│ src/components/BinDetailDrawer.tsx   缸格详情卡 + 管理员批量绑定编辑栏     │
│ src/components/DataManageModal.tsx   棚格/销售导入弹窗 · 回滚 · 口径设置   │
│ src/components/ShareH5Modal.tsx      手机 H5 分享链接 + 矢量二维码         │
│ src/domain/efficiency.ts             品效纯函数引擎（全场/品类内/红黄绿）   │
│ src/domain/excelParser.ts            SheetJS Excel 合并单元格展开与校验    │
│ src/domain/demoData.ts               4品类 100缸 30天完整示例数据          │
│ src/types/store.ts                   全局 TypeScript 数据契约              │
├───────────────────────────────────────────────────────────────────────────┤
│ 🔁 唯一需要按你的腾讯云数据库重写的文件（共 2 个）                           │
├───────────────────────────────────────────────────────────────────────────┤
│ src/lib/firebase.ts                  → 替换为你的 Auth + DB 客户端初始化   │
│ src/lib/storeRepository.ts           → 替换为你的数据库读写实现（11个接口）│
│                                        （若需自建后端 API，此处改为 fetch） │
├───────────────────────────────────────────────────────────────────────────┤
│ 🧹 迁移完成后可删除的 Firebase 残留文件                                     │
├───────────────────────────────────────────────────────────────────────────┤
│ firebase-applet-config.json / firebase-blueprint.json / firestore.rules   │
│ （并在 package.json 中卸载 firebase 依赖）                                  │
└───────────────────────────────────────────────────────────────────────────┘
```

> 参考实现已内置在 `tencent-cloud-pack/` 目录中（含 CloudBase 安全规则、客户端适配模板与云函数模板）。

---

## 二、数据库重写规范（兼容 CloudBase 文档库 & MySQL / PostgreSQL）

无论你选用 **腾讯云 CloudBase 文档数据库**，还是 **MySQL / PostgreSQL + 后端 API（Express/SCF）**，都必须严格覆盖以下 **5 张核心表 / 集合**：

### 2.1 实体关系总览

```
┌──────────────────┐       1 : N       ┌─────────────────────────────────┐
│ stores (门店主表) │──────────────────▶│ store_layouts (货架/缸格/SKU快照)│
│ • id (PK)        │                   │ • current (当前生效布局)         │
│ • name           │                   │ • backup_{batchId} (回滚备份)    │
│ • ownerId        │                   └─────────────────────────────────┘
│ • isPublicShare  │       1 : N       ┌─────────────────────────────────┐
│ • config (JSON)  │──────────────────▶│ store_sales (每日打秤码销售)     │
└──────────────────┘                   │ • 唯一键: storeId + date + code │
         │                             │ • 同日同码重复导入必须覆盖更新   │
         │ 1 : N                       └─────────────────────────────────┘
         ▼                             ┌─────────────────────────────────┐
┌──────────────────┐                   │ admins (管理员白名单，严禁前端写) │
│ store_imports    │                   │ • uid (PK) / role='admin'       │
│ • 棚格/销售导入日志│                   └─────────────────────────────────┘
│ • active/回滚态  │
└──────────────────┘
```

### 2.2 五大核心表字段与索引契约

#### 1. `stores`（门店主表）
| 字段 | 类型 | 必填 | 约束 / 说明 |
|---|---|---|---|
| `id` | string (≤64) | 是 | 主键，`^[a-zA-Z0-9_\-]+$`（默认示例：`flagship-shopinshop-01`） |
| `name` | string (1..80) | 是 | 门店名称，显示在顶部导航与 3D 后墙招牌 |
| `description` | string (≤300) | 否 | 门店备注说明 |
| `ownerId` | string (≤128) | 是 | 创建者/负责人 UID，**创建后不可篡改** |
| `isPublicShare` | boolean | 是 | **核心分享开关**：`true` 允许手机端免登录只读访问；`false` 仅管理员/所有者可见 |
| `config` | JSON Object | 是 | `{ threshold: 0.2, baseMode: "all"\|"category", zeroSalesAsRed: true, categoryTargets: {} }` |
| `shelfCount` / `cellCount` | int | 是 | 当前货架数与缸格总数 |
| `createdAt` / `updatedAt` | timestamp | 是 | **必须由服务端/数据库生成时间**，禁止信任前端传入时间 |

#### 2. `store_layouts`（货架 + 缸格 + SKU 快照表）
- 文档型库（CloudBase）：以 `{storeId}__current` 存当前布局，`{storeId}__backup_{batchId}` 存历史备份；
- 关系型库（MySQL/PG）：可拆为 `shelves`、`cells`、`skus` 三表，或在快照表用 `JSONB` 存整店布局（单店 100~600 缸仅 ~40KB，整存整取首屏只需 1 次查询，且天然支持原子回滚！）。

核心 JSON 字段结构（严格对齐 `src/types/store.ts`）：
- `shelves[]`（≤30 组）：`{ shelfId, name, zone, type('wall'|'island'|'endcap'), rows, cols, posX, posY, posZ, rotationY, binWidth, binHeight, binDepth }`
- `cells[]`（≤600 缸）：`{ cellId, shelfId, row, col, x, y, z, w, h, d, skuCode }` —— **2D/3D 唯一真相来源**
- `skus[]`（≤500 个）：`{ code, name, category, unitPrice? }`
- `isPublicShare`：仅 `current` 跟随门店公开开关；**所有 `backup_*` 快照强制 `isPublicShare = false`**。

#### 3. `store_sales`（每日销售数据）
- **核心唯一约束**：`(storeId, date, code)` 唯一；重复导入同一天同一个打秤码时，**以后导入的记录覆盖旧值**。
- 字段：`storeId`、`date` (`YYYY-MM-DD`)、`code` (打秤码)、`amount` (非负数值，销售额)、`qty` (可选，销量)、`batchId` (关联导入批次，用于一键回滚)。
- 存储建议：
  - **文档型库**：按月分桶存 `store_sale_months/{storeId}__{YYYY-MM}`（`records[]` 数组），1 年 ≤ 12 篇文档，读取极省钱；
  - **关系型库**：建 `store_sales` 表，建联合唯一索引 `UNIQUE(store_id, sale_date, sku_code)` 和查询索引 `INDEX(store_id, batch_id)`。

#### 4. `store_imports`（导入审计与回滚表 — 严禁公开！）
| 字段 | 类型 | 说明 |
|---|---|---|
| `batchId` | string (PK) | 批次号（如 `imp_layout_1764500000`） |
| `storeId` / `ownerId` | string | 所属门店与所有者 |
| `type` | `'layout' \| 'sales'` | 导入类型 |
| `fileName` | string (≤160) | 原始上传文件名 |
| `rowCount` / `failedCount` | int | 成功行数 / 校验失败行数 |
| `status` | `'active' \| 'rolled_back'` | **终态锁定**：一旦变为 `rolled_back`，禁止非超管重新改回 `active` |
| `backupLayoutId` | string (可选) | 棚格图导入前自动生成的旧布局备份 ID |
| `createdBy` / `createdAt` | string / timestamp | 操作人 UID 与服务端时间 |

#### 5. `admins`（管理员白名单表）
- 字段：`uid` (PK)、`role` (`'admin'`)、`email` / `note`；
- **安全铁律**：禁止任何客户端接口直接写入 `admins` 表，仅通过数据库控制台或运维脚本维护。

---

## 三、权限模型与安全规则强制要求

无论你是写 **CloudBase 自定义安全规则 JSON**，还是写 **后端 API 中间件鉴权**，必须同时满足以下 6 条安全底线：

| 资源 / 操作 | 免登录访客（手机 H5 分享链接） | 普通已登录用户 | 门店 Owner / 管理员 (`admins`) |
|---|---|---|---|
| 读取 `stores`（`isPublicShare=true`） | ✅ 允许只读 | ✅ 允许只读 | ✅ 允许读写 |
| 读取 `stores`（`isPublicShare=false`） | ❌ 拒绝 | ❌ 拒绝 | ✅ 允许读写 |
| 读取当前生效布局 (`current`) | ✅ 仅当门店公开时允许 | ✅ 仅当门店公开时允许 | ✅ 允许读写 |
| 读取历史备份布局 (`backup_*`) | ❌ **严禁** | ❌ **严禁** | ✅ 允许 |
| 读取销售数据 (`store_sales`) | ✅ 仅当门店公开时允许 | ✅ 仅当门店公开时允许 | ✅ 允许读写 |
| 读写导入日志 (`store_imports`) | ❌ **严禁** | ❌ **严禁** | ✅ 允许 |
| 写 `admins` 白名单表 | ❌ **严禁** | ❌ **严禁** | ❌ 仅服务端/控制台维护 |

> **关键防坑点（已踩过并修复）**：
> 当查询一个**尚未初始化建库**的默认门店 ID（如 `flagship-shopinshop-01`）时，查询接口必须安全返回 `null / 404`（而不是抛出 `403 PERMISSION_DENIED`），以便前端优雅降级展示内置的 100 缸演示沙盘。

---

## 四、重写 `src/lib/storeRepository.ts` 必须实现的 11 个接口契约

只要你用腾讯云数据库（或自建后端 API）完整实现以下 11 个导出函数并保持签名一致，**`src/App.tsx` 及全部 3D/2D/分析组件可零改动直接运行**：

1. `checkIsUserAdmin(user) → Promise<boolean>`：检查当前登录用户是否在 `admins` 白名单或配置的超管账号中。
2. `canUserEditStore(user, isAdmin, storeMeta) → boolean`：判断当前用户是否有权编辑/导入指定门店。
3. `listAccessibleStores(user) → Promise<StoreMeta[]>`：列出所有公开门店 + 当前用户拥有的门店。
4. `loadStoreBundle(storeId) → Promise<StoreBundle | null>`：按 `storeId` 读取 `meta + layout(current) + sales`；门店不存在返回 `null`；私有门店无权限则抛权限错误。
5. `seedDemoStoreToCloud(user, storeId?, customName?) → Promise<StoreBundle>`：将 `createDemoStoreBundle()` 写入数据库，设为公开只读并返回云端同步态。
6. `saveStoreSettings(storeId, meta, updates) → Promise<void>`：更新店名、说明、品效配置或 `isPublicShare`（**切换 `isPublicShare` 时必须同步更新关联布局与销售的公开标记**）。
7. `saveLayoutBindings(storeId, meta, currentLayout, nextCells, nextSkus) → Promise<LayoutSnapshot>`：保存管理员在 2D/3D 中修改的缸格绑定与新增 SKU，版本号 `+1`。
8. `commitLayoutImport(user, storeId, meta, currentLayout, fileName, nextShelves, nextCells, mergedSkus)`：**先备份旧布局到 `backup_{batchId}` → 覆写 `current` → 写入 `store_imports` 日志**。
9. `commitSalesImport(user, storeId, meta, currentLayout, existingSales, fileName, newRecords, discoveredSkus, failedCount)`：**按 `date + code` 覆盖合并销售记录 → 补全未知 SKU 名称/品类 → 写入 `store_imports` 日志**。
10. `listImportBatches(storeId, ownerId) → Promise<ImportBatch[]>`：按时间倒序读取该门店导入历史。
11. `rollbackImportBatch(storeId, meta, batchItem, existingSales)`：
    - 若 `type === 'layout'`：从 `backupLayoutId` 恢复旧布局至 `current`；
    - 若 `type === 'sales'`：删除该 `batchId` 写入的销售记录；
    - 并将该批次状态标记为 `rolled_back`。

---

## 五、2D/3D 棚格图初始化 & 绑定关系更新全流程

### 5.1 棚格图（2D & 3D）初始化流程（无须手工 3D 建模）

```
线下盘点货架尺寸/位置 ──▶ 制作棚格图 Excel（1 Sheet = 1 组货架，合并单元格 = 1品占多缸）
                              │
                              ▼ 浏览器端 SheetJS (src/domain/excelParser.ts)
                  1. 展开 !merges 合并区域为标准 Cell(row, col) 数组
                  2. 自动推导每组货架 3D 位置 (posX, posZ, rotationY, type)
                     ※ 推荐增强：支持可选 `_layout` Sheet 直接填门店真实米制坐标
                  3. 计算每个缸格世界坐标 (x, y, z, w, h, d) 并入库
                              │
                 ┌────────────┴────────────┐
                 ▼                         ▼
        2D 平面缸格热力图           3D 店中店立体货架沙盘
     (同打秤码自动合并边框)     (自动拼装立柱/层板/吊牌/可点击缸体)
```

### 5.2 绑定关系冷启动初始化 & 日常三大更新闭环

- **唯一锚点**：货架与商品的唯一联系字段为 **`Cell.skuCode`**（1 个商品占 6 缸 = 6 个 `Cell` 的 `skuCode` 指向同一打秤码）。
- **新店冷启动三步法（替换 Demo 数据）**：
  1. **建货架骨架**：管理员登录后上传真实门店「棚格图 Excel」（格内可直接填打秤码，也可先留空只建货架框架）；
  2. **灌历史销售 + 自动建商品档案**：上传近 7~30 天 POS 销售表（含 `日期、打秤码、商品名称、品类、销售额、销量`），系统自动抽取并补全 `skus[]` 主数据，无需手工录商品；
  3. **可视化补绑定**：进入「编辑绑定模式」，在 2D（支持按层/按列批量选）或 3D 货架上点击缸格搜索绑定打秤码并保存。
- **日常三大更新**：
  - **每天**：上传当日 POS 销售 Excel/CSV → 同日同码自动覆盖，异常行可导出 CSV，传错可按批次回滚；
  - **随时微调**：手机或 PC 进入「编辑绑定」点选缸格改绑新商品或清空；
  - **换季重排**：重新上传整店棚格图 Excel → 自动留存旧布局备份，支持一键回滚。

---

## 六、给腾讯云 Agent 的「拉取 GitHub 重建」指令模板

将本仓库推送到 GitHub 后，把下面这段话直接发给你的腾讯云 Agent 即可：

```text
请先 git clone 我的 GitHub 仓库：<填入你的 GitHub 仓库地址>。
仔细阅读根目录的 README.md 和 tencent-cloud-pack/ 下的迁移说明与规则文件。

你的任务是把这个「店中店 3D 陈列品效分析与 H5 分享系统」重建并部署到我的腾讯云环境中：
1. 严格保留 src/components/*、src/domain/*、src/types/* 的全部 3D/2D 渲染、品效计算和 Excel 导入功能，不要重写或删减 UI 功能。
2. 删除 Firebase 依赖与配置，按 README.md 第二～四章的数据模型、安全权限要求和 11 个 Repository 接口契约，使用腾讯云数据库（CloudBase 文档库 或 MySQL/PostgreSQL + 后端 API，请先确认我环境可用的数据库类型）重写 src/lib/firebase.ts 与 src/lib/storeRepository.ts，并把登录方式替换为账号密码/企业微信登录 + 分享链接免登录只读访问。
3. 在 src/domain/excelParser.ts 中保留自动布局的同时，增加对可选 `_layout` 工作表的解析，方便我用真实门店米制坐标精准还原 3D 货架位置。
4. 完成数据库建表/建集合、安全权限配置、构建并部署为手机微信可直接打开的 HTTPS H5 页面。
```
