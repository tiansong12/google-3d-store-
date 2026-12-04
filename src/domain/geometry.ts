import type { Cell, Shelf, ShelfRowSpec, ShelfShape, StoreFloorplan } from '../types/store';

export const DEFAULT_FLOORPLAN: StoreFloorplan = {
  widthMeters: 10.8,
  depthMeters: 7.8,
  wallHeight: 3.1,
  entranceSide: 'south',
};

export const BIN_GAP_METERS = 0.04;
export const KICK_HEIGHT_METERS = 0.24;
export const TIER_STEP_EXTRA_METERS = 0.06;
export const TOP_CAP_EXTRA_METERS = 0.24;

export function normalizeShelfShape(shape?: string): ShelfShape {
  if (shape === 'round' || shape === 'arc') return shape;
  return 'rect';
}

export function clampBinDim(val: number, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Number(Math.max(min, Math.min(max, val)).toFixed(3));
}

/**
 * Returns normalized per-row specs (index 0 = top tier, rows-1 = bottom tier).
 * Automatically synthesizes uniform specs for legacy shelves without rowSpecs.
 */
export function getShelfRowSpecs(shelf: Shelf): ShelfRowSpec[] {
  const rows = Math.max(1, Math.min(8, Math.round(shelf.rows || 1)));
  const fallbackCols = Math.max(1, Math.min(16, Math.round(shelf.cols || 4)));
  const fallbackW = clampBinDim(shelf.binWidth, 0.18, 2.8, 0.62);
  const fallbackH = clampBinDim(shelf.binHeight, 0.16, 1.4, 0.44);
  const fallbackD = clampBinDim(shelf.binDepth, 0.18, 1.4, 0.52);

  const specs: ShelfRowSpec[] = [];
  for (let r = 0; r < rows; r++) {
    const raw = shelf.rowSpecs?.[r];
    if (raw) {
      const cols = Math.max(1, Math.min(16, Math.round(raw.cols || fallbackCols)));
      const binHeight = clampBinDim(raw.binHeight, 0.16, 1.4, fallbackH);
      const binDepth = clampBinDim(raw.binDepth, 0.18, 1.4, fallbackD);
      const rowWidth =
        typeof raw.rowWidth === 'number' && Number.isFinite(raw.rowWidth) && raw.rowWidth >= 0.4
          ? clampBinDim(raw.rowWidth, 0.4, 12, getShelfBaselineDisplayWidth(shelf))
          : undefined;
      const cellWidths =
        Array.isArray(raw.cellWidths) && raw.cellWidths.length === cols
          ? raw.cellWidths.map((w) => clampBinDim(w, 0.18, 2.8, fallbackW))
          : undefined;
      const cellHeights =
        Array.isArray(raw.cellHeights) && raw.cellHeights.length === cols
          ? raw.cellHeights.map((h) => clampBinDim(h, 0.16, 1.4, binHeight))
          : undefined;
      const cellDepths =
        Array.isArray(raw.cellDepths) && raw.cellDepths.length === cols
          ? raw.cellDepths.map((d) => clampBinDim(d, 0.18, 1.4, binDepth))
          : undefined;

      specs.push({
        cols,
        ...(rowWidth !== undefined ? { rowWidth } : {}),
        binHeight,
        binDepth,
        ...(cellWidths ? { cellWidths } : {}),
        ...(cellHeights ? { cellHeights } : {}),
        ...(cellDepths ? { cellDepths } : {}),
      });
    } else {
      specs.push({
        cols: fallbackCols,
        binHeight: fallbackH,
        binDepth: fallbackD,
      });
    }
  }
  return specs;
}

/**
 * Baseline interior display width of a rectangular shelf (without upright posts).
 */
export function getShelfBaselineDisplayWidth(shelf: Shelf): number {
  const cols = Math.max(1, Math.min(16, Math.round(shelf.cols || 4)));
  const bw = clampBinDim(shelf.binWidth, 0.18, 2.8, 0.62);
  return Number((cols * bw + Math.max(0, cols - 1) * BIN_GAP_METERS).toFixed(3));
}

/**
 * Computes default uniform binWidth (m) from a desired shelf display width (m) and column count.
 */
export function computeBinWidthFromTotalWidth(totalDisplayWidthM: number, cols: number): number {
  const safeCols = Math.max(1, Math.min(16, Math.round(cols || 4)));
  const avail = Math.max(safeCols * 0.2, totalDisplayWidthM - Math.max(0, safeCols - 1) * BIN_GAP_METERS);
  return clampBinDim(avail / safeCols, 0.18, 2.4, 0.6);
}

/**
 * Computes default uniform binHeight (m) from a desired overall shelf height (m) and row count.
 */
export function computeBinHeightFromTotalHeight(totalHeightM: number, rows: number): number {
  const safeRows = Math.max(1, Math.min(8, Math.round(rows || 3)));
  const overhead = KICK_HEIGHT_METERS + TOP_CAP_EXTRA_METERS + safeRows * TIER_STEP_EXTRA_METERS;
  const avail = Math.max(safeRows * 0.18, totalHeightM - overhead);
  return clampBinDim(avail / safeRows, 0.16, 1.2, 0.44);
}

/**
 * Resolves exact bin widths for every cell in a given row of a rectangular shelf.
 * - If rowSpec.cellWidths is defined, uses those exact per-cell widths.
 * - Otherwise evenly divides rowSpec.rowWidth (or the shelf's baseline width) across rowSpec.cols bins.
 */
export function getRectRowCellWidths(shelf: Shelf, rowSpec: ShelfRowSpec): number[] {
  const cols = Math.max(1, rowSpec.cols);
  if (rowSpec.cellWidths && rowSpec.cellWidths.length === cols) {
    return rowSpec.cellWidths;
  }
  const targetDisplayW =
    typeof rowSpec.rowWidth === 'number' && Number.isFinite(rowSpec.rowWidth) && rowSpec.rowWidth >= 0.4
      ? rowSpec.rowWidth
      : getShelfBaselineDisplayWidth(shelf);
  const avail = Math.max(cols * 0.18, targetDisplayW - Math.max(0, cols - 1) * BIN_GAP_METERS);
  const each = Number((avail / cols).toFixed(3));
  return Array.from({ length: cols }, () => each);
}

export function getRowCellHeights(rowSpec: ShelfRowSpec): number[] {
  const cols = Math.max(1, rowSpec.cols);
  if (rowSpec.cellHeights && rowSpec.cellHeights.length === cols) {
    return rowSpec.cellHeights;
  }
  return Array.from({ length: cols }, () => rowSpec.binHeight);
}

export function getRowCellDepths(rowSpec: ShelfRowSpec): number[] {
  const cols = Math.max(1, rowSpec.cols);
  if (rowSpec.cellDepths && rowSpec.cellDepths.length === cols) {
    return rowSpec.cellDepths;
  }
  return Array.from({ length: cols }, () => rowSpec.binDepth);
}

/**
 * Computes tier-by-tier vertical layout (deckY, binCenterY, height, depth, per-cell dims)
 * from bottom up so taller bottom tiers & tall individual cells stack cleanly without overlap.
 */
export interface ShelfTierLayout {
  row: number; // 0 = top tier
  cols: number;
  deckY: number; // top surface of shelf deck supporting this tier
  centerY: number; // vertical midpoint of this tier
  binHeight: number; // layer default height
  binDepth: number; // layer default depth
  tierHeight: number; // max height among cells in this tier (determines clearance to upper deck)
  tierDepth: number; // max depth among cells in this tier (determines supporting shelf deck depth)
  cellWidths: number[];
  cellHeights: number[];
  cellDepths: number[];
  rowDisplayWidth: number;
  hasCustomCells: boolean;
}

export interface ShelfGeometryMetrics {
  tiers: ShelfTierLayout[]; // indexed by row (0 = top)
  maxDisplayWidth: number;
  maxDepth: number;
  totalHeight: number;
  totalCells: number;
  totalVolumeM3: number;
  hasVariableTiers: boolean;
  hasCustomCells: boolean;
}

export function getShelfGeometryMetrics(shelf: Shelf): ShelfGeometryMetrics {
  const shape = normalizeShelfShape(shelf.shape);
  const specs = getShelfRowSpecs(shelf);
  const rows = specs.length;

  const cellHeightsByRow = specs.map((s) => getRowCellHeights(s));
  const cellDepthsByRow = specs.map((s) => getRowCellDepths(s));
  const tierHeights = specs.map((s, r) => Math.max(s.binHeight, ...cellHeightsByRow[r]));
  const tierDepths = specs.map((s, r) => Math.max(s.binDepth, ...cellDepthsByRow[r]));

  // Stack vertically from bottom row (rows - 1) up to top row (0)
  const deckYByRow = new Array<number>(rows).fill(KICK_HEIGHT_METERS);
  let cursorY = KICK_HEIGHT_METERS;
  for (let r = rows - 1; r >= 0; r--) {
    deckYByRow[r] = cursorY;
    cursorY += tierHeights[r] + TIER_STEP_EXTRA_METERS;
  }
  const totalHeight = Number((cursorY + TOP_CAP_EXTRA_METERS).toFixed(3));

  let maxDisplayWidth = getShelfBaselineDisplayWidth(shelf);
  let maxDepth = clampBinDim(shelf.binDepth, 0.18, 1.4, 0.52);
  let totalCells = 0;
  let totalVolumeM3 = 0;
  let anyCustomCells = false;

  const tiers: ShelfTierLayout[] = specs.map((spec, r) => {
    const cellHeights = cellHeightsByRow[r];
    const cellDepths = cellDepthsByRow[r];
    const tierH = tierHeights[r];
    const tierD = tierDepths[r];

    const cellWidths =
      shape === 'rect'
        ? getRectRowCellWidths(shelf, spec)
        : Array.from({ length: spec.cols }, (_, cIdx) => {
            if (spec.cellWidths && spec.cellWidths[cIdx] !== undefined) {
              return spec.cellWidths[cIdx];
            }
            const outerR = getShelfRadius(shelf);
            const sweep = getShelfSweepAngle(shelf);
            const sectorStep = sweep / Math.max(1, spec.cols);
            const effD = Math.min(cellDepths[cIdx] ?? spec.binDepth, Math.max(0.28, outerR * 0.48));
            const midR = Math.max(0.32, outerR - effD / 2);
            const arcChord = 2 * midR * Math.sin(Math.min(Math.PI / 2, sectorStep / 2));
            return Number(Math.max(0.22, Math.min(shelf.binWidth * 1.45, arcChord * 0.88)).toFixed(3));
          });

    const rowDisplayWidth =
      cellWidths.reduce((s, w) => s + w, 0) + Math.max(0, cellWidths.length - 1) * BIN_GAP_METERS;

    if (shape === 'rect' && rowDisplayWidth > maxDisplayWidth) {
      maxDisplayWidth = rowDisplayWidth;
    }
    if (tierD > maxDepth) {
      maxDepth = tierD;
    }

    const rowHasCustomCells = Boolean(
      (spec.cellWidths && spec.cellWidths.length === spec.cols) ||
        (spec.cellHeights && spec.cellHeights.length === spec.cols) ||
        (spec.cellDepths && spec.cellDepths.length === spec.cols)
    );
    if (rowHasCustomCells) anyCustomCells = true;

    totalCells += spec.cols;
    for (let c = 0; c < spec.cols; c++) {
      totalVolumeM3 += (cellWidths[c] ?? shelf.binWidth) * (cellHeights[c] ?? spec.binHeight) * (cellDepths[c] ?? spec.binDepth);
    }

    return {
      row: r,
      cols: spec.cols,
      deckY: Number(deckYByRow[r].toFixed(3)),
      centerY: Number((deckYByRow[r] + tierH / 2).toFixed(3)),
      binHeight: spec.binHeight,
      binDepth: spec.binDepth,
      tierHeight: Number(tierH.toFixed(3)),
      tierDepth: Number(tierD.toFixed(3)),
      cellWidths,
      cellHeights,
      cellDepths,
      rowDisplayWidth: Number(rowDisplayWidth.toFixed(3)),
      hasCustomCells: rowHasCustomCells,
    };
  });

  const firstSpec = specs[0];
  const hasVariableTiers =
    Boolean(shelf.rowSpecs && shelf.rowSpecs.length > 0) &&
    (anyCustomCells ||
      specs.some(
        (s) =>
          s.cols !== firstSpec.cols ||
          s.rowWidth !== undefined ||
          Math.abs(s.binHeight - firstSpec.binHeight) > 0.005 ||
          Math.abs(s.binDepth - firstSpec.binDepth) > 0.005
      ));

  return {
    tiers,
    maxDisplayWidth: Number(maxDisplayWidth.toFixed(3)),
    maxDepth: Number(maxDepth.toFixed(3)),
    totalHeight,
    totalCells,
    totalVolumeM3: Number(totalVolumeM3.toFixed(3)),
    hasVariableTiers,
    hasCustomCells: anyCustomCells,
  };
}

export function getShelfTotalCells(shelf: Shelf): number {
  return getShelfRowSpecs(shelf).reduce((sum, spec) => sum + spec.cols, 0);
}

/**
 * Generates a compact, human-readable unique slot code for Excel binding lists,
 * e.g. "S1-L4-01" (Layer numbered bottom-to-top, Column 1-based left-to-right).
 */
export function buildCellSlotCode(shelf: Shelf, row: number, col: number): string {
  const shortShelf =
    shelf.shelfId
      .replace(/^shelf_?/i, '')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 6)
      .toUpperCase() || 'S1';
  const layerFromBottom = Math.max(1, shelf.rows - row);
  return `${shortShelf}-L${layerFromBottom}-${String(col + 1).padStart(2, '0')}`;
}

/**
 * Preset 1: Classic supermarket stepped shelf (top 3, mid 5, bottom 2 tall & deep bulk bins).
 */
export function createSupermarketSteppedRowSpecs(rows: number): ShelfRowSpec[] {
  const safeRows = Math.max(1, Math.min(8, Math.round(rows)));
  if (safeRows === 1) {
    return [{ cols: 3, binHeight: 0.54, binDepth: 0.64 }];
  }
  if (safeRows === 2) {
    return [
      { cols: 4, binHeight: 0.38, binDepth: 0.46 },
      { cols: 2, binHeight: 0.58, binDepth: 0.68 },
    ];
  }
  if (safeRows === 3) {
    return [
      { cols: 3, binHeight: 0.36, binDepth: 0.44 },
      { cols: 5, binHeight: 0.38, binDepth: 0.48 },
      { cols: 2, binHeight: 0.58, binDepth: 0.68 },
    ];
  }
  const specs: ShelfRowSpec[] = [];
  for (let r = 0; r < safeRows; r++) {
    if (r === 0) {
      specs.push({ cols: 3, binHeight: 0.36, binDepth: 0.42 });
    } else if (r === safeRows - 1) {
      specs.push({ cols: 2, binHeight: 0.6, binDepth: 0.7 });
    } else if (r === 1) {
      specs.push({ cols: 5, binHeight: 0.36, binDepth: 0.46 });
    } else {
      specs.push({ cols: 4, binHeight: 0.42, binDepth: 0.54 });
    }
  }
  return specs;
}

/**
 * Preset 2: Pyramid / Tapered Tiered Fixture (narrower, shallower top tiers flaring to wide, deep base).
 */
export function createPyramidRowSpecs(rows: number, baseWidthM = 2.6): ShelfRowSpec[] {
  const safeRows = Math.max(1, Math.min(8, Math.round(rows)));
  const clampedBase = Math.max(1.2, Math.min(6, baseWidthM));
  const specs: ShelfRowSpec[] = [];
  for (let r = 0; r < safeRows; r++) {
    const t = safeRows === 1 ? 1 : r / (safeRows - 1); // 0 = top, 1 = bottom
    const rowWidth = Number((clampedBase * (0.62 + 0.38 * t)).toFixed(2));
    const binHeight = Number((0.34 + 0.24 * t).toFixed(2));
    const binDepth = Number((0.38 + 0.32 * t).toFixed(2));
    const cols = r === 0 ? 3 : r === safeRows - 1 ? 2 : Math.max(3, Math.min(5, Math.round(rowWidth / 0.52)));
    specs.push({ cols, rowWidth, binHeight, binDepth });
  }
  return specs;
}

/**
 * Preset 3: Mixed Irregular Showcase (features per-cell custom width, height & depth within tiers).
 */
export function createMixedIrregularRowSpecs(rows: number, baseWidthM = 2.6): ShelfRowSpec[] {
  const safeRows = Math.max(1, Math.min(8, Math.round(rows)));
  const w = Math.max(1.6, Math.min(5.0, baseWidthM));
  const specs: ShelfRowSpec[] = [];
  for (let r = 0; r < safeRows; r++) {
    if (r === 0) {
      // Top showcase tier: 3 asymmetrical bins with a tall center hero display
      const side = Number(((w - 0.08) * 0.28).toFixed(2));
      const mid = Number(((w - 0.08) * 0.44).toFixed(2));
      specs.push({
        cols: 3,
        binHeight: 0.36,
        binDepth: 0.42,
        cellWidths: [side, mid, side],
        cellHeights: [0.32, 0.46, 0.32],
        cellDepths: [0.4, 0.48, 0.4],
      });
    } else if (r === safeRows - 1) {
      // Bottom bulk tier: 1 oversized wide deep promo bin + 1 compact side bin
      const bigW = Number(((w - 0.04) * 0.65).toFixed(2));
      const smallW = Number(((w - 0.04) * 0.35).toFixed(2));
      specs.push({
        cols: 2,
        binHeight: 0.58,
        binDepth: 0.66,
        cellWidths: [bigW, smallW],
        cellHeights: [0.62, 0.46],
        cellDepths: [0.74, 0.56],
      });
    } else {
      // Middle mixed tier: 4 bins with staggered heights & one protruding mid-left bin
      const c1 = Number(((w - 0.12) * 0.2).toFixed(2));
      const c2 = Number(((w - 0.12) * 0.34).toFixed(2));
      const c3 = Number(((w - 0.12) * 0.24).toFixed(2));
      const c4 = Number(((w - 0.12) * 0.22).toFixed(2));
      specs.push({
        cols: 4,
        binHeight: 0.4,
        binDepth: 0.48,
        cellWidths: [c1, c2, c3, c4],
        cellHeights: [0.34, 0.48, 0.38, 0.32],
        cellDepths: [0.46, 0.58, 0.46, 0.46],
      });
    }
  }
  return specs;
}

export function getShelfRadius(shelf: Shelf): number {
  const shape = normalizeShelfShape(shelf.shape);
  if (shape === 'rect') return 0;
  if (typeof shelf.radius === 'number' && Number.isFinite(shelf.radius) && shelf.radius >= 0.55) {
    return Math.min(3.5, Number(shelf.radius.toFixed(3)));
  }
  const maxCols = Math.max(shelf.cols, ...getShelfRowSpecs(shelf).map((s) => s.cols));
  const minCircumference = Math.max(maxCols, 4) * (shelf.binWidth + 0.08);
  const autoR =
    shape === 'round'
      ? minCircumference / (Math.PI * 2)
      : minCircumference / Math.PI;
  return Math.max(0.85, Math.min(2.6, Number(autoR.toFixed(2))));
}

export function getShelfSweepAngle(shelf: Shelf): number {
  const shape = normalizeShelfShape(shelf.shape);
  if (shape === 'round') return Math.PI * 2;
  if (shape === 'arc') {
    if (
      typeof shelf.sweepAngle === 'number' &&
      Number.isFinite(shelf.sweepAngle) &&
      shelf.sweepAngle > 0.4 &&
      shelf.sweepAngle <= Math.PI * 2
    ) {
      return shelf.sweepAngle;
    }
    return Math.PI;
  }
  return 0;
}

/**
 * Computes exact local + world coordinates for a cell on a rectangular, 360° circular,
 * or curved arc fixture, supporting per-row variable widths/counts AND per-cell custom W×H×D.
 */
export function computeCellLocalTransform(
  shelf: Shelf,
  row: number,
  col: number
): {
  localX: number;
  localY: number;
  localZ: number;
  localRotY: number;
  effectiveBinWidth: number;
  effectiveBinHeight: number;
  effectiveBinDepth: number;
} {
  const shape = normalizeShelfShape(shelf.shape);
  const metrics = getShelfGeometryMetrics(shelf);
  const tier = metrics.tiers[Math.max(0, Math.min(metrics.tiers.length - 1, row))];
  const safeCol = Math.max(0, Math.min(tier.cols - 1, col));

  const effectiveBinHeight = tier.cellHeights[safeCol] ?? tier.binHeight;
  // Every bin rests flush on its tier deck! Shorter bins sit lower; taller bins rise higher.
  const localY = tier.deckY + effectiveBinHeight / 2;

  if (shape === 'rect') {
    const widths = tier.cellWidths;
    const totalRowW = tier.rowDisplayWidth;
    let offset = -totalRowW / 2;
    for (let i = 0; i < safeCol; i++) {
      offset += widths[i] + BIN_GAP_METERS;
    }
    const cellW = widths[safeCol] ?? shelf.binWidth;
    const cellD = tier.cellDepths[safeCol] ?? tier.binDepth;
    const localX = offset + cellW / 2;

    // Align every cell's back face flush against the rear backboard (-maxDepth/2 + 0.04)
    // so deeper tiers OR deeper individual cells naturally protrude forward into the aisle!
    const backPlaneZ = -metrics.maxDepth / 2 + 0.04;
    const localZ = backPlaneZ + cellD / 2;

    return {
      localX,
      localY,
      localZ,
      localRotY: 0,
      effectiveBinWidth: cellW,
      effectiveBinHeight,
      effectiveBinDepth: cellD,
    };
  }

  // Round (360°) or Arc (curved): polar layout around shelf center, clockwise from startAngle
  const outerRadius = getShelfRadius(shelf);
  const sweep = getShelfSweepAngle(shelf);
  const startAngle =
    typeof shelf.startAngle === 'number' && Number.isFinite(shelf.startAngle)
      ? shelf.startAngle
      : shape === 'round'
      ? 0
      : -sweep / 2;

  const cols = Math.max(1, tier.cols);
  const sectorStep = sweep / cols;
  const angle = startAngle + (safeCol + 0.5) * sectorStep;

  const maxRadialD = Math.min(metrics.maxDepth, Math.max(0.32, outerRadius * 0.48));
  const coreRadius = Math.max(0.24, outerRadius - maxRadialD);
  const rawCellD = tier.cellDepths[safeCol] ?? tier.binDepth;
  const binDepth = Math.min(rawCellD, Math.max(0.26, outerRadius * 0.52));
  // Anchor inner back of each bin against the central core so deeper bottom tiers / bins protrude outward!
  const midRadius = coreRadius + binDepth / 2;

  const arcChord = 2 * midRadius * Math.sin(Math.min(Math.PI / 2, sectorStep / 2));
  const effectiveBinWidth = Math.max(
    0.22,
    Math.min(tier.cellWidths[safeCol] ?? shelf.binWidth, arcChord * 0.9)
  );

  const localX = Math.sin(angle) * midRadius;
  const localZ = Math.cos(angle) * midRadius;
  const localRotY = angle;

  return {
    localX,
    localY,
    localZ,
    localRotY,
    effectiveBinWidth,
    effectiveBinHeight,
    effectiveBinDepth: binDepth,
  };
}

export function computeCellWorldCoords(
  shelf: Shelf,
  row: number,
  col: number
): { x: number; y: number; z: number; facingAngle: number; w: number; h: number; d: number } {
  const local = computeCellLocalTransform(shelf, row, col);
  const cos = Math.cos(shelf.rotationY);
  const sin = Math.sin(shelf.rotationY);

  const worldX = shelf.posX + local.localX * cos + local.localZ * sin;
  const worldZ = shelf.posZ - local.localX * sin + local.localZ * cos;
  const facingAngle = shelf.rotationY + local.localRotY;

  return {
    x: Number(worldX.toFixed(3)),
    y: Number((shelf.posY + local.localY).toFixed(3)),
    z: Number(worldZ.toFixed(3)),
    facingAngle: Number(facingAngle.toFixed(4)),
    w: Number(local.effectiveBinWidth.toFixed(3)),
    h: Number(local.effectiveBinHeight.toFixed(3)),
    d: Number(local.effectiveBinDepth.toFixed(3)),
  };
}

/**
 * Rebuilds the full Cell[] array from Shelf[] (honoring per-row & per-cell custom dimensions)
 * while preserving existing SKU bindings for matching (shelfId, row, col) slots.
 */
export function rebuildCellsForShelves(shelves: Shelf[], previousCells: Cell[]): Cell[] {
  const bindingMap = new Map<string, string | null>();
  for (const c of previousCells) {
    bindingMap.set(`${c.shelfId}__${c.row}__${c.col}`, c.skuCode ?? null);
  }

  const nextCells: Cell[] = [];
  for (const shelf of shelves) {
    const specs = getShelfRowSpecs(shelf);
    for (let r = 0; r < specs.length; r++) {
      const cols = specs[r].cols;
      for (let c = 0; c < cols; c++) {
        const coords = computeCellWorldCoords(shelf, r, c);
        const existingSku = bindingMap.get(`${shelf.shelfId}__${r}__${c}`) ?? null;
        const volume = Number((coords.w * coords.h * coords.d).toFixed(4));
        nextCells.push({
          cellId: `${shelf.shelfId}_r${r}_c${c}`,
          slotCode: buildCellSlotCode(shelf, r, c),
          shelfId: shelf.shelfId,
          row: r,
          col: c,
          x: coords.x,
          y: coords.y,
          z: coords.z,
          w: coords.w,
          h: coords.h,
          d: coords.d,
          volume,
          facingAngle: coords.facingAngle,
          skuCode: existingSku,
        });
      }
    }
  }
  return nextCells;
}

/**
 * Returns approximate footprint extents (halfW, halfD) of a shelf in world XZ plane
 * for floorplan bounding box & camera framing.
 */
export function getShelfFootprintHalfExtents(shelf: Shelf): { halfX: number; halfZ: number } {
  const shape = normalizeShelfShape(shelf.shape);
  if (shape === 'round' || shape === 'arc') {
    const r = getShelfRadius(shelf) + 0.15;
    return { halfX: r, halfZ: r };
  }
  const metrics = getShelfGeometryMetrics(shelf);
  const localW = metrics.maxDisplayWidth + 0.16;
  const localD = metrics.maxDepth + 0.12;
  const cos = Math.abs(Math.cos(shelf.rotationY));
  const sin = Math.abs(Math.sin(shelf.rotationY));
  return {
    halfX: (localW * cos + localD * sin) / 2,
    halfZ: (localW * sin + localD * cos) / 2,
  };
}
