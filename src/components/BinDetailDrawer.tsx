import React, { useMemo, useState } from 'react';
import {
  Check,
  Eraser,
  MapPin,
  Plus,
  Save,
  Search,
  X,
} from 'lucide-react';
import {
  formatCurrency,
  formatIndex,
  formatPercent,
  formatVolume,
  HEAT_META,
  WEIGHT_MODE_META,
} from '../domain/efficiency';
import type { BaseMode, MetricWeightMode, Sku, SkuMetrics } from '../types/store';

interface BinDetailDrawerProps {
  editMode: boolean;
  baseMode: BaseMode;
  weightMode: MetricWeightMode;
  selectedSku: SkuMetrics | null;
  selectedCellIds: Set<string>;
  pendingChangeCount: number;
  allSkus: Sku[];
  saving: boolean;
  onCloseDetail: () => void;
  onFocusShelf: (shelfId: string) => void;
  onBindSelectedCells: (skuCode: string | null, newSku?: Sku) => void;
  onClearSelectedCells: () => void;
  onSaveEditChanges: () => void;
  onDiscardEditChanges: () => void;
}

export const BinDetailDrawer: React.FC<BinDetailDrawerProps> = ({
  editMode,
  baseMode,
  weightMode,
  selectedSku,
  selectedCellIds,
  pendingChangeCount,
  allSkus,
  saving,
  onCloseDetail,
  onFocusShelf,
  onBindSelectedCells,
  onClearSelectedCells,
  onSaveEditChanges,
  onDiscardEditChanges,
}) => {
  const [skuSearch, setSkuSearch] = useState('');
  const [showNewSkuForm, setShowNewSkuForm] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('麻辣');

  const filteredSkus = useMemo(() => {
    const q = skuSearch.trim().toLowerCase();
    if (!q) return allSkus.slice(0, 30);
    return allSkus
      .filter(
        (s) =>
          s.code.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [allSkus, skuSearch]);

  // Edit Mode Binding Bar
  if (editMode) {
    return (
      <div className="bg-white border-t border-slate-200 shadow-[0_-4px_20px_rgba(15,23,42,0.08)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold text-[#1D4ED8]">编辑缸格绑定模式</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="text-slate-600">
              已选 <strong className="font-mono text-slate-900">{selectedCellIds.size}</strong> 格
            </span>
            {pendingChangeCount > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-[#B45309] font-medium">
                  待保存变更 {pendingChangeCount} 格
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onDiscardEditChanges}
              disabled={saving}
              className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              取消退出
            </button>
            <button
              type="button"
              onClick={onSaveEditChanges}
              disabled={saving || pendingChangeCount === 0}
              className="min-h-[36px] px-3.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 rounded-lg transition-colors flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? '保存中...' : `保存变更 (${pendingChangeCount})`}
            </button>
          </div>
        </div>

        {selectedCellIds.size === 0 ? (
          <p className="text-xs text-slate-500">
            在上方 3D 货架或 2D 网格中点击一个或多个缸格，然后在此搜索打秤码绑定或清除绑定。
          </p>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={skuSearch}
                  onChange={(e) => setSkuSearch(e.target.value)}
                  placeholder="搜索已有打秤码或商品名进行绑定..."
                  className="w-full h-9 pl-8 pr-3 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowNewSkuForm((v) => !v)}
                className="min-h-[36px] px-2.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                新打秤码
              </button>
              <button
                type="button"
                onClick={() => onBindSelectedCells(null)}
                className="min-h-[36px] px-2.5 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] hover:bg-[#FEE2E2] rounded-lg transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Eraser className="w-3.5 h-3.5" />
                清空
              </button>
              <button
                type="button"
                onClick={onClearSelectedCells}
                className="min-h-[36px] px-2 text-xs text-slate-500 hover:text-slate-800"
                title="取消选中"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {showNewSkuForm && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                <input
                  type="text"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="打秤码 (如 ML108)"
                  className="h-9 px-2.5 text-xs font-mono border border-slate-200 rounded-lg bg-white"
                />
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="商品名称"
                  className="h-9 px-2.5 text-xs border border-slate-200 rounded-lg bg-white"
                />
                <input
                  type="text"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  placeholder="品类 (如 麻辣)"
                  className="h-9 px-2.5 text-xs border border-slate-200 rounded-lg bg-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    const code = newCode.trim().replace(/\s+/g, '');
                    if (!code) return;
                    onBindSelectedCells(code, {
                      code,
                      name: newName.trim() || code,
                      category: newCategory.trim() || '未分类',
                    });
                    setNewCode('');
                    setNewName('');
                    setShowNewSkuForm(false);
                  }}
                  className="h-9 px-3 bg-[#1D4ED8] text-white text-xs font-medium rounded-lg hover:bg-[#1E40AF] flex items-center justify-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  创建并绑定
                </button>
              </div>
            )}

            <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
              {filteredSkus.map((sku) => (
                <button
                  key={sku.code}
                  type="button"
                  onClick={() => onBindSelectedCells(sku.code)}
                  className="px-2.5 py-1.5 text-xs bg-slate-100 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
                >
                  <span className="font-medium">{sku.name}</span>
                  <span className="font-mono text-[10px] text-slate-500">{sku.code}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  // View Mode: SKU Detail Card
  if (!selectedSku) return null;

  const meta = HEAT_META[selectedSku.heatLevel];
  const weightMeta = WEIGHT_MODE_META[weightMode];
  const areaShare =
    baseMode === 'category' ? selectedSku.categoryAreaShare : selectedSku.areaShare;
  const salesShare =
    baseMode === 'category' ? selectedSku.categorySalesShare : selectedSku.salesShare;

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-lg p-4 w-full max-w-md">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-slate-900 truncate">
              {selectedSku.name}
            </h3>
            <span className={`text-xs font-semibold ${meta.textClass}`}>
              {meta.label}
            </span>
          </div>
          <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
            <span className="font-mono">{selectedSku.code}</span>
            <span aria-hidden="true">·</span>
            <span>{selectedSku.category}</span>
            <span aria-hidden="true">·</span>
            <span>
              {baseMode === 'category' ? '品类内' : '全场'} · {weightMeta.shortLabel}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseDetail}
          className="min-h-[36px] min-w-[36px] -mt-1 -mr-1 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          aria-label="关闭详情"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Key Metric Grid */}
      <div className="mt-3 grid grid-cols-3 gap-2">
        <div className={`p-2.5 rounded-xl border ${meta.bgClass} ${meta.borderClass}`}>
          <div className="text-[11px] text-slate-600">品效指数</div>
          <div className={`mt-0.5 text-lg font-mono font-bold tabular-nums ${meta.textClass}`}>
            {formatIndex(selectedSku.index)}
          </div>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
          <div className="text-[11px] text-slate-500">占用体积 / {weightMeta.shareLabel}</div>
          <div className="mt-0.5 text-sm font-mono font-semibold tabular-nums text-slate-900">
            {formatVolume(selectedSku.volumeM3)} · {formatPercent(areaShare)}
          </div>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
          <div className="text-[11px] text-slate-500">销售 / 占比</div>
          <div className="mt-0.5 text-sm font-mono font-semibold tabular-nums text-slate-900">
            {formatPercent(salesShare)}
          </div>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1 text-xs text-slate-600 px-1">
        <span>
          区间销售额：<strong className="font-mono tabular-nums text-slate-900">{formatCurrency(selectedSku.salesAmount)}</strong>
        </span>
        <span>
          单方产出：<strong className="font-mono tabular-nums text-slate-900">
            {selectedSku.salesPerM3 !== null ? `${formatCurrency(selectedSku.salesPerM3)}/m³` : '—'}
          </strong>
        </span>
      </div>

      {/* Shelf Placements with quick 3D fly-to */}
      {selectedSku.shelfPlacements.length > 0 && (
        <div className="mt-3 pt-3 border-t border-slate-100">
          <div className="text-[11px] text-slate-500 mb-1.5">陈列分布（点击定位货架）</div>
          <div className="flex flex-wrap gap-1.5">
            {selectedSku.shelfPlacements.map((p) => (
              <button
                key={p.shelfId}
                type="button"
                onClick={() => onFocusShelf(p.shelfId)}
                className="min-h-[32px] px-2.5 py-1 text-xs bg-slate-100 hover:bg-[#EFF6FF] hover:text-[#1D4ED8] text-slate-700 rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer"
              >
                <MapPin className="w-3 h-3" />
                <span>{p.shelfName}</span>
                <span className="font-mono text-[11px] text-slate-500">
                  {p.cellCount}格 · {formatVolume(p.volumeM3)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
