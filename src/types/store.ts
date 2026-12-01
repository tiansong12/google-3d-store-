export type ShelfType = 'wall' | 'island' | 'endcap';
export type BaseMode = 'all' | 'category';
export type HeatLevel = 'red' | 'yellow' | 'green' | 'gray';
export type ViewMode = '3d' | '2d';
export type CameraPreset = 'overview' | 'aisle' | 'wall' | 'island';
export type DateRangePreset = 'today' | '7d' | '30d' | 'custom';

export interface Shelf {
  shelfId: string;
  name: string;
  zone?: string;
  type: ShelfType;
  rows: number;
  cols: number;
  posX: number;
  posY: number;
  posZ: number;
  rotationY: number;
  binWidth: number;
  binHeight: number;
  binDepth: number;
}

export interface Cell {
  cellId: string;
  shelfId: string;
  row: number; // 0 = top tier in 2D / top row in Excel; rendered top-to-bottom
  col: number; // 0-indexed left to right
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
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
