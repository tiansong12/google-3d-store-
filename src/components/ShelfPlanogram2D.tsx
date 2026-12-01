import React, { useMemo, useState } from 'react';
import { ZoomIn, ZoomOut, CheckSquare } from 'lucide-react';
import { HEAT_META, formatIndex } from '../domain/efficiency';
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

  const skuInfoMap = useMemo(() => new Map(skus.map((s) => [s.code, s])), [skus]);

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

  const cellPx = Math.round(76 * zoom);

  return (
    <div className="w-full h-full flex flex-col bg-[#F6F7F9] overflow-hidden">
      {/* 2D Zoom Toolbar */}
      <div className="shrink-0 flex items-center justify-between px-4 py-2.5 bg-white border-b border-slate-200">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span className="font-medium text-slate-900">2D 平面缸格图</span>
          <span aria-hidden="true">·</span>
          <span>同打秤码相邻格自动合并边框</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors"
            title="缩小"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-xs font-mono tabular-nums text-slate-600 w-11 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.45, Number((z + 0.15).toFixed(2))))}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors"
            title="放大"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Shelves Grid */}
      <div className="flex-1 overflow-auto p-4 pb-24 space-y-5 scrollbar-thin">
        {shelves.map((shelf) => {
          const grid = cellGridByShelf.get(shelf.shelfId);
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
          const dimLabel =
            shape === 'round' || shape === 'arc'
              ? `${shelf.rows}层 × ${shelf.cols}扇区（顺时针 1~${shelf.cols} 号位）`
              : `${shelf.rows}层 × ${shelf.cols}列`;

          return (
            <section
              key={shelf.shelfId}
              className="bg-white border border-slate-200 rounded-2xl p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2 text-sm">
                  <h3 className="font-semibold text-slate-900">{shelf.name}</h3>
                  <span className="text-xs text-slate-500">
                    {typeLabel} · {dimLabel}
                  </span>
                </div>
                {editMode && (
                  <button
                    type="button"
                    onClick={() => {
                      const ids: string[] = [];
                      for (let r = 0; r < shelf.rows; r++) {
                        for (let c = 0; c < shelf.cols; c++) {
                          const found = grid?.get(`${r}_${c}`);
                          if (found) ids.push(found.cellId);
                        }
                      }
                      onSelectCellsBatch(ids);
                    }}
                    className="min-h-[34px] px-2.5 py-1 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors flex items-center gap-1"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    全选本架
                  </button>
                )}
              </div>

              <div className="overflow-x-auto pb-1 scrollbar-thin">
                <div className="inline-block min-w-max">
                  {/* Column Headers in Edit Mode for quick column select */}
                  {editMode && (
                    <div
                      className="grid mb-1"
                      style={{
                        gridTemplateColumns: `36px repeat(${shelf.cols}, ${cellPx}px)`,
                      }}
                    >
                      <div />
                      {Array.from({ length: shelf.cols }).map((_, colIdx) => (
                        <button
                          key={colIdx}
                          type="button"
                          onClick={() => {
                            const ids: string[] = [];
                            for (let r = 0; r < shelf.rows; r++) {
                              const found = grid?.get(`${r}_${colIdx}`);
                              if (found) ids.push(found.cellId);
                            }
                            onSelectCellsBatch(ids);
                          }}
                          className="text-[11px] font-mono text-slate-400 hover:text-[#1D4ED8] py-0.5 text-center transition-colors"
                          title={`选中第 ${colIdx + 1} 列`}
                        >
                          C{colIdx + 1}
                        </button>
                      ))}
                    </div>
                  )}

                  {Array.from({ length: shelf.rows }).map((_, rowIdx) => (
                    <div
                      key={rowIdx}
                      className="grid"
                      style={{
                        gridTemplateColumns: `${editMode ? '36px ' : ''}repeat(${shelf.cols}, ${cellPx}px)`,
                      }}
                    >
                      {editMode && (
                        <button
                          type="button"
                          onClick={() => {
                            const ids: string[] = [];
                            for (let c = 0; c < shelf.cols; c++) {
                              const found = grid?.get(`${rowIdx}_${c}`);
                              if (found) ids.push(found.cellId);
                            }
                            onSelectCellsBatch(ids);
                          }}
                          className="text-[11px] font-mono text-slate-400 hover:text-[#1D4ED8] flex items-center justify-center transition-colors"
                          title={`选中第 ${shelf.rows - rowIdx} 层`}
                        >
                          L{shelf.rows - rowIdx}
                        </button>
                      )}

                      {Array.from({ length: shelf.cols }).map((_, colIdx) => {
                        const cell = grid?.get(`${rowIdx}_${colIdx}`);
                        if (!cell) {
                          return (
                            <div
                              key={colIdx}
                              style={{ height: Math.round(62 * zoom) }}
                              className="border border-dashed border-slate-200 bg-slate-50"
                            />
                          );
                        }

                        const code = cell.skuCode;
                        const metric = code ? report.skuMap[code] : undefined;
                        const skuInfo = code ? skuInfoMap.get(code) : undefined;
                        const heat: HeatLevel = metric?.heatLevel ?? 'gray';
                        const meta = HEAT_META[heat];

                        // Visual border merging for adjacent identical SKUs
                        const topSame =
                          code !== null && grid?.get(`${rowIdx - 1}_${colIdx}`)?.skuCode === code;
                        const bottomSame =
                          code !== null && grid?.get(`${rowIdx + 1}_${colIdx}`)?.skuCode === code;
                        const leftSame =
                          code !== null && grid?.get(`${rowIdx}_${colIdx - 1}`)?.skuCode === code;
                        const rightSame =
                          code !== null && grid?.get(`${rowIdx}_${colIdx + 1}`)?.skuCode === code;

                        // Show full SKU text on the top-left cell of a contiguous block, compact label elsewhere
                        const isBlockAnchor = !leftSame && !topSame;

                        const isEditSelected = editMode && selectedCellIds.has(cell.cellId);
                        const isSkuSelected = !editMode && Boolean(selectedSkuCode && code === selectedSkuCode);
                        const isCategoryMatch =
                          !selectedCategory || (metric?.category ?? skuInfo?.category) === selectedCategory;
                        const isHeatMatch = heatFilter === 'all' || (code !== null && heat === heatFilter);

                        let isDimmed = false;
                        if (!editMode) {
                          if (selectedSkuCode) isDimmed = !isSkuSelected;
                          else if (!isCategoryMatch || !isHeatMatch) isDimmed = true;
                        }

                        const borderStyles: React.CSSProperties = {
                          height: Math.round(62 * zoom),
                          borderTopWidth: topSame ? 1 : 2,
                          borderBottomWidth: bottomSame ? 1 : 2,
                          borderLeftWidth: leftSame ? 1 : 2,
                          borderRightWidth: rightSame ? 1 : 2,
                          borderTopStyle: topSame ? 'dashed' : 'solid',
                          borderBottomStyle: bottomSame ? 'dashed' : 'solid',
                          borderLeftStyle: leftSame ? 'dashed' : 'solid',
                          borderRightStyle: rightSame ? 'dashed' : 'solid',
                          borderColor:
                            isEditSelected || isSkuSelected
                              ? '#1D4ED8'
                              : code
                              ? topSame || leftSame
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
                          >
                            <span
                              className={`text-[11px] leading-tight truncate w-full ${
                                isBlockAnchor ? 'font-semibold text-slate-900' : 'text-slate-600/80'
                              }`}
                            >
                              {code ? metric?.name ?? skuInfo?.name ?? code : '空缸'}
                            </span>
                            <div className="flex items-baseline justify-between gap-1 w-full">
                              <span className="text-[10px] font-mono text-slate-500 truncate">
                                {isBlockAnchor ? code ?? '' : ''}
                              </span>
                              {code && (
                                <span className="text-[11px] font-mono font-semibold tabular-nums">
                                  {formatIndex(metric?.index ?? null)}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
