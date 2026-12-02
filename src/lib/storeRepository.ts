import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';

function requireDb(): Firestore {
  if (!db) {
    throw new Error('当前未配置 Firebase 云端文件，正运行在本地演示模式');
  }
  return db;
}
import { createDemoStoreBundle, DEFAULT_STORE_ID } from '../domain/demoData';
import type {
  Cell,
  ImportBatch,
  LayoutSnapshot,
  SaleMonthBucket,
  SaleRecord,
  Shelf,
  Sku,
  StoreBundle,
  StoreConfig,
  StoreMeta,
} from '../types/store';

function sanitizeId(raw: string, fallback: string, maxLen = 64): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeConfig(cfg: StoreConfig): StoreConfig {
  const threshold = Number.isFinite(cfg.threshold)
    ? Math.max(0.01, Math.min(0.9, Number(cfg.threshold.toFixed(3))))
    : 0.2;
  const baseMode = cfg.baseMode === 'category' ? 'category' : 'all';
  const zeroSalesAsRed = Boolean(cfg.zeroSalesAsRed);
  const categoryTargets: Record<string, number> = {};
  if (cfg.categoryTargets) {
    for (const [k, v] of Object.entries(cfg.categoryTargets)) {
      if (k.trim() && typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1) {
        categoryTargets[k.trim().slice(0, 40)] = Number(v.toFixed(4));
      }
    }
  }
  return { threshold, baseMode, zeroSalesAsRed, categoryTargets };
}

function sanitizeShelves(shelves: Shelf[]): Shelf[] {
  return shelves.slice(0, 30).map((s, idx) => ({
    shelfId: sanitizeId(s.shelfId, `shelf_${idx + 1}`, 48),
    name: String(s.name || `货架 ${idx + 1}`).slice(0, 60),
    zone: String(s.zone || '').slice(0, 40),
    type: s.type === 'wall' || s.type === 'endcap' ? s.type : 'island',
    shape: s.shape === 'round' || s.shape === 'arc' ? s.shape : 'rect',
    rows: Math.max(1, Math.min(10, Math.round(s.rows || 3))),
    cols: Math.max(1, Math.min(20, Math.round(s.cols || 6))),
    posX: Number.isFinite(s.posX) ? Number(s.posX.toFixed(3)) : 0,
    posY: Number.isFinite(s.posY) ? Number(s.posY.toFixed(3)) : 0,
    posZ: Number.isFinite(s.posZ) ? Number(s.posZ.toFixed(3)) : 0,
    rotationY: Number.isFinite(s.rotationY) ? Number(s.rotationY.toFixed(4)) : 0,
    ...(typeof s.radius === 'number' && Number.isFinite(s.radius)
      ? { radius: Number(s.radius.toFixed(3)) }
      : {}),
    ...(typeof s.startAngle === 'number' && Number.isFinite(s.startAngle)
      ? { startAngle: Number(s.startAngle.toFixed(4)) }
      : {}),
    ...(typeof s.sweepAngle === 'number' && Number.isFinite(s.sweepAngle)
      ? { sweepAngle: Number(s.sweepAngle.toFixed(4)) }
      : {}),
    binWidth: Number.isFinite(s.binWidth) ? Number(s.binWidth.toFixed(3)) : 0.62,
    binHeight: Number.isFinite(s.binHeight) ? Number(s.binHeight.toFixed(3)) : 0.44,
    binDepth: Number.isFinite(s.binDepth) ? Number(s.binDepth.toFixed(3)) : 0.52,
  }));
}

function sanitizeCells(cells: Cell[]): Cell[] {
  return cells.slice(0, 600).map((c, idx) => ({
    cellId: sanitizeId(c.cellId, `cell_${idx}`, 64),
    shelfId: sanitizeId(c.shelfId, 'shelf_1', 48),
    row: Math.max(0, Math.round(c.row || 0)),
    col: Math.max(0, Math.round(c.col || 0)),
    x: Number.isFinite(c.x) ? Number(c.x.toFixed(3)) : 0,
    y: Number.isFinite(c.y) ? Number(c.y.toFixed(3)) : 0,
    z: Number.isFinite(c.z) ? Number(c.z.toFixed(3)) : 0,
    w: Number.isFinite(c.w) ? Number(c.w.toFixed(3)) : 0.62,
    h: Number.isFinite(c.h) ? Number(c.h.toFixed(3)) : 0.44,
    d: Number.isFinite(c.d) ? Number(c.d.toFixed(3)) : 0.52,
    ...(typeof c.facingAngle === 'number' && Number.isFinite(c.facingAngle)
      ? { facingAngle: Number(c.facingAngle.toFixed(4)) }
      : {}),
    skuCode: c.skuCode ? String(c.skuCode).trim().slice(0, 48) : null,
  }));
}

function sanitizeSkus(skus: Sku[]): Sku[] {
  const dedup = new Map<string, Sku>();
  for (const sku of skus) {
    const code = String(sku.code || '').trim().slice(0, 48);
    if (!code) continue;
    dedup.set(code, {
      code,
      name: String(sku.name || code).trim().slice(0, 60),
      category: String(sku.category || '未分类').trim().slice(0, 40),
      ...(typeof sku.unitPrice === 'number' && Number.isFinite(sku.unitPrice)
        ? { unitPrice: sku.unitPrice }
        : {}),
    });
    if (dedup.size >= 500) break;
  }
  return Array.from(dedup.values());
}

function groupSalesByMonth(records: SaleRecord[]): Map<string, SaleRecord[]> {
  const map = new Map<string, SaleRecord[]>();
  for (const r of records) {
    if (!r.date || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) continue;
    const month = r.date.slice(0, 7);
    const list = map.get(month) ?? [];
    list.push({
      date: r.date,
      code: String(r.code).trim().slice(0, 48),
      amount: Number.isFinite(r.amount) ? Math.max(0, Number(r.amount.toFixed(2))) : 0,
      ...(typeof r.qty === 'number' && Number.isFinite(r.qty) ? { qty: Math.max(0, r.qty) } : {}),
      ...(r.batchId ? { batchId: String(r.batchId).slice(0, 64) } : {}),
    });
    map.set(month, list);
  }
  return map;
}

export async function checkIsUserAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (BOOTSTRAPPED_ADMIN_EMAIL && user.email === BOOTSTRAPPED_ADMIN_EMAIL) return true;
  if (!db) return false;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export function canUserEditStore(
  user: User | null,
  isAdmin: boolean,
  storeMeta: StoreMeta
): boolean {
  if (!user || !user.emailVerified) return false;
  if (isAdmin) return true;
  return storeMeta.ownerId === user.uid;
}

export async function listAccessibleStores(user: User | null): Promise<StoreMeta[]> {
  if (!db) return [];
  const byId = new Map<string, StoreMeta>();

  try {
    const pubQuery = query(collection(db, 'stores'), where('isPublicShare', '==', true));
    const pubSnap = await getDocs(pubQuery);
    pubSnap.forEach((d) => {
      const data = d.data() as StoreMeta;
      byId.set(d.id, { ...data, id: d.id });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'stores');
  }

  if (user && user.emailVerified) {
    try {
      const ownQuery = query(collection(db, 'stores'), where('ownerId', '==', user.uid));
      const ownSnap = await getDocs(ownQuery);
      ownSnap.forEach((d) => {
        const data = d.data() as StoreMeta;
        byId.set(d.id, { ...data, id: d.id });
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'stores');
    }
  }

  return Array.from(byId.values());
}

export async function loadStoreBundle(storeId: string): Promise<StoreBundle | null> {
  if (!db) return null;
  const safeId = sanitizeId(storeId, DEFAULT_STORE_ID);
  const storePath = `stores/${safeId}`;

  let storeSnap;
  try {
    storeSnap = await getDoc(doc(db, 'stores', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, storePath);
  }

  if (!storeSnap.exists()) {
    return null;
  }

  const meta = { ...(storeSnap.data() as StoreMeta), id: storeSnap.id };
  const layoutPath = `stores/${safeId}/layouts/current`;

  let layoutSnap;
  try {
    layoutSnap = await getDoc(doc(db, 'stores', safeId, 'layouts', 'current'));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, layoutPath);
  }

  if (!layoutSnap.exists()) {
    return null;
  }
  const layout = layoutSnap.data() as LayoutSnapshot;

  const salesPath = `stores/${safeId}/saleMonths`;
  const sales: SaleRecord[] = [];
  try {
    const salesConstraint = meta.isPublicShare
      ? where('isPublicShare', '==', true)
      : where('ownerId', '==', meta.ownerId);
    const salesQuery = query(collection(db, 'stores', safeId, 'saleMonths'), salesConstraint);
    const salesSnap = await getDocs(salesQuery);
    salesSnap.forEach((d) => {
      const bucket = d.data() as SaleMonthBucket;
      if (Array.isArray(bucket.records)) {
        sales.push(...bucket.records);
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, salesPath);
  }

  return {
    meta,
    layout,
    sales,
    isCloudSynced: true,
  };
}

export async function seedDemoStoreToCloud(
  user: User,
  storeId = DEFAULT_STORE_ID,
  customName?: string
): Promise<StoreBundle> {
  const safeId = sanitizeId(storeId, DEFAULT_STORE_ID);
  const demo = createDemoStoreBundle(safeId, user.uid);
  if (customName?.trim()) {
    demo.meta.name = customName.trim().slice(0, 80);
  }

  const shelves = sanitizeShelves(demo.layout.shelves);
  const cells = sanitizeCells(demo.layout.cells);
  const skus = sanitizeSkus(demo.layout.skus);
  const config = sanitizeConfig(demo.meta.config);

  const firestore = requireDb();
  const storeRef = doc(firestore, 'stores', safeId);
  const existingStore = await getDoc(storeRef).catch(() => null);

  try {
    if (existingStore && existingStore.exists()) {
      const existingData = existingStore.data() as StoreMeta;
      await updateDoc(storeRef, {
        name: demo.meta.name,
        description: demo.meta.description ?? '',
        isPublicShare: true,
        config,
        shelfCount: shelves.length,
        cellCount: cells.length,
        updatedAt: serverTimestamp(),
      });
      demo.meta.ownerId = existingData.ownerId;
    } else {
      await setDoc(storeRef, {
        id: safeId,
        name: demo.meta.name,
        description: demo.meta.description ?? '',
        ownerId: user.uid,
        isPublicShare: true,
        config,
        shelfCount: shelves.length,
        cellCount: cells.length,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${safeId}`);
  }

  const ownerId = demo.meta.ownerId;

  try {
    await setDoc(doc(firestore, 'stores', safeId, 'layouts', 'current'), {
      storeId: safeId,
      ownerId,
      isPublicShare: true,
      version: 1,
      shelves,
      cells,
      skus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${safeId}/layouts/current`);
  }

  const byMonth = groupSalesByMonth(demo.sales);
  const batch = writeBatch(firestore);
  for (const [month, records] of byMonth.entries()) {
    batch.set(doc(firestore, 'stores', safeId, 'saleMonths', month), {
      storeId: safeId,
      ownerId,
      isPublicShare: true,
      month,
      records: records.slice(0, 5000),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${safeId}/saleMonths`);
  }

  return {
    meta: { ...demo.meta, ownerId, config, shelfCount: shelves.length, cellCount: cells.length },
    layout: {
      storeId: safeId,
      ownerId,
      isPublicShare: true,
      version: 1,
      shelves,
      cells,
      skus,
    },
    sales: demo.sales,
    isCloudSynced: true,
  };
}

export async function saveStoreSettings(
  storeId: string,
  meta: StoreMeta,
  updates: { name?: string; description?: string; config?: StoreConfig; isPublicShare?: boolean }
): Promise<void> {
  const firestore = requireDb();
  const safeId = sanitizeId(storeId, DEFAULT_STORE_ID);
  const nextPublic =
    updates.isPublicShare !== undefined ? Boolean(updates.isPublicShare) : meta.isPublicShare;
  const nextConfig = sanitizeConfig(updates.config ?? meta.config);
  const nextName = String(updates.name ?? meta.name).trim().slice(0, 80) || meta.name;
  const nextDesc = String(updates.description ?? meta.description ?? '').slice(0, 300);

  try {
    await updateDoc(doc(firestore, 'stores', safeId), {
      name: nextName,
      description: nextDesc,
      isPublicShare: nextPublic,
      config: nextConfig,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${safeId}`);
  }

  // Keep denormalized isPublicShare in sync on layout & saleMonths
  if (updates.isPublicShare !== undefined && updates.isPublicShare !== meta.isPublicShare) {
    try {
      await updateDoc(doc(firestore, 'stores', safeId, 'layouts', 'current'), {
        isPublicShare: nextPublic,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `stores/${safeId}/layouts/current`);
    }

    try {
      const salesQuery = query(
        collection(firestore, 'stores', safeId, 'saleMonths'),
        where('ownerId', '==', meta.ownerId)
      );
      const snap = await getDocs(salesQuery);
      if (!snap.empty) {
        const batch = writeBatch(firestore);
        snap.forEach((d) => {
          batch.update(d.ref, {
            isPublicShare: nextPublic,
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `stores/${safeId}/saleMonths`);
    }
  }
}

export async function saveLayoutBindings(
  storeId: string,
  meta: StoreMeta,
  currentLayout: LayoutSnapshot,
  nextCells: Cell[],
  nextSkus: Sku[]
): Promise<LayoutSnapshot> {
  const firestore = requireDb();
  const safeId = sanitizeId(storeId, DEFAULT_STORE_ID);
  const shelves = sanitizeShelves(currentLayout.shelves);
  const cells = sanitizeCells(nextCells);
  const skus = sanitizeSkus(nextSkus);
  const nextVersion = (currentLayout.version || 1) + 1;

  try {
    await updateDoc(doc(firestore, 'stores', safeId, 'layouts', 'current'), {
      isPublicShare: meta.isPublicShare,
      version: nextVersion,
      shelves,
      cells,
      skus,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(firestore, 'stores', safeId), {
      shelfCount: shelves.length,
      cellCount: cells.length,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${safeId}/layouts/current`);
  }

  return {
    ...currentLayout,
    version: nextVersion,
    shelves,
    cells,
    skus,
  };
}

export async function commitLayoutImport(
  user: User,
  storeId: string,
  meta: StoreMeta,
  currentLayout: LayoutSnapshot,
  fileName: string,
  nextShelves: Shelf[],
  nextCells: Cell[],
  mergedSkus: Sku[]
): Promise<{ layout: LayoutSnapshot; batch: ImportBatch }> {
  const firestore = requireDb();
  const safeId = sanitizeId(storeId, DEFAULT_STORE_ID);
  const batchId = `imp_layout_${Date.now()}`;
  const backupLayoutId = `backup_${batchId}`;

  const shelves = sanitizeShelves(nextShelves);
  const cells = sanitizeCells(nextCells);
  const skus = sanitizeSkus(mergedSkus);
  const nextVersion = (currentLayout.version || 1) + 1;

  // 1. Store private backup of previous layout for instant rollback
  try {
    await setDoc(doc(firestore, 'stores', safeId, 'layouts', backupLayoutId), {
      storeId: safeId,
      ownerId: meta.ownerId,
      isPublicShare: false,
      version: currentLayout.version || 1,
      shelves: sanitizeShelves(currentLayout.shelves),
      cells: sanitizeCells(currentLayout.cells),
      skus: sanitizeSkus(currentLayout.skus),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `stores/${safeId}/layouts/${backupLayoutId}`);
  }

  // 2. Overwrite active layout and update store counters
  try {
    await updateDoc(doc(firestore, 'stores', safeId, 'layouts', 'current'), {
      isPublicShare: meta.isPublicShare,
      version: nextVersion,
      shelves,
      cells,
      skus,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(firestore, 'stores', safeId), {
      shelfCount: shelves.length,
      cellCount: cells.length,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${safeId}/layouts/current`);
  }

  // 3. Log import audit batch
  const batchDoc: ImportBatch = {
    batchId,
    storeId: safeId,
    ownerId: meta.ownerId,
    type: 'layout',
    fileName: fileName.slice(0, 160),
    rowCount: cells.length,
    failedCount: 0,
    status: 'active',
    backupLayoutId,
    createdBy: user.uid,
  };

  try {
    await setDoc(doc(firestore, 'stores', safeId, 'imports', batchId), {
      ...batchDoc,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `stores/${safeId}/imports/${batchId}`);
  }

  return {
    layout: {
      ...currentLayout,
      version: nextVersion,
      shelves,
      cells,
      skus,
    },
    batch: batchDoc,
  };
}

export async function commitSalesImport(
  user: User,
  storeId: string,
  meta: StoreMeta,
  currentLayout: LayoutSnapshot,
  existingSales: SaleRecord[],
  fileName: string,
  newRecords: SaleRecord[],
  discoveredSkus: Sku[],
  failedCount: number
): Promise<{ sales: SaleRecord[]; skus: Sku[]; batch: ImportBatch }> {
  const firestore = requireDb();
  const safeId = sanitizeId(storeId, DEFAULT_STORE_ID);
  const batchId = `imp_sales_${Date.now()}`;

  // Merge sales: same date+code overwritten by new import
  const mergedMap = new Map<string, SaleRecord>();
  for (const r of existingSales) {
    mergedMap.set(`${r.date}__${r.code}`, r);
  }
  const touchedMonths = new Set<string>();
  for (const r of newRecords) {
    const tagged: SaleRecord = { ...r, batchId };
    mergedMap.set(`${r.date}__${r.code}`, tagged);
    touchedMonths.add(r.date.slice(0, 7));
  }

  const allMergedSales = Array.from(mergedMap.values());
  const byMonth = groupSalesByMonth(allMergedSales);

  const wb = writeBatch(firestore);
  for (const month of touchedMonths) {
    const records = (byMonth.get(month) ?? []).slice(0, 5000);
    wb.set(doc(firestore, 'stores', safeId, 'saleMonths', month), {
      storeId: safeId,
      ownerId: meta.ownerId,
      isPublicShare: meta.isPublicShare,
      month,
      records,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await wb.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${safeId}/saleMonths`);
  }

  // Merge any newly discovered SKU names/categories into layout skus
  const skuMap = new Map<string, Sku>(currentLayout.skus.map((s) => [s.code, s]));
  let skusChanged = false;
  for (const s of discoveredSkus) {
    const prev = skuMap.get(s.code);
    if (!prev || prev.name === prev.code || prev.category === '未分类') {
      skuMap.set(s.code, {
        code: s.code,
        name: s.name || prev?.name || s.code,
        category: s.category !== '未分类' ? s.category : prev?.category || '未分类',
      });
      skusChanged = true;
    }
  }

  const nextSkus = sanitizeSkus(Array.from(skuMap.values()));
  if (skusChanged) {
    try {
      await updateDoc(doc(firestore, 'stores', safeId, 'layouts', 'current'), {
        skus: nextSkus,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `stores/${safeId}/layouts/current`);
    }
  }

  const batchDoc: ImportBatch = {
    batchId,
    storeId: safeId,
    ownerId: meta.ownerId,
    type: 'sales',
    fileName: fileName.slice(0, 160),
    rowCount: newRecords.length,
    failedCount,
    status: 'active',
    createdBy: user.uid,
  };

  try {
    await setDoc(doc(firestore, 'stores', safeId, 'imports', batchId), {
      ...batchDoc,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `stores/${safeId}/imports/${batchId}`);
  }

  return { sales: allMergedSales, skus: nextSkus, batch: batchDoc };
}

export async function listImportBatches(storeId: string, ownerId: string): Promise<ImportBatch[]> {
  if (!db) return [];
  const safeId = sanitizeId(storeId, DEFAULT_STORE_ID);
  const path = `stores/${safeId}/imports`;
  try {
    const q = query(collection(db, 'stores', safeId, 'imports'), where('ownerId', '==', ownerId));
    const snap = await getDocs(q);
    const items: ImportBatch[] = [];
    snap.forEach((d) => items.push(d.data() as ImportBatch));
    items.sort((a, b) => b.batchId.localeCompare(a.batchId));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function rollbackImportBatch(
  storeId: string,
  meta: StoreMeta,
  batchItem: ImportBatch,
  existingSales: SaleRecord[]
): Promise<{ restoredLayout?: LayoutSnapshot; remainingSales?: SaleRecord[] }> {
  const firestore = requireDb();
  const safeId = sanitizeId(storeId, DEFAULT_STORE_ID);
  let restoredLayout: LayoutSnapshot | undefined;
  let remainingSales: SaleRecord[] | undefined;

  if (batchItem.type === 'layout' && batchItem.backupLayoutId) {
    const backupRef = doc(firestore, 'stores', safeId, 'layouts', batchItem.backupLayoutId);
    const backupSnap = await getDoc(backupRef).catch((err) =>
      handleFirestoreError(err, OperationType.GET, `stores/${safeId}/layouts/${batchItem.backupLayoutId}`)
    );
    if (backupSnap.exists()) {
      const data = backupSnap.data() as LayoutSnapshot;
      const nextVersion = (data.version || 1) + 1;
      try {
        await updateDoc(doc(firestore, 'stores', safeId, 'layouts', 'current'), {
          isPublicShare: meta.isPublicShare,
          version: nextVersion,
          shelves: data.shelves,
          cells: data.cells,
          skus: data.skus,
          updatedAt: serverTimestamp(),
        });
        await updateDoc(doc(firestore, 'stores', safeId), {
          shelfCount: data.shelves.length,
          cellCount: data.cells.length,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `stores/${safeId}/layouts/current`);
      }
      restoredLayout = { ...data, isPublicShare: meta.isPublicShare, version: nextVersion };
    }
  } else if (batchItem.type === 'sales') {
    const affectedMonths = new Set<string>();
    const kept: SaleRecord[] = [];
    for (const r of existingSales) {
      if (r.batchId === batchItem.batchId) {
        affectedMonths.add(r.date.slice(0, 7));
      } else {
        kept.push(r);
      }
    }
    const byMonth = groupSalesByMonth(kept);
    const wb = writeBatch(firestore);
    for (const month of affectedMonths) {
      wb.set(doc(firestore, 'stores', safeId, 'saleMonths', month), {
        storeId: safeId,
        ownerId: meta.ownerId,
        isPublicShare: meta.isPublicShare,
        month,
        records: (byMonth.get(month) ?? []).slice(0, 5000),
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await wb.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `stores/${safeId}/saleMonths`);
    }
    remainingSales = kept;
  }

  try {
    await updateDoc(doc(firestore, 'stores', safeId, 'imports', batchItem.batchId), {
      status: 'rolled_back',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${safeId}/imports/${batchItem.batchId}`);
  }

  return { restoredLayout, remainingSales };
}
