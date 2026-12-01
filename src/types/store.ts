export type ShelfType = 'wall' | 'island' | 'endcap';
export type ShelfShape = 'rect' | 'round' | 'arc';
export type EntranceSide = 'south' | 'north' | 'east' | 'west';
export type AppMode = 'analytics' | 'studio';
export type BaseMode = 'all' | 'category';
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

export interface Shelf {
  shelfId: string;
  name: string;
  zone?: string;
  type: ShelfType;
  shape?: ShelfShape; // default 'rect'; supports 'round' (360° circular island) & 'arc' (curved endcap)
  rows: number;
  cols: number;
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
  shelfId: string;
  row: number; // 0 = top tier in 2D / top row in Excel; rendered top-to-bottom
  col: number; // 0-indexed left to right (or clockwise sector index for round/arc)
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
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
}

export interface SkuMetrics {
  code: string;
  name: string;
  category: string;
  cellCount: number;
  areaShare: number; // relative to store total bound cells
  categoryAreaShare: number; // relative to category bound cells
  salesAmount: number;
  salesQty: number;
  salesShare: number; // relative to store total sales
  categorySalesShare: number; // relative to category total sales
  salesPerCell: number | null;
  index: number | null; // active index based on baseMode
  heatLevel: HeatLevel;
  shelfPlacements: ShelfPlacement[];
  isUnbound: boolean;
}

export interface CategoryMetrics {
  category: string;
  skuCount: number;
  cellCount: number;
  areaShare: number;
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
  threshold: number;
  totalSlots: number;
  totalBoundCells: number;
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
