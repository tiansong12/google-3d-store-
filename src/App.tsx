import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Box,
  ChevronDown,
  ChevronUp,
  Compass,
  Database,
  Grid2X2,
  LogIn,
  LogOut,
  Pencil,
  Share2,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { BinDetailDrawer } from './components/BinDetailDrawer';
import { DataManageModal } from './components/DataManageModal';
import { ShareH5Modal } from './components/ShareH5Modal';
import { ShelfPlanogram2D } from './components/ShelfPlanogram2D';
import { StoreBlueprintHub } from './components/StoreBlueprintHub';
import { StoreScene3D } from './components/StoreScene3D';
import { StoreStudio } from './components/StoreStudio';
import {
  createDemoStoreBundle,
  DEFAULT_STORE_ID,
  getReferenceToday,
  offsetDateISO,
  populateMockMerchandisingAndSales,
} from './domain/demoData';
import { calculateEfficiencyReport } from './domain/efficiency';
import type { LayoutImportPreview, SalesImportPreview } from './domain/excelParser';
import { auth, isFirebaseConfigured, signInWithGoogle, signOutUser } from './lib/firebase';
import {
  appendLocalImportRecord,
  deleteVaultStore,
  getLastActiveStoreId,
  loadGlbAsset,
  loadLocalImportRecords,
  loadVaultStores,
  rollbackLocalImportRecord,
  saveVaultStore,
  setLastActiveStoreId,
} from './lib/localStoreVault';
import {
  deleteStoreFromServer,
  fetchServerStores,
  syncMultipleStoresToServer,
  syncStoreToServer,
} from './lib/serverStoreSync';
import {
  canUserEditStore,
  checkIsUserAdmin,
  commitLayoutImport,
  commitSalesImport,
  listImportBatches,
  loadStoreBundle,
  rollbackImportBatch,
  saveLayoutBindings,
  saveStoreSettings,
  seedDemoStoreToCloud,
} from './lib/storeRepository';
import type {
  AppMode,
  BaseMode,
  CameraPreset,
  Cell,
  DateRangePreset,
  HeatLevel,
  ImportBatch,
  MetricWeightMode,
  Sku,
  SkuMetrics,
  StoreBundle,
  StoreConfig,
  ViewMode,
} from './types/store';

function getUrlParams(): {
  storeId: string | null;
  isShareMode: boolean;
  isLockedSingleStore: boolean;
} {
  if (typeof window === 'undefined') {
    return { storeId: null, isShareMode: false, isLockedSingleStore: false };
  }
  const params = new URLSearchParams(window.location.search);
  const storeId = params.get('store')?.trim() || null;
  const isShareMode = params.get('share') === '1';
  const isLockedSingleStore = params.get('lock') === '1';
  return { storeId, isShareMode, isLockedSingleStore };
}

export default function App() {
  const initialParams = useMemo(() => getUrlParams(), []);

  // Auth state (optional Firebase)
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!isFirebaseConfigured);
  const [isAdmin, setIsAdmin] = useState(false);

  // Multi-store vault state (seeded with Flagship Rect + Mall Atrium 360° Round Island + L-Shape Street)
  const [stores, setStores] = useState<StoreBundle[]>(() => loadVaultStores());
  const [activeStoreId, setActiveStoreId] = useState<string>(() => {
    const vault = loadVaultStores();
    const preferred = initialParams.storeId || getLastActiveStoreId();
    if (preferred && vault.some((s) => s.meta.id === preferred)) {
      return preferred;
    }
    return vault[0]?.meta.id ?? DEFAULT_STORE_ID;
  });

  const bundle = useMemo<StoreBundle>(() => {
    return (
      stores.find((s) => s.meta.id === activeStoreId) ??
      stores[0] ??
      createDemoStoreBundle(DEFAULT_STORE_ID)
    );
  }, [stores, activeStoreId]);

  // Dual product modes: Display Efficiency Workspace vs. 3D Store Space Modeler (Hub -> Editor)
  const [appMode, setAppMode] = useState<AppMode>('analytics');
  const [studioStage, setStudioStage] = useState<'hub' | 'editor'>('hub');
  const [glbBuffer, setGlbBuffer] = useState<ArrayBuffer | null>(null);

  const [loadingStore, setLoadingStore] = useState(isFirebaseConfigured);
  const [storeNotice, setStoreNotice] = useState<string | null>(null);

  // View & 3D Camera state
  const [viewMode, setViewMode] = useState<ViewMode>('3d');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('overview');
  const [cameraPresetSeq, setCameraPresetSeq] = useState(0);
  const [focusShelfId, setFocusShelfId] = useState<string | null>(null);
  const [focusSeq, setFocusSeq] = useState(0);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [mobileSheetExpanded, setMobileSheetExpanded] = useState(false);

  // Filter & Efficiency state
  const today = useMemo(() => getReferenceToday(), []);
  const [datePreset, setDatePreset] = useState<DateRangePreset>('7d');
  const [dateFrom, setDateFrom] = useState(() => offsetDateISO(today, -6));
  const [dateTo, setDateTo] = useState(today);
  const [baseMode, setBaseMode] = useState<BaseMode>('all');
  const [weightMode, setWeightMode] = useState<MetricWeightMode>(
    () => bundle.meta.config.weightMode ?? 'volume'
  );
  const [threshold, setThreshold] = useState(0.2);
  const [heatFilter, setHeatFilter] = useState<HeatLevel | 'all'>('all');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedSkuCode, setSelectedSkuCode] = useState<string | null>(null);

  // Edit binding mode state
  const [editMode, setEditMode] = useState(false);
  const [draftCells, setDraftCells] = useState<Cell[] | null>(null);
  const [draftSkus, setDraftSkus] = useState<Sku[] | null>(null);
  const [selectedCellIds, setSelectedCellIds] = useState<Set<string>>(() => new Set());
  const [savingBindings, setSavingBindings] = useState(false);

  // Modals & Import history
  const [shareOpen, setShareOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [importBatches, setImportBatches] = useState<ImportBatch[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(false);

  // Toast feedback
  const [toast, setToast] = useState<string | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2800);
  }, []);

  // Persist active bundle helper (updates local vault immediately + syncs to shared server)
  const commitBundleToVault = useCallback((nextBundle: StoreBundle, skipServerSync = false) => {
    const stamped: StoreBundle = {
      ...nextBundle,
      meta: {
        ...nextBundle.meta,
        updatedAt: new Date().toISOString(),
      },
    };
    const updatedList = saveVaultStore(stamped);
    setStores(updatedList);
    setActiveStoreId(stamped.meta.id);
    setLastActiveStoreId(stamped.meta.id);
    if (!skipServerSync) {
      void syncStoreToServer(stamped);
    }
  }, []);

  // Hydrate shared stores from backend server on startup so cross-device H5 links see self-built stores immediately
  useEffect(() => {
    let cancelled = false;
    void fetchServerStores().then((remoteStores) => {
      if (cancelled || remoteStores.length === 0) return;
      setStores((prevLocal) => {
        const mergedMap = new Map<string, StoreBundle>();
        for (const local of prevLocal) {
          mergedMap.set(local.meta.id, local);
        }
        for (const remote of remoteStores) {
          const existing = mergedMap.get(remote.meta.id);
          if (!existing) {
            mergedMap.set(remote.meta.id, remote);
          } else {
            const localTs = String(existing.meta.updatedAt || '');
            const remoteTs = String(remote.meta.updatedAt || '');
            if (
              initialParams.isShareMode ||
              (remoteTs && (!localTs || remoteTs > localTs))
            ) {
              mergedMap.set(remote.meta.id, remote);
            }
          }
        }
        const merged = Array.from(mergedMap.values());
        return merged;
      });
      if (
        initialParams.storeId &&
        remoteStores.some((s) => s.meta.id === initialParams.storeId)
      ) {
        setActiveStoreId(initialParams.storeId);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialParams.isShareMode, initialParams.storeId]);

  // Load 3ds Max GLB binary from IndexedDB whenever active store's glbShell changes
  const activeGlbKey = bundle.layout.floorplan?.glbShell?.assetKey ?? null;
  useEffect(() => {
    let cancelled = false;
    if (!activeGlbKey) {
      setGlbBuffer(null);
      return;
    }
    void loadGlbAsset(activeGlbKey).then((buf) => {
      if (!cancelled) setGlbBuffer(buf);
    });
    return () => {
      cancelled = true;
    };
  }, [activeGlbKey]);

  // Keep filter configs synced when switching active store
  useEffect(() => {
    setBaseMode(bundle.meta.config.baseMode ?? 'all');
    setWeightMode(bundle.meta.config.weightMode ?? 'volume');
    setThreshold(bundle.meta.config.threshold ?? 0.2);
    setSelectedSkuCode(null);
    setSelectedCategory(null);
    setHeatFilter('all');
    setEditMode(false);
    setDraftCells(null);
    setDraftSkus(null);
    setSelectedCellIds(new Set());
    setCameraPreset('overview');
    setCameraPresetSeq((s) => s + 1);
    setLastActiveStoreId(bundle.meta.id);
  }, [bundle.meta.id]);

  // Auth listener (only when Firebase is configured)
  useEffect(() => {
    if (!auth) {
      setUser(null);
      setIsAdmin(false);
      setAuthReady(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        const adminFlag = await checkIsUserAdmin(nextUser);
        setIsAdmin(adminFlag);
      } else {
        setIsAdmin(false);
        setEditMode(false);
        setDraftCells(null);
        setDraftSkus(null);
        setSelectedCellIds(new Set());
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Optional Firestore hydration when Firebase IS configured
  useEffect(() => {
    if (!isFirebaseConfigured || !authReady) {
      setLoadingStore(false);
      return;
    }
    let cancelled = false;
    async function hydrate() {
      setLoadingStore(true);
      setStoreNotice(null);
      try {
        const targetId = initialParams.storeId || activeStoreId;
        const cloud = await loadStoreBundle(targetId);
        if (cancelled) return;
        if (cloud) {
          commitBundleToVault(cloud);
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
          setStoreNotice('该门店未开启公开分享，请登录后查看或当前浏览本地沙盘。');
        }
      } finally {
        if (!cancelled) setLoadingStore(false);
      }
    }
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid, initialParams.storeId]);

  // Local-first mode allows full modeling/editing/importing without requiring Firebase auth;
  // Share H5 read-only link (`?share=1`) locks editing cleanly.
  const canEdit = useMemo(() => {
    if (initialParams.isShareMode && !user) return false;
    if (!isFirebaseConfigured) return true;
    if (!user || !user.emailVerified) return false;
    if (!bundle.isCloudSynced) return true;
    return canUserEditStore(user, isAdmin, bundle.meta);
  }, [initialParams.isShareMode, user, isAdmin, bundle]);

  const activeCells = editMode && draftCells ? draftCells : bundle.layout.cells;
  const activeSkus = editMode && draftSkus ? draftSkus : bundle.layout.skus;

  // Pure function efficiency calculation
  const report = useMemo(() => {
    const activeConfig: StoreConfig = {
      ...bundle.meta.config,
      baseMode,
      weightMode,
      threshold,
    };
    return calculateEfficiencyReport({
      shelves: bundle.layout.shelves,
      cells: activeCells,
      skus: activeSkus,
      sales: bundle.sales,
      dateFrom,
      dateTo,
      config: activeConfig,
    });
  }, [
    bundle.layout.shelves,
    activeCells,
    activeSkus,
    bundle.sales,
    bundle.meta.config,
    baseMode,
    weightMode,
    threshold,
    dateFrom,
    dateTo,
  ]);

  const selectedSkuMetrics = useMemo(() => {
    if (!selectedSkuCode) return null;
    return report.skuMap[selectedSkuCode] ?? null;
  }, [selectedSkuCode, report.skuMap]);

  const pendingChangeCount = useMemo(() => {
    if (!editMode || !draftCells) return 0;
    const origMap = new Map(bundle.layout.cells.map((c) => [c.cellId, c.skuCode]));
    let diff = 0;
    for (const c of draftCells) {
      if ((origMap.get(c.cellId) ?? null) !== (c.skuCode ?? null)) {
        diff += 1;
      }
    }
    return diff;
  }, [editMode, draftCells, bundle.layout.cells]);

  const handleDatePresetChange = (preset: DateRangePreset) => {
    setDatePreset(preset);
    if (preset === 'today') {
      setDateFrom(today);
      setDateTo(today);
    } else if (preset === '7d') {
      setDateFrom(offsetDateISO(today, -6));
      setDateTo(today);
    } else if (preset === '30d') {
      setDateFrom(offsetDateISO(today, -29));
      setDateTo(today);
    }
  };

  const ensureCloudStore = useCallback(async (): Promise<StoreBundle> => {
    if (!isFirebaseConfigured || !user) return bundle;
    if (bundle.isCloudSynced) return bundle;
    const seeded = await seedDemoStoreToCloud(user, bundle.meta.id, bundle.meta.name);
    commitBundleToVault(seeded);
    return seeded;
  }, [bundle, user, commitBundleToVault]);

  const handleSignIn = async () => {
    try {
      const signedUser = await signInWithGoogle();
      showToast(`已登录：${signedUser.displayName || signedUser.email}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '登录取消或失败';
      if (!msg.includes('popup-closed-by-user')) {
        showToast(`登录失败：${msg}`);
      }
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    showToast('已退出登录，当前为只读浏览态');
  };

  const handleSelectBin = useCallback(
    (cell: Cell) => {
      if (editMode) {
        setSelectedCellIds((prev) => {
          const next = new Set(prev);
          if (next.has(cell.cellId)) next.delete(cell.cellId);
          else next.add(cell.cellId);
          return next;
        });
        return;
      }
      if (cell.skuCode) {
        setSelectedSkuCode(cell.skuCode);
        setFocusShelfId(cell.shelfId);
        setFocusSeq((s) => s + 1);
      } else {
        setSelectedSkuCode(null);
      }
    },
    [editMode]
  );

  const handleSelectCellsBatch = useCallback((ids: string[]) => {
    setSelectedCellIds((prev) => {
      const next = new Set(prev);
      const allPresent = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allPresent) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }, []);

  const handleSelectSkuRow = useCallback((sku: SkuMetrics) => {
    setSelectedSkuCode(sku.code);
    setMobileSheetExpanded(false);
    if (sku.shelfPlacements.length > 0) {
      setFocusShelfId(sku.shelfPlacements[0].shelfId);
      setFocusSeq((s) => s + 1);
    }
  }, []);

  const handleToggleEditMode = () => {
    if (!canEdit) {
      showToast('请先登录管理员账号后编辑缸格绑定');
      return;
    }
    if (editMode) {
      setEditMode(false);
      setDraftCells(null);
      setDraftSkus(null);
      setSelectedCellIds(new Set());
    } else {
      setSelectedSkuCode(null);
      setDraftCells(bundle.layout.cells.map((c) => ({ ...c })));
      setDraftSkus(bundle.layout.skus.map((s) => ({ ...s })));
      setSelectedCellIds(new Set());
      setEditMode(true);
    }
  };

  const handleBindSelectedCells = (skuCode: string | null, newSku?: Sku) => {
    if (!draftCells || selectedCellIds.size === 0) return;
    setDraftCells((prev) =>
      prev
        ? prev.map((c) => (selectedCellIds.has(c.cellId) ? { ...c, skuCode } : c))
        : prev
    );
    if (newSku) {
      setDraftSkus((prev) => {
        const list = prev ? [...prev] : [];
        const idx = list.findIndex((s) => s.code === newSku.code);
        if (idx >= 0) list[idx] = newSku;
        else list.push(newSku);
        return list;
      });
    }
    showToast(
      skuCode
        ? `已将 ${selectedCellIds.size} 个缸格暂定绑定至 ${newSku?.name ?? skuCode}`
        : `已清空 ${selectedCellIds.size} 个缸格的绑定`
    );
  };

  const handleSaveEditChanges = async () => {
    if (!draftCells || !draftSkus || pendingChangeCount === 0) return;
    setSavingBindings(true);
    try {
      let nextBundle: StoreBundle;
      if (isFirebaseConfigured && user) {
        const synced = await ensureCloudStore();
        const updatedLayout = await saveLayoutBindings(
          synced.meta.id,
          synced.meta,
          synced.layout,
          draftCells,
          draftSkus
        );
        nextBundle = {
          ...synced,
          meta: { ...synced.meta, cellCount: updatedLayout.cells.length },
          layout: updatedLayout,
          isCloudSynced: true,
        };
      } else {
        nextBundle = {
          ...bundle,
          meta: { ...bundle.meta, cellCount: draftCells.length },
          layout: {
            ...bundle.layout,
            version: (bundle.layout.version || 1) + 1,
            cells: draftCells,
            skus: draftSkus,
          },
        };
      }
      commitBundleToVault(nextBundle);
      setEditMode(false);
      setDraftCells(null);
      setDraftSkus(null);
      setSelectedCellIds(new Set());
      showToast(`已保存 ${pendingChangeCount} 个缸格绑定变更`);
    } catch (err) {
      showToast(`保存失败：${err instanceof Error ? err.message : '操作受限'}`);
    } finally {
      setSavingBindings(false);
    }
  };

  // Commit Layout Excel Import (supports list-based binding Excel & custom _layout 3D coordinates)
  const handleCommitLayoutImport = async (preview: LayoutImportPreview) => {
    const existingMap = new Map(bundle.layout.skus.map((s) => [s.code, s]));
    if (preview.discoveredSkus) {
      for (const sku of preview.discoveredSkus) {
        const curr = existingMap.get(sku.code);
        if (!curr) {
          existingMap.set(sku.code, sku);
        } else {
          existingMap.set(sku.code, {
            code: curr.code,
            name:
              curr.name && curr.name !== curr.code
                ? curr.name
                : sku.name || curr.name || curr.code,
            category:
              curr.category && curr.category !== '未分类'
                ? curr.category
                : sku.category || curr.category || '未分类',
          });
        }
      }
    }
    for (const code of preview.discoveredSkuCodes) {
      if (!existingMap.has(code)) {
        existingMap.set(code, { code, name: code, category: '未分类' });
      }
    }
    const mergedSkus = Array.from(existingMap.values());
    const nextFloorplan = preview.floorplan
      ? {
          ...(bundle.layout.floorplan ?? {}),
          ...preview.floorplan,
        }
      : bundle.layout.floorplan;

    if (isFirebaseConfigured && user) {
      const synced = await ensureCloudStore();
      const { layout } = await commitLayoutImport(
        user,
        synced.meta.id,
        synced.meta,
        synced.layout,
        preview.fileName,
        preview.shelves,
        preview.cells,
        mergedSkus
      );
      commitBundleToVault({
        ...synced,
        meta: {
          ...synced.meta,
          shelfCount: layout.shelves.length,
          cellCount: layout.cells.length,
        },
        layout: { ...layout, floorplan: nextFloorplan },
        isCloudSynced: true,
      });
    } else {
      const batchId = `imp_layout_${Date.now()}`;
      const batch: ImportBatch = {
        batchId,
        storeId: bundle.meta.id,
        ownerId: bundle.meta.ownerId,
        type: 'layout',
        fileName: preview.fileName,
        rowCount: preview.cells.length,
        failedCount: 0,
        status: 'active',
        createdBy: 'local-studio',
      };
      const batches = appendLocalImportRecord(bundle.meta.id, {
        batch,
        backupLayout: bundle.layout,
      });
      setImportBatches(batches);
      commitBundleToVault({
        ...bundle,
        meta: {
          ...bundle.meta,
          shelfCount: preview.shelves.length,
          cellCount: preview.cells.length,
        },
        layout: {
          ...bundle.layout,
          version: (bundle.layout.version || 1) + 1,
          floorplan: nextFloorplan,
          shelves: preview.shelves,
          cells: preview.cells,
          skus: mergedSkus,
        },
      });
    }
    setSelectedSkuCode(null);
    setCameraPreset('overview');
    setCameraPresetSeq((s) => s + 1);
  };

  // Commit Sales Excel/CSV Import
  const handleCommitSalesImport = async (preview: SalesImportPreview) => {
    if (isFirebaseConfigured && user) {
      const synced = await ensureCloudStore();
      const { sales, skus } = await commitSalesImport(
        user,
        synced.meta.id,
        synced.meta,
        synced.layout,
        synced.sales,
        preview.fileName,
        preview.records,
        preview.discoveredSkus,
        preview.errors.length
      );
      commitBundleToVault({
        ...synced,
        layout: { ...synced.layout, skus },
        sales,
        isCloudSynced: true,
      });
    } else {
      const batchId = `imp_sales_${Date.now()}`;
      const mergedMap = new Map<string, typeof bundle.sales[number]>();
      for (const r of bundle.sales) {
        mergedMap.set(`${r.date}__${r.code}`, r);
      }
      for (const r of preview.records) {
        mergedMap.set(`${r.date}__${r.code}`, { ...r, batchId });
      }
      const nextSales = Array.from(mergedMap.values());

      const skuMap = new Map(bundle.layout.skus.map((s) => [s.code, s]));
      for (const s of preview.discoveredSkus) {
        const prev = skuMap.get(s.code);
        if (!prev || prev.name === prev.code || prev.category === '未分类') {
          skuMap.set(s.code, {
            code: s.code,
            name: s.name || prev?.name || s.code,
            category: s.category !== '未分类' ? s.category : prev?.category || '未分类',
          });
        }
      }
      const batch: ImportBatch = {
        batchId,
        storeId: bundle.meta.id,
        ownerId: bundle.meta.ownerId,
        type: 'sales',
        fileName: preview.fileName,
        rowCount: preview.records.length,
        failedCount: preview.errors.length,
        status: 'active',
        createdBy: 'local-studio',
      };
      const batches = appendLocalImportRecord(bundle.meta.id, { batch });
      setImportBatches(batches);
      commitBundleToVault({
        ...bundle,
        layout: { ...bundle.layout, skus: Array.from(skuMap.values()) },
        sales: nextSales,
      });
    }
  };

  // Refresh Import History (cloud or local)
  const handleRefreshBatches = useCallback(async () => {
    if (isFirebaseConfigured && bundle.isCloudSynced) {
      setLoadingBatches(true);
      try {
        const list = await listImportBatches(bundle.meta.id, bundle.meta.ownerId);
        setImportBatches(list);
      } catch {
        setImportBatches([]);
      } finally {
        setLoadingBatches(false);
      }
    } else {
      setImportBatches(loadLocalImportRecords(bundle.meta.id).map((r) => r.batch));
    }
  }, [bundle.isCloudSynced, bundle.meta.id, bundle.meta.ownerId]);

  // Rollback Import Batch (cloud or local)
  const handleRollbackBatch = async (batch: ImportBatch) => {
    if (isFirebaseConfigured && bundle.isCloudSynced) {
      const res = await rollbackImportBatch(bundle.meta.id, bundle.meta, batch, bundle.sales);
      commitBundleToVault({
        ...bundle,
        layout: res.restoredLayout ?? bundle.layout,
        sales: res.remainingSales ?? bundle.sales,
      });
      await handleRefreshBatches();
    } else {
      const res = rollbackLocalImportRecord(bundle.meta.id, batch.batchId, bundle.sales);
      setImportBatches(res.updatedBatches);
      commitBundleToVault({
        ...bundle,
        meta: {
          ...bundle.meta,
          shelfCount: (res.restoredLayout ?? bundle.layout).shelves.length,
          cellCount: (res.restoredLayout ?? bundle.layout).cells.length,
        },
        layout: res.restoredLayout ?? bundle.layout,
        sales: res.remainingSales ?? bundle.sales,
      });
    }
  };

  // Save Store Settings
  const handleSaveSettings = async (updates: {
    name: string;
    description: string;
    config: StoreConfig;
  }) => {
    if (isFirebaseConfigured && user) {
      const synced = await ensureCloudStore();
      await saveStoreSettings(synced.meta.id, synced.meta, updates);
      commitBundleToVault({
        ...synced,
        meta: {
          ...synced.meta,
          name: updates.name,
          description: updates.description,
          config: updates.config,
        },
        isCloudSynced: true,
      });
    } else {
      commitBundleToVault({
        ...bundle,
        meta: {
          ...bundle.meta,
          name: updates.name,
          description: updates.description,
          config: updates.config,
        },
      });
    }
    setThreshold(updates.config.threshold);
    if (updates.config.weightMode) {
      setWeightMode(updates.config.weightMode);
    }
  };

  const handleTogglePublicShare = async (enabled: boolean) => {
    if (isFirebaseConfigured && user) {
      const synced = await ensureCloudStore();
      await saveStoreSettings(synced.meta.id, synced.meta, { isPublicShare: enabled });
      commitBundleToVault({
        ...synced,
        meta: { ...synced.meta, isPublicShare: enabled },
        layout: { ...synced.layout, isPublicShare: enabled },
        isCloudSynced: true,
      });
    } else {
      commitBundleToVault({
        ...bundle,
        meta: { ...bundle.meta, isPublicShare: enabled },
        layout: { ...bundle.layout, isPublicShare: enabled },
      });
    }
    showToast(enabled ? '已开启免登录 H5 只读分享' : '已关闭公开分享，仅管理员可见');
  };

  const handlePublishDemoToCloud = async () => {
    if (isFirebaseConfigured && user) {
      const seeded = await seedDemoStoreToCloud(user, bundle.meta.id, bundle.meta.name);
      commitBundleToVault(seeded);
      showToast('已重置门店标准沙盘并同步至云端');
    } else {
      const reset = createDemoStoreBundle(bundle.meta.id, bundle.meta.ownerId);
      reset.meta.name = bundle.meta.name;
      commitBundleToVault(reset);
      showToast('已重置为 100 缸标准门店沙盘');
    }
  };

  // Studio Save & Switch back to Efficiency Workspace
  const handleStudioSaveAndEnter = (nextBundle: StoreBundle) => {
    commitBundleToVault(nextBundle);
    setAppMode('analytics');
    setCameraPreset('overview');
    setCameraPresetSeq((s) => s + 1);
    showToast(`已保存门店「${nextBundle.meta.name}」（${nextBundle.layout.shelves.length} 组货架，${nextBundle.layout.cells.length} 缸）`);
  };

  const handleCreateNewStore = (newBundle: StoreBundle) => {
    commitBundleToVault(newBundle);
    setGlbBuffer(null);
    setStudioStage('editor');
    showToast(`已新建门店「${newBundle.meta.storeCode || ''} · ${newBundle.meta.name}」，请开始绘制专属底图`);
  };

  const handlePopulateMockData = useCallback(() => {
    if (bundle.layout.shelves.length === 0) {
      showToast('当前门店还没有货架，请先在「3D 空间建模器」添加货架');
      return;
    }
    const populated = populateMockMerchandisingAndSales(bundle);
    commitBundleToVault(populated);
    setSelectedSkuCode(null);
    setSelectedCategory(null);
    setHeatFilter('all');
    showToast(
      `已为「${populated.meta.name}」自动绑定 ${populated.layout.cells.length} 缸模拟商品并生成 30 天销售数据！`
    );
  }, [bundle, commitBundleToVault, showToast]);

  const handleImportStorePackage = (pkg: StoreBundle) => {
    commitBundleToVault(pkg);
    setCameraPreset('overview');
    setCameraPresetSeq((s) => s + 1);
    showToast(`已载入门店模型包「${pkg.meta.name}」`);
  };

  const handleDeleteCurrentStore = () => {
    if (stores.length <= 1) return;
    const deletedId = bundle.meta.id;
    const remaining = deleteVaultStore(deletedId);
    void deleteStoreFromServer(deletedId);
    setStores(remaining);
    setActiveStoreId(remaining[0].meta.id);
    setLastActiveStoreId(remaining[0].meta.id);
    showToast(`已删除门店「${bundle.meta.name}」`);
  };

  const handleSyncAllStoresToServer = useCallback(async () => {
    return syncMultipleStoresToServer(stores);
  }, [stores]);

  const categoryNames = useMemo(() => {
    const set = new Set<string>();
    for (const s of activeSkus) {
      if (s.category) set.add(s.category);
    }
    return Array.from(set);
  }, [activeSkus]);

  return (
    <div className="h-dvh w-full flex flex-col bg-[#F6F7F9] text-[#0F172A] overflow-hidden">
      {/* Compact Single-Row Top Bar (<= 52px, strict 3-zone balance) */}
      <header className="shrink-0 h-[52px] px-3 sm:px-5 bg-white border-b border-slate-200 flex items-center justify-between gap-3 z-30">
        {/* Zone 1: Multi-Store Selector (locked to 1 store only when &lock=1) */}
        <div className="min-w-0 flex items-center gap-2">
          {initialParams.isShareMode && initialParams.isLockedSingleStore ? (
            <span className="h-8 px-2 flex items-center text-xs sm:text-sm font-bold tracking-tight text-slate-900 truncate max-w-[220px] sm:max-w-[300px]">
              {bundle.meta.name}
            </span>
          ) : (
            <select
              value={bundle.meta.id}
              onChange={(e) => setActiveStoreId(e.target.value)}
              aria-label="切换门店 3D 模型"
              className="h-8 max-w-[190px] sm:max-w-[280px] pr-6 pl-2 text-xs sm:text-sm font-bold tracking-tight text-slate-900 bg-transparent hover:bg-slate-50 border border-transparent hover:border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] truncate cursor-pointer"
            >
              {stores.map((s) => (
                <option key={s.meta.id} value={s.meta.id}>
                  {s.meta.storeCode ? `[${s.meta.storeCode}] ` : ''}
                  {s.meta.name} ({s.layout.cells.length}缸)
                </option>
              ))}
            </select>
          )}
          {initialParams.isShareMode && !user && (
            <span className="hidden sm:inline text-xs text-slate-400 whitespace-nowrap">
              · {initialParams.isLockedSingleStore ? '单店只读演示' : `多店只读演示 (${stores.length}家)`}
            </span>
          )}
        </div>

        {/* Zone 2: Clean Mode Switch & Workspace Links */}
        <nav className="flex items-center gap-1 sm:gap-5 text-xs font-medium text-slate-600">
          {canEdit && (
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setAppMode('analytics')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                  appMode === 'analytics'
                    ? 'bg-white text-[#1D4ED8] shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Compass className="w-3.5 h-3.5" />
                <span>品效工作台</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditMode(false);
                  setStudioStage('hub');
                  setAppMode('studio');
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-md flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                  appMode === 'studio'
                    ? 'bg-white text-[#1D4ED8] shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>门店底图与 3D 建模</span>
              </button>
            </div>
          )}

          {canEdit && appMode === 'analytics' && (
            <div className="hidden md:flex items-center gap-5">
              <button
                type="button"
                onClick={handleToggleEditMode}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                  editMode ? 'text-[#1D4ED8] font-semibold' : 'hover:text-slate-900'
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
                {editMode ? '退出编辑' : '编辑绑定'}
              </button>
              <button
                type="button"
                onClick={() => setManageOpen(true)}
                className="py-1 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                数据与导入
              </button>
            </div>
          )}
        </nav>

        {/* Zone 3: Primary Action + Optional Cloud Auth */}
        <div className="flex items-center gap-2 shrink-0">
          {canEdit && appMode === 'analytics' && (
            <>
              <button
                type="button"
                onClick={() => setManageOpen(true)}
                className="md:hidden min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                title="数据与导入"
                aria-label="数据与导入"
              >
                <Database className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleToggleEditMode}
                className={`md:hidden min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                  editMode
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
                title="编辑缸格绑定"
                aria-label="编辑缸格绑定"
              >
                <Pencil className="w-4 h-4" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="min-h-[34px] px-3 sm:px-3.5 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">分享 H5</span>
          </button>

          {isFirebaseConfigured &&
            (user ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="min-h-[34px] px-2.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                title={`当前账号：${user.email ?? ''}（点击退出）`}
              >
                <span className="hidden sm:inline max-w-[96px] truncate">
                  {user.displayName || user.email?.split('@')[0]}
                </span>
                <LogOut className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="min-h-[34px] px-2.5 sm:px-3 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">管理员登录</span>
              </button>
            ))}
        </div>
      </header>

      {/* MODE 1: STORE BLUEPRINT HUB -> SINGLE-STORE 3D FLOORPLAN EDITOR */}
      {appMode === 'studio' ? (
        studioStage === 'hub' ? (
          <StoreBlueprintHub
            stores={stores}
            activeStoreId={bundle.meta.id}
            onEnterEditor={(storeId) => {
              setActiveStoreId(storeId);
              setStudioStage('editor');
            }}
            onEnterWorkspace={(storeId) => {
              setActiveStoreId(storeId);
              setAppMode('analytics');
            }}
            onCreateNewStore={handleCreateNewStore}
          />
        ) : (
          <StoreStudio
            bundle={bundle}
            glbBuffer={glbBuffer}
            onGlbBufferChange={setGlbBuffer}
            onSaveAndEnterWorkspace={handleStudioSaveAndEnter}
            onCreateNewStore={handleCreateNewStore}
            onBackToHub={() => setStudioStage('hub')}
          />
        )
      ) : (
        /* MODE 2: 3D DISPLAY EFFICIENCY WORKSPACE */
        <main className="flex-1 min-h-0 flex flex-col lg:flex-row relative overflow-hidden">
          <section
            className={`relative flex-1 min-h-0 transition-all duration-200 ${
              mobileSheetExpanded ? 'h-[26%] lg:h-full' : 'h-[56%] lg:h-full'
            }`}
          >
            {viewMode === '3d' ? (
              <StoreScene3D
                shelves={bundle.layout.shelves}
                cells={activeCells}
                skus={activeSkus}
                report={report}
                floorplan={bundle.layout.floorplan}
                glbBuffer={glbBuffer}
                selectedSkuCode={selectedSkuCode}
                selectedCategory={selectedCategory}
                heatFilter={heatFilter}
                cameraPreset={cameraPreset}
                cameraPresetSeq={cameraPresetSeq}
                focusShelfId={focusShelfId}
                focusSeq={focusSeq}
                editMode={editMode}
                selectedCellIds={selectedCellIds}
                storeName={bundle.meta.name}
                onSelectBin={handleSelectBin}
                onClearSelection={() => {
                  if (!editMode) setSelectedSkuCode(null);
                }}
                onWebGLFallback={() => setViewMode('2d')}
              />
            ) : (
              <ShelfPlanogram2D
                shelves={bundle.layout.shelves}
                cells={activeCells}
                skus={activeSkus}
                report={report}
                selectedSkuCode={selectedSkuCode}
                selectedCategory={selectedCategory}
                heatFilter={heatFilter}
                editMode={editMode}
                selectedCellIds={selectedCellIds}
                onSelectBin={handleSelectBin}
                onSelectCellsBatch={handleSelectCellsBatch}
              />
            )}

            {(loadingStore || storeNotice) && (
              <div className="absolute top-3 left-3 z-20 px-3 py-1.5 bg-white/95 border border-slate-200 rounded-lg shadow-xs text-xs text-slate-700">
                {loadingStore ? '正在同步门店货架数据...' : storeNotice}
              </div>
            )}

            {/* Quick Action Banner when a custom-built store has shelves but no bound products / sales yet */}
            {canEdit &&
              !editMode &&
              bundle.layout.shelves.length > 0 &&
              (report.totalBoundCells === 0 || report.totalSalesAmount === 0) && (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 w-[92%] max-w-lg bg-white border border-[#A7F3D0] rounded-xl shadow-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">
                      自建门店已就绪（{bundle.layout.shelves.length} 组货架 · {bundle.layout.cells.length} 缸）
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      当前尚未绑定商品或导入销售数据，可一键注入模拟测试数据立即查看 3D 品效热力
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handlePopulateMockData}
                      className="h-8 px-3 bg-[#059669] hover:bg-[#047857] text-white font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      一键填充模拟商品与销售
                    </button>
                    <button
                      type="button"
                      onClick={() => setManageOpen(true)}
                      className="h-8 px-2.5 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg font-medium whitespace-nowrap cursor-pointer"
                    >
                      导真实表
                    </button>
                  </div>
                </div>
              )}

            {!editMode && selectedSkuMetrics && (
              <div className="absolute left-3 right-3 sm:right-auto bottom-16 sm:bottom-20 z-20 flex justify-center sm:justify-start pointer-events-none">
                <div className="pointer-events-auto w-full max-w-sm sm:max-w-md">
                  <BinDetailDrawer
                    editMode={false}
                    baseMode={baseMode}
                    weightMode={weightMode}
                    selectedSku={selectedSkuMetrics}
                    selectedCellIds={selectedCellIds}
                    pendingChangeCount={0}
                    allSkus={activeSkus}
                    saving={false}
                    onCloseDetail={() => setSelectedSkuCode(null)}
                    onFocusShelf={(shelfId) => {
                      setFocusShelfId(shelfId);
                      setFocusSeq((s) => s + 1);
                    }}
                    onBindSelectedCells={handleBindSelectedCells}
                    onClearSelectedCells={() => setSelectedCellIds(new Set())}
                    onSaveEditChanges={handleSaveEditChanges}
                    onDiscardEditChanges={handleToggleEditMode}
                  />
                </div>
              </div>
            )}

            {editMode && (
              <div className="absolute inset-x-0 bottom-0 z-30">
                <BinDetailDrawer
                  editMode={true}
                  baseMode={baseMode}
                  weightMode={weightMode}
                  selectedSku={null}
                  selectedCellIds={selectedCellIds}
                  pendingChangeCount={pendingChangeCount}
                  allSkus={activeSkus}
                  saving={savingBindings}
                  onCloseDetail={() => setSelectedSkuCode(null)}
                  onFocusShelf={(shelfId) => {
                    setFocusShelfId(shelfId);
                    setFocusSeq((s) => s + 1);
                  }}
                  onBindSelectedCells={handleBindSelectedCells}
                  onClearSelectedCells={() => setSelectedCellIds(new Set())}
                  onSaveEditChanges={handleSaveEditChanges}
                  onDiscardEditChanges={handleToggleEditMode}
                />
              </div>
            )}

            {/* Collapsible Bottom Control Dock (No backdrop-filter over WebGL) */}
            {!editMode && (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center max-w-[94vw]">
                <button
                  type="button"
                  onClick={() => setDockCollapsed((c) => !c)}
                  className="px-3 py-1 bg-white/95 border border-slate-200 border-b-0 rounded-t-lg text-[11px] font-medium text-slate-600 hover:text-slate-900 flex items-center gap-1 shadow-xs cursor-pointer"
                >
                  {dockCollapsed ? (
                    <>
                      <ChevronUp className="w-3 h-3" />
                      <span>展开视角控制</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3 h-3" />
                      <span>收起</span>
                    </>
                  )}
                </button>

                {!dockCollapsed && (
                  <div className="bg-white/95 border border-slate-200 rounded-xl shadow-md px-2 py-1.5 flex items-center gap-2 overflow-x-auto max-w-[94vw]">
                    <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg shrink-0">
                      <button
                        type="button"
                        onClick={() => setViewMode('3d')}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                          viewMode === '3d'
                            ? 'bg-white text-[#1D4ED8] shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Box className="w-3.5 h-3.5" />
                        3D沙盘
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('2d')}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                          viewMode === '2d'
                            ? 'bg-white text-[#1D4ED8] shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Grid2X2 className="w-3.5 h-3.5" />
                        2D平面
                      </button>
                    </div>

                    {viewMode === '3d' && (
                      <>
                        <span className="h-4 w-px bg-slate-200 shrink-0" />
                        <div className="flex items-center gap-1 shrink-0">
                          {(
                            [
                              ['overview', '全景'],
                              ['aisle', '过道'],
                              ['wall', '靠墙架'],
                              ['island', '中岛/圆岛'],
                            ] as [CameraPreset, string][]
                          ).map(([preset, label]) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => {
                                setCameraPreset(preset);
                                setCameraPresetSeq((s) => s + 1);
                              }}
                              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                                cameraPreset === preset
                                  ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}

                    <span className="hidden sm:block h-4 w-px bg-slate-200 shrink-0" />
                    <div className="hidden sm:flex items-center gap-2.5 px-1 text-[11px] text-slate-600 shrink-0">
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#EF4444]" />
                        不足
                      </span>
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#F59E0B]" />
                        正常
                      </span>
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#10B981]" />
                        优秀
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          <aside
            className={`shrink-0 lg:w-[400px] xl:w-[424px] lg:h-full border-t lg:border-t-0 lg:border-l border-slate-200 bg-white flex flex-col transition-all duration-200 ${
              mobileSheetExpanded ? 'h-[74%]' : 'h-[44%]'
            }`}
          >
            <button
              type="button"
              onClick={() => setMobileSheetExpanded((v) => !v)}
              className="lg:hidden shrink-0 w-full py-2 px-4 flex items-center justify-between border-b border-slate-100 bg-white text-xs text-slate-500"
            >
              <span className="font-medium text-slate-700">品效分析与打秤码排行</span>
              <span className="inline-flex items-center gap-1 text-[#1D4ED8] font-medium">
                {mobileSheetExpanded ? (
                  <>
                    <span>收起看 3D</span>
                    <ChevronDown className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    <span>展开分析表</span>
                    <ChevronUp className="w-3.5 h-3.5" />
                  </>
                )}
              </span>
            </button>

            <div className="flex-1 min-h-0 overflow-hidden">
              <AnalyticsPanel
                report={report}
                datePreset={datePreset}
                dateFrom={dateFrom}
                dateTo={dateTo}
                baseMode={baseMode}
                weightMode={weightMode}
                threshold={threshold}
                heatFilter={heatFilter}
                selectedCategory={selectedCategory}
                selectedSkuCode={selectedSkuCode}
                canEdit={canEdit}
                onDatePresetChange={handleDatePresetChange}
                onCustomDateChange={(f, t) => {
                  setDatePreset('custom');
                  setDateFrom(f);
                  setDateTo(t);
                }}
                onBaseModeChange={setBaseMode}
                onWeightModeChange={setWeightMode}
                onThresholdChange={setThreshold}
                onHeatFilterChange={setHeatFilter}
                onSelectCategory={setSelectedCategory}
                onSelectSkuRow={handleSelectSkuRow}
              />
            </div>
          </aside>
        </main>
      )}

      {/* Modals */}
      <ShareH5Modal
        open={shareOpen}
        stores={stores}
        storeMeta={bundle.meta}
        isCloudSynced={bundle.isCloudSynced}
        canEdit={canEdit}
        onClose={() => setShareOpen(false)}
        onSelectStore={(id) => setActiveStoreId(id)}
        onSyncStoresToServer={handleSyncAllStoresToServer}
        onTogglePublicShare={handleTogglePublicShare}
        onPublishDemoToCloud={handlePublishDemoToCloud}
      />

      <DataManageModal
        open={manageOpen}
        bundle={bundle}
        storeMeta={bundle.meta}
        existingSkus={bundle.layout.skus}
        categories={categoryNames}
        importBatches={importBatches}
        loadingBatches={loadingBatches}
        isCloudSynced={bundle.isCloudSynced}
        canDeleteStore={stores.length > 1}
        onClose={() => setManageOpen(false)}
        onCommitLayout={handleCommitLayoutImport}
        onCommitSales={handleCommitSalesImport}
        onRollbackBatch={handleRollbackBatch}
        onSaveSettings={handleSaveSettings}
        onResetDemoData={handlePublishDemoToCloud}
        onRefreshBatches={handleRefreshBatches}
        onImportStorePackage={handleImportStorePackage}
        onDeleteCurrentStore={handleDeleteCurrentStore}
        onPopulateMockData={handlePopulateMockData}
      />

      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded-xl shadow-lg pointer-events-none">
          {toast}
        </div>
      )}
    </div>
  );
}
