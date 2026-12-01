import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Box,
  ChevronDown,
  ChevronUp,
  Database,
  Grid2X2,
  LogIn,
  LogOut,
  Pencil,
  Share2,
} from 'lucide-react';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { BinDetailDrawer } from './components/BinDetailDrawer';
import { DataManageModal } from './components/DataManageModal';
import { ShareH5Modal } from './components/ShareH5Modal';
import { ShelfPlanogram2D } from './components/ShelfPlanogram2D';
import { StoreScene3D } from './components/StoreScene3D';
import {
  createDemoStoreBundle,
  DEFAULT_STORE_ID,
  getReferenceToday,
  offsetDateISO,
} from './domain/demoData';
import { calculateEfficiencyReport } from './domain/efficiency';
import type { LayoutImportPreview, SalesImportPreview } from './domain/excelParser';
import { auth, signInWithGoogle, signOutUser } from './lib/firebase';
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
  BaseMode,
  CameraPreset,
  Cell,
  DateRangePreset,
  HeatLevel,
  ImportBatch,
  Sku,
  SkuMetrics,
  StoreBundle,
  StoreConfig,
  ViewMode,
} from './types/store';

function getUrlParams(): { storeId: string; isShareMode: boolean } {
  if (typeof window === 'undefined') {
    return { storeId: DEFAULT_STORE_ID, isShareMode: false };
  }
  const params = new URLSearchParams(window.location.search);
  const storeId = params.get('store')?.trim() || DEFAULT_STORE_ID;
  const isShareMode = params.get('share') === '1';
  return { storeId, isShareMode };
}

export default function App() {
  const initialParams = useMemo(() => getUrlParams(), []);

  // Auth state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  // Store bundle state (starts with instant demo bundle, upgrades smoothly when cloud loads)
  const [bundle, setBundle] = useState<StoreBundle>(() =>
    createDemoStoreBundle(initialParams.storeId)
  );
  const [loadingStore, setLoadingStore] = useState(true);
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
  const [threshold, setThreshold] = useState(0.2);
  const [heatFilter, setHeatFilter] = useState<HeatLevel | 'all'>('all');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedSkuCode, setSelectedSkuCode] = useState<string | null>(null);

  // Edit binding mode state (Admin only)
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

  // Auth listener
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

  // Load store bundle from Firestore (supports public read-only H5 without sign-in!)
  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      setLoadingStore(true);
      setStoreNotice(null);
      try {
        const cloud = await loadStoreBundle(initialParams.storeId);
        if (cancelled) return;
        if (cloud) {
          setBundle(cloud);
          setBaseMode(cloud.meta.config.baseMode ?? 'all');
          setThreshold(cloud.meta.config.threshold ?? 0.2);
        } else {
          // Store not yet created in cloud — gracefully show interactive 100-bin demo store
          const demo = createDemoStoreBundle(initialParams.storeId);
          setBundle(demo);
          setBaseMode(demo.meta.config.baseMode);
          setThreshold(demo.meta.config.threshold);
        }
      } catch (err) {
        if (cancelled) return;
        // If private store accessed without auth, inform cleanly while keeping demo preview usable
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
          setStoreNotice('该门店未开启公开分享，请登录后查看或当前浏览示例沙盘。');
        }
      } finally {
        if (!cancelled) setLoadingStore(false);
      }
    }
    if (authReady) {
      void hydrate();
    }
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid, initialParams.storeId]);

  const canEdit = useMemo(() => {
    if (!user || !user.emailVerified) return false;
    if (!bundle.isCloudSynced) return true; // Signed-in user can publish/manage initial demo store
    return canUserEditStore(user, isAdmin, bundle.meta);
  }, [user, isAdmin, bundle]);

  const activeCells = editMode && draftCells ? draftCells : bundle.layout.cells;
  const activeSkus = editMode && draftSkus ? draftSkus : bundle.layout.skus;

  // Pure function efficiency calculation (reacts instantaneously to any filter/edit)
  const report = useMemo(() => {
    const activeConfig: StoreConfig = {
      ...bundle.meta.config,
      baseMode,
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
  }, [bundle.layout.shelves, activeCells, activeSkus, bundle.sales, bundle.meta.config, baseMode, threshold, dateFrom, dateTo]);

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

  // Date preset handler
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

  // Ensure cloud store exists before first admin write
  const ensureCloudStore = useCallback(async (): Promise<StoreBundle> => {
    if (bundle.isCloudSynced) return bundle;
    if (!user) throw new Error('请先使用 Google 账号登录管理员');
    const seeded = await seedDemoStoreToCloud(user, bundle.meta.id, bundle.meta.name);
    setBundle(seeded);
    return seeded;
  }, [bundle, user]);

  // Auth actions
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

  // Bin click handler (3D or 2D)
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

  // Batch select cells (2D row/col/shelf quick select in Edit Mode)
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

  // SKU Row click from AnalyticsPanel -> fly 3D camera + open detail
  const handleSelectSkuRow = useCallback((sku: SkuMetrics) => {
    setSelectedSkuCode(sku.code);
    setMobileSheetExpanded(false);
    if (sku.shelfPlacements.length > 0) {
      setFocusShelfId(sku.shelfPlacements[0].shelfId);
      setFocusSeq((s) => s + 1);
    }
  }, []);

  // Enter / Exit Edit Mode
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

  // Bind selected cells in draft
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
      const synced = await ensureCloudStore();
      const updatedLayout = await saveLayoutBindings(
        synced.meta.id,
        synced.meta,
        synced.layout,
        draftCells,
        draftSkus
      );
      setBundle((prev) => ({
        ...prev,
        meta: { ...synced.meta, cellCount: updatedLayout.cells.length },
        layout: updatedLayout,
        isCloudSynced: true,
      }));
      setEditMode(false);
      setDraftCells(null);
      setDraftSkus(null);
      setSelectedCellIds(new Set());
      showToast(`已保存 ${pendingChangeCount} 个缸格变更并同步至云端`);
    } catch (err) {
      showToast(`保存失败：${err instanceof Error ? err.message : '权限不足'}`);
    } finally {
      setSavingBindings(false);
    }
  };

  // Commit Layout Excel Import
  const handleCommitLayoutImport = async (preview: LayoutImportPreview) => {
    if (!user) throw new Error('请先登录管理员');
    const synced = await ensureCloudStore();
    const existingMap = new Map(synced.layout.skus.map((s) => [s.code, s]));
    for (const code of preview.discoveredSkuCodes) {
      if (!existingMap.has(code)) {
        existingMap.set(code, { code, name: code, category: '未分类' });
      }
    }
    const { layout } = await commitLayoutImport(
      user,
      synced.meta.id,
      synced.meta,
      synced.layout,
      preview.fileName,
      preview.shelves,
      preview.cells,
      Array.from(existingMap.values())
    );
    setBundle((prev) => ({
      ...prev,
      meta: {
        ...synced.meta,
        shelfCount: layout.shelves.length,
        cellCount: layout.cells.length,
      },
      layout,
      isCloudSynced: true,
    }));
    setSelectedSkuCode(null);
    setCameraPreset('overview');
    setCameraPresetSeq((s) => s + 1);
  };

  // Commit Sales Excel/CSV Import
  const handleCommitSalesImport = async (preview: SalesImportPreview) => {
    if (!user) throw new Error('请先登录管理员');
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
    setBundle((prev) => ({
      ...prev,
      layout: { ...synced.layout, skus },
      sales,
      isCloudSynced: true,
    }));
  };

  // Refresh Import History
  const handleRefreshBatches = useCallback(async () => {
    if (!bundle.isCloudSynced) return;
    setLoadingBatches(true);
    try {
      const list = await listImportBatches(bundle.meta.id, bundle.meta.ownerId);
      setImportBatches(list);
    } catch {
      setImportBatches([]);
    } finally {
      setLoadingBatches(false);
    }
  }, [bundle.isCloudSynced, bundle.meta.id, bundle.meta.ownerId]);

  // Rollback Import Batch
  const handleRollbackBatch = async (batch: ImportBatch) => {
    const res = await rollbackImportBatch(bundle.meta.id, bundle.meta, batch, bundle.sales);
    setBundle((prev) => ({
      ...prev,
      layout: res.restoredLayout ?? prev.layout,
      sales: res.remainingSales ?? prev.sales,
    }));
    await handleRefreshBatches();
  };

  // Save Store Settings
  const handleSaveSettings = async (updates: {
    name: string;
    description: string;
    config: StoreConfig;
  }) => {
    const synced = await ensureCloudStore();
    await saveStoreSettings(synced.meta.id, synced.meta, updates);
    setBundle((prev) => ({
      ...prev,
      meta: {
        ...synced.meta,
        name: updates.name,
        description: updates.description,
        config: updates.config,
      },
      isCloudSynced: true,
    }));
    setThreshold(updates.config.threshold);
  };

  // Toggle Public H5 Share
  const handleTogglePublicShare = async (enabled: boolean) => {
    const synced = await ensureCloudStore();
    await saveStoreSettings(synced.meta.id, synced.meta, { isPublicShare: enabled });
    setBundle((prev) => ({
      ...prev,
      meta: { ...synced.meta, isPublicShare: enabled },
      layout: { ...synced.layout, isPublicShare: enabled },
      isCloudSynced: true,
    }));
    showToast(enabled ? '已开启免登录 H5 只读分享' : '已关闭公开分享，仅管理员可见');
  };

  // Publish / Reset Demo Data to Cloud
  const handlePublishDemoToCloud = async () => {
    if (!user) {
      showToast('请先登录管理员账号');
      return;
    }
    const seeded = await seedDemoStoreToCloud(user, bundle.meta.id, bundle.meta.name);
    setBundle(seeded);
    setThreshold(seeded.meta.config.threshold);
    setBaseMode(seeded.meta.config.baseMode);
    showToast('已将 100 缸标准门店沙盘发布至云端');
  };

  const categoryNames = useMemo(() => {
    const set = new Set<string>();
    for (const s of activeSkus) {
      if (s.category) set.add(s.category);
    }
    return Array.from(set);
  }, [activeSkus]);

  return (
    <div className="h-dvh w-full flex flex-col bg-[#F6F7F9] text-[#0F172A] overflow-hidden">
      {/* Compact Single-Row Top Bar (<= 52px on mobile, strict 3-zone balance) */}
      <header className="shrink-0 h-[52px] px-3.5 sm:px-5 bg-white border-b border-slate-200 flex items-center justify-between gap-4 z-30">
        {/* Zone 1: Store Wordmark */}
        <div className="min-w-0 flex items-center gap-2">
          <span className="text-sm sm:text-base font-bold tracking-tight text-slate-900 truncate whitespace-nowrap">
            {bundle.meta.name}
          </span>
          {initialParams.isShareMode && !user && (
            <span className="hidden sm:inline text-xs text-slate-400 whitespace-nowrap">
              · 只读分享
            </span>
          )}
        </div>

        {/* Zone 2: Clean Admin Action Links (Desktop) */}
        <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-600">
          {canEdit && (
            <>
              <button
                type="button"
                onClick={handleToggleEditMode}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                  editMode
                    ? 'text-[#1D4ED8] font-semibold'
                    : 'hover:text-slate-900'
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
                数据导入与设置
              </button>
            </>
          )}
        </nav>

        {/* Zone 3: Primary Share H5 Action + Auth */}
        <div className="flex items-center gap-2 shrink-0">
          {canEdit && (
            <button
              type="button"
              onClick={() => setManageOpen(true)}
              className="md:hidden min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
              title="数据导入与设置"
              aria-label="数据导入与设置"
            >
              <Database className="w-4 h-4" />
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={handleToggleEditMode}
              className={`md:hidden min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border transition-colors ${
                editMode
                  ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
              title="编辑缸格绑定"
              aria-label="编辑缸格绑定"
            >
              <Pencil className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="min-h-[36px] px-3 sm:px-3.5 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>分享 H5</span>
          </button>

          {user ? (
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[36px] px-2.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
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
              className="min-h-[36px] px-2.5 sm:px-3 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">管理员登录</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Responsive Workspace: Desktop Left 3D/2D + Right Rail | Mobile Top 3D/2D + Bottom Sheet */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row relative overflow-hidden">
        {/* Spatial 3D / 2D Primary Viewport */}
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

          {/* Subtle Top-Left Notice if store is private or loading */}
          {(loadingStore || storeNotice) && (
            <div className="absolute top-3 left-3 z-20 px-3 py-1.5 bg-white/95 border border-slate-200 rounded-lg shadow-xs text-xs text-slate-700">
              {loadingStore ? '正在同步门店货架数据...' : storeNotice}
            </div>
          )}

          {/* Floating SKU Detail Card (Bottom-Left on Desktop, Bottom-Center above Dock on Mobile) */}
          {!editMode && selectedSkuMetrics && (
            <div className="absolute left-3 right-3 sm:right-auto bottom-16 sm:bottom-20 z-20 flex justify-center sm:justify-start pointer-events-none">
              <div className="pointer-events-auto w-full max-w-sm sm:max-w-md">
                <BinDetailDrawer
                  editMode={false}
                  baseMode={baseMode}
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

          {/* Admin Edit Mode Binding Bar */}
          {editMode && (
            <div className="absolute inset-x-0 bottom-0 z-30">
              <BinDetailDrawer
                editMode={true}
                baseMode={baseMode}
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

          {/* Collapsible Bottom Control Dock (Zero backdrop-filter over WebGL canvas!) */}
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
                  {/* 3D / 2D Toggle */}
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

                  {/* Camera Presets (3D mode only) */}
                  {viewMode === '3d' && (
                    <>
                      <span className="h-4 w-px bg-slate-200 shrink-0" />
                      <div className="flex items-center gap-1 shrink-0">
                        {(
                          [
                            ['overview', '全景'],
                            ['aisle', '过道'],
                            ['wall', '靠墙架'],
                            ['island', '中岛柜'],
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

                  {/* Static Color Legend (Desktop/Tablet) */}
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

        {/* Right Analytics Rail (Desktop) / Bottom Expandable Sheet (Mobile) */}
        <aside
          className={`shrink-0 lg:w-[400px] xl:w-[424px] lg:h-full border-t lg:border-t-0 lg:border-l border-slate-200 bg-white flex flex-col transition-all duration-200 ${
            mobileSheetExpanded ? 'h-[74%]' : 'h-[44%]'
          }`}
        >
          {/* Mobile Sheet Expand / Collapse Handle */}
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
              onThresholdChange={setThreshold}
              onHeatFilterChange={setHeatFilter}
              onSelectCategory={setSelectedCategory}
              onSelectSkuRow={handleSelectSkuRow}
            />
          </div>
        </aside>
      </main>

      {/* Modals */}
      <ShareH5Modal
        open={shareOpen}
        storeMeta={bundle.meta}
        isCloudSynced={bundle.isCloudSynced}
        canEdit={canEdit}
        onClose={() => setShareOpen(false)}
        onTogglePublicShare={handleTogglePublicShare}
        onPublishDemoToCloud={handlePublishDemoToCloud}
      />

      <DataManageModal
        open={manageOpen}
        storeMeta={bundle.meta}
        existingSkus={bundle.layout.skus}
        categories={categoryNames}
        importBatches={importBatches}
        loadingBatches={loadingBatches}
        isCloudSynced={bundle.isCloudSynced}
        onClose={() => setManageOpen(false)}
        onCommitLayout={handleCommitLayoutImport}
        onCommitSales={handleCommitSalesImport}
        onRollbackBatch={handleRollbackBatch}
        onSaveSettings={handleSaveSettings}
        onResetDemoData={handlePublishDemoToCloud}
        onRefreshBatches={handleRefreshBatches}
      />

      {/* Non-blocking Toast */}
      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded-xl shadow-lg pointer-events-none">
          {toast}
        </div>
      )}
    </div>
  );
}
