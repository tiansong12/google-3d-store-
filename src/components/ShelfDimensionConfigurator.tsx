import React, { useEffect, useState } from 'react';
import { ChevronRight, Layers, Minus, Plus, RotateCcw } from 'lucide-react';
import { formatVolume } from '../domain/efficiency';
import {
  buildCellSlotCode,
  clampBinDim,
  computeBinHeightFromTotalHeight,
  computeBinWidthFromTotalWidth,
  createMixedIrregularRowSpecs,
  createPyramidRowSpecs,
  createSupermarketSteppedRowSpecs,
  getRectRowCellWidths,
  getRowCellDepths,
  getRowCellHeights,
  getShelfBaselineDisplayWidth,
  getShelfGeometryMetrics,
  getShelfRadius,
  getShelfRowSpecs,
  normalizeShelfShape,
} from '../domain/geometry';
import type { Shelf, ShelfRowSpec } from '../types/store';

interface ShelfDimensionConfiguratorProps {
  shelf: Shelf;
  onUpdateShelf: (patch: Partial<Shelf>, recordHistory?: boolean) => void;
  onNotify?: (text: string) => void;
}

type EditScope =
  | { level: 'shelf' }
  | { level: 'row'; rowIdx: number }
  | { level: 'cell'; rowIdx: number; colIdx: number };

function toCm(meters: number): number {
  return Math.round(meters * 100);
}

function fromCm(cm: number, minM: number, maxM: number, fallbackM: number): number {
  if (!Number.isFinite(cm)) return fallbackM;
  return clampBinDim(cm / 100, minM, maxM, fallbackM);
}

function scaleArray(vals: number[] | undefined, ratio: number, minM: number, maxM: number): number[] | undefined {
  if (!vals) return undefined;
  return vals.map((v) => clampBinDim(v * ratio, minM, maxM, v));
}

export const ShelfDimensionConfigurator: React.FC<ShelfDimensionConfiguratorProps> = ({
  shelf,
  onUpdateShelf,
  onNotify,
}) => {
  const [scope, setScope] = useState<EditScope>({ level: 'shelf' });

  // Reset scope cleanly when switching selected shelf
  useEffect(() => {
    setScope({ level: 'shelf' });
  }, [shelf.shelfId]);

  const metrics = getShelfGeometryMetrics(shelf);
  const rowSpecs = getShelfRowSpecs(shelf);
  const shape = normalizeShelfShape(shelf.shape);
  const isRect = shape === 'rect';

  // Guard scope if row/col count shrunk
  const safeScope: EditScope = (() => {
    if (scope.level === 'row') {
      if (scope.rowIdx >= metrics.tiers.length) return { level: 'shelf' };
      return scope;
    }
    if (scope.level === 'cell') {
      const tier = metrics.tiers[scope.rowIdx];
      if (!tier || scope.colIdx >= tier.cols) return { level: 'shelf' };
      return scope;
    }
    return scope;
  })();

  // ---- LEVEL 1: SHELF-WIDE INITIALIZATION HANDLERS ----
  const handleChangeShelfTotalWidthCm = (nextCm: number) => {
    const clampedM = fromCm(nextCm, 0.8, 12, metrics.maxDisplayWidth);
    if (!isRect) {
      onUpdateShelf({ radius: clampBinDim(clampedM / 2, 0.65, 3.2, getShelfRadius(shelf)) });
      return;
    }
    const prevBaseW = Math.max(0.4, metrics.maxDisplayWidth);
    const ratio = clampedM / prevBaseW;
    const nextBinW = computeBinWidthFromTotalWidth(clampedM, shelf.cols);

    if (shelf.rowSpecs && shelf.rowSpecs.length > 0) {
      const nextSpecs: ShelfRowSpec[] = rowSpecs.map((spec) => ({
        ...spec,
        ...(spec.rowWidth !== undefined
          ? { rowWidth: clampBinDim(spec.rowWidth * ratio, 0.5, 12, clampedM) }
          : {}),
        ...(spec.cellWidths
          ? { cellWidths: scaleArray(spec.cellWidths, ratio, 0.18, 2.8) }
          : {}),
      }));
      onUpdateShelf({ binWidth: nextBinW, rowSpecs: nextSpecs });
    } else {
      onUpdateShelf({ binWidth: nextBinW });
    }
  };

  const handleChangeShelfTotalHeightCm = (nextCm: number) => {
    const clampedM = fromCm(nextCm, 0.8, 4.2, metrics.totalHeight);
    const prevTotalH = Math.max(0.6, metrics.totalHeight);
    const ratio = clampedM / prevTotalH;
    const nextBinH = computeBinHeightFromTotalHeight(clampedM, shelf.rows);

    if (shelf.rowSpecs && shelf.rowSpecs.length > 0) {
      const nextSpecs: ShelfRowSpec[] = rowSpecs.map((spec) => ({
        ...spec,
        binHeight: clampBinDim(spec.binHeight * ratio, 0.16, 1.4, nextBinH),
        ...(spec.cellHeights
          ? { cellHeights: scaleArray(spec.cellHeights, ratio, 0.16, 1.4) }
          : {}),
      }));
      onUpdateShelf({ binHeight: nextBinH, rowSpecs: nextSpecs });
    } else {
      onUpdateShelf({ binHeight: nextBinH });
    }
  };

  const handleChangeShelfDepthCm = (nextCm: number) => {
    const clampedM = fromCm(nextCm, 0.2, 1.2, shelf.binDepth);
    const prevD = Math.max(0.2, shelf.binDepth);
    const ratio = clampedM / prevD;

    if (shelf.rowSpecs && shelf.rowSpecs.length > 0) {
      const nextSpecs: ShelfRowSpec[] = rowSpecs.map((spec) => ({
        ...spec,
        binDepth: clampBinDim(spec.binDepth * ratio, 0.18, 1.4, clampedM),
        ...(spec.cellDepths
          ? { cellDepths: scaleArray(spec.cellDepths, ratio, 0.18, 1.4) }
          : {}),
      }));
      onUpdateShelf({ binDepth: clampedM, rowSpecs: nextSpecs });
    } else {
      onUpdateShelf({ binDepth: clampedM });
    }
  };

  const handleChangeRows = (nextRowsRaw: number) => {
    const nextRows = Math.max(1, Math.min(8, Math.round(nextRowsRaw || 1)));
    let nextRowSpecs = shelf.rowSpecs;
    if (shelf.rowSpecs && shelf.rowSpecs.length > 0) {
      if (nextRows <= rowSpecs.length) {
        nextRowSpecs = rowSpecs.slice(0, nextRows);
      } else {
        const last = rowSpecs[rowSpecs.length - 1] ?? {
          cols: shelf.cols,
          binHeight: shelf.binHeight,
          binDepth: shelf.binDepth,
        };
        nextRowSpecs = [
          ...rowSpecs,
          ...Array.from({ length: nextRows - rowSpecs.length }, () => ({
            cols: last.cols,
            ...(last.rowWidth !== undefined ? { rowWidth: last.rowWidth } : {}),
            binHeight: last.binHeight,
            binDepth: last.binDepth,
          })),
        ];
      }
    }
    onUpdateShelf(
      { rows: nextRows, ...(nextRowSpecs ? { rowSpecs: nextRowSpecs } : {}) },
      true
    );
  };

  const handleChangeBaseCols = (nextColsRaw: number) => {
    const minCols = isRect ? 1 : 3;
    const nextCols = Math.max(minCols, Math.min(16, Math.round(nextColsRaw || 4)));
    // Preserve total shelf width when changing uniform default column count!
    const currentDisplayW = getShelfBaselineDisplayWidth(shelf);
    const nextBinW = isRect ? computeBinWidthFromTotalWidth(currentDisplayW, nextCols) : shelf.binWidth;

    if (!shelf.rowSpecs || shelf.rowSpecs.length === 0) {
      onUpdateShelf({ cols: nextCols, binWidth: nextBinW }, true);
    } else {
      // Update baseline cols while keeping custom rowSpecs intact
      onUpdateShelf({ cols: nextCols, binWidth: nextBinW }, true);
    }
  };

  // ---- LEVEL 2: PER-ROW HANDLERS ----
  const updateRowSpec = (rowIdx: number, updater: (spec: ShelfRowSpec) => ShelfRowSpec) => {
    const nextSpecs = rowSpecs.map((spec, idx) => {
      if (idx !== rowIdx) return spec;
      const updated = updater(spec);
      const safeCols = Math.max(1, Math.min(16, Math.round(updated.cols || 1)));
      const colsChanged = safeCols !== spec.cols;
      return {
        cols: safeCols,
        ...(updated.rowWidth !== undefined ? { rowWidth: updated.rowWidth } : {}),
        binHeight: clampBinDim(updated.binHeight, 0.16, 1.4, shelf.binHeight),
        binDepth: clampBinDim(updated.binDepth, 0.18, 1.4, shelf.binDepth),
        ...(!colsChanged && updated.cellWidths && updated.cellWidths.length === safeCols
          ? { cellWidths: updated.cellWidths }
          : {}),
        ...(!colsChanged && updated.cellHeights && updated.cellHeights.length === safeCols
          ? { cellHeights: updated.cellHeights }
          : {}),
        ...(!colsChanged && updated.cellDepths && updated.cellDepths.length === safeCols
          ? { cellDepths: updated.cellDepths }
          : {}),
      };
    });
    onUpdateShelf({ rowSpecs: nextSpecs }, true);
  };

  const handleCopyRowToAll = (sourceRowIdx: number) => {
    const src = rowSpecs[sourceRowIdx];
    if (!src) return;
    const nextSpecs = rowSpecs.map(() => ({
      cols: src.cols,
      ...(src.rowWidth !== undefined ? { rowWidth: src.rowWidth } : {}),
      binHeight: src.binHeight,
      binDepth: src.binDepth,
      ...(src.cellWidths ? { cellWidths: [...src.cellWidths] } : {}),
      ...(src.cellHeights ? { cellHeights: [...src.cellHeights] } : {}),
      ...(src.cellDepths ? { cellDepths: [...src.cellDepths] } : {}),
    }));
    onUpdateShelf({ rowSpecs: nextSpecs }, true);
    onNotify?.(`已将第 L${shelf.rows - sourceRowIdx} 层规格同步至整架全部 ${shelf.rows} 层`);
  };

  const handleResetRowToShelf = (rowIdx: number) => {
    updateRowSpec(rowIdx, () => ({
      cols: shelf.cols,
      binHeight: shelf.binHeight,
      binDepth: shelf.binDepth,
    }));
  };

  // ---- LEVEL 3: PER-CELL L×W×H HANDLERS ----
  const handleUpdateSingleCellDim = (
    rowIdx: number,
    colIdx: number,
    axis: 'w' | 'h' | 'd',
    nextMeters: number
  ) => {
    const targetSpec = rowSpecs[rowIdx];
    if (!targetSpec) return;

    if (axis === 'w') {
      const widths = [...getRectRowCellWidths(shelf, targetSpec)];
      widths[colIdx] = clampBinDim(nextMeters, 0.18, 2.8, widths[colIdx] ?? shelf.binWidth);
      updateRowSpec(rowIdx, (s) => ({ ...s, cellWidths: widths }));
    } else if (axis === 'h') {
      const heights = [...getRowCellHeights(targetSpec)];
      heights[colIdx] = clampBinDim(nextMeters, 0.16, 1.4, targetSpec.binHeight);
      updateRowSpec(rowIdx, (s) => ({ ...s, cellHeights: heights }));
    } else {
      const depths = [...getRowCellDepths(targetSpec)];
      depths[colIdx] = clampBinDim(nextMeters, 0.18, 1.4, targetSpec.binDepth);
      updateRowSpec(rowIdx, (s) => ({ ...s, cellDepths: depths }));
    }
  };

  const handleResetSingleCell = (rowIdx: number, colIdx: number) => {
    const targetSpec = rowSpecs[rowIdx];
    if (!targetSpec) return;

    const uniformW = getRectRowCellWidths(shelf, {
      ...targetSpec,
      cellWidths: undefined,
    })[colIdx] ?? shelf.binWidth;

    const nextWidths = targetSpec.cellWidths ? [...targetSpec.cellWidths] : undefined;
    if (nextWidths) nextWidths[colIdx] = uniformW;
    const allWDefault = !nextWidths || nextWidths.every((w) => Math.abs(w - uniformW) < 0.006);

    const nextHeights = targetSpec.cellHeights ? [...targetSpec.cellHeights] : undefined;
    if (nextHeights) nextHeights[colIdx] = targetSpec.binHeight;
    const allHDefault =
      !nextHeights || nextHeights.every((h) => Math.abs(h - targetSpec.binHeight) < 0.006);

    const nextDepths = targetSpec.cellDepths ? [...targetSpec.cellDepths] : undefined;
    if (nextDepths) nextDepths[colIdx] = targetSpec.binDepth;
    const allDDefault =
      !nextDepths || nextDepths.every((d) => Math.abs(d - targetSpec.binDepth) < 0.006);

    updateRowSpec(rowIdx, (s) => ({
      ...s,
      cellWidths: allWDefault ? undefined : nextWidths,
      cellHeights: allHDefault ? undefined : nextHeights,
      cellDepths: allDDefault ? undefined : nextDepths,
    }));
  };

  const handleApplyCellToRow = (rowIdx: number, colIdx: number) => {
    const tier = metrics.tiers[rowIdx];
    if (!tier) return;
    const cw = tier.cellWidths[colIdx] ?? shelf.binWidth;
    const ch = tier.cellHeights[colIdx] ?? tier.binHeight;
    const cd = tier.cellDepths[colIdx] ?? tier.binDepth;
    const rowWidth = Number((cw * tier.cols + Math.max(0, tier.cols - 1) * 0.04).toFixed(2));
    updateRowSpec(rowIdx, (s) => ({
      ...s,
      ...(isRect ? { rowWidth } : {}),
      binHeight: ch,
      binDepth: cd,
      cellWidths: undefined,
      cellHeights: undefined,
      cellDepths: undefined,
    }));
    onNotify?.(`已将该格尺寸 (${toCm(cw)}×${toCm(ch)}×${toCm(cd)}cm) 应用到本层全部 ${tier.cols} 格`);
  };

  // Active selection details for Level 2 / Level 3
  const selectedRowIdx = safeScope.level === 'shelf' ? null : safeScope.rowIdx;
  const selectedTier = selectedRowIdx !== null ? metrics.tiers[selectedRowIdx] : null;
  const selectedRowSpec = selectedRowIdx !== null ? rowSpecs[selectedRowIdx] : null;

  const selectedColIdx = safeScope.level === 'cell' ? safeScope.colIdx : null;

  const isUniform = !metrics.hasVariableTiers;

  return (
    <div className="space-y-3">
      {/* ================================================================= */}
      {/* LEVEL 1: HIGH-FREQUENCY STANDARD SHELF INITIALIZATION (整架初始化) */}
      {/* ================================================================= */}
      <div className="p-3 bg-slate-50/90 border border-slate-200 rounded-xl space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-900">
            <button
              type="button"
              onClick={() => setScope({ level: 'shelf' })}
              className={`cursor-pointer transition-colors ${
                safeScope.level === 'shelf' ? 'text-[#1D4ED8]' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              1. 整架初始化
            </button>
            {selectedRowIdx !== null && (
              <>
                <ChevronRight className="w-3 h-3 text-slate-400" />
                <button
                  type="button"
                  onClick={() => setScope({ level: 'row', rowIdx: selectedRowIdx })}
                  className={`cursor-pointer transition-colors ${
                    safeScope.level === 'row' ? 'text-[#1D4ED8]' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  L{shelf.rows - selectedRowIdx}层
                </button>
              </>
            )}
            {safeScope.level === 'cell' && selectedRowIdx !== null && selectedColIdx !== null && (
              <>
                <ChevronRight className="w-3 h-3 text-slate-400" />
                <span className="text-[#1D4ED8]">格{selectedColIdx + 1}</span>
              </>
            )}
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500">
            {metrics.totalCells}格 · {metrics.totalVolumeM3.toFixed(2)}m³
          </span>
        </div>

        {/* 3 Primary Overall Dimensions in cm */}
        <div className="grid grid-cols-3 gap-1.5">
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] text-slate-500">
              {isRect ? '整架总宽 (cm)' : '外径直径 (cm)'}
            </span>
            <input
              type="number"
              min={80}
              max={1200}
              step={10}
              value={isRect ? toCm(metrics.maxDisplayWidth) : toCm(getShelfRadius(shelf) * 2)}
              onChange={(e) => handleChangeShelfTotalWidthCm(Number(e.target.value))}
              className="h-8 px-2 font-mono tabular-nums text-xs border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] text-slate-500">整架总高 (cm)</span>
            <input
              type="number"
              min={80}
              max={420}
              step={5}
              value={toCm(metrics.totalHeight)}
              onChange={(e) => handleChangeShelfTotalHeightCm(Number(e.target.value))}
              className="h-8 px-2 font-mono tabular-nums text-xs border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] text-slate-500">默认进深 (cm)</span>
            <input
              type="number"
              min={20}
              max={120}
              step={2}
              value={toCm(shelf.binDepth)}
              onChange={(e) => handleChangeShelfDepthCm(Number(e.target.value))}
              className="h-8 px-2 font-mono tabular-nums text-xs border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
            />
          </label>
        </div>

        {/* Row count & Default column count steppers */}
        <div className="grid grid-cols-2 gap-1.5">
          <div className="flex flex-col gap-0.5">
            <span className="text-[10px] text-slate-500">层数 (1~8)</span>
            <div className="flex items-center h-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => handleChangeRows(shelf.rows - 1)}
                disabled={shelf.rows <= 1}
                className="w-7 h-full flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                aria-label="减少一层"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="flex-1 text-center font-mono tabular-nums text-xs font-semibold text-slate-900">
                {shelf.rows} 层
              </span>
              <button
                type="button"
                onClick={() => handleChangeRows(shelf.rows + 1)}
                disabled={shelf.rows >= 8}
                className="w-7 h-full flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                aria-label="增加一层"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-0.5">
            <span className="text-[10px] text-slate-500">
              {isRect ? '默认每层格数' : '默认扇区数'}
            </span>
            <div className="flex items-center h-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => handleChangeBaseCols(shelf.cols - 1)}
                disabled={shelf.cols <= (isRect ? 1 : 3)}
                className="w-7 h-full flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                aria-label="减少默认格数"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="flex-1 text-center font-mono tabular-nums text-xs font-semibold text-slate-900">
                {shelf.cols} 格
              </span>
              <button
                type="button"
                onClick={() => handleChangeBaseCols(shelf.cols + 1)}
                disabled={shelf.cols >= 16}
                className="w-7 h-full flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                aria-label="增加默认格数"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        {/* 1-Click Quick Fixture Archetype Presets */}
        <div className="space-y-1 pt-0.5">
          <div className="text-[10px] text-slate-500">一键套用货架结构模板</div>
          <div className="grid grid-cols-4 gap-1">
            <button
              type="button"
              onClick={() => {
                onUpdateShelf({ rowSpecs: undefined }, true);
                setScope({ level: 'shelf' });
                onNotify?.(`已重置「${shelf.name}」为标准均等棚格`);
              }}
              className={`py-1.5 px-1 text-[10px] font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                isUniform
                  ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1D4ED8]'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              标准均等
            </button>
            <button
              type="button"
              onClick={() => {
                const stepped = createSupermarketSteppedRowSpecs(shelf.rows);
                onUpdateShelf({ rowSpecs: stepped }, true);
                onNotify?.(`已为「${shelf.name}」套用超市阶梯分层（上密下大高深格）`);
              }}
              className="py-1.5 px-1 text-[10px] font-medium rounded-md border bg-white border-slate-200 text-slate-700 hover:border-[#1D4ED8] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] transition-colors whitespace-nowrap cursor-pointer"
            >
              超市阶梯
            </button>
            <button
              type="button"
              onClick={() => {
                const pyramid = createPyramidRowSpecs(shelf.rows, metrics.maxDisplayWidth);
                onUpdateShelf({ rowSpecs: pyramid }, true);
                onNotify?.(`已为「${shelf.name}」套用金字塔收窄结构（上窄浅、下宽深）`);
              }}
              disabled={!isRect}
              className="py-1.5 px-1 text-[10px] font-medium rounded-md border bg-white border-slate-200 text-slate-700 hover:border-[#1D4ED8] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:opacity-35 transition-colors whitespace-nowrap cursor-pointer"
            >
              金字塔
            </button>
            <button
              type="button"
              onClick={() => {
                const mixed = createMixedIrregularRowSpecs(shelf.rows, metrics.maxDisplayWidth);
                onUpdateShelf({ rowSpecs: mixed }, true);
                onNotify?.(`已为「${shelf.name}」套用异形组合（同层高低错落、深浅凸出）`);
              }}
              disabled={!isRect}
              className="py-1.5 px-1 text-[10px] font-medium rounded-md border bg-white border-slate-200 text-slate-700 hover:border-[#1D4ED8] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:opacity-35 transition-colors whitespace-nowrap cursor-pointer"
            >
              异形组合
            </button>
          </div>
        </div>
      </div>

      {/* ================================================================= */}
      {/* INTERACTIVE FRONT-ELEVATION DIAGRAM (交互式立面棚格图)              */}
      {/* ================================================================= */}
      <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-900 flex items-center gap-1">
            <Layers className="w-3.5 h-3.5 text-[#1D4ED8]" />
            2. 交互立面图
          </span>
          <span className="text-[10px] text-slate-400">
            点层号调本层 · 点格子调单格
          </span>
        </div>

        {/* Elevation Canvas */}
        <div className="bg-[#F8FAFC] border border-slate-200/80 rounded-lg p-2 space-y-1">
          {metrics.tiers.map((tier, rIdx) => {
            const layerNum = shelf.rows - rIdx;
            const isRowSelected = safeScope.level === 'row' && safeScope.rowIdx === rIdx;
            const rowSpec = rowSpecs[rIdx];
            const widthRatioPct = Math.max(
              38,
              Math.min(100, (tier.rowDisplayWidth / Math.max(0.4, metrics.maxDisplayWidth)) * 100)
            );
            const rowHeightPx = Math.max(
              34,
              Math.min(62, Math.round(tier.tierHeight * 88))
            );
            const rowTotalW = tier.cellWidths.reduce((s, w) => s + w, 0) || 1;
            const isRowCustomized = Boolean(
              rowSpec &&
                (rowSpec.cols !== shelf.cols ||
                  rowSpec.rowWidth !== undefined ||
                  Math.abs(rowSpec.binHeight - shelf.binHeight) > 0.008 ||
                  Math.abs(rowSpec.binDepth - shelf.binDepth) > 0.008)
            );

            return (
              <div key={rIdx} className="flex items-end gap-1.5">
                {/* Clickable Layer Handle -> Opens Level 2 */}
                <button
                  type="button"
                  onClick={() =>
                    setScope(
                      isRowSelected ? { level: 'shelf' } : { level: 'row', rowIdx: rIdx }
                    )
                  }
                  style={{ height: rowHeightPx }}
                  title={`点击调整第 L${layerNum} 层（${tier.cols}格 · 宽${toCm(tier.rowDisplayWidth)}×高${toCm(tier.tierHeight)}×深${toCm(tier.tierDepth)}cm）`}
                  className={`w-10 shrink-0 rounded-md border flex flex-col items-center justify-center transition-colors cursor-pointer ${
                    isRowSelected
                      ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                      : isRowCustomized
                      ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8] hover:bg-[#DBEAFE]'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-[#1D4ED8] hover:text-[#1D4ED8]'
                  }`}
                >
                  <span className="font-mono text-[10px] font-bold leading-none">L{layerNum}</span>
                  <span
                    className={`font-mono text-[9px] leading-tight mt-0.5 ${
                      isRowSelected ? 'text-blue-100' : 'text-slate-400'
                    }`}
                  >
                    {tier.cols}格
                  </span>
                </button>

                {/* Centered Tier Track showing pyramid width + per-cell height steps */}
                <div
                  className={`flex-1 flex items-end justify-center border-b-2 pb-[2px] transition-colors ${
                    isRowSelected ? 'border-[#1D4ED8]' : 'border-slate-300'
                  }`}
                  style={{ height: rowHeightPx }}
                >
                  <div
                    className="flex items-end gap-[2px] h-full"
                    style={{ width: `${widthRatioPct.toFixed(1)}%` }}
                  >
                    {tier.cellWidths.map((cw, cIdx) => {
                      const ch = tier.cellHeights[cIdx] ?? tier.binHeight;
                      const cd = tier.cellDepths[cIdx] ?? tier.binDepth;
                      const cellWidthPct = (cw / rowTotalW) * 100;
                      const cellHeightPct = Math.max(
                        48,
                        Math.min(100, (ch / Math.max(0.16, tier.tierHeight)) * 100)
                      );
                      const isCellSelected =
                        safeScope.level === 'cell' &&
                        safeScope.rowIdx === rIdx &&
                        safeScope.colIdx === cIdx;

                      const uniformW = getRectRowCellWidths(shelf, {
                        ...rowSpec,
                        cellWidths: undefined,
                      })[cIdx];
                      const hasCellOverride =
                        (rowSpec.cellWidths !== undefined && Math.abs(cw - (uniformW ?? cw)) > 0.008) ||
                        (rowSpec.cellHeights !== undefined && Math.abs(ch - rowSpec.binHeight) > 0.008) ||
                        (rowSpec.cellDepths !== undefined && Math.abs(cd - rowSpec.binDepth) > 0.008);

                      const depthRatio = Math.max(0.25, Math.min(1, cd / Math.max(0.3, metrics.maxDepth)));
                      const showTinyLabel = tier.cols <= 5 && cellWidthPct >= 16;

                      return (
                        <button
                          key={cIdx}
                          type="button"
                          onClick={() =>
                            setScope(
                              isCellSelected
                                ? { level: 'row', rowIdx: rIdx }
                                : { level: 'cell', rowIdx: rIdx, colIdx: cIdx }
                            )
                          }
                          style={{
                            width: `${cellWidthPct.toFixed(2)}%`,
                            height: `${cellHeightPct.toFixed(1)}%`,
                          }}
                          title={`${buildCellSlotCode(shelf, rIdx, cIdx)} · 宽${toCm(cw)} × 高${toCm(ch)} × 深${toCm(cd)} cm（${formatVolume(cw * ch * cd)}）`}
                          className={`relative rounded-[4px] border flex flex-col items-center justify-center overflow-hidden transition-colors cursor-pointer ${
                            isCellSelected
                              ? 'bg-[#1D4ED8] border-[#1E3A8A] text-white z-10'
                              : hasCellOverride
                              ? 'bg-[#EFF6FF] border-[#3B82F6] text-[#1E3A8A] hover:bg-[#DBEAFE]'
                              : isRowSelected
                              ? 'bg-blue-50/70 border-[#93C5FD] text-slate-800 hover:bg-[#DBEAFE]'
                              : 'bg-white border-slate-300 text-slate-700 hover:border-[#1D4ED8] hover:bg-slate-50'
                          }`}
                        >
                          {showTinyLabel ? (
                            <span className="font-mono tabular-nums text-[9px] leading-none px-0.5 truncate max-w-full">
                              {toCm(cw)}×{toCm(ch)}
                            </span>
                          ) : (
                            <span className="font-mono text-[8px] leading-none opacity-75">
                              {cIdx + 1}
                            </span>
                          )}
                          {/* Subtle bottom bar visualizes relative bin depth */}
                          <span
                            className={`absolute bottom-0 left-0 right-0 h-[3px] ${
                              isCellSelected
                                ? 'bg-blue-200/80'
                                : depthRatio > 0.85
                                ? 'bg-amber-400/90'
                                : 'bg-slate-200/90'
                            }`}
                            style={{ opacity: 0.4 + depthRatio * 0.6 }}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Plinth Ground Bar */}
          <div className="flex items-center gap-1.5 pt-0.5">
            <span className="w-10 shrink-0 text-center text-[9px] font-mono text-slate-400">
              底座
            </span>
            <div className="flex-1 h-2 bg-slate-700 rounded-xs" />
          </div>
        </div>

        {/* =============================================================== */}
        {/* PROGRESSIVE DISCLOSURE DRAWER: LEVEL 2 (ROW) OR LEVEL 3 (CELL)  */}
        {/* =============================================================== */}
        {safeScope.level === 'shelf' && (
          <div className="flex items-center justify-between text-[11px] text-slate-500 pt-0.5">
            <span>点左侧层号改整层，点任意格子改单格长宽高</span>
            {metrics.hasVariableTiers && (
              <span className="text-[#1D4ED8] font-medium shrink-0">含异形定制</span>
            )}
          </div>
        )}

        {safeScope.level === 'row' && selectedRowIdx !== null && selectedTier && selectedRowSpec && (
          <div className="pt-2.5 border-t border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold text-slate-900">
                第 L{shelf.rows - selectedRowIdx} 层规格
                <span className="ml-1.5 font-normal font-mono text-slate-500">
                  {selectedTier.cols}格 ·{' '}
                  {formatVolume(
                    selectedTier.cellWidths.reduce(
                      (s, w, i) =>
                        s + w * (selectedTier.cellHeights[i] ?? selectedTier.binHeight) * (selectedTier.cellDepths[i] ?? selectedTier.binDepth),
                      0
                    )
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setScope({ level: 'shelf' })}
                className="text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                收起
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {/* Row bin count */}
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] text-slate-500">本层格数 (1~16)</span>
                <div className="flex items-center h-8 bg-slate-50 border border-slate-200 rounded-lg overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      updateRowSpec(selectedRowIdx, (s) => ({ ...s, cols: Math.max(1, s.cols - 1) }))
                    }
                    disabled={selectedRowSpec.cols <= 1}
                    className="w-7 h-full flex items-center justify-center text-slate-600 hover:bg-slate-200/60 disabled:opacity-30 cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="flex-1 text-center font-mono tabular-nums text-xs font-semibold text-slate-900">
                    {selectedRowSpec.cols}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateRowSpec(selectedRowIdx, (s) => ({ ...s, cols: Math.min(16, s.cols + 1) }))
                    }
                    disabled={selectedRowSpec.cols >= 16}
                    className="w-7 h-full flex items-center justify-center text-slate-600 hover:bg-slate-200/60 disabled:opacity-30 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Row total width override (rect only) */}
              {isRect ? (
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500">
                    本层总宽 (cm)
                    {selectedRowSpec.rowWidth === undefined ? ' · 继承' : ' · 自定义'}
                  </span>
                  <input
                    type="number"
                    min={50}
                    max={1200}
                    step={5}
                    value={toCm(selectedTier.rowDisplayWidth)}
                    onChange={(e) => {
                      const nextRowW = fromCm(
                        Number(e.target.value),
                        0.5,
                        12,
                        selectedTier.rowDisplayWidth
                      );
                      updateRowSpec(selectedRowIdx, (s) => ({
                        ...s,
                        rowWidth: nextRowW,
                        cellWidths: undefined, // re-distribute evenly inside new row width
                      }));
                    }}
                    className="h-8 px-2 font-mono tabular-nums text-xs border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                  />
                </label>
              ) : (
                <div className="flex flex-col justify-end text-[10px] text-slate-400 pb-1">
                  弧长由外径与扇区数自动分配
                </div>
              )}

              {/* Row default height */}
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-slate-500">本层高度 (cm)</span>
                <input
                  type="number"
                  min={16}
                  max={140}
                  step={2}
                  value={toCm(selectedRowSpec.binHeight)}
                  onChange={(e) => {
                    const nextH = fromCm(Number(e.target.value), 0.16, 1.4, selectedRowSpec.binHeight);
                    updateRowSpec(selectedRowIdx, (s) => ({
                      ...s,
                      binHeight: nextH,
                      cellHeights: undefined,
                    }));
                  }}
                  className="h-8 px-2 font-mono tabular-nums text-xs border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                />
              </label>

              {/* Row default depth */}
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-slate-500">本层进深 (cm)</span>
                <input
                  type="number"
                  min={18}
                  max={140}
                  step={2}
                  value={toCm(selectedRowSpec.binDepth)}
                  onChange={(e) => {
                    const nextD = fromCm(Number(e.target.value), 0.18, 1.4, selectedRowSpec.binDepth);
                    updateRowSpec(selectedRowIdx, (s) => ({
                      ...s,
                      binDepth: nextD,
                      cellDepths: undefined,
                    }));
                  }}
                  className="h-8 px-2 font-mono tabular-nums text-xs border border-slate-200 rounded-lg bg-white text-slate-900 focus:outline-none focus:border-[#1D4ED8]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
              <button
                type="button"
                onClick={() => handleCopyRowToAll(selectedRowIdx)}
                className="text-[#1D4ED8] hover:underline font-medium cursor-pointer"
              >
                同步到所有层
              </button>
              <button
                type="button"
                onClick={() => handleResetRowToShelf(selectedRowIdx)}
                className="text-slate-500 hover:text-slate-900 flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                恢复继承整架
              </button>
            </div>
          </div>
        )}

        {safeScope.level === 'cell' &&
          selectedRowIdx !== null &&
          selectedColIdx !== null &&
          selectedTier &&
          selectedRowSpec && (() => {
            const cw = selectedTier.cellWidths[selectedColIdx] ?? shelf.binWidth;
            const ch = selectedTier.cellHeights[selectedColIdx] ?? selectedTier.binHeight;
            const cd = selectedTier.cellDepths[selectedColIdx] ?? selectedTier.binDepth;
            const slotCode = buildCellSlotCode(shelf, selectedRowIdx, selectedColIdx);
            const cellVol = cw * ch * cd;
            const uniformW =
              getRectRowCellWidths(shelf, { ...selectedRowSpec, cellWidths: undefined })[
                selectedColIdx
              ] ?? shelf.binWidth;
            const isWCustom = selectedRowSpec.cellWidths !== undefined && Math.abs(cw - uniformW) > 0.008;
            const isHCustom =
              selectedRowSpec.cellHeights !== undefined &&
              Math.abs(ch - selectedRowSpec.binHeight) > 0.008;
            const isDCustom =
              selectedRowSpec.cellDepths !== undefined &&
              Math.abs(cd - selectedRowSpec.binDepth) > 0.008;

            return (
              <div className="pt-2.5 border-t border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-slate-900 truncate">
                      单格微调 · <span className="font-mono text-[#1D4ED8]">{slotCode}</span>
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      L{shelf.rows - selectedRowIdx} 第{selectedColIdx + 1}格 · 体积{' '}
                      <strong className="text-slate-800">{formatVolume(cellVol)}</strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setScope({ level: 'row', rowIdx: selectedRowIdx })}
                    className="text-[11px] text-[#1D4ED8] hover:underline shrink-0 cursor-pointer"
                  >
                    调本层
                  </button>
                </div>

                {/* Independent W / H / D per-cell steppers */}
                <div className="space-y-1.5">
                  {(
                    [
                      {
                        axis: 'w' as const,
                        label: '宽度 W',
                        val: cw,
                        minCm: 18,
                        maxCm: 280,
                        custom: isWCustom,
                        disabled: !isRect,
                      },
                      {
                        axis: 'h' as const,
                        label: '高度 H',
                        val: ch,
                        minCm: 16,
                        maxCm: 140,
                        custom: isHCustom,
                        disabled: false,
                      },
                      {
                        axis: 'd' as const,
                        label: '进深 D',
                        val: cd,
                        minCm: 18,
                        maxCm: 140,
                        custom: isDCustom,
                        disabled: false,
                      },
                    ]
                  ).map((item) => (
                    <div key={item.axis} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[11px] font-medium text-slate-700 w-12 shrink-0">
                          {item.label}
                        </span>
                        <span
                          className={`text-[10px] ${
                            item.custom ? 'text-[#1D4ED8] font-medium' : 'text-slate-400'
                          }`}
                        >
                          {item.custom ? '自定义' : '继承层'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={item.disabled}
                          onClick={() =>
                            handleUpdateSingleCellDim(
                              selectedRowIdx,
                              selectedColIdx,
                              item.axis,
                              item.val - 0.05
                            )
                          }
                          className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 disabled:opacity-30 cursor-pointer"
                          title="-5 cm"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <div className="relative w-16">
                          <input
                            type="number"
                            disabled={item.disabled}
                            min={item.minCm}
                            max={item.maxCm}
                            step={2}
                            value={toCm(item.val)}
                            onChange={(e) =>
                              handleUpdateSingleCellDim(
                                selectedRowIdx,
                                selectedColIdx,
                                item.axis,
                                (Number(e.target.value) || toCm(item.val)) / 100
                              )
                            }
                            className="w-full h-7 pl-1.5 pr-5 text-right font-mono tabular-nums text-xs border border-slate-200 rounded-md bg-white text-slate-900 disabled:bg-slate-100 focus:outline-none focus:border-[#1D4ED8]"
                          />
                          <span className="absolute right-1 top-1/2 -translate-y-1/2 text-[9px] text-slate-400 pointer-events-none">
                            cm
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={item.disabled}
                          onClick={() =>
                            handleUpdateSingleCellDim(
                              selectedRowIdx,
                              selectedColIdx,
                              item.axis,
                              item.val + 0.05
                            )
                          }
                          className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 disabled:opacity-30 cursor-pointer"
                          title="+5 cm"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => handleApplyCellToRow(selectedRowIdx, selectedColIdx)}
                    className="text-[#1D4ED8] hover:underline font-medium cursor-pointer"
                  >
                    应用到本层所有格
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResetSingleCell(selectedRowIdx, selectedColIdx)}
                    className="text-slate-500 hover:text-slate-900 flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    恢复继承本层
                  </button>
                </div>
              </div>
            );
          })()}
      </div>
    </div>
  );
};
