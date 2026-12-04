import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  Package,
  RotateCcw,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatVolumeM3 } from '../domain/efficiency';
import {
  downloadFailedRowsCsv,
  downloadLayoutTemplate,
  downloadSalesTemplate,
  exportStoreBindingExcel,
  parseLayoutWorkbook,
  parseSalesWorkbook,
  type LayoutImportPreview,
  type SalesImportPreview,
} from '../domain/excelParser';
import type { FileDownloadResult } from '../lib/fileDownload';
import { exportStorePackage, parseStorePackageFile } from '../lib/localStoreVault';
import type {
  ImportBatch,
  MetricWeightMode,
  Sku,
  StoreBundle,
  StoreConfig,
  StoreMeta,
} from '../types/store';
import { FileDownloadGuideModal } from './FileDownloadGuideModal';

interface DataManageModalProps {
  open: boolean;
  bundle: StoreBundle;
  storeMeta: StoreMeta;
  existingSkus: Sku[];
  categories: string[];
  importBatches: ImportBatch[];
  loadingBatches: boolean;
  isCloudSynced: boolean;
  canDeleteStore?: boolean;
  onClose: () => void;
  onCommitLayout: (preview: LayoutImportPreview) => Promise<void>;
  onCommitSales: (preview: SalesImportPreview) => Promise<void>;
  onRollbackBatch: (batch: ImportBatch) => Promise<void>;
  onSaveSettings: (updates: {
    name: string;
    description: string;
    config: StoreConfig;
  }) => Promise<void>;
  onResetDemoData: () => Promise<void>;
  onRefreshBatches: () => Promise<void>;
  onImportStorePackage: (pkg: StoreBundle) => void;
  onDeleteCurrentStore?: () => void;
  onPopulateMockData?: () => void;
}

type TabKey = 'layout' | 'sales' | 'history' | 'settings';

export const DataManageModal: React.FC<DataManageModalProps> = ({
  open,
  bundle,
  storeMeta,
  existingSkus,
  categories,
  importBatches,
  loadingBatches,
  isCloudSynced,
  canDeleteStore = false,
  onClose,
  onCommitLayout,
  onCommitSales,
  onRollbackBatch,
  onSaveSettings,
  onResetDemoData,
  onRefreshBatches,
  onImportStorePackage,
  onDeleteCurrentStore,
  onPopulateMockData,
}) => {
  const [tab, setTab] = useState<TabKey>('layout');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [layoutPreview, setLayoutPreview] = useState<LayoutImportPreview | null>(null);
  const [salesPreview, setSalesPreview] = useState<SalesImportPreview | null>(null);
  const [downloadGuide, setDownloadGuide] = useState<FileDownloadResult | null>(null);

  const runDownload = async (action: () => Promise<FileDownloadResult>) => {
    setFeedback(null);
    try {
      const result = await action();
      if (result.status === 'wechat-fallback' || result.status === 'failed') {
        setDownloadGuide(result);
      } else if (result.status === 'downloaded' || result.status === 'shared') {
        setFeedback({ type: 'ok', text: result.message });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: `导出失败：${err instanceof Error ? err.message : '请稍后重试'}`,
      });
    }
  };

  // Settings form state
  const [storeName, setStoreName] = useState(storeMeta.name);
  const [storeDesc, setStoreDesc] = useState(storeMeta.description ?? '');
  const [weightMode, setWeightMode] = useState<MetricWeightMode>(
    storeMeta.config.weightMode ?? 'volume'
  );
  const [thresholdPct, setThresholdPct] = useState(Math.round(storeMeta.config.threshold * 100));
  const [zeroSalesAsRed, setZeroSalesAsRed] = useState(storeMeta.config.zeroSalesAsRed);
  const [targetInputs, setTargetInputs] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setStoreName(storeMeta.name);
    setStoreDesc(storeMeta.description ?? '');
    setWeightMode(storeMeta.config.weightMode ?? 'volume');
    setThresholdPct(Math.round(storeMeta.config.threshold * 100));
    setZeroSalesAsRed(storeMeta.config.zeroSalesAsRed);
    const map: Record<string, string> = {};
    for (const c of categories) {
      const val = storeMeta.config.categoryTargets?.[c];
      map[c] = val ? String(Math.round(val * 100)) : '';
    }
    setTargetInputs(map);
    setFeedback(null);
  }, [open, storeMeta, categories]);

  useEffect(() => {
    if (open && tab === 'history') {
      void onRefreshBatches();
    }
  }, [open, tab, onRefreshBatches]);

  if (!open) return null;

  const handleLayoutFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    setBusy(true);
    try {
      const preview = await parseLayoutWorkbook(file, existingSkus, bundle);
      setLayoutPreview(preview);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: `解析棚格图失败：${err instanceof Error ? err.message : '文件格式有误'}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSalesFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    setBusy(true);
    try {
      const preview = await parseSalesWorkbook(file);
      setSalesPreview(preview);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: `解析销售表失败：${err instanceof Error ? err.message : '文件格式有误'}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleImportPackageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    setBusy(true);
    try {
      const imported = await parseStorePackageFile(file);
      onImportStorePackage(imported);
      setFeedback({
        type: 'ok',
        text: `已导入门店模型包「${imported.meta.name}」（${imported.layout.shelves.length} 组货架，${imported.layout.cells.length} 缸）并自动切换。`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: `导入模型包失败：${err instanceof Error ? err.message : 'JSON 格式有误'}`,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-5">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">数据导入与门店管理</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="shrink-0 flex items-center gap-1 px-5 pt-2 border-b border-slate-200 overflow-x-auto">
          {(
            [
              ['layout', '导入棚格图 / 模型包', FileSpreadsheet],
              ['sales', '导入销售数据', Upload],
              ['history', '导入记录 / 回滚', History],
              ['settings', '门店与口径设置', Settings],
            ] as [TabKey, string, React.ElementType][]
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setFeedback(null);
              }}
              className={`relative px-3 py-2.5 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                tab === key ? 'text-[#1D4ED8]' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
              {tab === key && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#1D4ED8]" />
              )}
            </button>
          ))}
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`mx-5 mt-4 px-3.5 py-2.5 rounded-xl text-xs flex items-center gap-2 border ${
              feedback.type === 'ok'
                ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
            }`}
          >
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 scrollbar-thin">
          {/* TAB 1: LAYOUT EXCEL IMPORT & STORE PACKAGE */}
          {tab === 'layout' && (
            <div className="space-y-4">
              {/* Store-specific Excel export bar */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <div className="text-xs text-slate-600 space-y-0.5">
                  <div className="font-semibold text-slate-900">
                    导出本门店「格位绑品清单 Excel」（含每格独立长×高×深与体积）
                  </div>
                  <div>
                    导出的清单逐行列出每个 3D 格位编号与尺寸，只需在「打秤码」列填码（也可顺手改宽/高/深 cm）再导回即可精确还原并按体积算坪效。
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void runDownload(() =>
                        exportStoreBindingExcel(bundle, { includeCurrentBindings: false })
                      )
                    }
                    className="min-h-[34px] px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    导出本门店空白绑品清单 (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runDownload(() =>
                        exportStoreBindingExcel(bundle, { includeCurrentBindings: true })
                      )
                    }
                    className="min-h-[34px] px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-white border border-[#BFDBFE] hover:bg-[#EFF6FF] rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    导出当前已绑品清单 (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => void runDownload(downloadLayoutTemplate)}
                    className="min-h-[34px] px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    通用示例模板
                  </button>
                </div>
              </div>

              <label className="block border-2 border-dashed border-slate-300 hover:border-[#1D4ED8] rounded-2xl p-5 text-center cursor-pointer transition-colors bg-[#FAFBFC]">
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={handleLayoutFile}
                  className="hidden"
                />
                <FileSpreadsheet className="w-7 h-7 text-slate-400 mx-auto mb-1.5" />
                <div className="text-sm font-medium text-slate-900">
                  点击上传已填好的绑品清单或棚格图 Excel（.xlsx / .xls）
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  支持新式「格位绑品清单」与旧式矩阵棚格表，自动识别每层不同格数、单格长宽高与 _layout 3D 坐标
                </div>
              </label>

              {layoutPreview && (
                <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        解析预览：{layoutPreview.fileName}
                      </span>
                      <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] shrink-0">
                        {layoutPreview.importFormat === 'list' ? '清单式绑品表' : '矩阵式棚格图'}
                      </span>
                    </div>
                    <span className="text-xs font-mono text-slate-600">
                      {layoutPreview.shelves.length} 组货架 · {layoutPreview.cells.length} 格 ·{' '}
                      {formatVolumeM3(layoutPreview.totalVolumeM3)}
                    </span>
                  </div>

                  {layoutPreview.hasCustomLayout && (
                    <div className="px-3 py-2 bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg text-xs text-[#1E3A8A]">
                      已识别定制门店 <span className="font-mono">_layout</span> 空间元数据
                      {layoutPreview.floorplan
                        ? `（${layoutPreview.floorplan.widthMeters}m × ${layoutPreview.floorplan.depthMeters}m`
                        : '（'}
                      {layoutPreview.roundOrArcCount > 0
                        ? `，含 ${layoutPreview.roundOrArcCount} 组圆形/弧形货架`
                        : ''}
                      ），导入后将精确还原 3D 位置、分层长宽高与造型。
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="p-2.5 bg-slate-50 rounded-lg">
                      <div className="text-slate-500">总陈列体积</div>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5">
                        {formatVolumeM3(layoutPreview.totalVolumeM3)}
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded-lg">
                      <div className="text-slate-500">识别打秤码</div>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5">
                        {layoutPreview.discoveredSkuCodes.length} 个
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded-lg">
                      <div className="text-slate-500">空白缸格</div>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5">
                        {layoutPreview.emptyCellCount} 格
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded-lg">
                      <div className="text-slate-500">未建档新码</div>
                      <div className="font-mono font-semibold text-[#B45309] mt-0.5">
                        {layoutPreview.unknownSkuCodes.length} 个
                      </div>
                    </div>
                  </div>

                  {layoutPreview.crossShelfDuplicates.length > 0 && (
                    <div className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-lg">
                      <span className="font-medium text-slate-800">跨货架分布打秤码：</span>
                      {layoutPreview.crossShelfDuplicates
                        .slice(0, 6)
                        .map((d) => `${d.code} (${d.shelves.join('/')})`)
                        .join('、')}
                    </div>
                  )}

                  {layoutPreview.warnings.length > 0 && (
                    <div className="text-xs text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] p-2.5 rounded-lg space-y-1">
                      {layoutPreview.warnings.map((w, i) => (
                        <div key={i}>{w}</div>
                      ))}
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setLayoutPreview(null)}
                      className="min-h-[38px] px-3.5 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                    >
                      放弃
                    </button>
                    <button
                      type="button"
                      disabled={busy || layoutPreview.cells.length === 0}
                      onClick={async () => {
                        setBusy(true);
                        setFeedback(null);
                        try {
                          await onCommitLayout(layoutPreview);
                          setLayoutPreview(null);
                          setFeedback({
                            type: 'ok',
                            text: '棚格图已成功导入，3D 货架与 2D 网格已同步更新（已自动保存回滚备份）。',
                          });
                        } catch (err) {
                          setFeedback({
                            type: 'err',
                            text: `提交失败：${err instanceof Error ? err.message : '操作受限'}`,
                          });
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="min-h-[38px] px-4 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 rounded-lg cursor-pointer"
                    >
                      {busy ? '写入中...' : '确认导入并更新 3D 货架'}
                    </button>
                  </div>
                </div>
              )}

              {/* Portable .store3d.json Store Package Exchange */}
              <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
                <div className="text-xs text-slate-600 space-y-0.5">
                  <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-slate-500" />
                    完整门店模型包（.store3d.json）
                  </div>
                  <div>跨电脑同步整店 3D 底图 + 绑定关系 + 销售数据</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void runDownload(() => exportStorePackage(bundle))}
                    className="min-h-[34px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    导出模型包
                  </button>
                  <label className="min-h-[34px] px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] hover:bg-[#DBEAFE] rounded-lg flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    导入模型包
                    <input
                      type="file"
                      accept=".json,.store3d.json"
                      onChange={handleImportPackageFile}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: DAILY SALES IMPORT */}
          {tab === 'sales' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <div className="text-xs text-slate-600 space-y-0.5">
                  <div className="font-semibold text-slate-900">每日销售表规范</div>
                  <div>支持列名：日期、打秤码、商品名称、品类、销售额、销量（可选）。同日同码重复上传自动覆盖。</div>
                </div>
                <button
                  type="button"
                  onClick={() => void runDownload(downloadSalesTemplate)}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-white border border-[#BFDBFE] hover:bg-[#EFF6FF] rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  下载销售模板 (.xlsx)
                </button>
              </div>

              {onPopulateMockData && bundle.layout.shelves.length > 0 && (
                <div className="p-3.5 bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-[#065F46] space-y-0.5">
                    <div className="font-semibold flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      快速看效果：为当前自建门店自动生成模拟商品与销售
                    </div>
                    <p>
                      保留您当前的 {bundle.layout.shelves.length} 组货架（{bundle.layout.cells.length} 缸），自动分区绑品并注入 30 天红/黄/绿品效测试销售数据。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onPopulateMockData();
                      onClose();
                    }}
                    className="min-h-[36px] px-3.5 py-1.5 text-xs font-medium text-white bg-[#059669] hover:bg-[#047857] rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    一键填充并看 3D 热力
                  </button>
                </div>
              )}

              <label className="block border-2 border-dashed border-slate-300 hover:border-[#1D4ED8] rounded-2xl p-6 text-center cursor-pointer transition-colors bg-[#FAFBFC]">
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleSalesFile}
                  className="hidden"
                />
                <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                <div className="text-sm font-medium text-slate-900">
                  点击选择每日销售 Excel / CSV 文件
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  自动校验日期与数值格式，异常行支持一键导出 CSV 核查
                </div>
              </label>

              {salesPreview && (
                <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-white">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      校验结果：{salesPreview.fileName}
                    </span>
                    {salesPreview.dateMin && (
                      <span className="text-xs font-mono text-slate-500">
                        {salesPreview.dateMin} ~ {salesPreview.dateMax}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="p-2.5 bg-[#ECFDF5] rounded-lg">
                      <div className="text-[#047857]">有效销售行</div>
                      <div className="font-mono font-semibold text-[#047857] mt-0.5">
                        {salesPreview.records.length} 条
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded-lg">
                      <div className="text-slate-500">带入商品主数据</div>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5">
                        {salesPreview.discoveredSkus.length} 个
                      </div>
                    </div>
                    <div className="p-2.5 bg-[#FEF2F2] rounded-lg">
                      <div className="text-[#B91C1C]">校验失败行</div>
                      <div className="font-mono font-semibold text-[#B91C1C] mt-0.5">
                        {salesPreview.errors.length} 条
                      </div>
                    </div>
                  </div>

                  {salesPreview.errors.length > 0 && (
                    <div className="flex items-center justify-between p-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-lg text-xs text-[#B91C1C]">
                      <span>
                        发现 {salesPreview.errors.length} 条格式异常（如：{salesPreview.errors[0].reason}）
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void runDownload(() => downloadFailedRowsCsv(salesPreview.errors))
                        }
                        className="font-medium underline ml-2 whitespace-nowrap cursor-pointer"
                      >
                        下载失败明细 CSV
                      </button>
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setSalesPreview(null)}
                      className="min-h-[38px] px-3.5 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                    >
                      放弃
                    </button>
                    <button
                      type="button"
                      disabled={busy || salesPreview.records.length === 0}
                      onClick={async () => {
                        setBusy(true);
                        setFeedback(null);
                        try {
                          await onCommitSales(salesPreview);
                          setSalesPreview(null);
                          setFeedback({
                            type: 'ok',
                            text: '销售数据已导入并覆盖同日同码记录，热力图已实时刷新。',
                          });
                        } catch (err) {
                          setFeedback({
                            type: 'err',
                            text: `导入失败：${err instanceof Error ? err.message : '操作受限'}`,
                          });
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="min-h-[38px] px-4 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 rounded-lg cursor-pointer"
                    >
                      {busy ? '导入中...' : `确认导入 ${salesPreview.records.length} 条记录`}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: IMPORT HISTORY & ROLLBACK */}
          {tab === 'history' && (
            <div className="space-y-3">
              {loadingBatches ? (
                <div className="text-xs text-slate-500 py-8 text-center">加载导入记录中...</div>
              ) : importBatches.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center">
                  当前门店暂无导入历史批次（导入棚格图或销售表后会自动记录并支持一键回滚）
                </div>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                  {importBatches.map((b) => (
                    <div
                      key={b.batchId}
                      className="p-3.5 flex items-center justify-between gap-3 bg-white"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold text-slate-900 truncate">
                            {b.fileName}
                          </span>
                          <span className="text-slate-500">
                            {b.type === 'layout' ? '棚格图' : '销售数据'}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] font-mono text-slate-500">
                          {b.batchId} · {b.rowCount} 条
                          {b.failedCount > 0 ? ` · 失败 ${b.failedCount} 条` : ''}
                          {' · '}
                          {b.status === 'rolled_back' ? '已回滚' : '生效中'}
                        </div>
                      </div>

                      {b.status === 'active' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            setFeedback(null);
                            try {
                              await onRollbackBatch(b);
                              setFeedback({ type: 'ok', text: `批次 ${b.fileName} 已回滚。` });
                            } catch (err) {
                              setFeedback({
                                type: 'err',
                                text: `回滚失败：${err instanceof Error ? err.message : '操作受限'}`,
                              });
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="min-h-[34px] px-3 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] hover:bg-[#FEE2E2] rounded-lg flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          回滚
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400 shrink-0">已回滚</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: STORE & CONFIG SETTINGS */}
          {tab === 'settings' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs text-slate-600 flex flex-col gap-1">
                  <span className="font-medium text-slate-800">门店名称</span>
                  <input
                    type="text"
                    value={storeName}
                    maxLength={80}
                    onChange={(e) => setStoreName(e.target.value)}
                    className="h-10 px-3 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                  />
                </label>
                <label className="text-xs text-slate-600 flex flex-col gap-1">
                  <span className="font-medium text-slate-800">默认红黄绿阈值（±%）</span>
                  <input
                    type="number"
                    min={5}
                    max={80}
                    value={thresholdPct}
                    onChange={(e) => setThresholdPct(Number(e.target.value))}
                    className="h-10 px-3 font-mono border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                  />
                </label>
              </div>

              <label className="text-xs text-slate-600 flex flex-col gap-1">
                <span className="font-medium text-slate-800">门店说明</span>
                <input
                  type="text"
                  value={storeDesc}
                  maxLength={200}
                  onChange={(e) => setStoreDesc(e.target.value)}
                  className="h-10 px-3 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                />
              </label>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">默认空间换算口径</div>
                    <div className="text-[11px] text-slate-500">
                      推荐按每格真实体积（长×高×深）计算空间占比与单方产出，兼容阶梯式异形格货架
                    </div>
                  </div>
                  <div className="inline-flex bg-white border border-slate-200 p-0.5 rounded-lg">
                    {(
                      [
                        ['volume', '按体积 (m³)'],
                        ['area', '按面积 (㎡)'],
                        ['count', '按格数'],
                      ] as [MetricWeightMode, string][]
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setWeightMode(mode)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          weightMode === mode
                            ? 'bg-[#1D4ED8] text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <label className="flex items-center justify-between p-3 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-slate-900">有缸无销售标红</div>
                  <div className="text-[11px] text-slate-500">
                    开启后，有陈列缸位但区间销售额为 0 的商品指数记为 0.00 并标红；关闭则标灰
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={zeroSalesAsRed}
                  onChange={(e) => setZeroSalesAsRed(e.target.checked)}
                  className="w-4 h-4 accent-[#1D4ED8]"
                />
              </label>

              {categories.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    手工指定品类目标占比（可选，留空按当前口径实际空间占比计算）
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {categories.map((cat) => (
                      <label
                        key={cat}
                        className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-col gap-1"
                      >
                        <span className="font-medium text-slate-800 truncate">{cat}</span>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={1}
                            max={100}
                            placeholder="自动"
                            value={targetInputs[cat] ?? ''}
                            onChange={(e) =>
                              setTargetInputs((prev) => ({ ...prev, [cat]: e.target.value }))
                            }
                            className="w-full h-8 px-2 font-mono text-xs bg-white border border-slate-200 rounded-lg"
                          />
                          <span className="text-[11px] text-slate-400">%</span>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setFeedback(null);
                      try {
                        await onResetDemoData();
                        setFeedback({
                          type: 'ok',
                          text: isCloudSynced
                            ? '已重置标准示例数据并同步至云端。'
                            : '已重置标准示例数据。',
                        });
                      } catch (err) {
                        setFeedback({
                          type: 'err',
                          text: `载入失败：${err instanceof Error ? err.message : '操作受限'}`,
                        });
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="min-h-[38px] px-3 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    重置示例数据
                  </button>

                  {canDeleteStore && onDeleteCurrentStore && (
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteCurrentStore();
                        onClose();
                      }}
                      className="min-h-[38px] px-3 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] hover:bg-[#FEE2E2] rounded-lg flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      删除本门店
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setFeedback(null);
                    try {
                      const categoryTargets: Record<string, number> = {};
                      for (const [k, raw] of Object.entries(targetInputs)) {
                        const num = Number(raw);
                        if (raw.trim() !== '' && Number.isFinite(num) && num > 0 && num <= 100) {
                          categoryTargets[k] = Number((num / 100).toFixed(4));
                        }
                      }
                      await onSaveSettings({
                        name: storeName.trim() || storeMeta.name,
                        description: storeDesc.trim(),
                        config: {
                          ...storeMeta.config,
                          weightMode,
                          threshold: Math.max(0.05, Math.min(0.8, thresholdPct / 100)),
                          zeroSalesAsRed,
                          categoryTargets,
                        },
                      });
                      setFeedback({ type: 'ok', text: '门店与品效口径配置已保存。' });
                    } catch (err) {
                      setFeedback({
                        type: 'err',
                        text: `保存失败：${err instanceof Error ? err.message : '操作受限'}`,
                      });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="min-h-[38px] px-4 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
                >
                  {busy ? '保存中...' : '保存配置'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <FileDownloadGuideModal
        result={downloadGuide}
        onClose={() => setDownloadGuide(null)}
      />
    </div>
  );
};
