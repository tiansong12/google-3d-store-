import type {
  Cell,
  SaleRecord,
  Shelf,
  Sku,
  StoreBundle,
  StoreFloorplan,
} from '../types/store';
import {
  buildCellSlotCode,
  computeCellWorldCoords,
  getShelfRowSpecs,
} from './geometry';

export { computeCellWorldCoords };

export const DEFAULT_STORE_ID = 'flagship-shopinshop-01';
export const ATRIUM_ROUND_STORE_ID = 'atrium-round-02';
export const STREET_LSHAPE_STORE_ID = 'street-lshape-03';
export const METRO_MICRO_STORE_ID = 'metro-micro-04';
export const IRREGULAR_SHOWCASE_STORE_ID = 'irregular-showcase-05';

export const PRESET_STORE_IDS = new Set([
  IRREGULAR_SHOWCASE_STORE_ID,
  DEFAULT_STORE_ID,
  ATRIUM_ROUND_STORE_ID,
  STREET_LSHAPE_STORE_ID,
  METRO_MICRO_STORE_ID,
]);

export const DEMO_SKUS: Sku[] = [
  // 麻辣 (高品效, 内含1个滞销红灯品方便品类内下钻)
  { code: 'ML101', name: '魔芋爽香辣', category: '麻辣', unitPrice: 28 },
  { code: 'ML102', name: '大面筋辣条', category: '麻辣', unitPrice: 24 },
  { code: 'ML103', name: '风吃海带', category: '麻辣', unitPrice: 26 },
  { code: 'ML104', name: '手撕素肉', category: '麻辣', unitPrice: 32 },
  { code: 'ML105', name: '卤香鸭脖', category: '麻辣', unitPrice: 48 },
  { code: 'ML106', name: '麻辣藕片', category: '麻辣', unitPrice: 22 },

  // 膨化 (占地大销量低, 偏红灯)
  { code: 'PH201', name: '原味薯片', category: '膨化', unitPrice: 18 },
  { code: 'PH202', name: '青柠薯条', category: '膨化', unitPrice: 19 },
  { code: 'PH203', name: '鲜虾条', category: '膨化', unitPrice: 16 },
  { code: 'PH204', name: '芝士玉米脆', category: '膨化', unitPrice: 20 },
  { code: 'PH205', name: '海苔米饼', category: '膨化', unitPrice: 22 },

  // 蛋糕 (面积大品效分化明显)
  { code: 'DG301', name: '手撕面包', category: '蛋糕', unitPrice: 26 },
  { code: 'DG302', name: '乳酸菌吐司', category: '蛋糕', unitPrice: 29 },
  { code: 'DG303', name: '岩烧乳酪', category: '蛋糕', unitPrice: 34 },
  { code: 'DG304', name: '红豆铜锣烧', category: '蛋糕', unitPrice: 25 },
  { code: 'DG305', name: '肉松小贝', category: '蛋糕', unitPrice: 38 },
  { code: 'DG306', name: '华夫饼', category: '蛋糕', unitPrice: 24 },
  { code: 'DG307', name: '蔓越莓曲奇', category: '蛋糕', unitPrice: 32 },

  // 裸货 (面积紧凑但贡献高, 强绿灯建议加缸)
  { code: 'LH401', name: '奶香夏威夷果', category: '裸货', unitPrice: 68 },
  { code: 'LH402', name: '盐焗开心果', category: '裸货', unitPrice: 72 },
  { code: 'LH403', name: '炭烤腰果仁', category: '裸货', unitPrice: 62 },
  { code: 'LH404', name: '冻干草莓脆', category: '裸货', unitPrice: 54 },

  // 未绑定陈列位示例 (0 缸但有销售)
  { code: 'XB901', name: '季节限定礼盒', category: '裸货', unitPrice: 88 },
];

const DAILY_BASE_SALES: Record<string, number> = {
  ML101: 1450,
  ML102: 960,
  ML103: 720,
  ML104: 580,
  ML105: 940,
  ML106: 290,

  PH201: 420,
  PH202: 330,
  PH203: 480,
  PH204: 540,
  PH205: 380,

  DG301: 790,
  DG302: 880,
  DG303: 740,
  DG304: 380,
  DG305: 830,
  DG306: 290,
  DG307: 310,

  LH401: 890,
  LH402: 940,
  LH403: 680,
  LH404: 490,

  XB901: 240,
};

function formatDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getReferenceToday(): string {
  return formatDateISO(new Date());
}

export function offsetDateISO(baseIso: string, deltaDays: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  return formatDateISO(dt);
}

export function buildDemoSales(days = 30, scale = 1, seedOffset = 0): SaleRecord[] {
  const today = getReferenceToday();
  const records: SaleRecord[] = [];
  const priceMap = new Map(DEMO_SKUS.map((s) => [s.code, s.unitPrice ?? 25]));

  for (let offset = days - 1; offset >= 0; offset--) {
    const dateStr = offsetDateISO(today, -offset);
    const dayObj = new Date(`${dateStr}T12:00:00`);
    const dayOfWeek = dayObj.getDay();
    const weekendFactor = dayOfWeek === 0 || dayOfWeek === 6 ? 1.18 : 0.96;

    Object.entries(DAILY_BASE_SALES).forEach(([code, baseAmount], idx) => {
      const wave = Math.sin((offset + 1) * 1.7 + (idx + seedOffset) * 2.3) * 0.12;
      const amount = Math.max(0, Math.round(baseAmount * scale * weekendFactor * (1 + wave)));
      const unitPrice = priceMap.get(code) ?? 25;
      const qty = Math.max(1, Math.round(amount / unitPrice));
      records.push({
        date: dateStr,
        code,
        amount,
        qty,
        batchId: 'demo-seed',
      });
    });
  }
  return records;
}

const CATEGORY_SKU_POOLS: Record<string, string[]> = {
  麻辣: ['ML101', 'ML102', 'ML103', 'ML104', 'ML105', 'ML106'],
  蛋糕: ['DG301', 'DG302', 'DG303', 'DG304', 'DG305', 'DG306', 'DG307'],
  膨化: ['PH201', 'PH202', 'PH203', 'PH204', 'PH205'],
  裸货: ['LH401', 'LH402', 'LH403', 'LH404'],
};

const CATEGORY_CYCLE = ['麻辣', '蛋糕', '膨化', '裸货'] as const;

const SKU_EFFICIENCY_PROFILE: Record<string, number> = {
  ML101: 1.75,
  ML102: 1.15,
  ML103: 1.05,
  ML104: 0.92,
  ML105: 1.52,
  ML106: 0.45,
  PH201: 0.56,
  PH202: 0.52,
  PH203: 0.86,
  PH204: 1.02,
  PH205: 0.58,
  DG301: 0.95,
  DG302: 1.12,
  DG303: 1.08,
  DG304: 0.58,
  DG305: 1.48,
  DG306: 0.48,
  DG307: 0.54,
  LH401: 1.92,
  LH402: 1.85,
  LH403: 1.24,
  LH404: 0.96,
};

function pickShelfSkuPool(shelf: Shelf, shelfIndex: number): string[] {
  const hint = `${shelf.name} ${shelf.zone ?? ''}`;
  if (shelf.shape === 'round') {
    return ['ML101', 'LH401', 'DG305', 'PH201', 'ML105', 'LH402', 'DG302', 'PH205'];
  }
  if (/麻辣|辣条|肉干|卤/.test(hint)) return CATEGORY_SKU_POOLS['麻辣'];
  if (/蛋糕|烘焙|面包|吐司|曲奇/.test(hint)) return CATEGORY_SKU_POOLS['蛋糕'];
  if (/膨化|薯片|脆/.test(hint)) return CATEGORY_SKU_POOLS['膨化'];
  if (/裸货|坚果|端头|礼盒|促销|快闪/.test(hint) || shelf.type === 'endcap' || shelf.shape === 'arc') {
    return CATEGORY_SKU_POOLS['裸货'];
  }
  const cat = CATEGORY_CYCLE[shelfIndex % CATEGORY_CYCLE.length];
  return CATEGORY_SKU_POOLS[cat];
}

/**
 * Populates any store layout (preserving its exact floorplan, floorBlocks, GLB, and shelves)
 * with realistic snack SKU bin bindings and 30 days of sales records so users immediately
 * see red/amber/green 3D efficiency contrast.
 */
export function populateMockMerchandisingAndSales(
  bundle: StoreBundle,
  salesScale = 1,
  seedOffset = 0
): StoreBundle {
  const shelves = bundle.layout.shelves;
  if (shelves.length === 0) return bundle;

  const skuMap = new Map<string, Sku>();
  for (const s of DEMO_SKUS) skuMap.set(s.code, { ...s });
  for (const s of bundle.layout.skus) skuMap.set(s.code, { ...s });
  const mergedSkus = Array.from(skuMap.values());

  const volumeBySku = new Map<string, number>();
  const nextCells: Cell[] = [];

  shelves.forEach((shelf, sIdx) => {
    const pool = pickShelfSkuPool(shelf, sIdx);
    const specs = getShelfRowSpecs(shelf);

    specs.forEach((spec, r) => {
      const rowCols = spec.cols;
      const groupSpan = shelf.shape === 'round' ? 1 : rowCols >= 6 ? 2 : 1;

      for (let c = 0; c < rowCols; c++) {
        const blockIdx = Math.floor(c / groupSpan);
        const skuCode =
          pool[(r * Math.max(1, Math.ceil(rowCols / groupSpan)) + blockIdx) % pool.length];
        const coords = computeCellWorldCoords(shelf, r, c);
        const volume = Number((coords.w * coords.h * coords.d).toFixed(4));
        volumeBySku.set(skuCode, (volumeBySku.get(skuCode) ?? 0) + volume);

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
          skuCode,
        });
      }
    });
  });

  const today = getReferenceToday();
  // Baseline daily revenue per cubic meter of display space (~¥1,100/m³/day)
  const basePerM3PerDay = 1100 * salesScale;
  const priceMap = new Map(mergedSkus.map((s) => [s.code, s.unitPrice ?? 26]));
  const sales: SaleRecord[] = [];
  const activeCodes = Array.from(volumeBySku.keys());

  for (let offset = 29; offset >= 0; offset--) {
    const dateStr = offsetDateISO(today, -offset);
    const dayObj = new Date(`${dateStr}T12:00:00`);
    const dow = dayObj.getDay();
    const weekendFactor = dow === 0 || dow === 6 ? 1.18 : 0.96;

    activeCodes.forEach((code, idx) => {
      const volM3 = Math.max(0.05, volumeBySku.get(code) ?? 0.14);
      const profile = SKU_EFFICIENCY_PROFILE[code] ?? 1.0;
      const wave = Math.sin((offset + 1) * 1.65 + (idx + seedOffset) * 2.1) * 0.13;
      const amount = Math.max(
        20,
        Math.round(volM3 * basePerM3PerDay * profile * weekendFactor * (1 + wave))
      );
      const unitPrice = priceMap.get(code) ?? 26;
      const qty = Math.max(1, Math.round(amount / unitPrice));
      sales.push({
        date: dateStr,
        code,
        amount,
        qty,
        batchId: 'mock-auto-seed',
      });
    });

    const unplacedWave = Math.sin((offset + 2 + seedOffset) * 1.4) * 0.15;
    const unplacedAmt = Math.round(210 * salesScale * weekendFactor * (1 + unplacedWave));
    sales.push({
      date: dateStr,
      code: 'XB901',
      amount: unplacedAmt,
      qty: Math.max(1, Math.round(unplacedAmt / 88)),
      batchId: 'mock-auto-seed',
    });
  }

  return {
    ...bundle,
    meta: {
      ...bundle.meta,
      shelfCount: shelves.length,
      cellCount: nextCells.length,
      updatedAt: new Date().toISOString(),
    },
    layout: {
      ...bundle.layout,
      version: (bundle.layout.version ?? 1) + 1,
      cells: nextCells,
      skus: mergedSkus,
    },
    sales,
  };
}

/**
 * Preset #1 (Large Flagship · 15.0m × 10.5m):
 * Symmetrical flagship layout with 3 grand back-wall racks, dual wide-aisle island gondolas,
 * twin entrance endcaps, and 2 architectural entrance pillars.
 */
export const DEMO_SHELVES: Shelf[] = [
  {
    shelfId: 'md01-wall-left',
    name: 'A1 · 北墙左翼麻辣架',
    zone: '北墙主陈列带',
    type: 'wall',
    shape: 'rect',
    rows: 4,
    cols: 6,
    // 超市阶梯规格：顶3格、上中5格、下中4格、底层2大高深缸
    rowSpecs: [
      { cols: 3, binHeight: 0.36, binDepth: 0.44 },
      { cols: 5, binHeight: 0.36, binDepth: 0.48 },
      { cols: 4, binHeight: 0.42, binDepth: 0.54 },
      { cols: 2, binHeight: 0.58, binDepth: 0.72 },
    ],
    posX: -4.6,
    posY: 0,
    posZ: -4.55,
    rotationY: 0,
    binWidth: 0.62,
    binHeight: 0.44,
    binDepth: 0.54,
  },
  {
    shelfId: 'md01-wall-center',
    name: 'A2 · 北墙中段烘焙架',
    zone: '北墙主陈列带',
    type: 'wall',
    shape: 'rect',
    rows: 4,
    cols: 6,
    rowSpecs: [
      { cols: 3, binHeight: 0.38, binDepth: 0.44 },
      { cols: 5, binHeight: 0.36, binDepth: 0.48 },
      { cols: 4, binHeight: 0.42, binDepth: 0.54 },
      { cols: 2, binHeight: 0.58, binDepth: 0.72 },
    ],
    posX: 0,
    posY: 0,
    posZ: -4.55,
    rotationY: 0,
    binWidth: 0.62,
    binHeight: 0.44,
    binDepth: 0.54,
  },
  {
    shelfId: 'md01-wall-right',
    name: 'A3 · 北墙右翼坚果裸货架',
    zone: '北墙主陈列带',
    type: 'wall',
    shape: 'rect',
    rows: 4,
    cols: 6,
    posX: 4.6,
    posY: 0,
    posZ: -4.55,
    rotationY: 0,
    binWidth: 0.62,
    binHeight: 0.44,
    binDepth: 0.54,
  },
  {
    shelfId: 'md01-island-left-f',
    name: 'B1 · 左岛膨化前柜',
    zone: '左翼中岛区',
    type: 'island',
    shape: 'rect',
    rows: 3,
    cols: 5,
    rowSpecs: [
      { cols: 3, binHeight: 0.34, binDepth: 0.42 },
      { cols: 5, binHeight: 0.38, binDepth: 0.48 },
      { cols: 2, binHeight: 0.54, binDepth: 0.66 },
    ],
    posX: -3.2,
    posY: 0,
    posZ: 0.65,
    rotationY: 0,
    binWidth: 0.6,
    binHeight: 0.44,
    binDepth: 0.48,
  },
  {
    shelfId: 'md01-island-left-b',
    name: 'B2 · 左岛麻辣背柜',
    zone: '左翼中岛区',
    type: 'island',
    shape: 'rect',
    rows: 3,
    cols: 5,
    posX: -3.2,
    posY: 0,
    posZ: -0.05,
    rotationY: Math.PI,
    binWidth: 0.6,
    binHeight: 0.44,
    binDepth: 0.48,
  },
  {
    shelfId: 'md01-island-right-f',
    name: 'C1 · 右岛烘焙前柜',
    zone: '右翼中岛区',
    type: 'island',
    shape: 'rect',
    rows: 3,
    cols: 5,
    posX: 3.2,
    posY: 0,
    posZ: 0.65,
    rotationY: 0,
    binWidth: 0.6,
    binHeight: 0.44,
    binDepth: 0.48,
  },
  {
    shelfId: 'md01-island-right-b',
    name: 'C2 · 右岛膨化背柜',
    zone: '右翼中岛区',
    type: 'island',
    shape: 'rect',
    rows: 3,
    cols: 5,
    posX: 3.2,
    posY: 0,
    posZ: -0.05,
    rotationY: Math.PI,
    binWidth: 0.6,
    binHeight: 0.44,
    binDepth: 0.48,
  },
  {
    shelfId: 'md01-endcap-center',
    name: 'D1 · 入口黄金裸货端头',
    zone: '入口黄金焦点区',
    type: 'endcap',
    shape: 'arc',
    rows: 3,
    cols: 5,
    posX: 0,
    posY: 0,
    posZ: 2.85,
    rotationY: 0,
    radius: 1.3,
    startAngle: -Math.PI / 2,
    sweepAngle: Math.PI,
    binWidth: 0.56,
    binHeight: 0.42,
    binDepth: 0.46,
  },
];

export function createDemoStoreBundle(
  storeId = DEFAULT_STORE_ID,
  ownerId = 'demo-system'
): StoreBundle {
  const floorplan: StoreFloorplan = {
    widthMeters: 15.0,
    depthMeters: 10.5,
    wallHeight: 3.4,
    entranceSide: 'south',
    floorBlocks: [
      { id: 'fb-p1', label: '西侧立柱', kind: 'pillar', x: -6.4, z: 3.9, w: 0.7, d: 0.7 },
      { id: 'fb-p2', label: '东侧立柱', kind: 'pillar', x: 6.4, z: 3.9, w: 0.7, d: 0.7 },
    ],
  };

  const base: StoreBundle = {
    meta: {
      id: storeId,
      storeCode: 'MD-001',
      name: '零食工坊 · 旗舰中心大店',
      description: '大型标准旗舰店（15.0m × 10.5m · 双对称中岛 + 三段背墙 + 入口弧形端头）',
      ownerId,
      isPublicShare: true,
      config: {
        threshold: 0.2,
        baseMode: 'all',
        weightMode: 'volume',
        zeroSalesAsRed: true,
        categoryTargets: {},
      },
      shelfCount: DEMO_SHELVES.length,
      cellCount: 0,
    },
    layout: {
      storeId,
      ownerId,
      isPublicShare: true,
      version: 1,
      floorplan,
      shelves: DEMO_SHELVES.map((s) => ({ ...s })),
      cells: [],
      skus: DEMO_SKUS.map((s) => ({ ...s })),
    },
    sales: [],
    isCloudSynced: false,
  };

  return populateMockMerchandisingAndSales(base, 1.15, 0);
}

/**
 * Preset #2 (Medium-Large Mall Atrium · 13.0m × 10.0m, T-shaped protruding entrance foyer):
 * 360° central round snack island flanked by twin symmetrical 180° curved wing showcases
 * and dual balanced north wall racks.
 */
export function createAtriumRoundStoreBundle(
  storeId = ATRIUM_ROUND_STORE_ID,
  ownerId = 'demo-system'
): StoreBundle {
  const floorplan: StoreFloorplan = {
    widthMeters: 13.0,
    depthMeters: 10.0,
    wallHeight: 3.3,
    entranceSide: 'south',
    floorBlocks: [
      {
        id: 'fb-atrium-foyer',
        label: '中庭弧形迎宾前厅',
        kind: 'arc',
        x: 0,
        z: 5.0,
        w: 5.6,
        d: 2.2,
      },
    ],
  };

  const shelves: Shelf[] = [
    {
      shelfId: 'md02-round-center',
      name: 'C0 · 中庭 360° 圆形零食岛',
      zone: '中庭核心圆岛',
      type: 'island',
      shape: 'round',
      rows: 3,
      cols: 8,
      posX: 0,
      posY: 0,
      posZ: 0.65,
      rotationY: 0,
      radius: 1.65,
      startAngle: 0,
      sweepAngle: Math.PI * 2,
      binWidth: 0.62,
      binHeight: 0.42,
      binDepth: 0.48,
    },
    {
      shelfId: 'md02-wall-left',
      name: 'W1 · 北墙左翼麻辣架',
      zone: '北侧背墙带',
      type: 'wall',
      shape: 'rect',
      rows: 4,
      cols: 6,
      posX: -3.0,
      posY: 0,
      posZ: -4.25,
      rotationY: 0,
      binWidth: 0.62,
      binHeight: 0.44,
      binDepth: 0.54,
    },
    {
      shelfId: 'md02-wall-right',
      name: 'W2 · 北墙右翼烘焙架',
      zone: '北侧背墙带',
      type: 'wall',
      shape: 'rect',
      rows: 4,
      cols: 6,
      posX: 3.0,
      posY: 0,
      posZ: -4.25,
      rotationY: 0,
      binWidth: 0.62,
      binHeight: 0.44,
      binDepth: 0.54,
    },
    {
      shelfId: 'md02-arc-west',
      name: 'E1 · 西翼弧形膨化展台',
      zone: '对称弧形侧翼',
      type: 'endcap',
      shape: 'arc',
      rows: 3,
      cols: 4,
      posX: -4.35,
      posY: 0,
      posZ: 0.85,
      rotationY: Math.PI / 2,
      radius: 1.25,
      startAngle: -Math.PI / 2,
      sweepAngle: Math.PI,
      binWidth: 0.56,
      binHeight: 0.42,
      binDepth: 0.46,
    },
    {
      shelfId: 'md02-arc-east',
      name: 'E2 · 东翼弧形精品裸货台',
      zone: '对称弧形侧翼',
      type: 'endcap',
      shape: 'arc',
      rows: 3,
      cols: 4,
      posX: 4.35,
      posY: 0,
      posZ: 0.85,
      rotationY: -Math.PI / 2,
      radius: 1.25,
      startAngle: -Math.PI / 2,
      sweepAngle: Math.PI,
      binWidth: 0.56,
      binHeight: 0.42,
      binDepth: 0.46,
    },
  ];

  const base: StoreBundle = {
    meta: {
      id: storeId,
      storeCode: 'MD-002',
      name: '万象城 · 中庭圆岛体验店',
      description: '中大型凸字中庭店（13.0m × 10.0m · 中心 360° 圆岛 + 左右对称弧形侧翼 + 迎宾弧形前厅）',
      ownerId,
      isPublicShare: true,
      config: {
        threshold: 0.2,
        baseMode: 'all',
        weightMode: 'volume',
        zeroSalesAsRed: true,
        categoryTargets: {},
      },
      shelfCount: shelves.length,
      cellCount: 0,
    },
    layout: {
      storeId,
      ownerId,
      isPublicShare: true,
      version: 1,
      floorplan,
      shelves,
      cells: [],
      skus: DEMO_SKUS.map((s) => ({ ...s })),
    },
    sales: [],
    isCloudSynced: false,
  };

  return populateMockMerchandisingAndSales(base, 1.05, 4);
}

/**
 * Preset #3 (Medium Irregular L-Shape · 9.6m × 7.6m with SE Corner Cutout):
 * Demonstrates irregular non-rectangular store geometry with an elevator/stairwell cutout corner,
 * clean L-shape perimeter wall racks, and a compact 6-sector circular focal island.
 */
export function createStreetLShapeStoreBundle(
  storeId = STREET_LSHAPE_STORE_ID,
  ownerId = 'demo-system'
): StoreBundle {
  const floorplan: StoreFloorplan = {
    widthMeters: 9.6,
    depthMeters: 7.6,
    wallHeight: 3.0,
    entranceSide: 'south',
    floorBlocks: [
      {
        id: 'fb-lshape-cutout',
        label: '东南缺角(电梯/楼梯间)',
        kind: 'cutout',
        x: 3.1,
        z: 2.35,
        w: 3.4,
        d: 2.9,
      },
    ],
  };

  const shelves: Shelf[] = [
    {
      shelfId: 'md03-north',
      name: 'N1 · 北墙麻辣主架',
      zone: 'L型北墙主带',
      type: 'wall',
      shape: 'rect',
      rows: 4,
      cols: 7,
      posX: 0.4,
      posY: 0,
      posZ: -3.15,
      rotationY: 0,
      binWidth: 0.6,
      binHeight: 0.44,
      binDepth: 0.52,
    },
    {
      shelfId: 'md03-west',
      name: 'W1 · 西墙烘焙竖排架',
      zone: 'L型西墙侧翼',
      type: 'wall',
      shape: 'rect',
      rows: 4,
      cols: 5,
      posX: -4.15,
      posY: 0,
      posZ: 0.25,
      rotationY: Math.PI / 2,
      binWidth: 0.6,
      binHeight: 0.44,
      binDepth: 0.52,
    },
    {
      shelfId: 'md03-east-top',
      name: 'E1 · 东北侧膨化竖架',
      zone: '东北侧墙区',
      type: 'wall',
      shape: 'rect',
      rows: 3,
      cols: 4,
      posX: 4.15,
      posY: 0,
      posZ: -1.15,
      rotationY: -Math.PI / 2,
      binWidth: 0.58,
      binHeight: 0.44,
      binDepth: 0.5,
    },
    {
      shelfId: 'md03-island-round',
      name: 'M1 · 入口迷你圆形裸货岛',
      zone: 'L型开放焦台',
      type: 'island',
      shape: 'round',
      rows: 3,
      cols: 6,
      posX: -0.75,
      posY: 0,
      posZ: 0.85,
      rotationY: 0,
      radius: 1.18,
      startAngle: 0,
      sweepAngle: Math.PI * 2,
      binWidth: 0.56,
      binHeight: 0.42,
      binDepth: 0.44,
    },
  ];

  const base: StoreBundle = {
    meta: {
      id: storeId,
      storeCode: 'MD-003',
      name: '社区街铺 · L型不规则转角店',
      description: '中型不规则 L 型店（9.6m × 7.6m · 含东南电梯缺角禁摆区 + 双侧竖排墙架 + 迷你圆岛）',
      ownerId,
      isPublicShare: true,
      config: {
        threshold: 0.2,
        baseMode: 'all',
        weightMode: 'volume',
        zeroSalesAsRed: true,
        categoryTargets: {},
      },
      shelfCount: shelves.length,
      cellCount: 0,
    },
    layout: {
      storeId,
      ownerId,
      isPublicShare: true,
      version: 1,
      floorplan,
      shelves,
      cells: [],
      skus: DEMO_SKUS.map((s) => ({ ...s })),
    },
    sales: [],
    isCloudSynced: false,
  };

  return populateMockMerchandisingAndSales(base, 0.88, 9);
}

/**
 * Preset #4 (Compact Micro Kiosk · 6.4m × 5.2m):
 * Small high-density commuter shop demonstrating compact space adaptation.
 */
export function createMetroMicroStoreBundle(
  storeId = METRO_MICRO_STORE_ID,
  ownerId = 'demo-system'
): StoreBundle {
  const floorplan: StoreFloorplan = {
    widthMeters: 6.4,
    depthMeters: 5.2,
    wallHeight: 2.8,
    entranceSide: 'south',
    floorBlocks: [
      {
        id: 'fb-metro-ext',
        label: '右侧外摆促销区',
        kind: 'rect',
        x: 3.85,
        z: 0.4,
        w: 1.3,
        d: 2.8,
      },
    ],
  };

  const shelves: Shelf[] = [
    {
      shelfId: 'md04-north',
      name: 'N1 · 北墙精选爆品架',
      zone: '主墙核心区',
      type: 'wall',
      shape: 'rect',
      rows: 4,
      cols: 5,
      posX: 0.2,
      posY: 0,
      posZ: -1.95,
      rotationY: 0,
      binWidth: 0.58,
      binHeight: 0.42,
      binDepth: 0.48,
    },
    {
      shelfId: 'md04-west',
      name: 'W1 · 西墙烘焙竖架',
      zone: '左侧竖排带',
      type: 'wall',
      shape: 'rect',
      rows: 4,
      cols: 3,
      posX: -2.55,
      posY: 0,
      posZ: 0.35,
      rotationY: Math.PI / 2,
      binWidth: 0.58,
      binHeight: 0.42,
      binDepth: 0.48,
    },
    {
      shelfId: 'md04-counter-arc',
      name: 'E1 · 入口弧形快闪裸货台',
      zone: '入口冲动消费区',
      type: 'endcap',
      shape: 'arc',
      rows: 2,
      cols: 4,
      posX: 0.85,
      posY: 0,
      posZ: 0.75,
      rotationY: 0,
      radius: 1.0,
      startAngle: -Math.PI / 2,
      sweepAngle: Math.PI,
      binWidth: 0.52,
      binHeight: 0.4,
      binDepth: 0.42,
    },
  ];

  const base: StoreBundle = {
    meta: {
      id: storeId,
      storeCode: 'MD-004',
      name: '地铁口 · 迷你快闪精选亭',
      description: '小型高密度快闪铺（6.4m × 5.2m · 含右侧外摆方块 + L型墙架 + 入口弧形台）',
      ownerId,
      isPublicShare: true,
      config: {
        threshold: 0.2,
        baseMode: 'all',
        weightMode: 'volume',
        zeroSalesAsRed: true,
        categoryTargets: {},
      },
      shelfCount: shelves.length,
      cellCount: 0,
    },
    layout: {
      storeId,
      ownerId,
      isPublicShare: true,
      version: 1,
      floorplan,
      shelves,
      cells: [],
      skus: DEMO_SKUS.map((s) => ({ ...s })),
    },
    sales: [],
    isCloudSynced: false,
  };

  return populateMockMerchandisingAndSales(base, 0.72, 13);
}

/**
 * Preset #5 (Irregular Fixtures Showcase · 13.6m × 9.8m):
 * Showcases 6 distinct irregular retail fixtures in one store:
 *  1) A1: 4-tier supermarket stepped wall rack (3 / 5 / 4 asymmetric / 2 tall-deep bulk)
 *  2) A2: Single-cell mixed L×W×H wall rack (different height & protruding depth per cell in same tier!)
 *  3) B1: Pyramid tapered island (row widths taper from 250cm base to 156cm top)
 *  4) B2: Bulk dump-bin + 4 topper bins endcap
 *  5) R1: Stepped 360° circular tower island (8 shallow top / 6 mid / 4 deep bottom)
 *  6) C1: Stepped curved arc entrance counter (5 top / 3 deep base)
 */
export function createIrregularShowcaseStoreBundle(
  storeId = IRREGULAR_SHOWCASE_STORE_ID,
  ownerId = 'demo-system'
): StoreBundle {
  const floorplan: StoreFloorplan = {
    widthMeters: 13.6,
    depthMeters: 9.8,
    wallHeight: 3.4,
    entranceSide: 'south',
    floorBlocks: [
      { id: 'fb-ir-p1', label: '西南立柱', kind: 'pillar', x: -6.1, z: 3.7, w: 0.65, d: 0.65 },
      { id: 'fb-ir-p2', label: '东南立柱', kind: 'pillar', x: 6.1, z: 3.7, w: 0.65, d: 0.65 },
    ],
  };

  const shelves: Shelf[] = [
    {
      shelfId: 'md05-stepped-wall',
      name: 'A1 · 阶梯变格主墙架',
      zone: '北西阶梯主墙',
      type: 'wall',
      shape: 'rect',
      rows: 4,
      cols: 5,
      rowSpecs: [
        { cols: 3, rowWidth: 2.36, binHeight: 0.34, binDepth: 0.4 },
        { cols: 5, binHeight: 0.36, binDepth: 0.46 },
        {
          cols: 4,
          binHeight: 0.44,
          binDepth: 0.54,
          cellWidths: [0.56, 1.02, 0.62, 0.62],
          cellHeights: [0.42, 0.5, 0.44, 0.42],
          cellDepths: [0.52, 0.6, 0.54, 0.52],
        },
        { cols: 2, binHeight: 0.62, binDepth: 0.74 },
      ],
      posX: -3.2,
      posY: 0,
      posZ: -4.15,
      rotationY: 0,
      binWidth: 0.58,
      binHeight: 0.44,
      binDepth: 0.54,
    },
    {
      shelfId: 'md05-mixed-cells',
      name: 'A2 · 单格错落异形墙架',
      zone: '北东单格定制墙',
      type: 'wall',
      shape: 'rect',
      rows: 3,
      cols: 4,
      rowSpecs: [
        {
          cols: 3,
          binHeight: 0.38,
          binDepth: 0.42,
          cellWidths: [0.76, 1.18, 0.76],
          cellHeights: [0.3, 0.5, 0.3],
          cellDepths: [0.38, 0.5, 0.38],
        },
        {
          cols: 4,
          binHeight: 0.42,
          binDepth: 0.48,
          cellWidths: [0.52, 0.94, 0.58, 0.62],
          cellHeights: [0.32, 0.52, 0.4, 0.3],
          cellDepths: [0.44, 0.64, 0.48, 0.44],
        },
        {
          cols: 2,
          binHeight: 0.58,
          binDepth: 0.66,
          cellWidths: [1.74, 0.96],
          cellHeights: [0.64, 0.44],
          cellDepths: [0.76, 0.54],
        },
      ],
      posX: 3.1,
      posY: 0,
      posZ: -4.15,
      rotationY: 0,
      binWidth: 0.66,
      binHeight: 0.46,
      binDepth: 0.54,
    },
    {
      shelfId: 'md05-pyramid-island',
      name: 'B1 · 金字塔收窄中岛',
      zone: '左翼金字塔区',
      type: 'island',
      shape: 'rect',
      rows: 3,
      cols: 4,
      rowSpecs: [
        { cols: 3, rowWidth: 1.56, binHeight: 0.34, binDepth: 0.38 },
        { cols: 4, rowWidth: 2.08, binHeight: 0.42, binDepth: 0.5 },
        { cols: 2, rowWidth: 2.54, binHeight: 0.58, binDepth: 0.68 },
      ],
      posX: -4.1,
      posY: 0,
      posZ: -0.15,
      rotationY: 0,
      binWidth: 0.6,
      binHeight: 0.44,
      binDepth: 0.52,
    },
    {
      shelfId: 'md05-bulk-endcap',
      name: 'B2 · 量贩大槽错层端架',
      zone: '右翼量贩堆头区',
      type: 'endcap',
      shape: 'rect',
      rows: 2,
      cols: 4,
      rowSpecs: [
        { cols: 4, rowWidth: 1.72, binHeight: 0.36, binDepth: 0.42 },
        {
          cols: 1,
          rowWidth: 1.72,
          binHeight: 0.64,
          binDepth: 0.78,
          cellWidths: [1.72],
          cellHeights: [0.64],
          cellDepths: [0.78],
        },
      ],
      posX: 4.2,
      posY: 0,
      posZ: -0.15,
      rotationY: 0,
      binWidth: 0.4,
      binHeight: 0.48,
      binDepth: 0.58,
    },
    {
      shelfId: 'md05-stepped-round',
      name: 'R1 · 阶梯 360° 圆形塔岛',
      zone: '中庭阶梯圆岛',
      type: 'island',
      shape: 'round',
      rows: 3,
      cols: 6,
      rowSpecs: [
        { cols: 8, binHeight: 0.34, binDepth: 0.34 },
        { cols: 6, binHeight: 0.42, binDepth: 0.48 },
        { cols: 4, binHeight: 0.56, binDepth: 0.64 },
      ],
      posX: 0,
      posY: 0,
      posZ: -0.35,
      rotationY: 0,
      radius: 1.5,
      startAngle: 0,
      sweepAngle: Math.PI * 2,
      binWidth: 0.58,
      binHeight: 0.44,
      binDepth: 0.52,
    },
    {
      shelfId: 'md05-stepped-arc',
      name: 'C1 · 入口弧形阶梯迎宾台',
      zone: '入口黄金焦点区',
      type: 'endcap',
      shape: 'arc',
      rows: 2,
      cols: 5,
      rowSpecs: [
        { cols: 5, binHeight: 0.36, binDepth: 0.38 },
        { cols: 3, binHeight: 0.54, binDepth: 0.58 },
      ],
      posX: 0,
      posY: 0,
      posZ: 2.65,
      rotationY: 0,
      radius: 1.25,
      startAngle: -Math.PI / 2,
      sweepAngle: Math.PI,
      binWidth: 0.54,
      binHeight: 0.44,
      binDepth: 0.48,
    },
  ];

  const base: StoreBundle = {
    meta: {
      id: storeId,
      storeCode: 'MD-005',
      name: '万象汇 · 异形货架全场景样板店',
      description:
        '全异形陈列体验店（13.6m × 9.8m · 阶梯变格墙架 + 同层单格高低凸出组合 + 金字塔收窄岛 + 量贩大槽 + 阶梯圆岛 + 弧形台）',
      ownerId,
      isPublicShare: true,
      config: {
        threshold: 0.2,
        baseMode: 'all',
        weightMode: 'volume',
        zeroSalesAsRed: true,
        categoryTargets: {},
      },
      shelfCount: shelves.length,
      cellCount: 0,
    },
    layout: {
      storeId,
      ownerId,
      isPublicShare: true,
      version: 1,
      floorplan,
      shelves,
      cells: [],
      skus: DEMO_SKUS.map((s) => ({ ...s })),
    },
    sales: [],
    isCloudSynced: false,
  };

  return populateMockMerchandisingAndSales(base, 1.18, 4);
}

export function createPresetStoreBundles(): StoreBundle[] {
  return [
    createIrregularShowcaseStoreBundle(),
    createDemoStoreBundle(),
    createAtriumRoundStoreBundle(),
    createStreetLShapeStoreBundle(),
    createMetroMicroStoreBundle(),
  ];
}

export function createBlankStoreBundle(
  name: string,
  widthMeters = 10,
  depthMeters = 8,
  ownerId = 'local-studio',
  storeCode?: string
): StoreBundle {
  const storeId = `store_${Date.now().toString(36)}`;
  const cleanCode =
    storeCode?.trim().toUpperCase() || `MD-${String(Math.floor(100 + Math.random() * 900))}`;
  const floorplan: StoreFloorplan = {
    widthMeters: Math.max(3, Math.min(60, widthMeters)),
    depthMeters: Math.max(3, Math.min(60, depthMeters)),
    wallHeight: 3.1,
    entranceSide: 'south',
    floorBlocks: [],
  };
  return {
    meta: {
      id: storeId,
      storeCode: cleanCode,
      name: name.trim() || '新建定制门店',
      description: `门店编号 ${cleanCode} · 自定义 ${floorplan.widthMeters}m × ${floorplan.depthMeters}m 专属 3D 底图`,
      ownerId,
      isPublicShare: true,
      config: {
        threshold: 0.2,
        baseMode: 'all',
        weightMode: 'volume',
        zeroSalesAsRed: true,
        categoryTargets: {},
      },
      shelfCount: 0,
      cellCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    layout: {
      storeId,
      ownerId,
      isPublicShare: true,
      version: 1,
      floorplan,
      shelves: [],
      cells: [],
      skus: DEMO_SKUS.map((s) => ({ ...s })),
    },
    sales: [],
    isCloudSynced: false,
  };
}
