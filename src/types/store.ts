export type ShelfType = 'wall' | 'island' | 'endcap';
export type ShelfShape = 'rect' | 'round' | 'arc';
export type EntranceSide = 'south' | 'north' | 'east' | 'west';
export type AppMode = 'analytics' | 'studio';
export type BaseMode = 'all' | 'category';
export type MetricWeightMode = 'volume' | 'area' | 'count';
export type HeatLevel = 'red' | 'yellow' | 'green' | 'gray';
export type ViewMode = '3d' | '2d';
export type CameraPreset = 'overview' | 'aisle' | 'wall' | 'island';
export type DateRangePreset = 'today' | '7d' | '30d' | 'custom';

export interface GlbShellMeta {
  assetKey: string;
  fileName: string;
  sizeBytes: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  rotationY: number;
  opacity: number;
  visible: boolean;
}

export type FloorBlockKind = 'rect' | 'cutout' | 'pillar' | 'arc';

export interface FloorBlock {
  id: string;
  label: string;
  kind: FloorBlockKind;
  x: number; // center X in meters
  z: number; // center Z in meters
  w: number; // width in meters
  d: number; // depth in meters
}

export interface StoreFloorplan {
  widthMeters: number;
  depthMeters: number;
  wallHeight: number;
  entranceSide: EntranceSide;
  floorBlocks?: FloorBlock[];
  referenceImageDataUrl?: string;
  referenceOpacity?: number;
  glbShell?: GlbShellMeta;
}

/**
 * Optional per-row specification allowing a single shelf fixture to have
 * different bin counts, row width, heights, depths, and individual per-cell L×W×H
 * (e.g., top tier 3 narrow bins, middle tier 5 bins with 1 extra-tall/deep hero bin,
 * bottom tier 2 deep/tall bulk bins).
 */
export interface ShelfRowSpec {
  cols: number; // 1~16 bins in this row
  rowWidth?: number; // optional explicit row total width override in meters (defaults to shelf baseline width)
  binHeight: number; // default height for bins in this row (meters), e.g. 0.24 ~ 1.20
  binDepth: number; // default depth for bins in this row (meters), e.g. 0.24 ~ 1.20
  cellWidths?: number[]; // optional per-cell custom width in meters (length = cols)
  cellHeights?: number[]; // optional per-cell custom height in meters (length = cols)
  cellDepths?: number[]; // optional per-cell custom depth in meters (length = cols)
}

export interface Shelf {
  shelfId: string;
  name: string;
  zone?: string;
  type: ShelfType;
  shape?: ShelfShape; // default 'rect'; supports 'round' (360° circular island) & 'arc' (curved endcap)
  rows: number;
  cols: number; // default column count (used when rowSpecs is absent, or as baseline width multiplier)
  rowSpecs?: ShelfRowSpec[]; // row 0 = top tier, rows-1 = bottom tier
  posX: number;
  posY: number;
  posZ: number;
  rotationY: number;
  radius?: number; // outer display radius in meters for round / arc shapes
  startAngle?: number; // radians, default 0 (12 o'clock / +Z in local frame)
  sweepAngle?: number; // radians, default 2*PI for round, PI for arc
  binWidth: number;
  binHeight: number;
  binDepth: number;
}

export interface Cell {
  cellId: string;
  slotCode?: string; // human-readable unique slot code for Excel binding lists, e.g. A1-L4-01
  shelfId: string;
  row: number; // 0 = top tier in 2D / top row in Excel; rendered top-to-bottom
  col: number; // 0-indexed left to right (or clockwise sector index for round/arc)
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  volume?: number; // w * h * d in cubic meters (m³)
  facingAngle?: number; // world Y rotation radians for outward-facing bins (round/arc)
  skuCode: string | null;
}

export interface Sku {
  code: string;
  name: string;
  category: string;
  unitPrice?: number;
}

export interface SaleRecord {
  date: string; // YYYY-MM-DD
  code: string;
  amount: number;
  qty?: number;
  batchId?: string;
}

export interface StoreConfig {
  threshold: number; // default 0.2 (±20%)
  baseMode: BaseMode;
  weightMode?: MetricWeightMode; // default 'volume' (w*h*d)
  zeroSalesAsRed: boolean;
  categoryTargets?: Record<string, number>; // optional manual share target 0..1
}

export interface StoreMeta {
  id: string;
  storeCode?: string; // 唯一门店编号，如 MD-001
  name: string;
  description?: string;
  ownerId: string;
  isPublicShare: boolean;
  config: StoreConfig;
  shelfCount: number;
  cellCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LayoutSnapshot {
  storeId: string;
  ownerId: string;
  isPublicShare: boolean;
  version: number;
  floorplan?: StoreFloorplan;
  shelves: Shelf[];
  cells: Cell[];
  skus: Sku[];
  updatedAt?: unknown;
}

export interface SaleMonthBucket {
  storeId: string;
  ownerId: string;
  isPublicShare: boolean;
  month: string; // YYYY-MM
  records: SaleRecord[];
  updatedAt?: unknown;
}

export interface ImportBatch {
  batchId: string;
  storeId: string;
  ownerId: string;
  type: 'layout' | 'sales';
  fileName: string;
  rowCount: number;
  failedCount: number;
  status: 'active' | 'rolled_back';
  backupLayoutId?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StoreBundle {
  meta: StoreMeta;
  layout: LayoutSnapshot;
  sales: SaleRecord[];
  isCloudSynced: boolean;
}

export interface StorePackageFile {
  schemaVersion: 'store3d.v2';
  exportedAt: string;
  bundle: StoreBundle;
}

export interface ShelfPlacement {
  shelfId: string;
  shelfName: string;
  cellCount: number;
  volumeM3: number;
}

export interface SkuMetrics {
  code: string;
  name: string;
  category: string;
  cellCount: number;
  volumeM3: number;
  faceAreaM2: number;
  areaShare: number; // active space share (volume / faceArea / count according to weightMode)
  categoryAreaShare: number; // active space share within category
  volumeShare: number; // pure volume share across store
  countShare: number; // pure cell count share across store
  salesAmount: number;
  salesQty: number;
  salesShare: number; // relative to store total sales
  categorySalesShare: number; // relative to category total sales
  salesPerCell: number | null;
  salesPerM3: number | null;
  index: number | null; // active index based on baseMode & weightMode
  heatLevel: HeatLevel;
  shelfPlacements: ShelfPlacement[];
  isUnbound: boolean;
}

export interface CategoryMetrics {
  category: string;
  skuCount: number;
  cellCount: number;
  volumeM3: number;
  areaShare: number; // active space share according to weightMode
  targetShare: number | null;
  salesAmount: number;
  salesQty: number;
  salesShare: number;
  index: number | null;
  heatLevel: HeatLevel;
}

export interface EfficiencyReport {
  dateFrom: string;
  dateTo: string;
  baseMode: BaseMode;
  weightMode: MetricWeightMode;
  threshold: number;
  totalSlots: number;
  totalBoundCells: number;
  totalVolumeM3: number;
  totalBoundVolumeM3: number;
  totalSalesAmount: number;
  totalSalesQty: number;
  hasSalesData: boolean;
  skuMap: Record<string, SkuMetrics>;
  skuList: SkuMetrics[]; // bound SKUs sorted ascending by index (red first)
  unboundSkus: SkuMetrics[]; // cellCount === 0 && salesAmount > 0
  categories: CategoryMetrics[];
  counts: {
    red: number;
    yellow: number;
    green: number;
    gray: number;
  };
}
