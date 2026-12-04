# 店中店 3D 陈列品效分析与空间建模系统 `v1.2.0`

> **当前版本**：`v1.2.0`（2026-12-04）· 详细迭代记录与补丁说明请查阅 **[CHANGELOG.md](./CHANGELOG.md)**
>
> **致接手 / 复刻本项目的同事（及腾讯云部署工程师）**：
> 本项目是一套面向零售店中店/散称陈列业务的 **「门店空间 2D/3D 异形建模 + 清单式 Excel 绑品 + 体积坪效 3D 热力诊断 + 手机微信 H5 分享」** 一体化系统。
>
> 当前演示仓库运行在 **React 19 + Vite + Three.js + Express (Node.js)** 上，数据层默认使用本地缓存 + 轻量文件接口（并残留早期 Firebase 适配示例）。**所有核心前端能力（3D 沙盘、2D 坐标画布、不规则户型拼块、三级异形货架建模、体积品效引擎、Excel 清单解析、H5 分享）均与云厂商解耦，可直接 100% 复用**；你在腾讯云落地时，只需按本文档替换 **数据库、对象存储（COS）、登录鉴权、以及 AI 图像识别大模型接口** 即可快速上线。
>
> ⚠️ **特别提醒（关于 AI 图像识别 API）**：当前演示环境绑定的是原作者个人的 Google Gemini API（通过运行环境密钥注入，**不会**随代码提交到 GitHub）。你拉取仓库复刻后，**不会自带 AI 识图额度**；若要启用「上传平面图 / 3ds Max 效果图 → AI 自动识别货架布局」能力，**必须自行绑定你自己的 API Key，或将 `server.ts` 中的 `/api/layout/infer` 改接为国内视觉大模型（如腾讯混元视觉 / 通义千问 VL / 豆包视觉）**。详见下方 **[4.4 AI 图像识别功能改造与自行绑定 API 指南](#44-ai-图像识别功能改造与自行绑定-api-指南核心必看)**。

---

## 一、快速上手：本地启动与内置演示数据

### 1.1 启动命令

```bash
# 1. 安装依赖（Node.js >= 20）
npm install

# 2. 复制环境变量模板（仅使用 AI 识图功能时需填 Key，不填也可完整运行 2D/3D 与品效）
cp .env.example .env

# 3. 本地开发启动（Express + Vite 中间件统一监听 3000 端口）
npm run dev

# 4. 类型校验与生产构建
npm run lint
npm run build
NODE_ENV=production npm start
```

### 1.2 内置 5 套差异化样板门店（开箱即看效果）

首次打开自动加载 5 套不同尺寸、户型与货架形态的演示门店，均已预置商品绑缸与 30 天模拟销售数据（含红/黄/绿三档体积品效对比）：

| 门店编号 | 门店名称 | 尺寸（宽×深） | 户型与货架看点 |
|---|---|---|---|
| `MD-005` | **万象汇 · 异形货架全场景样板店**（默认首屏） | `13.6m × 9.8m` | **6 种异形陈列全览**：阶梯变格主墙架 + 同层单格高低凸出墙架 + 金字塔收窄中岛 + 量贩大槽错层端架 + 阶梯 360° 圆形塔岛 + 弧形阶梯迎宾台 |
| `MD-001` | 零食工坊 · 旗舰中心大店 | `15.0m × 10.5m` | 3 组后墙阶梯直排架 + 宽过道双排中岛 + 入口弧形端头 + 双立柱 |
| `MD-002` | 万象城 · 中庭圆岛体验店 | `13.0m × 10.0m` | 360° 中心大圆岛 + 左右对称 180° 弧形翼柜 + 弧形外扩迎宾前厅 |
| `MD-003` | 社区街铺 · L型不规则转角店 | `9.6m × 7.6m` | 右下角梯井/电梯**缺角禁摆区**（不规则 L 型底图）+ 迷你圆形岛台 |
| `MD-004` | 地铁口 · 迷你快闪精选亭 | `6.4m × 5.2m` | 紧凑通勤小店 + 右侧**地面扩展方块** + 180° 入口弧形冲动柜 |

---

## 二、核心主业务流程（必读）

系统分为两大顶部工作区：**「3D 陈列品效工作台」** 与 **「门店底图与 3D 建模」**，完整业务闭环如下：

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ 1. 建店建档（门店管理台 · 一店一底图）                                         │
│    独立弹窗「新建门店」→ 强制校验唯一「门店编号 + 门店名称」→ 选初始尺寸与户型   │
└──────────────────────────────────────┬───────────────────────────────────────┘
                                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ 2. 2D/3D 门店空间与货架建模（门店建模工作台）                                  │
│    • 方式 A：2D 坐标画布直接输入长宽（3~60m）或拖四边墙体 + 拼装不规则户型方块  │
│    • 方式 B：上传 CAD / 3ds Max 效果图叠图校准，或调用 AI 识图一键生成货架骨架  │
│    • 方式 C：叠加 3ds Max 导出的 .glb/.gltf 3D 店铺外壳底模                    │
│    • 摆放直排 / 360°圆形中岛 / 180°弧形端头货架，支持 90° 横竖快转与方向微调   │
│    • 保存覆盖保护：每店唯一 1 张底图；若该店已绑定商品，修改覆写底图时强提醒拦截│
└──────────────────────────────────────┬───────────────────────────────────────┘
                                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ 3. 商品绑缸 & 每日销售导入（数据管理弹窗 / 缸格详情抽屉）                       │
│    • 核心唯一业务锚点：Cell.skuCode（1品占6缸 = 6个缸格指向同一打秤码）         │
│    • 支持棚格图 Excel 导入（自动展开合并单元格）或 2D/3D 可视化批量选缸绑定     │
│    • 支持每日 POS 销售 Excel/CSV 导入（按 storeId+date+code 覆盖合并，可回滚） │
│    • 验收演示可用「一键填充测试商品与30天销售数据」快速看热力效果               │
└──────────────────────────────────────┬───────────────────────────────────────┘
                                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ 4. 3D / 2D 品效热力诊断（品效工作台）                                          │
│    • 品效指数 = 销售额占比 ÷ 陈列缸格面积占比（支持「全场口径」与「品类内口径」）│
│    • 自动按阈值（默认 ±20%）在 3D 货架与 2D 平面图渲染红/黄/绿/灰四色热力状态   │
│    • 点击 3D 货架或右侧 SKU 排行联动聚焦，辅助门店调面、扩缸或下架低效品        │
└──────────────────────────────────────┬───────────────────────────────────────┘
                                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ 5. 手机 H5 分享演示（分享弹窗 + 二维码）                                       │
│    • 支持「多店自由切换演示链接」与「&lock=1 锁定当前单店链接」                 │
│    • 手机微信扫码免登录只读查看 3D 旋转沙盘、2D 缸格图与品类/SKU 排行           │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 三、代码架构与复刻边界（哪些保留，哪些重写）

```
├── server.ts                          🔁 [需改造] Express 后端入口：
│                                         • /api/stores/* 当前写本地 data/stores-vault.json → 须换腾讯云 DB
│                                         • /api/layout/infer 当前调 Gemini 视觉模型 → 须换国内视觉大模型
│
├── CHANGELOG.md                       📘 [版本记录] 语义化版本迭代与补丁变更日志（当前 v1.2.0）
├── src/types/store.ts                 ✅ [100% 保留] 全局 TypeScript 数据契约（含 storeCode / floorBlocks / rowSpecs 异形格尺寸 / weightMode）
│
├── src/domain/                        ✅ [100% 保留] 纯前端业务计算引擎（零云依赖）
│   ├── geometry.ts                       直排 / 360°圆形 / 180°弧形与三级异形棚格（整架→逐层→单格 W×H×D）几何引擎
│   ├── efficiency.ts                     品效指数纯函数计算（默认按体积 m³，支持面积/格数切换、全场/品类内、红黄绿阈值）
│   ├── excelParser.ts                    清单式「格位绑品清单」与旧式矩阵棚格表导入导出、销售表解析
│   └── demoData.ts                       5 套样板门店（含 MD-005 异形全场景店）+ 一键生成模拟商品与 30 天销售数据
│
├── src/components/                    ✅ [100% 保留] 全部交互与渲染组件（零云依赖）
│   ├── StoreBlueprintHub.tsx             独立门店与专属底图管理台（一店一底图、新建门店编号+店名校验弹窗）
│   ├── StoreStudio.tsx                   2D/3D 空间建模工作台（可缩放画布、长宽直输+拖边、不规则拼块、AI识图）
│   ├── ShelfDimensionConfigurator.tsx    三级渐进式货架配置器 + 交互式正面立面棚格图（整架初始化→点层调层→点格调单格 W×H×D）
│   ├── StoreScene3D.tsx                  Three.js 3D 沙盘渲染（含不规则地台/立柱/缺角、阶梯与单格错落货架、GLB外壳、品效着色）
│   ├── ShelfPlanogram2D.tsx              2D 比例棚格图（支持高低/收窄比例渲染）+ 格位与体积清单双视图
│   ├── AnalyticsPanel.tsx                时间/品类/换算口径（体积·面积·格数）筛选条、品类汇总、低效 SKU 升序排行
│   ├── BinDetailDrawer.tsx               缸格详情抽屉（含占用体积与单方产出 ¥/m³）+ 批量绑定商品编辑栏
│   ├── DataManageModal.tsx               清单式/矩阵棚格图与销售 Excel 导入、批次历史回滚、默认口径阈值配置
│   ├── ShareH5Modal.tsx                  多店/单店锁定 H5 分享链接 + 矢量二维码
│   └── FileDownloadGuideModal.tsx        导出文件说明弹窗
│
├── src/lib/                           🔁 [核心替换区] 数据持久化、认证与文件同步层
│   ├── serverStoreSync.ts                前端调用 /api/stores/* 的 REST 客户端（若走自建后端 API 可直接沿用并加 Token）
│   ├── localStoreVault.ts                浏览器 localStorage + IndexedDB(GLB缓存) + .store3d.json 导入导出
│   ├── storeRepository.ts                [需替换] 云端数据库 11 个标准接口（当前对接 Firebase）
│   └── firebase.ts                       [需删除/替换] Firebase 初始化与 Auth → 替换为企微/SSO/账号登录
│
├── tencent-cloud-pack/                📘 [历史参考包] 早期 CloudBase 安全规则与适配参考模板（新字段请以本 README 为准）
└── firebase-blueprint.json /          🧹 [迁移后删除] Firebase 残留配置与规则文件
    firestore.rules
```

---

## 四、腾讯云复刻改造四大核心模块（同事重点对照）

### 4.1 数据库替换（替换 `data/stores-vault.json` 与 Firebase）

当前演示版在 `server.ts` 中将多门店数据临时落盘到 `data/stores-vault.json`，**该文件在容器重启或多实例扩容时会丢失/冲突，生产环境禁止使用**。

推荐在腾讯云采用 **TDSQL-C (MySQL / PostgreSQL) + Node.js/Go/Java 后端 API**（或 **CloudBase 文档数据库**），核心覆盖 **5 张表 / 集合**：

#### 1. `stores`（门店主表 — 强制「一店一码一底图」）
| 字段 | 类型建议 (MySQL/PG) | 约束 | 说明 |
|---|---|---|---|
| `id` | `VARCHAR(64)` | PK | 门店唯一 ID，正则 `^[a-zA-Z0-9_-]{2,80}$` |
| `store_code` | `VARCHAR(32)` | **UNIQUE NOT NULL** | **业务门店编号**（如 `MD-001`），前端建店强制唯一校验 |
| `name` | `VARCHAR(80)` | NOT NULL | 门店名称（显示在顶部导航、管理台卡片、3D 招牌） |
| `description` | `VARCHAR(300)` | NULL | 门店说明/地址备注 |
| `owner_id` | `VARCHAR(128)` | NOT NULL | 创建者/管理员 UID，创建后不可随意篡改 |
| `is_public_share` | `BOOLEAN` | DEFAULT TRUE | **H5 分享开关**：`true` 允许手机端免登录只读；`false` 仅内部可见 |
| `config` | `JSON / JSONB` | NOT NULL | `{ threshold: 0.2, baseMode: "all"\|"category", zeroSalesAsRed: true, categoryTargets: {} }` |
| `shelf_count` / `cell_count` | `INT` | NOT NULL | 当前底图货架组数与总缸格数（冗余统计字段，便于管理台卡片展示） |
| `created_at` / `updated_at` | `TIMESTAMP` | NOT NULL | **必须由服务端生成**，禁止信任前端时间 |

#### 2. `store_layouts`（门店底图 + 货架 + 缸格 + SKU 快照表）
> 推荐在关系型数据库中也用 `JSON / JSONB` 整店存储快照（单店 100~600 缸仅约 40~80KB），首屏仅需 1 次查询，且天然支持原子覆盖与一键回滚。

| 字段 | 类型建议 | 说明 |
|---|---|---|
| `id` | `VARCHAR(128)` PK | 生效底图固定为 `{storeId}__current`；导入前自动备份为 `{storeId}__backup_{batchId}` |
| `store_id` | `VARCHAR(64)` INDEX | 关联 `stores.id` |
| `version` | `INT` | 每次保存底图或改绑商品版本号 `+1`（可做乐观锁防多人覆盖） |
| `is_public_share` | `BOOLEAN` | 仅 `current` 跟随门店公开开关；**所有 `backup_*` 快照必须强制为 `false`** |
| `floorplan` | `JSON / JSONB` | **门店底图与不规则户型定义**（详见下节 JSON 契约） |
| `shelves` | `JSON / JSONB` | 货架数组（≤30 组），含 `shape: 'rect'\|'round'\|'arc'`、`radius`、`rotationY` 等 |
| `cells` | `JSON / JSONB` | 缸格数组（≤600 缸），含世界坐标 `(x,y,z,w,h,d,facingAngle)` 与绑定字段 `skuCode` |
| `skus` | `JSON / JSONB` | 商品主数据数组 `{ code, name, category, unitPrice? }` |

**`floorplan` JSON 核心字段（与 `src/types/store.ts` 严格一致）**：
```json
{
  "widthMeters": 9.6,
  "depthMeters": 7.6,
  "wallHeight": 3.2,
  "entranceSide": "south",
  "floorBlocks": [
    {
      "id": "fb_cut_se",
      "label": "梯井缺角禁摆区",
      "kind": "cutout",
      "x": 2.9,
      "z": 2.0,
      "w": 3.8,
      "d": 3.6
    }
  ],
  "referenceImageDataUrl": "建议腾讯云改为 COS URL",
  "referenceOpacity": 0.45,
  "glbShell": {
    "assetKey": "建议腾讯云改为 COS URL",
    "fileName": "store.glb",
    "scale": 1,
    "offsetX": 0,
    "offsetY": 0,
    "offsetZ": 0,
    "rotationY": 0,
    "opacity": 0.85,
    "visible": true
  }
}
```
> `floorBlocks[].kind` 支持 4 种模块化户型拼块：
> - `rect`：地面扩展方块（用于凸字形、L 型外扩区域）
> - `cutout`：缺角/电梯井/禁摆建筑实体块
> - `arc`：弧形外扩迎宾前厅
> - `pillar`：结构承重立柱（带柱脚底座）

#### 3. `store_sales`（每日打秤码销售表）
- **联合唯一索引**：`UNIQUE(store_id, sale_date, sku_code)` —— 重复导入同一天同一打秤码时，**必须 `ON DUPLICATE KEY UPDATE` / `UPSERT` 覆盖旧值**。
- **查询索引**：`INDEX(store_id, batch_id)`（用于按导入批次一键回滚）与 `INDEX(store_id, sale_date)`。
- 核心字段：`store_id`, `sale_date (DATE / YYYY-MM-DD)`, `sku_code`, `amount (DECIMAL(12,2))`, `qty (DECIMAL(12,3))`, `batch_id`。

#### 4. `store_imports`（导入审计与回滚日志表 — 严禁公开！）
- 字段：`batch_id (PK)`, `store_id`, `owner_id`, `type ('layout'|'sales')`, `file_name`, `row_count`, `failed_count`, `status ('active'|'rolled_back')`, `backup_layout_id`, `created_by`, `created_at`。
- **终态铁律**：批次变为 `rolled_back` 后禁止普通管理员再改回 `active`。

#### 5. `admins`（管理员白名单 / RBAC 角色表）
- 严禁前端接口直接写入，仅由运维脚本或内部权限系统同步。

---

### 4.2 后端接口契约（两种落地路线二选一）

#### 路线 A（推荐）：保留前端 REST 风格，直接用腾讯云后端实现 `/api/*`
当前前端 `src/lib/serverStoreSync.ts` 与 `StoreStudio.tsx` 已对接以下 REST 接口，你只需把 `server.ts` 里的内存/JSON 文件逻辑改为读写 MySQL/PG 即可：

| 接口 | 方法 | 说明 | 权限要求 |
|---|---|---|---|
| `/api/health` | `GET` | 健康检查（返回服务与 AI 识图配置状态） | 公开 |
| `/api/stores` | `GET` | 获取当前用户可见门店列表（公开门店 + 本人/授权门店） | 免登录返回公开店；登录返回全量授权店 |
| `/api/stores/:storeId` | `GET` | 获取单店完整 `StoreBundle`（含 `meta + layout + sales`） | 公开店可免登录只读；私有店需鉴权；不存在返回 `404` |
| `/api/stores/:storeId` | `PUT` | 创建或覆写更新整店数据（需校验 `storeCode` 唯一性） | **仅登录管理员 / 门店负责人** |
| `/api/stores/:storeId` | `DELETE` | 删除门店及其关联数据 | **仅登录管理员 / 门店负责人** |
| `/api/layout/infer` | `POST` | 上传平面图 Base64 → 视觉大模型推理 → 返回结构化货架 JSON | **仅登录管理员** |

> 若希望进一步细化拆分，也可以参考 `src/lib/storeRepository.ts` 中的 **11 个仓库接口契约**（`checkIsUserAdmin`、`canUserEditStore`、`listAccessibleStores`、`loadStoreBundle`、`seedDemoStoreToCloud`、`saveStoreSettings`、`saveLayoutBindings`、`commitLayoutImport`、`commitSalesImport`、`listImportBatches`、`rollbackImportBatch`），按需将 `saveLayoutBindings`、`commitSalesImport` 等拆成独立接口。

#### 路线 B：使用腾讯云 CloudBase（文档库 + 云函数）
可参考 `tencent-cloud-pack/` 目录下的模板，重写 `src/lib/firebase.ts` 与 `src/lib/storeRepository.ts` 的 11 个导出函数即可（注意补齐 `storeCode` 与 `floorplan.floorBlocks` 字段校验规则）。

---

### 4.3 对象存储改造（腾讯云 COS — 解决图片与 3D 底模跨设备问题）

当前演示版为了零配置运行做了两处妥协，**上腾讯云生产环境强烈建议改造**：
1. **2D 叠图参考底图 (`floorplan.referenceImageDataUrl`)**：
   - 现状：以 Base64 存在 JSON 里，且为防撑爆存储限制了 `800KB~900KB`。
   - 改造：前端上传图片时直传腾讯云 **COS**（服务端签发临时 STS 凭证），数据库只存 COS CDN URL。
2. **3ds Max 导出的 `.glb/.gltf` 3D 外壳模型 (`floorplan.glbShell`)**：
   - 现状：存在当前浏览器的 `IndexedDB` 中，**换台电脑或手机微信打开分享链接时看不到 GLB 外壳**。
   - 改造：将 `.glb` 上传至 COS，把 `assetKey` 替换为 COS URL，修改 `StoreScene3D.tsx` 中 `loadGlbAsset` 改为按 URL `fetch` 加载即可实现全端同步展示。

---

### 4.4 AI 图像识别功能改造与自行绑定 API 指南（核心必看）

系统里「上传门店平面图 / CAD / 3ds Max 渲染图 → AI 自动识别出门店长宽与每组货架位置」的核心能力，**全部收口在后端唯一一个接口：`server.ts` 中的 `POST /api/layout/infer`**（前端调用位置在 `src/components/StoreStudio.tsx`）。

> **现状与影响说明**：
> - 原演示环境绑定的是原作者个人的 Google Gemini API Key（运行态环境变量注入，仓库内不含任何密钥）。
> - **拉取代码后若未配置你自己的 API Key**：点击「AI 智能识图」会提示 `服务端未配置 GEMINI_API_KEY`，但**不影响其他所有功能**（手动 2D/3D 建模、不规则户型拼块、底图叠图描摹、Excel 导入、品效计算、H5 分享均可 100% 正常使用）。
> - **若要开启 AI 识图能力，你必须按以下两种方案二选一，自行绑定自己的 API**：

#### 方案一：继续使用 Google Gemini（适合有海外网络 + 自有 Gemini Key）
- **无需改任何业务代码**，只需去 Google AI Studio 申请你自己的 API Key，在服务器 `.env` 或容器环境变量中配置：
  ```bash
  GEMINI_API_KEY="填入你自己的_GEMINI_API_KEY"
  ```
- 重启服务后，访问 `GET /api/health` 确认 `"geminiConfigured": true` 即可使用。

#### 方案二：改接国内视觉大模型（推荐，适配腾讯云国内网络环境）
国内腾讯云服务器无法直连 Google API，请直接改造 **`server.ts` 中的 `POST /api/layout/infer`**，替换为你们公司自己的视觉大模型 API（例如 **腾讯混元视觉 `hunyuan-vision`**、**阿里云通义千问 `qwen-vl-max`**、**火山豆包视觉**，或任意支持 OpenAI 协议的 Vision 模型）：

1. **只改后端这 1 个接口，前端零改动**：
   - 在 `server.ts` 中移除 `@google/genai` 调用逻辑（并在 `package.json` 移除该依赖）；
   - 将环境变量 `GEMINI_API_KEY` 改为你自己的模型凭证（如 `HUNYUAN_API_KEY` / `OPENAI_API_KEY` + `VISION_BASE_URL`），并在 `GET /api/health` 同步检查新的环境变量名；
   - **安全铁律**：API Key 必须只放在后端环境变量中，严禁写死在前端代码或直接提交到 GitHub！
2. **保持请求入参不变（前端已固定按此结构传参）**：
   ```json
   {
     "imageBase64": "data:image/png;base64,... 或纯 base64 字符串",
     "mimeType": "image/png | image/jpeg | image/webp",
     "widthHintMeters": 12,
     "depthHintMeters": 9,
     "storeName": "门店名称（可选）",
     "userNotes": "用户补充说明（可选）"
   }
   ```
3. **保持响应 JSON 结构不变（前端 `StoreStudio.tsx` 按此结构直接生成货架）**：
   ```json
   {
     "widthMeters": 12,
     "depthMeters": 9,
     "entranceSide": "south",
     "reasoning": "识别说明文本（会展示给用户作为微调参考）",
     "shelves": [
       {
         "name": "A区靠墙架",
         "zone": "靠墙区",
         "type": "wall",
         "shape": "rect",
         "posX": -3.2,
         "posZ": -3.8,
         "rotationDeg": 0,
         "radius": 0,
         "rows": 4,
         "cols": 6
       }
     ]
   }
   ```
   - `type`：`wall`（靠墙架）| `island`（中岛柜）| `endcap`（端头架）
   - `shape`：`rect`（直排）| `round`（360°圆形中岛，`radius` 约 `0.9~2.0`）| `arc`（180°弧形端头，`radius` 约 `0.8~1.8`）
   - 若替换后的大模型不支持原生 `responseSchema`，务必在 Prompt 中强制要求「只输出纯 JSON，不要输出 Markdown 代码块」，并在后端用 `try/catch` 剥离 ```` ```json ... ``` ```` 后再 `JSON.parse`。
4. **必须保留坐标系 Prompt 约定（可直接复用 `server.ts` 里的中文 Prompt，避免货架镜像或错位）**：
   - 门店地面中心为原点 `(posX=0, posZ=0)`，单位：米；
   - `X` 轴向右为正，范围 `[-widthMeters/2, +widthMeters/2]`；
   - `Z` 轴向下（南侧主入口）为正，上方后墙为负 `Z`，范围 `[-depthMeters/2, +depthMeters/2]`；
   - `rotationDeg`：`0`=朝南(`+Z`)，`180`=朝北(`-Z`)，`90`=朝东(`+X`)，`-90`=朝西(`-X`)。

---

## 五、腾讯云落地避坑与关键注意事项清单

1. **严守「一店一码一底图」与防误删保护**：
   - 新建门店必须先有唯一的 `storeCode` + `name`；编辑老店保存时走 `PUT /api/stores/:storeId` 覆写原底图，绝不产生重复脏门店；
   - 当门店已有商品绑缸（`cells.some(c => c.skuCode)`）时，若用户通过 AI 识图或重建骨架替换货架，需保留前端的二次确认拦截，避免丢失门店历史绑缸关系。
2. **H5 免登录分享的安全边界**：
   - `isPublicShare = true` 时，手机扫码可免登录只读门店信息、当前 `current` 布局与销售汇总；
   - **严禁把 `backup_*` 历史快照、`store_imports` 导入审计日志、以及管理员接口暴露给未登录访客**；
   - 查询不存在的 `storeId` 时，后端应返回 `404`（前端回退默认演示店），不要返回模糊的 `403` 或 `500`。
3. **URL 分享参数约定（前端已内置支持）**：
   - `?store=<storeId>`：直接打开指定门店；
   - `?store=<storeId>&lock=1`：锁定单店模式，隐藏顶部门店切换下拉框（适合单独发给某位店长复盘）。
4. **认证与写接口鉴权补齐**：
   - 当前演示版 `server.ts` 的 `PUT/DELETE /api/stores/:storeId` 为方便体验未强制校验登录 Token；**部署到腾讯云公网前，务必加上企业微信 / SSO / JWT 中间件鉴权**，校验当前用户是否为管理员或该门店 `owner_id`。
5. **移动端微信 WebGL 性能建议**：
   - Three.js 沙盘在低端安卓微信内核中对对象数量敏感，建议单店控制在 **≤ 30 组货架、≤ 600 个缸格**（数据契约默认上限）；
   - 如需微信分享自定义卡片标题/缩略图，需部署 HTTPS 并接入微信 JS-SDK。
6. **POS 与 ERP 自动对接演进方向**：
   - 当前支持手动上传每日 POS 销售 Excel/CSV；正式接入公司数仓后，只需写定时任务（如腾讯云 SCF 定时触发器）每日凌晨按 `(store_id, sale_date, sku_code)` 写入 `store_sales` 表并补全 `skus` 主数据，前端品效看板即可全自动 T+1 刷新。

---

## 六、环境变量说明

| 变量名 | 必填 | 说明 |
|---|---|---|
| `APP_PORT` | 否 | 服务监听端口，默认 `3000`（避开容器宿主可能占用的 `PORT`） |
| `NODE_ENV` | 否 | 生产环境设为 `production`（静态托管 `dist/` 目录） |
| `GEMINI_API_KEY` | 仅演示版 AI 识图 | 当前演示环境使用；**腾讯云生产环境请替换为你们选用的国内视觉大模型 Key（如 `HUNYUAN_API_KEY` / `DASHSCOPE_API_KEY`）** |
| `DATABASE_URL` | 腾讯云落地必填 | 替换文件存储后，配置 MySQL / PostgreSQL 连接串 |
| `COS_BUCKET` / `COS_REGION` | 建议配置 | 腾讯云对象存储，用于托管 2D 参考底图与 3D `.glb` 模型文件 |
