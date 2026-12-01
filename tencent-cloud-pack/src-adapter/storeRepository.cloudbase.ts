/**
 * 腾讯云 CloudBase 数据仓库层（替换原 src/lib/storeRepository.ts）
 * 所有上层组件（StoreScene3D、ShelfPlanogram2D、AnalyticsPanel、excelParser、efficiency）零改动直接复用！
 */
import { tcbDb, type AppUser } from './cloudbase';
import { createDemoStoreBundle, DEFAULT_STORE_ID } from '../../src/domain/demoData';
import type {
  Cell,
  ImportBatch,
  LayoutSnapshot,
  SaleRecord,
  Shelf,
  Sku,
  StoreBundle,
  StoreConfig,
  StoreMeta,
} from '../../src/types/store';

const COL_STORES = 'stores';
const COL_LAYOUTS = 'store_layouts';
const COL_SALES = 'store_sale_months';
const COL_IMPORTS = 'store_imports';
const COL_ADMINS = 'admins';

export async function checkIsUserAdmin(user: AppUser | null): Promise<boolean> {
  if (!user || user.isAnonymous) return false;
  try {
    const res = await tcbDb.collection(COL_ADMINS).doc(user.uid).get();
    return Array.isArray(res.data) ? res.data.length > 0 : Boolean(res.data);
  } catch {
    return false;
  }
}

export async function loadStoreBundle(storeId: string): Promise<StoreBundle | null> {
  const safeId = storeId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || DEFAULT_STORE_ID;

  const storeRes = await tcbDb.collection(COL_STORES).doc(safeId).get();
  const storeDoc = Array.isArray(storeRes.data) ? storeRes.data[0] : storeRes.data;
  if (!storeDoc) return null;

  const meta: StoreMeta = { ...storeDoc, id: storeDoc._id || safeId };

  const layoutRes = await tcbDb.collection(COL_LAYOUTS).doc(`${safeId}__current`).get();
  const layoutDoc = Array.isArray(layoutRes.data) ? layoutRes.data[0] : layoutRes.data;
  if (!layoutDoc) return null;

  const salesWhere = meta.isPublicShare
    ? { storeId: safeId, isPublicShare: true }
    : { storeId: safeId, ownerId: meta.ownerId };

  const salesRes = await tcbDb.collection(COL_SALES).where(salesWhere).limit(24).get();
  const sales: SaleRecord[] = [];
  for (const bucket of salesRes.data || []) {
    if (Array.isArray(bucket.records)) sales.push(...bucket.records);
  }

  return {
    meta,
    layout: layoutDoc as LayoutSnapshot,
    sales,
    isCloudSynced: true,
  };
}

export async function seedDemoStoreToCloud(
  user: AppUser,
  storeId = DEFAULT_STORE_ID
): Promise<StoreBundle> {
  const demo = createDemoStoreBundle(storeId, user.uid);
  const now = tcbDb.serverDate();

  await tcbDb.collection(COL_STORES).doc(storeId).set({
    id: storeId,
    name: demo.meta.name,
    description: demo.meta.description ?? '',
    ownerId: user.uid,
    isPublicShare: true,
    config: demo.meta.config,
    shelfCount: demo.layout.shelves.length,
    cellCount: demo.layout.cells.length,
    createdAt: now,
    updatedAt: now,
  });

  await tcbDb.collection(COL_LAYOUTS).doc(`${storeId}__current`).set({
    storeId,
    layoutKey: 'current',
    ownerId: user.uid,
    isPublicShare: true,
    version: 1,
    shelves: demo.layout.shelves,
    cells: demo.layout.cells,
    skus: demo.layout.skus,
    updatedAt: now,
  });

  const byMonth = new Map<string, SaleRecord[]>();
  for (const r of demo.sales) {
    const m = r.date.slice(0, 7);
    byMonth.set(m, [...(byMonth.get(m) || []), r]);
  }
  for (const [month, records] of byMonth.entries()) {
    await tcbDb.collection(COL_SALES).doc(`${storeId}__${month}`).set({
      storeId,
      ownerId: user.uid,
      isPublicShare: true,
      month,
      records,
      updatedAt: now,
    });
  }

  return { ...demo, isCloudSynced: true };
}

export async function saveLayoutBindings(
  storeId: string,
  meta: StoreMeta,
  currentLayout: LayoutSnapshot,
  nextCells: Cell[],
  nextSkus: Sku[]
): Promise<LayoutSnapshot> {
  const nextVersion = (currentLayout.version || 1) + 1;
  const now = tcbDb.serverDate();
  await tcbDb.collection(COL_LAYOUTS).doc(`${storeId}__current`).update({
    version: nextVersion,
    cells: nextCells,
    skus: nextSkus,
    updatedAt: now,
  });
  await tcbDb.collection(COL_STORES).doc(storeId).update({
    cellCount: nextCells.length,
    updatedAt: now,
  });
  return { ...currentLayout, version: nextVersion, cells: nextCells, skus: nextSkus };
}

export async function commitLayoutImport(
  user: AppUser,
  storeId: string,
  meta: StoreMeta,
  currentLayout: LayoutSnapshot,
  fileName: string,
  nextShelves: Shelf[],
  nextCells: Cell[],
  mergedSkus: Sku[]
): Promise<{ layout: LayoutSnapshot; batch: ImportBatch }> {
  const batchId = `imp_layout_${Date.now()}`;
  const backupDocId = `${storeId}__backup_${batchId}`;
  const now = tcbDb.serverDate();
  const nextVersion = (currentLayout.version || 1) + 1;

  // 1. 保存回滚备份
  await tcbDb.collection(COL_LAYOUTS).doc(backupDocId).set({
    storeId,
    layoutKey: `backup_${batchId}`,
    ownerId: meta.ownerId,
    isPublicShare: false,
    version: currentLayout.version || 1,
    shelves: currentLayout.shelves,
    cells: currentLayout.cells,
    skus: currentLayout.skus,
    updatedAt: now,
  });

  // 2. 更新线上生效布局
  await tcbDb.collection(COL_LAYOUTS).doc(`${storeId}__current`).update({
    version: nextVersion,
    shelves: nextShelves,
    cells: nextCells,
    skus: mergedSkus,
    updatedAt: now,
  });
  await tcbDb.collection(COL_STORES).doc(storeId).update({
    shelfCount: nextShelves.length,
    cellCount: nextCells.length,
    updatedAt: now,
  });

  // 3. 记录导入审计批次
  const batch: ImportBatch = {
    batchId,
    storeId,
    ownerId: meta.ownerId,
    type: 'layout',
    fileName,
    rowCount: nextCells.length,
    failedCount: 0,
    status: 'active',
    backupLayoutId: backupDocId,
    createdBy: user.uid,
  };
  await tcbDb.collection(COL_IMPORTS).doc(batchId).set({
    ...batch,
    createdAt: now,
    updatedAt: now,
  });

  return {
    layout: { ...currentLayout, version: nextVersion, shelves: nextShelves, cells: nextCells, skus: mergedSkus },
    batch,
  };
}

export async function saveStoreSettings(
  storeId: string,
  meta: StoreMeta,
  updates: { name?: string; description?: string; config?: StoreConfig; isPublicShare?: boolean }
): Promise<void> {
  const nextPublic = updates.isPublicShare ?? meta.isPublicShare;
  const now = tcbDb.serverDate();
  await tcbDb.collection(COL_STORES).doc(storeId).update({
    name: updates.name ?? meta.name,
    description: updates.description ?? meta.description ?? '',
    isPublicShare: nextPublic,
    config: updates.config ?? meta.config,
    updatedAt: now,
  });
  if (updates.isPublicShare !== undefined && updates.isPublicShare !== meta.isPublicShare) {
    await tcbDb.collection(COL_LAYOUTS).doc(`${storeId}__current`).update({
      isPublicShare: nextPublic,
      updatedAt: now,
    });
    await tcbDb
      .collection(COL_SALES)
      .where({ storeId, ownerId: meta.ownerId })
      .update({ isPublicShare: nextPublic, updatedAt: now });
  }
}
