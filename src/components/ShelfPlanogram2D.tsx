import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  LayoutGrid,
  List,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  formatIndex,
  formatPercent,
  formatVolume,
  getCellVolumeM3,
  HEAT_META,
} from '../domain/efficiency';
import { buildCellSlotCode, getShelfGeometryMetrics } from '../domain/geometry';
import type { Cell, EfficiencyReport, HeatLevel, Shelf, Sku } from '../types/store';

interface ShelfPlanogram2DProps {
  shelves: Shelf[];
  cells: Cell[];
  skus: Sku[];
  report: EfficiencyReport;
  selectedSkuCode: string | null;
  selectedCategory: string | null;
  heatFilter: HeatLevel | 'all';
  editMode: boolean;
  selectedCellIds: Set<string>;
  onSelectBin: (cell: Cell) => void;
  onSelectCellsBatch: (cellIds: string[]) => void;
}

export const ShelfPlanogram2D: React.FC<ShelfPlanogram2DProps> = ({
  shelves,
  cells,
  skus,
  report,
  selectedSkuCode,
  selectedCategory,
  heatFilter,
  editMode,
  selectedCellIds,
  onSelectBin,
  onSelectCellsBatch,
}) => {
  const [zoom, setZoom] = useState(1);
  const [displayMode, setDisplayMode] = useState<'grid' | 'list'>('grid');
  const [listSearch, setListSearch] = useState('');
  const [listShelfFilter, setListShelfFilter] = useState<string>('all');
  const [listBindFilter, setListBindFilter] = useState<'all' | 'bound' | 'empty'>('all');

  const skuInfoMap = useMemo(() => new Map(skus.map((s) => [s.code, s])), [skus]);
  const shelfMap = useMemo(() => new Map(shelves.map((s) => [s.shelfId, s])), [shelves]);

  const cellGridByShelf = useMemo(() => {
    const map = new Map<string, Map<string, Cell>>();
    for (const c of cells) {
      let sm = map.get(c.shelfId);
      if (!sm) {
        sm = new Map<string, Cell>();
        map.set(c.shelfId, sm);
      }
      sm.set(`${c.row}_${c.col}`, c);
    }
    return map;
  }, [cells]);

  const filteredListRows = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return cells
      .map((cell) => {
        const shelf = shelfMap.get(cell.shelfId);
        const slotCode =
          cell.slotCode || (shelf ? buildCellSlotCode(shelf, cell.row, cell.col) : cell.cellId);
        const volM3 = getCellVolumeM3(cell);
        const code = cell.skuCode;
        const metric = code ? report.skuMap[code] : undefined;
        const skuInfo = code ? skuInfoMap.get(code) : undefined;
        const layerFromBottom = shelf ? Math.max(1, shelf.rows - cell.row) : cell.row + 1;
        return {
          cell,
          shelf,
          slotCode,
          volM3,
          code,
          metric,
          skuInfo,
          layerFromBottom,
        };
      })
      .filter((item) => {
        if (listShelfFilter !== 'all' && item.cell.shelfId !== listShelfFilter) return false;
        if (listBindFilter === 'bound' && !item.code) return false;
        if (listBindFilter === 'empty' && item.code) return false;
        if (selectedCategory && item.code) {
          const cat = item.metric?.category ?? item.skuInfo?.category;
          if (cat !== selectedCategory) return false;
        }
        if (heatFilter !== 'all') {
          if (!item.code) return false;
          if ((item.metric?.heatLevel ?? 'gray') !== heatFilter) return false;
        }
        if (q) {
          const hay = [
            item.slotCode,
            item.shelf?.name ?? '',
            item.code ?? '',
            item.metric?.name ?? item.skuInfo?.name ?? '',
            item.metric?.category ?? item.skuInfo?.category ?? '',
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [
    cells,
    shelfMap,
    skuInfoMap,
    report.skuMap,
    listSearch,
    listShelfFilter,
    listBindFilter,
    selectedCategory,
    heatFilter,
  ]);

  const pxPerMeterW = 138 * zoom;
  const pxPerMeterH = 152 * zoom;

  return (
    <div className="w-full h-full flex flex-col bg-[#F6F7F9] overflow-hidden">
      {/* 2D Planogram / Slot List Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-white border-b border-slate-200">
        <div className="flex items-center gap-2.5">
          <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setDisplayMode('grid')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors cursor-pointer ${
                displayMode === 'grid'
                  ? 'bg-white text-[#1D4ED8] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              比例棚格图
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode('list')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors cursor-pointer ${
                displayMode === 'list'
                  ? 'bg-white text-[#1D4ED8] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              格位与体积清单 ({cells.length})
            </button>
          </div>
          <span className="hidden sm:inline text-xs text-slate-500">
            总体积 <strong className="font-mono text-slate-800">{report.totalVolumeM3.toFixed(2)} m³</strong> · 已绑{' '}
            <strong className="font-mono text-slate-800">{report.totalBoundVolumeM3.toFixed(2)} m³</strong>
          </span>
        </div>

        {displayMode === 'grid' ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              title="缩小"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono tabular-nums text-slate-600 w-11 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.15).toFixed(2))))}
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              title="放大"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={listShelfFilter}
              onChange={(e) => setListShelfFilter(e.target.value)}
              className="h-8 px-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-700"
            >
              <option value="all">全部货架 ({shelves.length})</option>
              {shelves.map((s) => (
                <option key={s.shelfId} value={s.shelfId}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={listBindFilter}
              onChange={(e) => setListBindFilter(e.target.value as 'all' | 'bound' | 'empty')}
              className="h-8 px-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-700"
            >
              <option value="all">全部格位</option>
              <option value="bound">已绑商品</option>
              <option value="empty">待绑空格</option>
            </select>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="搜格位号/打秤码/商品名..."
                className="h-8 w-44 pl-8 pr-2.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
          </div>
        )}
      </div>

      {/* BODY: Mode 1 = Proportional 2D Planogram */}
      {displayMode === 'grid' ? (
        <div className="flex-1 overflow-auto p-4 pb-24 space-y-5 scrollbar-thin">
          {shelves.map((shelf) => {
            const grid = cellGridByShelf.get(shelf.shelfId);
            const metrics = getShelfGeometryMetrics(shelf);
            const shape = shelf.shape ?? 'rect';
            const typeLabel =
              shape === 'round'
                ? '360° 圆形岛台'
                : shape === 'arc'
                ? '弧形端头架'
                : shelf.type === 'wall'
                ? '靠墙架'
                : shelf.type === 'endcap'
                ? '端头架'
                : '中岛柜';

            const tierSummary = metrics.hasVariableTiers
              ? `${shelf.rows}层不等分 (${metrics.tiers.map((t) => `${t.cols}格`).join('/')}) · 共${metrics.totalCells}格 · ${metrics.totalVolumeM3.toFixed(2)}m³`
              : `${shelf.rows}层 × ${shelf.cols}${shape === 'rect' ? '列' : '扇区'} · 共${metrics.totalCells}格 · ${metrics.totalVolumeM3.toFixed(2)}m³`;

            // Total visual width for this shelf so every tier aligns nicely inside the same frame
            const shelfFramePx = Math.max(
              320,
              Math.round(metrics.maxDisplayWidth * pxPerMeterW)
            );

            return (
              <section
                key={shelf.shelfId}
                className="bg-white border border-slate-200 rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <h3 className="font-semibold text-slate-900">{shelf.name}</h3>
                    <span className="text-xs text-slate-500">
                      {typeLabel} · {tierSummary}
                    </span>
                    {metrics.hasVariableTiers && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8]">
                        按长宽高真实比例渲染
                      </span>
                    )}
                  </div>
                  {editMode && (
                    <button
                      type="button"
                      onClick={() => {
                        const ids: string[] = [];
                        for (const tier of metrics.tiers) {
                          for (let c = 0; c < tier.cols; c++) {
                            const found = grid?.get(`${tier.row}_${c}`);
                            if (found) ids.push(found.cellId);
                          }
                        }
                        onSelectCellsBatch(ids);
                      }}
                      className="min-h-[34px] px-2.5 py-1 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      全选本架
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto pb-1 scrollbar-thin">
                  <div className="inline-block min-w-max space-y-1">
                    {metrics.tiers.map((tier) => {
                      const rowIdx = tier.row;
                      const layerNum = shelf.rows - rowIdx;
                      const rowHeightPx = Math.max(
                        62,
                        Math.min(144, Math.round(tier.tierHeight * pxPerMeterH))
                      );
                      const rowTotalWidthMeters = tier.cellWidths.reduce((s, w) => s + w, 0) || 1;
                      const tierTrackPx = Math.max(
                        180,
                        Math.round(tier.rowDisplayWidth * pxPerMeterW)
                      );
                      const outerFramePx = Math.max(shelfFramePx, tierTrackPx);

                      return (
                        <div key={rowIdx} className="flex items-end gap-2">
                          {/* Left Tier Label & Spec Badge */}
                          <button
                            type="button"
                            disabled={!editMode}
                            onClick={() => {
                              if (!editMode) return;
                              const ids: string[] = [];
                              for (let c = 0; c < tier.cols; c++) {
                                const found = grid?.get(`${rowIdx}_${c}`);
                                if (found) ids.push(found.cellId);
                              }
                              onSelectCellsBatch(ids);
                            }}
                            style={{ height: rowHeightPx }}
                            className={`w-[92px] shrink-0 rounded-lg border px-1.5 py-1 flex flex-col justify-center text-left transition-colors ${
                              editMode
                                ? 'border-slate-200 bg-slate-50 hover:border-[#1D4ED8] hover:bg-[#EFF6FF] cursor-pointer'
                                : 'border-slate-100 bg-slate-50/70'
                            }`}
                            title={editMode ? `点击全选第 ${layerNum} 层` : undefined}
                          >
                            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-800">
                              <span>L{layerNum}</span>
                              <span className="font-mono text-[10px] text-[#1D4ED8]">
                                {tier.cols}格
                              </span>
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 leading-tight mt-0.5">
                              宽{Math.round(tier.rowDisplayWidth * 100)}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 leading-tight">
                              高{Math.round(tier.tierHeight * 100)}×深{Math.round(tier.tierDepth * 100)}
                            </div>
                          </button>

                          {/* Centered Proportional Row Frame (shows pyramid tapering & per-cell height steps) */}
                          <div
                            className="flex items-end justify-center border-b-2 border-slate-200/80 pb-[1px]"
                            style={{
                              width: outerFramePx,
                              height: rowHeightPx,
                            }}
                          >
                            <div
                              className="flex items-end"
                              style={{
                                width: tierTrackPx,
                                height: rowHeightPx,
                              }}
                            >
                              {Array.from({ length: tier.cols }).map((_, colIdx) => {
                                const cell = grid?.get(`${rowIdx}_${colIdx}`);
                                const cw = cell?.w ?? tier.cellWidths[colIdx] ?? shelf.binWidth;
                                const ch = cell?.h ?? tier.cellHeights[colIdx] ?? tier.binHeight;
                                const flexBasisPct = `${((cw / rowTotalWidthMeters) * 100).toFixed(3)}%`;
                                const cellHeightPx = Math.max(
                                  48,
                                  Math.min(
                                    rowHeightPx,
                                    Math.round((ch / Math.max(0.16, tier.tierHeight)) * rowHeightPx)
                                  )
                                );

                                if (!cell) {
                                  return (
                                    <div
                                      key={colIdx}
                                      style={{ width: flexBasisPct, height: cellHeightPx }}
                                      className="border border-dashed border-slate-200 bg-slate-50"
                                    />
                                  );
                                }

                                const code = cell.skuCode;
                                const metric = code ? report.skuMap[code] : undefined;
                                const skuInfo = code ? skuInfoMap.get(code) : undefined;
                                const heat: HeatLevel = metric?.heatLevel ?? 'gray';
                                const meta = HEAT_META[heat];
                                const volM3 = getCellVolumeM3(cell);

                                const leftSame =
                                  code !== null &&
                                  grid?.get(`${rowIdx}_${colIdx - 1}`)?.skuCode === code;
                                const rightSame =
                                  code !== null &&
                                  grid?.get(`${rowIdx}_${colIdx + 1}`)?.skuCode === code;
                                const isBlockAnchor = !leftSame;

                                const isEditSelected = editMode && selectedCellIds.has(cell.cellId);
                                const isSkuSelected =
                                  !editMode && Boolean(selectedSkuCode && code === selectedSkuCode);
                                const isCategoryMatch =
                                  !selectedCategory ||
                                  (metric?.category ?? skuInfo?.category) === selectedCategory;
                                const isHeatMatch =
                                  heatFilter === 'all' || (code !== null && heat === heatFilter);

                                let isDimmed = false;
                                if (!editMode) {
                                  if (selectedSkuCode) isDimmed = !isSkuSelected;
                                  else if (!isCategoryMatch || !isHeatMatch) isDimmed = true;
                                }

                                const borderStyles: React.CSSProperties = {
                                  width: flexBasisPct,
                                  minWidth: Math.round(62 * zoom),
                                  height: cellHeightPx,
                                  borderTopWidth: 2,
                                  borderBottomWidth: 2,
                                  borderLeftWidth: leftSame ? 1 : 2,
                                  borderRightWidth: rightSame ? 1 : 2,
                                  borderTopStyle: 'solid',
                                  borderBottomStyle: 'solid',
                                  borderLeftStyle: leftSame ? 'dashed' : 'solid',
                                  borderRightStyle: rightSame ? 'dashed' : 'solid',
                                  borderColor:
                                    isEditSelected || isSkuSelected
                                      ? '#1D4ED8'
                                      : code
                                      ? leftSame
                                        ? 'rgba(15, 23, 42, 0.14)'
                                        : meta.hex
                                      : '#CBD5E1',
                                };

                                return (
                                  <button
                                    key={cell.cellId}
                                    type="button"
                                    onClick={() => onSelectBin(cell)}
                                    style={borderStyles}
                                    className={`relative px-1.5 py-1 flex flex-col justify-between text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                                      isEditSelected
                                        ? 'bg-[#DBEAFE] text-[#1E3A8A] z-10'
                                        : code
                                        ? `${meta.bgClass} ${meta.textClass}`
                                        : 'bg-slate-50 text-slate-400'
                                    } ${isSkuSelected ? 'ring-2 ring-[#1D4ED8] z-10' : ''} ${
                                      isDimmed ? 'opacity-25' : 'opacity-100 hover:brightness-95'
                                    }`}
                                    title={`${cell.slotCode ?? cell.cellId} · ${Math.round(cell.w * 100)}×${Math.round(cell.h * 100)}×${Math.round(cell.d * 100)}cm (${formatVolume(volM3)})`}
                                  >
                                    <div className="w-full min-w-0">
                                      <div
                                        className={`text-[11px] leading-tight truncate ${
                                          isBlockAnchor
                                            ? 'font-semibold text-slate-900'
                                            : 'text-slate-600/80'
                                        }`}
                                      >
                                        {code ? metric?.name ?? skuInfo?.name ?? code : '空缸'}
                                      </div>
                                      <div className="text-[9px] font-mono text-slate-500/90 truncate mt-0.5">
                                        {Math.round(cell.w * 100)}×{Math.round(cell.h * 100)}×
                                        {Math.round(cell.d * 100)} · {formatVolume(volM3)}
                                      </div>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-1 w-full">
                                      <span className="text-[10px] font-mono text-slate-500 truncate">
                                        {isBlockAnchor ? code ?? cell.slotCode ?? '' : ''}
                                      </span>
                                      {code && (
                                        <span className="text-[11px] font-mono font-semibold tabular-nums shrink-0">
                                          {formatIndex(metric?.index ?? null)}
                                        </span>
                                      )}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        /* BODY: Mode 2 = Structured Slot & Volume List */
        <div className="flex-1 overflow-auto p-4 pb-24 scrollbar-thin">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3 whitespace-nowrap">格位号</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">所属货架 / 层格</th>
                    <th className="py-2.5 px-3 whitespace-nowrap text-right">宽×高×深 (cm)</th>
                    <th className="py-2.5 px-3 whitespace-nowrap text-right">单格体积</th>
                    <th className="py-2.5 px-3 whitespace-nowrap text-right">占全店体积</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">绑定打秤码 / 商品</th>
                    <th className="py-2.5 px-3 whitespace-nowrap text-right">品效指数</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredListRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        当前筛选条件下无匹配格位
                      </td>
                    </tr>
                  ) : (
                    filteredListRows.map(
                      ({
                        cell,
                        shelf,
                        slotCode,
                        volM3,
                        code,
                        metric,
                        skuInfo,
                        layerFromBottom,
                      }) => {
                        const heat: HeatLevel = metric?.heatLevel ?? 'gray';
                        const meta = HEAT_META[heat];
                        const volShare =
                          report.totalVolumeM3 > 0 ? volM3 / report.totalVolumeM3 : 0;
                        const isSelected = editMode
                          ? selectedCellIds.has(cell.cellId)
                          : Boolean(selectedSkuCode && code === selectedSkuCode);

                        return (
                          <tr
                            key={cell.cellId}
                            onClick={() => onSelectBin(cell)}
                            className={`cursor-pointer transition-colors ${
                              isSelected ? 'bg-[#EFF6FF]' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                              {slotCode}
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap">
                              <span className="font-medium text-slate-900">
                                {shelf?.name ?? cell.shelfId}
                              </span>
                              <span className="ml-1.5 text-[11px] font-mono text-slate-400">
                                L{layerFromBottom} · 格{cell.col + 1}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {Math.round(cell.w * 100)} × {Math.round(cell.h * 100)} ×{' '}
                              {Math.round(cell.d * 100)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                              {formatVolume(volM3)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                              {formatPercent(volShare)}
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap">
                              {code ? (
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                    {code}
                                  </span>
                                  <span className="font-medium text-slate-900">
                                    {metric?.name ?? skuInfo?.name ?? code}
                                  </span>
                                  <span className="text-[11px] text-slate-400">
                                    {metric?.category ?? skuInfo?.category ?? ''}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400">空缸（点击可绑定）</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              {code ? (
                                <span className={`font-mono font-semibold ${meta.textClass}`}>
                                  {formatIndex(metric?.index ?? null)}{' '}
                                  <span className="text-[10px] font-sans">{meta.shortLabel}</span>
                                </span>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      }
                    )
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                当前列表共 <strong className="font-mono text-slate-900">{filteredListRows.length}</strong> 个格位
              </span>
              <span className="font-mono">
                列表合计体积：
                <strong className="text-slate-900">
                  {filteredListRows.reduce((s, r) => s + r.volM3, 0).toFixed(2)} m³
                </strong>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
