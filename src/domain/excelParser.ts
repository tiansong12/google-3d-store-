import * as XLSX from 'xlsx';
import type { Cell, SaleRecord, Shelf, ShelfType, Sku } from '../types/store';
import { computeCellWorldCoords, getReferenceToday, offsetDateISO } from './demoData';
import {
  CSV_MIME_TYPE,
  downloadExcelWorkbook,
  downloadTextFile,
  type FileDownloadResult,
} from '../lib/fileDownload';

export interface LayoutImportPreview {
  fileName: string;
  shelves: Shelf[];
  cells: Cell[];
  discoveredSkuCodes: string[];
  unknownSkuCodes: string[];
  crossShelfDuplicates: { code: string; shelves: string[] }[];
  emptyCellCount: number;
  mergedRegionCount: number;
  warnings: string[];
}

export interface SalesImportErrorRow {
  rowNumber: number;
  rawDate: string;
  rawCode: string;
  rawAmount: string;
  reason: string;
}

export interface SalesImportPreview {
  fileName: string;
  records: SaleRecord[];
  discoveredSkus: Sku[];
  errors: SalesImportErrorRow[];
  dateMin: string | null;
  dateMax: string | null;
}

function sanitizeId(raw: string, fallback: string): string {
  const ascii = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 32);
  return ascii || fallback;
}

/**
 * Auto-arranges imported shelves into a walkable retail shop-in-shop floorplan
 * (wall racks along the back + back-to-back islands in the center + endcaps).
 */
function autoPlaceShelf(
  index: number,
  total: number,
  rows: number,
  cols: number,
  sheetName: string
): Omit<Shelf, 'shelfId' | 'name' | 'rows' | 'cols'> {
  const binWidth = 0.62;
  const binHeight = 0.44;
  const binDepth = 0.52;

  const isWallHint = /墙|靠墙|A区|B区|主架/i.test(sheetName);
  const isEndcapHint = /端头|E区|堆头/i.test(sheetName);

  let type: ShelfType = 'island';
  if (isEndcapHint) type = 'endcap';
  else if (isWallHint || index < Math.min(2, total)) type = 'wall';
  else if (index === total - 1 && total >= 5) type = 'endcap';

  if (index === 0) {
    return {
      zone: '靠墙主陈列带',
      type: 'wall',
      posX: total === 1 ? 0 : -2.4,
      posY: 0,
      posZ: -3.0,
      rotationY: 0,
      binWidth,
      binHeight,
      binDepth,
    };
  }
  if (index === 1) {
    return {
      zone: '靠墙主陈列带',
      type: 'wall',
      posX: 2.35,
      posY: 0,
      posZ: -3.0,
      rotationY: 0,
      binWidth,
      binHeight,
      binDepth,
    };
  }
  if (index === 2) {
    return {
      zone: '主通道中岛区',
      type: 'island',
      posX: -1.1,
      posY: 0,
      posZ: 0.85,
      rotationY: 0,
      binWidth,
      binHeight,
      binDepth,
    };
  }
  if (index === 3) {
    return {
      zone: '主通道中岛区',
      type: 'island',
      posX: -1.1,
      posY: 0,
      posZ: 0.18,
      rotationY: Math.PI,
      binWidth,
      binHeight,
      binDepth,
    };
  }
  if (index === 4) {
    return {
      zone: '入口黄金端头',
      type: 'endcap',
      posX: 3.15,
      posY: 0,
      posZ: 0.52,
      rotationY: -Math.PI / 2,
      binWidth,
      binHeight,
      binDepth,
    };
  }

  // Extra shelves neatly arranged in additional aisles
  const extraIdx = index - 5;
  const rowBand = Math.floor(extraIdx / 2);
  const side = extraIdx % 2 === 0 ? -2.2 : 2.2;
  const shelfW = Math.max(cols, 4) * binWidth;
  return {
    zone: `扩展陈列区 ${rowBand + 1}`,
    type,
    posX: side * (shelfW > 4 ? 1.25 : 1),
    posY: 0,
    posZ: 3.1 + rowBand * 2.4,
    rotationY: 0,
    binWidth,
    binHeight,
    binDepth,
  };
}

export async function parseLayoutWorkbook(
  file: File,
  existingSkus: Sku[]
): Promise<LayoutImportPreview> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });

  const knownSkuSet = new Set(existingSkus.map((s) => s.code));
  const shelves: Shelf[] = [];
  const cells: Cell[] = [];
  const discoveredSet = new Set<string>();
  const skuToShelves = new Map<string, Set<string>>();
  const warnings: string[] = [];

  let emptyCellCount = 0;
  let mergedRegionCount = 0;

  const dataSheetNames = wb.SheetNames.filter((name) => !name.trim().startsWith('_'));
  const sheetNames = dataSheetNames.slice(0, 20);
  if (dataSheetNames.length > 20) {
    warnings.push(`工作簿包含 ${dataSheetNames.length} 个货架 Sheet，已按上限截取前 20 组货架。`);
  }

  sheetNames.forEach((sheetName, sheetIdx) => {
    const ws = wb.Sheets[sheetName];
    if (!ws || !ws['!ref']) {
      warnings.push(`Sheet "${sheetName}" 为空，已跳过。`);
      return;
    }
    const range = XLSX.utils.decode_range(ws['!ref']);
    const rawRows = range.e.r - range.s.r + 1;
    const rawCols = range.e.c - range.s.c + 1;
    const rows = Math.min(Math.max(rawRows, 1), 8);
    const cols = Math.min(Math.max(rawCols, 1), 16);

    if (rawRows > 8 || rawCols > 16) {
      warnings.push(`Sheet "${sheetName}" 尺寸为 ${rawRows}×${rawCols}，已截取至 ${rows}层×${cols}列。`);
    }

    // Build 2D value matrix
    const matrix: (string | null)[][] = Array.from({ length: rows }, () =>
      Array.from({ length: cols }, () => null)
    );

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const addr = XLSX.utils.encode_cell({ r: range.s.r + r, c: range.s.c + c });
        const cellObj = ws[addr];
        if (cellObj && cellObj.v !== undefined && cellObj.v !== null) {
          const val = String(cellObj.v).trim();
          if (val) matrix[r][c] = val;
        }
      }
    }

    // Expand merged cells (!merges) into every covered bin cell
    const merges = ws['!merges'] ?? [];
    for (const m of merges) {
      const startR = m.s.r - range.s.r;
      const startC = m.s.c - range.s.c;
      const endR = Math.min(m.e.r - range.s.r, rows - 1);
      const endC = Math.min(m.e.c - range.s.c, cols - 1);
      if (startR < 0 || startC < 0 || startR >= rows || startC >= cols) continue;
      const masterVal = matrix[startR][startC];
      mergedRegionCount += 1;
      for (let r = startR; r <= endR; r++) {
        for (let c = startC; c <= endC; c++) {
          matrix[r][c] = masterVal;
        }
      }
    }

    const shelfId = sanitizeId(`shelf_${sheetIdx + 1}_${sheetName}`, `shelf_${sheetIdx + 1}`);
    const placement = autoPlaceShelf(sheetIdx, sheetNames.length, rows, cols, sheetName);
    const shelf: Shelf = {
      shelfId,
      name: sheetName.trim() || `货架 ${sheetIdx + 1}`,
      rows,
      cols,
      ...placement,
    };
    shelves.push(shelf);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const rawCode = matrix[r][c];
        const skuCode = rawCode ? rawCode.replace(/\s+/g, '') : null;
        if (!skuCode) {
          emptyCellCount += 1;
        } else {
          discoveredSet.add(skuCode);
          let set = skuToShelves.get(skuCode);
          if (!set) {
            set = new Set<string>();
            skuToShelves.set(skuCode, set);
          }
          set.add(shelf.name);
        }

        const coords = computeCellWorldCoords(shelf, r, c);
        cells.push({
          cellId: `${shelfId}_r${r}_c${c}`,
          shelfId,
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
  });

  const discoveredSkuCodes = Array.from(discoveredSet);
  const unknownSkuCodes = discoveredSkuCodes.filter((code) => !knownSkuSet.has(code));
  const crossShelfDuplicates = Array.from(skuToShelves.entries())
    .filter(([, set]) => set.size > 1)
    .map(([code, set]) => ({ code, shelves: Array.from(set) }));

  if (cells.length > 600) {
    warnings.push(`总缸格数 ${cells.length} 超过单店 600 缸上限，请适当拆分门店。`);
  }

  return {
    fileName: file.name,
    shelves,
    cells: cells.slice(0, 600),
    discoveredSkuCodes,
    unknownSkuCodes,
    crossShelfDuplicates,
    emptyCellCount,
    mergedRegionCount,
    warnings,
  };
}

function normalizeDateString(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 25000 && raw < 80000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }
  const str = String(raw).trim();
  const match = str.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export async function parseSalesWorkbook(file: File): Promise<SalesImportPreview> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) {
    return {
      fileName: file.name,
      records: [],
      discoveredSkus: [],
      errors: [{ rowNumber: 1, rawDate: '', rawCode: '', rawAmount: '', reason: '文件内没有有效工作表' }],
      dateMin: null,
      dateMax: null,
    };
  }

  const ws = wb.Sheets[firstSheet];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });

  const pickField = (row: Record<string, unknown>, candidates: string[]): unknown => {
    for (const key of Object.keys(row)) {
      const norm = key.trim().toLowerCase();
      if (candidates.some((c) => norm === c || norm.includes(c))) {
        return row[key];
      }
    }
    return '';
  };

  const dedupMap = new Map<string, SaleRecord>();
  const skuMap = new Map<string, Sku>();
  const errors: SalesImportErrorRow[] = [];
  let dateMin: string | null = null;
  let dateMax: string | null = null;

  rows.forEach((row, idx) => {
    const rowNumber = idx + 2;
    const rawDate = pickField(row, ['日期', 'date', '销售日期', '交易日期']);
    const rawCode = pickField(row, ['打秤码', '商品编码', '编码', 'sku', 'code', 'plu']);
    const rawName = pickField(row, ['商品名称', '品名', '名称', 'name']);
    const rawCategory = pickField(row, ['品类', '分类', '类别', 'category']);
    const rawAmount = pickField(row, ['销售额', '金额', '销售金额', 'amount', 'sales']);
    const rawQty = pickField(row, ['销量', '数量', '件数', 'qty', 'quantity']);

    const date = normalizeDateString(rawDate);
    const code = String(rawCode ?? '').trim().replace(/\s+/g, '');
    const amountNum = Number(String(rawAmount ?? '').replace(/[,，¥￥\s]/g, ''));
    const qtyStr = String(rawQty ?? '').replace(/[,，\s]/g, '');
    const qtyNum = qtyStr === '' ? undefined : Number(qtyStr);

    if (!date) {
      errors.push({
        rowNumber,
        rawDate: String(rawDate ?? ''),
        rawCode: code,
        rawAmount: String(rawAmount ?? ''),
        reason: '日期格式无效（需为 YYYY-MM-DD）',
      });
      return;
    }
    if (!code) {
      errors.push({
        rowNumber,
        rawDate: date,
        rawCode: '',
        rawAmount: String(rawAmount ?? ''),
        reason: '打秤码为空',
      });
      return;
    }
    if (!Number.isFinite(amountNum) || amountNum < 0) {
      errors.push({
        rowNumber,
        rawDate: date,
        rawCode: code,
        rawAmount: String(rawAmount ?? ''),
        reason: '销售额必须为非负数字',
      });
      return;
    }

    if (!dateMin || date < dateMin) dateMin = date;
    if (!dateMax || date > dateMax) dateMax = date;

    const record: SaleRecord = {
      date,
      code,
      amount: Math.round(amountNum * 100) / 100,
      ...(qtyNum !== undefined && Number.isFinite(qtyNum) && qtyNum >= 0 ? { qty: qtyNum } : {}),
    };

    // Duplicate same date+code inside file: later row overwrites
    dedupMap.set(`${date}__${code}`, record);

    const name = String(rawName ?? '').trim();
    const category = String(rawCategory ?? '').trim();
    if (name || category) {
      skuMap.set(code, {
        code,
        name: name || code,
        category: category || '未分类',
      });
    }
  });

  return {
    fileName: file.name,
    records: Array.from(dedupMap.values()),
    discoveredSkus: Array.from(skuMap.values()),
    errors,
    dateMin,
    dateMax,
  };
}

export async function downloadFailedRowsCsv(
  errors: SalesImportErrorRow[]
): Promise<FileDownloadResult> {
  const header = '行号,原始日期,打秤码,原始销售额,失败原因';
  const lines = errors.map(
    (e) =>
      `${e.rowNumber},"${e.rawDate.replace(/"/g, '""')}","${e.rawCode.replace(/"/g, '""')}","${e.rawAmount.replace(/"/g, '""')}","${e.reason.replace(/"/g, '""')}"`
  );
  const csv = `${header}\n${lines.join('\n')}`;
  return downloadTextFile(csv, `销售导入失败明细_${getReferenceToday()}.csv`, CSV_MIME_TYPE);
}

export function buildLayoutTemplateWorkbook(): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Wall Rack A (with merged cells demonstrating multi-bin SKUs)
  const wsA = XLSX.utils.aoa_to_sheet([
    ['ML101', '', '', 'ML102', '', ''],
    ['ML101', '', 'ML103', '', '', 'ML104'],
    ['ML104', '', 'ML105', '', '', ''],
    ['ML106', '', '', '', '', 'ML102'],
  ]);
  wsA['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 2 } },
    { s: { r: 0, c: 3 }, e: { r: 0, c: 5 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 1 } },
    { s: { r: 1, c: 2 }, e: { r: 1, c: 4 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 1 } },
    { s: { r: 2, c: 2 }, e: { r: 2, c: 5 } },
    { s: { r: 3, c: 0 }, e: { r: 3, c: 4 } },
  ];
  XLSX.utils.book_append_sheet(wb, wsA, 'A区靠墙麻辣架');

  // Sheet 2: Island Rack C
  const wsC = XLSX.utils.aoa_to_sheet([
    ['PH201', '', '', '', 'PH202', ''],
    ['PH201', '', 'PH202', '', 'PH203', ''],
    ['PH203', '', 'PH204', '', 'PH205', ''],
  ]);
  wsC['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 3 } },
    { s: { r: 0, c: 4 }, e: { r: 0, c: 5 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 1 } },
    { s: { r: 1, c: 2 }, e: { r: 1, c: 3 } },
    { s: { r: 1, c: 4 }, e: { r: 1, c: 5 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 1 } },
    { s: { r: 2, c: 2 }, e: { r: 2, c: 3 } },
    { s: { r: 2, c: 4 }, e: { r: 2, c: 5 } },
  ];
  XLSX.utils.book_append_sheet(wb, wsC, 'C区中岛膨化柜');

  // Instruction sheet (starts with "_", automatically ignored on import)
  const wsHelp = XLSX.utils.aoa_to_sheet([
    ['店中店棚格图导入填写说明（本 Sheet 以 _ 开头，导入时自动跳过）'],
    ['1. 每个非 _ 开头的工作表对应 1 组 3D 货架，工作表名称即为货架名称。'],
    ['2. 工作表中的每一行对应货架的每一层（从上到下），每一列对应一个缸格（从左到右）。'],
    ['3. 单元格内填写商品打秤码（如 ML101）；横向或纵向合并单元格会自动展开为对应缸数。'],
    ['4. 留空的单元格将识别为空白缸格（待绑码）。'],
  ]);
  XLSX.utils.book_append_sheet(wb, wsHelp, '_填写说明');

  return wb;
}

export async function downloadLayoutTemplate(): Promise<FileDownloadResult> {
  const wb = buildLayoutTemplateWorkbook();
  return downloadExcelWorkbook(wb, '店中店棚格图导入模板.xlsx', {
    staticFallbackUrl: '/downloads/layout-template.xlsx',
  });
}

export function buildSalesTemplateWorkbook(): XLSX.WorkBook {
  const today = getReferenceToday();
  const yesterday = offsetDateISO(today, -1);
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['日期', '打秤码', '商品名称', '品类', '销售额', '销量'],
    [today, 'ML101', '魔芋爽香辣', '麻辣', 1520, 54],
    [today, 'ML106', '麻辣藕片', '麻辣', 260, 12],
    [today, 'PH201', '原味薯片', '膨化', 410, 23],
    [today, 'LH401', '奶香夏威夷果', '裸货', 920, 14],
    [yesterday, 'ML101', '魔芋爽香辣', '麻辣', 1380, 49],
    [yesterday, 'PH201', '原味薯片', '膨化', 395, 22],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, '每日销售数据');

  const wsHelp = XLSX.utils.aoa_to_sheet([
    ['店中店销售数据导入填写说明（导入时仅读取第 1 个工作表）'],
    ['1. 必填列：日期（YYYY-MM-DD）、打秤码、销售额（非负数字）。'],
    ['2. 推荐列：商品名称、品类、销量（首次导入会自动建立商品主数据）。'],
    ['3. 同一天同一个打秤码重复上传时，系统按新值自动覆盖去重。'],
  ]);
  XLSX.utils.book_append_sheet(wb, wsHelp, '_填写说明');

  return wb;
}

export async function downloadSalesTemplate(): Promise<FileDownloadResult> {
  const wb = buildSalesTemplateWorkbook();
  return downloadExcelWorkbook(wb, '店中店销售数据导入模板.xlsx', {
    staticFallbackUrl: '/downloads/sales-template.xlsx',
  });
}
