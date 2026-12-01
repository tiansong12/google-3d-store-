# 给腾讯云开发 Agent 的一键重建提示词（可直接复制）

你现在接手了一个已经完整验证过的「店中店 3D 陈列品效分析与 H5 分享系统」源码包。
请将它无缝迁移并部署到我的腾讯云 **CloudBase（云开发）** 环境中。

## 一、保留不变的核心资产（严禁重写或删减功能）
以下模块与云厂商完全解耦，请 100% 保留原有交互、算法与视觉规范：
1. `src/components/StoreScene3D.tsx`：Three.js 多货架店中店 3D 沙盘（含靠墙主架、双面中岛柜、端头架、亮色展厅光照、点击选中浮起、平滑机位预设与软件 WebGL 降级）。
2. `src/components/ShelfPlanogram2D.tsx`：2D 平面缸格热力图（相邻同打秤码合并边框、缩放、按层/按列批量选）。
3. `src/domain/efficiency.ts`：纯函数品效计算引擎（全场/品类内基准、±20% 可调阈值、红黄绿判定、0分母与未绑定边界处理）。
4. `src/domain/excelParser.ts`：SheetJS 浏览器端 Excel/CSV 解析器（合并单元格 `!merges` 展开、销售校验、失败行 CSV 导出、模板下载）。
5. `src/domain/demoData.ts`：4 品类 100 缸完整演示数据。
6. `src/components/AnalyticsPanel.tsx`、`BinDetailDrawer.tsx`、`DataManageModal.tsx`、`ShareH5Modal.tsx`。

## 二、需要你完成的腾讯云改造任务
1. **替换 SDK 依赖**：卸载 `firebase`，安装 `@cloudbase/js-sdk`。
2. **接入 CloudBase 适配层**：
   - 参考 `tencent-cloud-pack/src-adapter/cloudbase.ts` 与 `storeRepository.cloudbase.ts`，替换 `src/lib/firebase.ts` 与 `src/lib/storeRepository.ts`。
   - 补全 `commitSalesImport`、`listImportBatches`、`rollbackImportBatch` 三个函数对应的 CloudBase 文档读写（逻辑与原 `storeRepository.ts` 完全一致，集合名为 `stores` / `store_layouts` / `store_sale_months` / `store_imports` / `admins`）。
   - 将 `App.tsx` 中的 Google 登录弹窗替换为简洁的「管理员邮箱密码登录弹窗」（调用 `signInAdminWithPassword`），页面初始化时自动调用 `ensureVisitorSession()` 确保免登录访客可通过 `?store=xxx&share=1` 只读浏览公开门店。
3. **配置环境变量**：使用 `VITE_TCB_ENV_ID` 读取 CloudBase 环境 ID，不得硬编码密钥。
4. **初始化 CloudBase 数据库与安全规则**：
   - 严格按照 `tencent-cloud-pack/database-schema-and-rules.json` 创建 5 个集合、索引和自定义安全规则。
   - 验证免登录访客可以读取 `isPublicShare == true` 的 `stores`、`store_layouts (layoutKey == 'current')`、`store_sale_months`，但无法读取 `store_imports` 或执行任何写入。
5. **扩展支持真实门店精确 3D 坐标（强烈推荐加上）**：
   - 在 `src/domain/excelParser.ts` 中增加对可选工作表 `_layout` 的解析：如果上传的 Excel 包含名为 `_layout` 的 Sheet（列：货架名称、类型wall/island/endcap、posX、posZ、rotationY度），优先按该坐标摆放 3D 货架；否则回退至当前的 `autoPlaceShelf()` 自动排布。
6. **打包与发布**：
   - 使用 `tencent-cloud-pack/cloudbaserc.json` 构建并部署到 CloudBase 静态网站托管（CDN + HTTPS），确保手机 Safari、安卓 Chrome 和微信内置浏览器打开分享链接均正常渲染 3D 货架。

## 三、交付验收标准
- `npm run build` 与 `tsc --noEmit` 零报错；
- 手机打开分享链接 `?store=flagship-shopinshop-01&share=1` 免登录秒开 3D 货架与品效排行；
- 管理员登录后可下载模板、导入棚格图 Excel（合并单元格正确展开为多缸）、导入销售表、在 2D/3D 中编辑绑定并成功回滚导入批次。
