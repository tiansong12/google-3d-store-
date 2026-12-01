import type { Cell, SaleRecord, Shelf, Sku, StoreBundle } from '../types/store';

export const DEFAULT_STORE_ID = 'flagship-shopinshop-01';

const DEMO_SKUS: Sku[] = [
  // 麻辣 (25 缸, 高品效 ~1.36, 内含1个滞销红灯品方便品类内下钻)
  { code: 'ML101', name: '魔芋爽香辣', category: '麻辣', unitPrice: 28 },
  { code: 'ML102', name: '大面筋辣条', category: '麻辣', unitPrice: 24 },
  { code: 'ML103', name: '风吃海带', category: '麻辣', unitPrice: 26 },
  { code: 'ML104', name: '手撕素肉', category: '麻辣', unitPrice: 32 },
  { code: 'ML105', name: '卤香鸭脖', category: '麻辣', unitPrice: 48 },
  { code: 'ML106', name: '麻辣藕片', category: '麻辣', unitPrice: 22 },

  // 膨化 (25 缸, 占地大销量低 ~0.60 整体红灯)
  { code: 'PH201', name: '原味薯片', category: '膨化', unitPrice: 18 },
  { code: 'PH202', name: '青柠薯条', category: '膨化', unitPrice: 19 },
  { code: 'PH203', name: '鲜虾条', category: '膨化', unitPrice: 16 },
  { code: 'PH204', name: '芝士玉米脆', category: '膨化', unitPrice: 20 },
  { code: 'PH205', name: '海苔米饼', category: '膨化', unitPrice: 22 },

  // 蛋糕 (38 缸, 面积最大但品效偏低 ~0.76 红灯重点优化)
  { code: 'DG301', name: '手撕面包', category: '蛋糕', unitPrice: 26 },
  { code: 'DG302', name: '乳酸菌吐司', category: '蛋糕', unitPrice: 29 },
  { code: 'DG303', name: '岩烧乳酪', category: '蛋糕', unitPrice: 34 },
  { code: 'DG304', name: '红豆铜锣烧', category: '蛋糕', unitPrice: 25 },
  { code: 'DG305', name: '肉松小贝', category: '蛋糕', unitPrice: 38 },
  { code: 'DG306', name: '华夫饼', category: '蛋糕', unitPrice: 24 },
  { code: 'DG307', name: '蔓越莓曲奇', category: '蛋糕', unitPrice: 32 },

  // 裸货 (12 缸, 面积最小但贡献高 ~1.83 强绿灯建议加缸)
  { code: 'LH401', name: '奶香夏威夷果', category: '裸货', unitPrice: 68 },
  { code: 'LH402', name: '盐焗开心果', category: '裸货', unitPrice: 72 },
  { code: 'LH403', name: '炭烤腰果仁', category: '裸货', unitPrice: 62 },
  { code: 'LH404', name: '冻干草莓脆', category: '裸货', unitPrice: 54 },

  // 未绑定陈列位示例 (0 缸但有销售)
  { code: 'XB901', name: '季节限定礼盒', category: '裸货', unitPrice: 88 },
];

// Multi-shelf shop-in-shop floorplan:
// - Back Wall Left (A): 4x6 = 24 bins (麻辣为主)
// - Back Wall Right (B): 4x7 = 28 bins (蛋糕为主)
// - Center Island Front (C): 3x6 = 18 bins (膨化主展)
// - Center Island Back (D): 3x6 = 18 bins (蛋糕+膨化)
// - Aisle Endcap Right (E): 3x4 = 12 bins (裸货精品端头)
// Total = 100 bins
export const DEMO_SHELVES: Shelf[] = [
  {
    shelfId: 'shelf-a',
    name: 'A区 · 靠墙麻辣主架',
    zone: '靠墙主陈列带',
    type: 'wall',
    rows: 4,
    cols: 6,
    posX: -2.45,
    posY: 0,
    posZ: -3.1,
    rotationY: 0,
    binWidth: 0.62,
    binHeight: 0.44,
    binDepth: 0.54,
  },
  {
    shelfId: 'shelf-b',
    name: 'B区 · 靠墙烘焙主架',
    zone: '靠墙主陈列带',
    type: 'wall',
    rows: 4,
    cols: 7,
    posX: 2.3,
    posY: 0,
    posZ: -3.1,
    rotationY: 0,
    binWidth: 0.62,
    binHeight: 0.44,
    binDepth: 0.54,
  },
  {
    shelfId: 'shelf-c',
    name: 'C区 · 中岛膨化前柜',
    zone: '主通道中岛区',
    type: 'island',
    rows: 3,
    cols: 6,
    posX: -1.15,
    posY: 0,
    posZ: 0.85,
    rotationY: 0,
    binWidth: 0.62,
    binHeight: 0.44,
    binDepth: 0.5,
  },
  {
    shelfId: 'shelf-d',
    name: 'D区 · 中岛烘焙背柜',
    zone: '主通道中岛区',
    type: 'island',
    rows: 3,
    cols: 6,
    posX: -1.15,
    posY: 0,
    posZ: 0.18,
    rotationY: Math.PI,
    binWidth: 0.62,
    binHeight: 0.44,
    binDepth: 0.5,
  },
  {
    shelfId: 'shelf-e',
    name: 'E区 · 通道裸货端头架',
    zone: '入口黄金端头',
    type: 'endcap',
    rows: 3,
    cols: 4,
    posX: 3.15,
    posY: 0,
    posZ: 0.52,
    rotationY: -Math.PI / 2,
    binWidth: 0.6,
    binHeight: 0.44,
    binDepth: 0.5,
  },
];

// Explicit 2D grid matrices per shelf (row 0 = top tier)
const SHELF_GRIDS: Record<string, (string | null)[][]> = {
  // 24 cells: 24麻辣
  'shelf-a': [
    ['ML101', 'ML101', 'ML101', 'ML102', 'ML102', 'ML102'],
    ['ML101', 'ML101', 'ML103', 'ML103', 'ML103', 'ML104'],
    ['ML104', 'ML104', 'ML105', 'ML105', 'ML105', 'ML105'],
    ['ML106', 'ML106', 'ML106', 'ML106', 'ML106', 'ML102'],
  ],
  // 28 cells: 27蛋糕 + 1麻辣跨架展示(演示跨货架高亮!)
  'shelf-b': [
    ['DG301', 'DG301', 'DG301', 'DG302', 'DG302', 'DG302', 'DG303'],
    ['DG301', 'DG301', 'DG302', 'DG302', 'DG303', 'DG303', 'DG303'],
    ['DG304', 'DG304', 'DG304', 'DG304', 'DG305', 'DG305', 'DG305'],
    ['DG306', 'DG306', 'DG306', 'DG306', 'DG307', 'DG307', 'ML101'],
  ],
  // 18 cells: 18膨化
  'shelf-c': [
    ['PH201', 'PH201', 'PH201', 'PH201', 'PH202', 'PH202'],
    ['PH201', 'PH201', 'PH202', 'PH202', 'PH203', 'PH203'],
    ['PH203', 'PH203', 'PH204', 'PH204', 'PH205', 'PH205'],
  ],
  // 18 cells: 11蛋糕 + 7膨化
  'shelf-d': [
    ['DG305', 'DG305', 'DG306', 'DG306', 'DG307', 'DG307'],
    ['DG304', 'DG304', 'DG307', 'DG307', 'DG307', 'PH204'],
    ['PH204', 'PH204', 'PH205', 'PH205', 'PH205', 'PH205'],
  ],
  // 12 cells: 12裸货
  'shelf-e': [
    ['LH401', 'LH401', 'LH402', 'LH402'],
    ['LH401', 'LH402', 'LH403', 'LH403'],
    ['LH403', 'LH404', 'LH404', 'LH404'],
  ],
};

export function computeCellWorldCoords(
  shelf: Shelf,
  row: number,
  col: number
): { x: number; y: number; z: number } {
  const gap = 0.04;
  const totalW = shelf.cols * shelf.binWidth + (shelf.cols - 1) * gap;
  const localX = -totalW / 2 + shelf.binWidth / 2 + col * (shelf.binWidth + gap);
  const kickHeight = 0.24;
  const tierIndexFromBottom = shelf.rows - 1 - row;
  const localY = kickHeight + tierIndexFromBottom * (shelf.binHeight + 0.06) + shelf.binHeight / 2;
  const localZ = 0.06;

  const cos = Math.cos(shelf.rotationY);
  const sin = Math.sin(shelf.rotationY);
  const worldX = shelf.posX + localX * cos + localZ * sin;
  const worldZ = shelf.posZ - localX * sin + localZ * cos;

  return {
    x: Number(worldX.toFixed(3)),
    y: Number((shelf.posY + localY).toFixed(3)),
    z: Number(worldZ.toFixed(3)),
  };
}

function buildDemoCells(): Cell[] {
  const cells: Cell[] = [];
  for (const shelf of DEMO_SHELVES) {
    const matrix = SHELF_GRIDS[shelf.shelfId];
    for (let r = 0; r < shelf.rows; r++) {
      for (let c = 0; c < shelf.cols; c++) {
        const skuCode = matrix?.[r]?.[c] ?? null;
        const coords = computeCellWorldCoords(shelf, r, c);
        cells.push({
          cellId: `${shelf.shelfId}_r${r}_c${c}`,
          shelfId: shelf.shelfId,
          row: r,
          col: c,
          x: coords.x,
          y: coords.y,
          z: coords.z,
          w: shelf.binWidth,
          h: shelf.binHeight,
          d: shelf.binDepth,
          skuCode,
        });
      }
    }
  }
  return cells;
}

// Daily baseline sales per SKU (total ~14,200/day → ~100,000/week)
// Carefully calibrated to showcase Green / Yellow / Red patterns cleanly!
const DAILY_BASE_SALES: Record<string, number> = {
  // 麻辣 (25 缸 → 25% 面积, 销售占比 ~35% → 整体绿灯 1.40)
  ML101: 1450, // 6缸 (跨A/B架) -> 强绿灯
  ML102: 960,  // 4缸 -> 强绿灯
  ML103: 720,  // 3缸 -> 强绿灯
  ML104: 580,  // 3缸 -> 绿灯
  ML105: 940,  // 4缸 -> 强绿灯
  ML106: 290,  // 5缸 -> 红灯 (品类内明显滞销!)

  // 膨化 (25 缸 → 25% 面积, 销售占比 ~15% → 整体红灯 0.60)
  PH201: 420,  // 6缸 -> 深红灯 (占地大卖得少典范)
  PH202: 330,  // 4缸 -> 红灯
  PH203: 480,  // 4缸 -> 黄灯
  PH204: 540,  // 5缸 -> 红/黄
  PH205: 380,  // 6缸 -> 深红灯

  // 蛋糕 (38 缸 → 38% 面积, 销售占比 ~29% → 整体红灯 0.76)
  DG301: 790,  // 5缸 -> 黄灯
  DG302: 880,  // 5缸 -> 绿灯
  DG303: 740,  // 4缸 -> 绿灯
  DG304: 380,  // 6缸 -> 红灯
  DG305: 830,  // 5缸 -> 黄/绿
  DG306: 290,  // 6缸 -> 深红灯
  DG307: 310,  // 7缸 -> 深红灯

  // 裸货 (12 缸 → 12% 面积, 销售占比 ~21% → 整体强绿灯 1.75)
  LH401: 890,  // 3缸 -> 爆品绿灯
  LH402: 940,  // 3缸 -> 爆品绿灯
  LH403: 680,  // 3缸 -> 绿灯
  LH404: 490,  // 3缸 -> 黄/绿

  // 未绑定陈列位
  XB901: 240,
};

function formatDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getReferenceToday(): string {
  // Use local current date so date filters feel live
  return formatDateISO(new Date());
}

export function offsetDateISO(baseIso: string, deltaDays: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + deltaDays);
  return formatDateISO(dt);
}

function buildDemoSales(days = 30): SaleRecord[] {
  const today = getReferenceToday();
  const records: SaleRecord[] = [];
  const priceMap = new Map(DEMO_SKUS.map((s) => [s.code, s.unitPrice ?? 25]));

  for (let offset = days - 1; offset >= 0; offset--) {
    const dateStr = offsetDateISO(today, -offset);
    const dayObj = new Date(`${dateStr}T12:00:00`);
    const dayOfWeek = dayObj.getDay();
    // Weekend boost (+18%)
    const weekendFactor = dayOfWeek === 0 || dayOfWeek === 6 ? 1.18 : 0.96;

    Object.entries(DAILY_BASE_SALES).forEach(([code, baseAmount], idx) => {
      // Deterministic pseudo-random daily variance (±12%)
      const wave = Math.sin((offset + 1) * 1.7 + idx * 2.3) * 0.12;
      const amount = Math.max(0, Math.round(baseAmount * weekendFactor * (1 + wave)));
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

export function createDemoStoreBundle(
  storeId = DEFAULT_STORE_ID,
  ownerId = 'demo-system'
): StoreBundle {
  const cells = buildDemoCells();
  const sales = buildDemoSales(30);
  return {
    meta: {
      id: storeId,
      name: '零食工坊 · 旗舰店中店',
      description: '标准 100 缸店中店陈列沙盘（含靠墙主架、双面中岛柜与入口端头架）',
      ownerId,
      isPublicShare: true,
      config: {
        threshold: 0.2,
        baseMode: 'all',
        zeroSalesAsRed: true,
        categoryTargets: {},
      },
      shelfCount: DEMO_SHELVES.length,
      cellCount: cells.length,
    },
    layout: {
      storeId,
      ownerId,
      isPublicShare: true,
      version: 1,
      shelves: DEMO_SHELVES,
      cells,
      skus: DEMO_SKUS,
    },
    sales,
    isCloudSynced: false,
  };
}
