import type { Cell, Shelf, ShelfShape, StoreFloorplan } from '../types/store';

export const DEFAULT_FLOORPLAN: StoreFloorplan = {
  widthMeters: 10.8,
  depthMeters: 7.8,
  wallHeight: 3.1,
  entranceSide: 'south',
};

export function normalizeShelfShape(shape?: string): ShelfShape {
  if (shape === 'round' || shape === 'arc') return shape;
  return 'rect';
}

export function getShelfRadius(shelf: Shelf): number {
  const shape = normalizeShelfShape(shelf.shape);
  if (shape === 'rect') return 0;
  if (typeof shelf.radius === 'number' && Number.isFinite(shelf.radius) && shelf.radius >= 0.55) {
    return Math.min(3.5, Number(shelf.radius.toFixed(3)));
  }
  // Auto-derive comfortable circumference radius based on sector count
  const minCircumference = Math.max(shelf.cols, 4) * (shelf.binWidth + 0.08);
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
 * or curved arc fixture. Keeps 3D geometry, 2D floorplan, and Excel grid 100% aligned.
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
  effectiveBinDepth: number;
} {
  const shape = normalizeShelfShape(shelf.shape);
  const kickHeight = 0.24;
  const tierStepExtra = 0.06;
  const tierIndexFromBottom = Math.max(0, shelf.rows - 1 - row);
  const localY =
    kickHeight + tierIndexFromBottom * (shelf.binHeight + tierStepExtra) + shelf.binHeight / 2;

  if (shape === 'rect') {
    const gap = 0.04;
    const totalW = shelf.cols * shelf.binWidth + (shelf.cols - 1) * gap;
    const localX = -totalW / 2 + shelf.binWidth / 2 + col * (shelf.binWidth + gap);
    return {
      localX,
      localY,
      localZ: 0.05,
      localRotY: 0,
      effectiveBinWidth: shelf.binWidth,
      effectiveBinDepth: shelf.binDepth,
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

  const cols = Math.max(1, shelf.cols);
  const sectorStep = sweep / cols;
  // Clockwise angle: col 0 starts at startAngle + half-step
  const angle = startAngle + (col + 0.5) * sectorStep;

  const binDepth = Math.min(shelf.binDepth, Math.max(0.32, outerRadius * 0.42));
  const midRadius = Math.max(0.32, outerRadius - binDepth / 2);

  // Chord width available at midRadius so adjacent bins never overlap
  const arcChord = 2 * midRadius * Math.sin(Math.min(Math.PI / 2, sectorStep / 2));
  const effectiveBinWidth = Math.max(
    0.26,
    Math.min(shelf.binWidth, arcChord * 0.88)
  );

  // Local frame: angle=0 faces +Z (towards viewer/south), clockwise increases X then -Z
  const localX = Math.sin(angle) * midRadius;
  const localZ = Math.cos(angle) * midRadius;
  const localRotY = angle;

  return {
    localX,
    localY,
    localZ,
    localRotY,
    effectiveBinWidth,
    effectiveBinDepth: binDepth,
  };
}

export function computeCellWorldCoords(
  shelf: Shelf,
  row: number,
  col: number
): { x: number; y: number; z: number; facingAngle: number; w: number; d: number } {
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
    d: Number(local.effectiveBinDepth.toFixed(3)),
  };
}

/**
 * Rebuilds the full Cell[] array from Shelf[] while preserving existing SKU bindings
 * for matching (shelfId, row, col) slots whenever the user adjusts shelf layout/dimensions.
 */
export function rebuildCellsForShelves(shelves: Shelf[], previousCells: Cell[]): Cell[] {
  const bindingMap = new Map<string, string | null>();
  for (const c of previousCells) {
    bindingMap.set(`${c.shelfId}__${c.row}__${c.col}`, c.skuCode ?? null);
  }

  const nextCells: Cell[] = [];
  for (const shelf of shelves) {
    const rows = Math.max(1, Math.min(8, Math.round(shelf.rows)));
    const cols = Math.max(1, Math.min(16, Math.round(shelf.cols)));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const coords = computeCellWorldCoords(shelf, r, c);
        const existingSku = bindingMap.get(`${shelf.shelfId}__${r}__${c}`) ?? null;
        nextCells.push({
          cellId: `${shelf.shelfId}_r${r}_c${c}`,
          shelfId: shelf.shelfId,
          row: r,
          col: c,
          x: coords.x,
          y: coords.y,
          z: coords.z,
          w: coords.w,
          h: shelf.binHeight,
          d: coords.d,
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
  const gap = 0.04;
  const localW = shelf.cols * shelf.binWidth + (shelf.cols - 1) * gap + 0.16;
  const localD = shelf.binDepth + 0.12;
  const cos = Math.abs(Math.cos(shelf.rotationY));
  const sin = Math.abs(Math.sin(shelf.rotationY));
  return {
    halfX: (localW * cos + localD * sin) / 2,
    halfZ: (localW * sin + localD * cos) / 2,
  };
}
