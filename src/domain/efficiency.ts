import type {
  Cell,
  CategoryMetrics,
  EfficiencyReport,
  HeatLevel,
  SaleRecord,
  Shelf,
  ShelfPlacement,
  Sku,
  SkuMetrics,
  StoreConfig,
} from '../types/store';

export interface EfficiencyInput {
  shelves: Shelf[];
  cells: Cell[];
  skus: Sku[];
  sales: SaleRecord[];
  dateFrom: string;
  dateTo: string;
  config: StoreConfig;
}

export const HEAT_META: Record<
  HeatLevel,
  {
    label: string;
    shortLabel: string;
    hex: string;
    threeHex: number;
    lightHex: number;
    textClass: string;
    bgClass: string;
    borderClass: string;
    dotClass: string;
  }
> = {
  red: {
    label: '品效不足',
    shortLabel: '不足',
    hex: '#DC2626',
    threeHex: 0xef4444,
    lightHex: 0xfca5a5,
    textClass: 'text-[#B91C1C]',
    bgClass: 'bg-[#FEF2F2]',
    borderClass: 'border-[#FECACA]',
    dotClass: 'bg-[#DC2626]',
  },
  yellow: {
    label: '品效正常',
    shortLabel: '正常',
    hex: '#D97706',
    threeHex: 0xf59e0b,
    lightHex: 0xfcd34d,
    textClass: 'text-[#B45309]',
    bgClass: 'bg-[#FFFBEB]',
    borderClass: 'border-[#FDE68A]',
    dotClass: 'bg-[#D97706]',
  },
  green: {
    label: '品效优秀',
    shortLabel: '优秀',
    hex: '#059669',
    threeHex: 0x10b981,
    lightHex: 0x6ee7b7,
    textClass: 'text-[#047857]',
    bgClass: 'bg-[#ECFDF5]',
    borderClass: 'border-[#A7F3D0]',
    dotClass: 'bg-[#059669]',
  },
  gray: {
    label: '无数据',
    shortLabel: '无数据',
    hex: '#94A3B8',
    threeHex: 0xcbd5e1,
    lightHex: 0xe2e8f0,
    textClass: 'text-[#475569]',
    bgClass: 'bg-[#F1F5F9]',
    borderClass: 'border-[#E2E8F0]',
    dotClass: 'bg-[#94A3B8]',
  },
};

export function classifyHeat(index: number | null, threshold: number): HeatLevel {
  if (index === null || !Number.isFinite(index)) return 'gray';
  const t = Math.max(0.01, Math.min(0.9, threshold));
  if (index < 1 - t) return 'red';
  if (index > 1 + t) return 'green';
  return 'yellow';
}

export function formatCurrency(value: number): string {
  if (!Number.isFinite(value)) return '¥0';
  return `¥${Math.round(value).toLocaleString('zh-CN')}`;
}

export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return '0.0%';
  return `${(ratio * 100).toFixed(1)}%`;
}

export function formatIndex(index: number | null): string {
  if (index === null || !Number.isFinite(index)) return '—';
  return index.toFixed(2);
}

/**
 * Pure efficiency calculation engine.
 * Safe against zero denominators (never produces NaN or Infinity).
 */
export function calculateEfficiencyReport(input: EfficiencyInput): EfficiencyReport {
  const { shelves, cells, skus, sales, dateFrom, dateTo, config } = input;
  const threshold = Number.isFinite(config.threshold) ? config.threshold : 0.2;
  const baseMode = config.baseMode === 'category' ? 'category' : 'all';

  const shelfNameMap = new Map<string, string>();
  for (const s of shelves) {
    shelfNameMap.set(s.shelfId, s.name);
  }

  const skuInfoMap = new Map<string, Sku>();
  for (const sku of skus) {
    skuInfoMap.set(sku.code, sku);
  }

  // Count bound cells per SKU and shelf placement breakdown
  const skuCellCount = new Map<string, number>();
  const skuShelfCounts = new Map<string, Map<string, number>>();
  let totalBoundCells = 0;

  for (const cell of cells) {
    const code = cell.skuCode?.trim() || null;
    if (!code) continue;
    totalBoundCells += 1;
    skuCellCount.set(code, (skuCellCount.get(code) ?? 0) + 1);
    let shelfMap = skuShelfCounts.get(code);
    if (!shelfMap) {
      shelfMap = new Map<string, number>();
      skuShelfCounts.set(code, shelfMap);
    }
    shelfMap.set(cell.shelfId, (shelfMap.get(cell.shelfId) ?? 0) + 1);
  }

  // Filter sales by date range [dateFrom, dateTo] and aggregate per SKU
  const skuSalesAmount = new Map<string, number>();
  const skuSalesQty = new Map<string, number>();
  let totalSalesAmount = 0;
  let totalSalesQty = 0;
  let filteredSaleCount = 0;

  for (const sale of sales) {
    if (!sale.date || sale.date < dateFrom || sale.date > dateTo) continue;
    const code = sale.code?.trim();
    if (!code) continue;
    const amount = Number.isFinite(sale.amount) && sale.amount >= 0 ? sale.amount : 0;
    const qty = typeof sale.qty === 'number' && Number.isFinite(sale.qty) && sale.qty >= 0 ? sale.qty : 0;
    filteredSaleCount += 1;
    totalSalesAmount += amount;
    totalSalesQty += qty;
    skuSalesAmount.set(code, (skuSalesAmount.get(code) ?? 0) + amount);
    skuSalesQty.set(code, (skuSalesQty.get(code) ?? 0) + qty);
  }

  const hasSalesData = filteredSaleCount > 0 && totalSalesAmount > 0;

  // Gather all involved SKU codes (either bound on shelves or having sales)
  const allCodes = new Set<string>([
    ...skuCellCount.keys(),
    ...skuSalesAmount.keys(),
  ]);

  // Aggregate category totals (only bound cells contribute to category area; all sales in category contribute to category sales)
  const catCells = new Map<string, number>();
  const catSales = new Map<string, number>();
  const catQty = new Map<string, number>();
  const catSkus = new Map<string, Set<string>>();

  for (const code of allCodes) {
    const info = skuInfoMap.get(code);
    const category = info?.category?.trim() || '未分类';
    const cCount = skuCellCount.get(code) ?? 0;
    const sAmt = skuSalesAmount.get(code) ?? 0;
    const sQty = skuSalesQty.get(code) ?? 0;

    catCells.set(category, (catCells.get(category) ?? 0) + cCount);
    catSales.set(category, (catSales.get(category) ?? 0) + sAmt);
    catQty.set(category, (catQty.get(category) ?? 0) + sQty);
    let set = catSkus.get(category);
    if (!set) {
      set = new Set<string>();
      catSkus.set(category, set);
    }
    if (cCount > 0) set.add(code);
  }

  // Compute SKU metrics
  const skuMap: Record<string, SkuMetrics> = {};
  const skuList: SkuMetrics[] = [];
  const unboundSkus: SkuMetrics[] = [];
  const counts = { red: 0, yellow: 0, green: 0, gray: 0 };

  for (const code of allCodes) {
    const info = skuInfoMap.get(code);
    const name = info?.name?.trim() || code;
    const category = info?.category?.trim() || '未分类';
    const cellCount = skuCellCount.get(code) ?? 0;
    const salesAmount = skuSalesAmount.get(code) ?? 0;
    const salesQty = skuSalesQty.get(code) ?? 0;

    const areaShare = totalBoundCells > 0 ? cellCount / totalBoundCells : 0;
    const salesShare = totalSalesAmount > 0 ? salesAmount / totalSalesAmount : 0;

    const categoryTotalCells = catCells.get(category) ?? 0;
    const categoryTotalSales = catSales.get(category) ?? 0;

    const categoryAreaShare = categoryTotalCells > 0 ? cellCount / categoryTotalCells : 0;
    const categorySalesShare = categoryTotalSales > 0 ? salesAmount / categoryTotalSales : 0;

    const shelfMap = skuShelfCounts.get(code);
    const shelfPlacements: ShelfPlacement[] = shelfMap
      ? Array.from(shelfMap.entries()).map(([shelfId, count]) => ({
          shelfId,
          shelfName: shelfNameMap.get(shelfId) ?? shelfId,
          cellCount: count,
        }))
      : [];

    const isUnbound = cellCount === 0;
    let index: number | null = null;
    let heatLevel: HeatLevel = 'gray';

    if (isUnbound) {
      index = null;
      heatLevel = 'gray';
    } else if (!hasSalesData) {
      index = null;
      heatLevel = 'gray';
    } else if (salesAmount <= 0) {
      if (config.zeroSalesAsRed) {
        index = 0;
        heatLevel = 'red';
      } else {
        index = 0;
        heatLevel = 'gray';
      }
    } else if (baseMode === 'category') {
      if (categoryAreaShare > 0 && categoryTotalSales > 0) {
        index = categorySalesShare / categoryAreaShare;
        heatLevel = classifyHeat(index, threshold);
      } else {
        index = null;
        heatLevel = 'gray';
      }
    } else {
      if (areaShare > 0) {
        index = salesShare / areaShare;
        heatLevel = classifyHeat(index, threshold);
      } else {
        index = null;
        heatLevel = 'gray';
      }
    }

    const metric: SkuMetrics = {
      code,
      name,
      category,
      cellCount,
      areaShare,
      categoryAreaShare,
      salesAmount,
      salesQty,
      salesShare,
      categorySalesShare,
      salesPerCell: cellCount > 0 ? salesAmount / cellCount : null,
      index,
      heatLevel,
      shelfPlacements,
      isUnbound,
    };

    skuMap[code] = metric;

    if (isUnbound) {
      if (salesAmount > 0) {
        unboundSkus.push(metric);
      }
    } else {
      skuList.push(metric);
      counts[heatLevel] += 1;
    }
  }

  // Sort bound SKUs ascending by efficiency index (worst red first, gray last)
  skuList.sort((a, b) => {
    if (a.index === null && b.index === null) return b.cellCount - a.cellCount;
    if (a.index === null) return 1;
    if (b.index === null) return -1;
    if (a.index !== b.index) return a.index - b.index;
    return b.cellCount - a.cellCount;
  });

  unboundSkus.sort((a, b) => b.salesAmount - a.salesAmount);

  // Compute category summary
  const categories: CategoryMetrics[] = [];
  for (const [category, cCount] of catCells.entries()) {
    const sAmt = catSales.get(category) ?? 0;
    if (cCount === 0 && sAmt === 0) continue;
    const areaShare = totalBoundCells > 0 ? cCount / totalBoundCells : 0;
    const salesShare = totalSalesAmount > 0 ? sAmt / totalSalesAmount : 0;
    const rawTarget = config.categoryTargets?.[category];
    const targetShare = typeof rawTarget === 'number' && rawTarget > 0 && rawTarget <= 1 ? rawTarget : null;
    const denominator = targetShare ?? areaShare;

    let index: number | null = null;
    let heatLevel: HeatLevel = 'gray';
    if (cCount > 0 && hasSalesData && denominator > 0) {
      index = salesShare / denominator;
      heatLevel = classifyHeat(index, threshold);
    }

    categories.push({
      category,
      skuCount: catSkus.get(category)?.size ?? 0,
      cellCount: cCount,
      areaShare,
      targetShare,
      salesAmount: sAmt,
      salesQty: catQty.get(category) ?? 0,
      salesShare,
      index,
      heatLevel,
    });
  }

  categories.sort((a, b) => {
    if (a.index === null && b.index === null) return b.cellCount - a.cellCount;
    if (a.index === null) return 1;
    if (b.index === null) return -1;
    return a.index - b.index;
  });

  return {
    dateFrom,
    dateTo,
    baseMode,
    threshold,
    totalSlots: cells.length,
    totalBoundCells,
    totalSalesAmount,
    totalSalesQty,
    hasSalesData,
    skuMap,
    skuList,
    unboundSkus,
    categories,
    counts,
  };
}
