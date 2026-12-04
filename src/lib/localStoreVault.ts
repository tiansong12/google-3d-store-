import { createPresetStoreBundles, PRESET_STORE_IDS } from '../domain/demoData';
import { DEFAULT_FLOORPLAN, rebuildCellsForShelves } from '../domain/geometry';
import { downloadTextFile, type FileDownloadResult } from './fileDownload';
import type {
  ImportBatch,
  LayoutSnapshot,
  SaleRecord,
  StoreBundle,
  StorePackageFile,
} from '../types/store';

const VAULT_STORAGE_KEY = 'store3d:vault:v5';
const LEGACY_VAULT_STORAGE_KEYS = ['store3d:vault:v4', 'store3d:vault:v3', 'store3d:vault:v2'];
const ACTIVE_STORE_KEY = 'store3d:activeStoreId:v3';
const LOCAL_BATCHES_PREFIX = 'store3d:batches:v2:';

const IDB_NAME = 'store3d-assets-db';
const IDB_STORE = 'glb-assets';
const IDB_VERSION = 1;

export interface LocalImportRecord {
  batch: ImportBatch;
  backupLayout?: LayoutSnapshot;
}

function openAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB，无法缓存 3ds Max GLB 底模'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('打开模型缓存数据库失败'));
  });
}

export async function saveGlbAsset(assetKey: string, buffer: ArrayBuffer): Promise<void> {
  const db = await openAssetDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(buffer, assetKey);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('保存 GLB 模型文件失败'));
    };
  });
}

export async function loadGlbAsset(assetKey: string): Promise<ArrayBuffer | null> {
  try {
    const db = await openAssetDb();
    return await new Promise<ArrayBuffer | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(assetKey);
      req.onsuccess = () => {
        db.close();
        const val = req.result;
        resolve(val instanceof ArrayBuffer ? val : null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return null;
  }
}

export async function deleteGlbAsset(assetKey: string): Promise<void> {
  try {
    const db = await openAssetDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(assetKey);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore cleanup errors
  }
}

function stripOversizedUnderlayForStorage(bundle: StoreBundle): StoreBundle {
  const refImg = bundle.layout.floorplan?.referenceImageDataUrl;
  // Avoid blowing localStorage 5MB quota with huge uncompressed base64 images (> 800KB)
  if (refImg && refImg.length > 800_000) {
    return {
      ...bundle,
      layout: {
        ...bundle.layout,
        floorplan: {
          ...DEFAULT_FLOORPLAN,
          ...bundle.layout.floorplan,
          referenceImageDataUrl: undefined,
        },
      },
    };
  }
  return bundle;
}

export function loadVaultStores(): StoreBundle[] {
  const presets = createPresetStoreBundles();
  if (typeof window === 'undefined') return presets;

  try {
    const raw = window.localStorage.getItem(VAULT_STORAGE_KEY);
    if (!raw) {
      // Seamlessly migrate any user-created custom stores from v3/v2 while refreshing the 4 redesigned demo stores
      const customFromLegacy: StoreBundle[] = [];
      const seenCustomIds = new Set<string>();
      let seq = 5;
      for (const legacyKey of LEGACY_VAULT_STORAGE_KEYS) {
        try {
          const legacyRaw = window.localStorage.getItem(legacyKey);
          if (!legacyRaw) continue;
          const legacyParsed = JSON.parse(legacyRaw);
          if (Array.isArray(legacyParsed)) {
            for (const item of legacyParsed) {
              const id = item?.meta?.id;
              if (id && !PRESET_STORE_IDS.has(id) && !seenCustomIds.has(id)) {
                seenCustomIds.add(id);
                customFromLegacy.push({
                  ...item,
                  meta: {
                    ...item.meta,
                    storeCode: item.meta.storeCode || `MD-${String(seq++).padStart(3, '0')}`,
                    config: {
                      threshold: item.meta.config?.threshold ?? 0.2,
                      baseMode: item.meta.config?.baseMode === 'category' ? 'category' : 'all',
                      weightMode: item.meta.config?.weightMode ?? 'volume',
                      zeroSalesAsRed: item.meta.config?.zeroSalesAsRed ?? true,
                      categoryTargets: item.meta.config?.categoryTargets ?? {},
                    },
                  },
                });
              }
            }
          }
        } catch {
          // ignore legacy parse issues
        }
      }
      const seeded = [...customFromLegacy, ...presets];
      persistVaultStores(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      persistVaultStores(presets);
      return presets;
    }
    const existingIds = new Set(parsed.map((b: StoreBundle) => b?.meta?.id));
    const merged: StoreBundle[] = [...parsed];
    for (const preset of presets) {
      if (!existingIds.has(preset.meta.id)) {
        merged.push(preset);
      }
    }
    return merged;
  } catch {
    return presets;
  }
}

export function persistVaultStores(stores: StoreBundle[]): void {
  if (typeof window === 'undefined') return;
  try {
    const safeList = stores.map(stripOversizedUnderlayForStorage);
    window.localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(safeList));
  } catch {
    // Fallback: strip all reference underlays and retry once
    try {
      const compactList = stores.map((b) => ({
        ...b,
        layout: {
          ...b.layout,
          floorplan: b.layout.floorplan
            ? { ...b.layout.floorplan, referenceImageDataUrl: undefined }
            : undefined,
        },
      }));
      window.localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(compactList));
    } catch {
      // storage full — ignore silently; in-memory state remains active
    }
  }
}

export function saveVaultStore(bundle: StoreBundle): StoreBundle[] {
  const stores = loadVaultStores();
  const idx = stores.findIndex((s) => s.meta.id === bundle.meta.id);
  const next = idx >= 0 ? stores.map((s, i) => (i === idx ? bundle : s)) : [bundle, ...stores];
  persistVaultStores(next);
  return next;
}

export function deleteVaultStore(storeId: string): StoreBundle[] {
  const stores = loadVaultStores();
  const target = stores.find((s) => s.meta.id === storeId);
  if (target?.layout.floorplan?.glbShell?.assetKey) {
    void deleteGlbAsset(target.layout.floorplan.glbShell.assetKey);
  }
  const remaining = stores.filter((s) => s.meta.id !== storeId);
  const finalList = remaining.length > 0 ? remaining : createPresetStoreBundles();
  persistVaultStores(finalList);
  return finalList;
}

export function getLastActiveStoreId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ACTIVE_STORE_KEY);
  } catch {
    return null;
  }
}

export function setLastActiveStoreId(storeId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ACTIVE_STORE_KEY, storeId);
  } catch {
    // ignore
  }
}

// Local import batch history for offline / local-first rollback
export function loadLocalImportRecords(storeId: string): LocalImportRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${LOCAL_BATCHES_PREFIX}${storeId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalImportRecords(storeId: string, records: LocalImportRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    // Keep most recent 15 batches per store to stay well within storage budget
    window.localStorage.setItem(
      `${LOCAL_BATCHES_PREFIX}${storeId}`,
      JSON.stringify(records.slice(0, 15))
    );
  } catch {
    // ignore quota errors
  }
}

export function appendLocalImportRecord(storeId: string, record: LocalImportRecord): ImportBatch[] {
  const existing = loadLocalImportRecords(storeId);
  const next = [record, ...existing].slice(0, 15);
  saveLocalImportRecords(storeId, next);
  return next.map((r) => r.batch);
}

export function rollbackLocalImportRecord(
  storeId: string,
  batchId: string,
  currentSales: SaleRecord[]
): {
  restoredLayout?: LayoutSnapshot;
  remainingSales?: SaleRecord[];
  updatedBatches: ImportBatch[];
} {
  const records = loadLocalImportRecords(storeId);
  const target = records.find((r) => r.batch.batchId === batchId);
  if (!target) {
    return { updatedBatches: records.map((r) => r.batch) };
  }

  let restoredLayout: LayoutSnapshot | undefined;
  let remainingSales: SaleRecord[] | undefined;

  if (target.batch.type === 'layout' && target.backupLayout) {
    restoredLayout = target.backupLayout;
  } else if (target.batch.type === 'sales') {
    remainingSales = currentSales.filter((s) => s.batchId !== batchId);
  }

  const nextRecords = records.map((r) =>
    r.batch.batchId === batchId
      ? { ...r, batch: { ...r.batch, status: 'rolled_back' as const } }
      : r
  );
  saveLocalImportRecords(storeId, nextRecords);

  return {
    restoredLayout,
    remainingSales,
    updatedBatches: nextRecords.map((r) => r.batch),
  };
}

/**
 * Exports a complete store model + bindings + sales snapshot as a portable `.store3d.json` package.
 */
export async function exportStorePackage(bundle: StoreBundle): Promise<FileDownloadResult> {
  const payload: StorePackageFile = {
    schemaVersion: 'store3d.v2',
    exportedAt: new Date().toISOString(),
    bundle: {
      ...bundle,
      isCloudSynced: false,
    },
  };
  const safeName = bundle.meta.name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 32) || 'store';
  const json = JSON.stringify(payload, null, 2);
  return downloadTextFile(json, `${safeName}.store3d.json`, 'application/json;charset=utf-8');
}

/**
 * Parses and validates an imported `.store3d.json` package file into a ready-to-use StoreBundle.
 */
export async function parseStorePackageFile(file: File): Promise<StoreBundle> {
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('JSON 文件格式无法解析，请确认是有效的 .store3d.json 门店模型包');
  }

  const pkg = parsed as Partial<StorePackageFile>;
  if (!pkg || !pkg.bundle || !pkg.bundle.meta || !pkg.bundle.layout) {
    throw new Error('门店模型包缺少 meta 或 layout 字段');
  }

  const rawBundle = pkg.bundle;
  const shelves = Array.isArray(rawBundle.layout.shelves) ? rawBundle.layout.shelves : [];
  const rawCells = Array.isArray(rawBundle.layout.cells) ? rawBundle.layout.cells : [];
  const cells = rebuildCellsForShelves(shelves, rawCells);

  const floorplan = {
    ...DEFAULT_FLOORPLAN,
    ...(rawBundle.layout.floorplan ?? {}),
  };

  // Generate a distinct storeId if empty
  const storeId =
    rawBundle.meta.id?.trim() || `imported_${Date.now().toString(36)}`;

  return {
    meta: {
      ...rawBundle.meta,
      id: storeId,
      name: rawBundle.meta.name?.trim() || file.name.replace(/\.store3d\.json$/i, ''),
      shelfCount: shelves.length,
      cellCount: cells.length,
      config: {
        threshold: rawBundle.meta.config?.threshold ?? 0.2,
        baseMode: rawBundle.meta.config?.baseMode === 'category' ? 'category' : 'all',
        zeroSalesAsRed: rawBundle.meta.config?.zeroSalesAsRed ?? true,
        categoryTargets: rawBundle.meta.config?.categoryTargets ?? {},
      },
    },
    layout: {
      ...rawBundle.layout,
      storeId,
      floorplan,
      shelves,
      cells,
      skus: Array.isArray(rawBundle.layout.skus) ? rawBundle.layout.skus : [],
    },
    sales: Array.isArray(rawBundle.sales) ? rawBundle.sales : [],
    isCloudSynced: false,
  };
}
