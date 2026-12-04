import React, { useMemo, useState } from 'react';
import { AlertCircle, ChevronRight, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  formatCurrency,
  formatIndex,
  formatPercent,
  formatVolume,
  HEAT_META,
  WEIGHT_MODE_META,
} from '../domain/efficiency';
import type {
  BaseMode,
  DateRangePreset,
  EfficiencyReport,
  HeatLevel,
  MetricWeightMode,
  SkuMetrics,
} from '../types/store';

interface AnalyticsPanelProps {
  report: EfficiencyReport;
  datePreset: DateRangePreset;
  dateFrom: string;
  dateTo: string;
  baseMode: BaseMode;
  weightMode: MetricWeightMode;
  threshold: number;
  heatFilter: HeatLevel | 'all';
  selectedCategory: string | null;
  selectedSkuCode: string | null;
  canEdit: boolean;
  onDatePresetChange: (preset: DateRangePreset) => void;
  onCustomDateChange: (from: string, to: string) => void;
  onBaseModeChange: (mode: BaseMode) => void;
  onWeightModeChange: (mode: MetricWeightMode) => void;
  onThresholdChange: (threshold: number) => void;
  onHeatFilterChange: (filter: HeatLevel | 'all') => void;
  onSelectCategory: (category: string | null) => void;
  onSelectSkuRow: (sku: SkuMetrics) => void;
}

export const AnalyticsPanel: React.FC<AnalyticsPanelProps> = ({
  report,
  datePreset,
  dateFrom,
  dateTo,
  baseMode,
  weightMode,
  threshold,
  heatFilter,
  selectedCategory,
  selectedSkuCode,
  onDatePresetChange,
  onCustomDateChange,
  onBaseModeChange,
  onWeightModeChange,
  onThresholdChange,
  onHeatFilterChange,
  onSelectCategory,
  onSelectSkuRow,
}) => {
  const weightMeta = WEIGHT_MODE_META[weightMode];
  const [searchQuery, setSearchQuery] = useState('');
  const [showThresholdPanel, setShowThresholdPanel] = useState(false);
  const [activeTab, setActiveTab] = useState<'sku' | 'category'>('sku');

  const filteredSkus = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return report.skuList.filter((item) => {
      if (selectedCategory && item.category !== selectedCategory) return false;
      if (heatFilter !== 'all' && item.heatLevel !== heatFilter) return false;
      if (q) {
        const hit =
          item.code.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [report.skuList, selectedCategory, heatFilter, searchQuery]);

  const thresholdPct = Math.round(threshold * 100);

  return (
    <div className="flex flex-col h-full bg-white text-slate-900">
      {/* Compact Overview Metrics Strip */}
      <div className="shrink-0 grid grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 bg-[#FAFBFC]">
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500">已绑体积 / 格数</div>
          <div className="mt-0.5 text-sm font-semibold font-mono tabular-nums text-slate-900 leading-tight">
            {report.totalBoundVolumeM3.toFixed(2)}m³
            <span className="text-[11px] font-normal text-slate-400 ml-1">
              ({report.totalBoundCells}/{report.totalSlots})
            </span>
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500">区间销售额</div>
          <div className="mt-0.5 text-base font-semibold font-mono tabular-nums text-slate-900 truncate">
            {formatCurrency(report.totalSalesAmount)}
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500">品效红/黄/绿</div>
          <div className="mt-0.5 text-sm font-mono tabular-nums flex items-center gap-1.5 font-semibold">
            <span className="text-[#B91C1C]">{report.counts.red}</span>
            <span className="text-slate-300">/</span>
            <span className="text-[#B45309]">{report.counts.yellow}</span>
            <span className="text-slate-300">/</span>
            <span className="text-[#047857]">{report.counts.green}</span>
          </div>
        </div>
      </div>

      {/* Filter Controls */}
      <div className="shrink-0 px-3.5 py-3 border-b border-slate-200 space-y-2.5">
        {/* Row 1: Date Range Presets */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
            {(
              [
                ['today', '今日'],
                ['7d', '近7天'],
                ['30d', '近30天'],
                ['custom', '自定义'],
              ] as [DateRangePreset, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onDatePresetChange(key)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  datePreset === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowThresholdPanel((v) => !v)}
            className={`min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              showThresholdPanel
                ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="font-mono tabular-nums">±{thresholdPct}%</span>
          </button>
        </div>

        {/* Custom Date Pickers */}
        {datePreset === 'custom' && (
          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <label className="text-[11px] text-slate-500 flex flex-col gap-1">
              <span>开始日期</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => onCustomDateChange(e.target.value, dateTo)}
                className="h-9 px-2.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
              />
            </label>
            <label className="text-[11px] text-slate-500 flex flex-col gap-1">
              <span>结束日期</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => onCustomDateChange(dateFrom, e.target.value)}
                className="h-9 px-2.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
              />
            </label>
          </div>
        )}

        {/* Threshold Quick Adjuster */}
        {showThresholdPanel && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800">红黄绿判定阈值</span>
              <span className="font-mono tabular-nums text-slate-600">
                &lt;{(1 - threshold).toFixed(2)} 红 · &gt;{(1 + threshold).toFixed(2)} 绿
              </span>
            </div>
            <input
              type="range"
              min={5}
              max={50}
              step={5}
              value={thresholdPct}
              onChange={(e) => onThresholdChange(Number(e.target.value) / 100)}
              className="w-full accent-[#1D4ED8] cursor-pointer"
            />
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
              <span>±5%</span>
              <span>±20%（默认）</span>
              <span>±50%</span>
            </div>
          </div>
        )}

        {/* Row 2: Benchmark Toggle + Heat Color Filter */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => onBaseModeChange('all')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                baseMode === 'all'
                  ? 'bg-white text-[#1D4ED8] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              对比全场
            </button>
            <button
              type="button"
              onClick={() => onBaseModeChange('category')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                baseMode === 'category'
                  ? 'bg-white text-[#1D4ED8] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              品类内对比
            </button>
          </div>

          <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
            {(
              [
                ['all', '全部'],
                ['red', '不足'],
                ['yellow', '正常'],
                ['green', '优秀'],
              ] as [HeatLevel | 'all', string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onHeatFilterChange(key)}
                className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  heatFilter === key
                    ? key === 'red'
                      ? 'bg-[#FEF2F2] text-[#B91C1C] shadow-xs'
                      : key === 'yellow'
                      ? 'bg-[#FFFBEB] text-[#B45309] shadow-xs'
                      : key === 'green'
                      ? 'bg-[#ECFDF5] text-[#047857] shadow-xs'
                      : 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Row 3: Space Weighting Basis (Volume m³ / Face Area m² / Cell Count) */}
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-500 font-medium whitespace-nowrap">坪效换算口径</span>
          <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
            {(
              [
                ['volume', '按体积(m³)'],
                ['area', '按面积(㎡)'],
                ['count', '按格数'],
              ] as [MetricWeightMode, string][]
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => onWeightModeChange(mode)}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  weightMode === mode
                    ? 'bg-white text-[#1D4ED8] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Active Category Filter Indicator */}
        {selectedCategory && (
          <div className="flex items-center justify-between text-xs bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E40AF] px-2.5 py-1.5 rounded-lg">
            <span>
              当前筛选品类：<strong className="font-semibold">{selectedCategory}</strong>
            </span>
            <button
              type="button"
              onClick={() => onSelectCategory(null)}
              className="inline-flex items-center gap-1 text-[#1D4ED8] hover:underline font-medium"
            >
              <X className="w-3.5 h-3.5" />
              清除
            </button>
          </div>
        )}
      </div>

      {/* Section Tabs: SKU Ranking vs Category Summary */}
      <div className="shrink-0 flex items-center border-b border-slate-200 px-3.5">
        <button
          type="button"
          onClick={() => setActiveTab('sku')}
          className={`relative py-2.5 mr-5 text-xs font-semibold transition-colors whitespace-nowrap ${
            activeTab === 'sku' ? 'text-[#1D4ED8]' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          打秤码品效排行 ({filteredSkus.length})
          {activeTab === 'sku' && (
            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#1D4ED8]" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('category')}
          className={`relative py-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
            activeTab === 'category' ? 'text-[#1D4ED8]' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          品类{weightMode === 'volume' ? '体积' : weightMode === 'area' ? '面积' : '格数'}对比 ({report.categories.length})
          {activeTab === 'category' && (
            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#1D4ED8]" />
          )}
        </button>
      </div>

      {/* Scrollable Table Area */}
      <div className="flex-1 overflow-y-auto scrollbar-thin">
        {activeTab === 'category' ? (
          <div className="divide-y divide-slate-100">
            <div className="grid grid-cols-12 px-3.5 py-2 text-[11px] font-medium text-slate-500 bg-slate-50/70">
              <span className="col-span-3">品类</span>
              <span className="col-span-2 text-right">体积</span>
              <span className="col-span-2 text-right">{weightMeta.shareLabel}</span>
              <span className="col-span-2 text-right">销售%</span>
              <span className="col-span-3 text-right">指数 / 状态</span>
            </div>
            {report.categories.map((cat) => {
              const meta = HEAT_META[cat.heatLevel];
              const isSelected = selectedCategory === cat.category;
              return (
                <button
                  key={cat.category}
                  type="button"
                  onClick={() =>
                    onSelectCategory(isSelected ? null : cat.category)
                  }
                  className={`w-full grid grid-cols-12 items-center px-3.5 py-3 text-left transition-colors hover:bg-slate-50 cursor-pointer ${
                    isSelected ? 'bg-[#EFF6FF]/70' : ''
                  }`}
                >
                  <div className="col-span-3 pr-1">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {cat.category}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500">
                      {formatCurrency(cat.salesAmount)}
                    </div>
                  </div>
                  <div className="col-span-2 text-right">
                    <div className="text-xs font-mono tabular-nums text-slate-700">
                      {formatVolume(cat.volumeM3)}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">{cat.cellCount}格</div>
                  </div>
                  <span className="col-span-2 text-right text-xs font-mono tabular-nums text-slate-600">
                    {formatPercent(cat.areaShare)}
                  </span>
                  <span className="col-span-2 text-right text-xs font-mono tabular-nums text-slate-900 font-medium">
                    {formatPercent(cat.salesShare)}
                  </span>
                  <div className="col-span-3 text-right">
                    <span className={`text-xs font-mono font-semibold tabular-nums ${meta.textClass}`}>
                      {formatIndex(cat.index)}
                    </span>
                    <span className={`ml-1.5 text-[11px] font-medium ${meta.textClass}`}>
                      {meta.shortLabel}
                    </span>
                  </div>
                </button>
              );
            })}
            <div className="px-3.5 py-2.5 text-[11px] text-slate-500 bg-slate-50/50">
              点击任意品类行，可在 3D/2D 陈列图中单独高亮该品类所有货架缸格。
            </div>
          </div>
        ) : (
          <div>
            {/* Search Box inside SKU Tab */}
            <div className="px-3.5 py-2 border-b border-slate-100 bg-white sticky top-0 z-10">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索打秤码、商品名或品类..."
                  className="w-full h-9 pl-8 pr-8 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {filteredSkus.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-slate-500">
                当前筛选条件下暂无匹配的打秤码
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredSkus.map((sku) => {
                  const meta = HEAT_META[sku.heatLevel];
                  const isSelected = selectedSkuCode === sku.code;
                  const areaPct =
                    baseMode === 'category' ? sku.categoryAreaShare : sku.areaShare;
                  const salesPct =
                    baseMode === 'category' ? sku.categorySalesShare : sku.salesShare;

                  return (
                    <button
                      key={sku.code}
                      type="button"
                      onClick={() => onSelectSkuRow(sku)}
                      className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                        isSelected ? 'bg-[#EFF6FF]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-900 truncate">
                            {sku.name}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400 shrink-0">
                            {sku.code}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                          <span>{sku.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatVolume(sku.volumeM3)}({sku.cellCount}格)
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {weightMeta.unitLabel}{formatPercent(areaPct)} / 销{formatPercent(salesPct)}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <div
                            className={`text-sm font-mono font-semibold tabular-nums leading-tight ${meta.textClass}`}
                          >
                            {formatIndex(sku.index)}
                          </div>
                          <div className={`text-[10px] font-medium ${meta.textClass}`}>
                            {meta.shortLabel}
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-slate-300" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Unbound SKUs with sales warning */}
            {report.unboundSkus.length > 0 && (
              <div className="m-3 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-slate-500" />
                  未绑定陈列位（有销售但 0 缸，共 {report.unboundSkus.length} 个）
                </div>
                <div className="space-y-1">
                  {report.unboundSkus.map((u) => (
                    <div
                      key={u.code}
                      className="flex items-center justify-between text-[11px] text-slate-600"
                    >
                      <span className="truncate">
                        {u.name} <span className="font-mono text-slate-400">({u.code})</span>
                      </span>
                      <span className="font-mono tabular-nums font-medium text-slate-800 shrink-0 ml-2">
                        {formatCurrency(u.salesAmount)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
