import * as XLSX from 'xlsx';
import type {
  Cell,
  EntranceSide,
  SaleRecord,
  Shelf,
  ShelfShape,
  ShelfType,
  Sku,
  StoreBundle,
  StoreFloorplan,
} from '../types/store';
import { getReferenceToday, offsetDateISO } from './demoData';
import {
  computeCellWorldCoords,
  DEFAULT_FLOORPLAN,
  getShelfRadius,
  getShelfSweepAngle,
  normalizeShelfShape,
} from './geometry';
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
  floorplan?: StoreFloorplan;
  hasCustomLayout: boolean;
  roundOrArcCount: number;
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

function sanitizeSheetName(raw: string, used: Set<string>, fallbackIdx: number): string {
  const cleaned = raw
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/^_+/, '')
    .trim()
    .slice(0, 28);
  let candidate = cleaned || `货架${fallbackIdx + 1}`;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${cleaned.slice(0, 24) || '货架'}_${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function toFiniteNumber(val: unknown, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function parseLayoutMetaSheet(ws: XLSX.WorkSheet): {
  floorplan?: StoreFloorplan;
  shelfMetaBySheet: Map<string, Partial<Shelf> & { sheetName: string }>;
} {
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  let widthMeters = DEFAULT_FLOORPLAN.widthMeters;
  let depthMeters = DEFAULT_FLOORPLAN.depthMeters;
  let wallHeight = DEFAULT_FLOORPLAN.wallHeight;
  let entranceSide: EntranceSide = DEFAULT_FLOORPLAN.entranceSide;
  let foundRoomMeta = false;

  const shelfMetaBySheet = new Map<string, Partial<Shelf> & { sheetName: string }>();

  let headerRowIdx = -1;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length === 0) continue;
    const c0 = String(row[0] ?? '').trim();
    if (c0 === 'sheetName') {
      headerRowIdx = i;
      break;
    }
    if (c0 === 'widthMeters') {
      widthMeters = Math.max(4, Math.min(30, toFiniteNumber(row[1], widthMeters)));
      foundRoomMeta = true;
    } else if (c0 === 'depthMeters') {
      depthMeters = Math.max(4, Math.min(30, toFiniteNumber(row[1], depthMeters)));
      foundRoomMeta = true;
    } else if (c0 === 'wallHeight') {
      wallHeight = Math.max(2.2, Math.min(6, toFiniteNumber(row[1], wallHeight)));
      foundRoomMeta = true;
    } else if (c0 === 'entranceSide') {
      const side = String(row[1] ?? '').trim();
      if (side === 'north' || side === 'south' || side === 'east' || side === 'west') {
        entranceSide = side;
        foundRoomMeta = true;
      }
    }
  }

  if (headerRowIdx >= 0) {
    const headers = (rows[headerRowIdx] as unknown[]).map((h) => String(h ?? '').trim());
    const idxOf = (key: string) => headers.indexOf(key);

    for (let r = headerRowIdx + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!Array.isArray(row) || row.length === 0) continue;
      const sheetName = String(row[idxOf('sheetName')] ?? '').trim();
      if (!sheetName) continue;

      const rawType = String(row[idxOf('type')] ?? '').trim();
      const type: ShelfType =
        rawType === 'wall' || rawType === 'endcap' ? rawType : 'island';
      const shape: ShelfShape = normalizeShelfShape(String(row[idxOf('shape')] ?? 'rect').trim());

      const radiusVal = row[idxOf('radius')];
      const startAngleVal = row[idxOf('startAngle')];
      const sweepAngleVal = row[idxOf('sweepAngle')];

      shelfMetaBySheet.set(sheetName, {
        sheetName,
        shelfId: String(row[idxOf('shelfId')] ?? '').trim() || undefined,
        name: String(row[idxOf('name')] ?? '').trim() || sheetName,
        zone: String(row[idxOf('zone')] ?? '').trim() || undefined,
        type,
        shape,
        rows: Math.max(1, Math.min(8, Math.round(toFiniteNumber(row[idxOf('rows')], 3)))),
        cols: Math.max(1, Math.min(16, Math.round(toFiniteNumber(row[idxOf('cols')], 6)))),
        posX: toFiniteNumber(row[idxOf('posX')], 0),
        posY: toFiniteNumber(row[idxOf('posY')], 0),
        posZ: toFiniteNumber(row[idxOf('posZ')], 0),
        rotationY: toFiniteNumber(row[idxOf('rotationY')], 0),
        ...(radiusVal !== '' && radiusVal !== undefined && Number.isFinite(Number(radiusVal))
          ? { radius: Number(radiusVal) }
          : {}),
        ...(startAngleVal !== '' &&
        startAngleVal !== undefined &&
        Number.isFinite(Number(startAngleVal))
          ? { startAngle: Number(startAngleVal) }
          : {}),
        ...(sweepAngleVal !== '' &&
        sweepAngleVal !== undefined &&
        Number.isFinite(Number(sweepAngleVal))
          ? { sweepAngle: Number(sweepAngleVal) }
          : {}),
        binWidth: Math.max(0.3, Math.min(1.2, toFiniteNumber(row[idxOf('binWidth')], 0.62))),
        binHeight: Math.max(0.25, Math.min(0.8, toFiniteNumber(row[idxOf('binHeight')], 0.44))),
        binDepth: Math.max(0.3, Math.min(0.9, toFiniteNumber(row[idxOf('binDepth')], 0.52))),
      });
    }
  }

  return {
    floorplan: foundRoomMeta
      ? { widthMeters, depthMeters, wallHeight, entranceSide }
      : undefined,
    shelfMetaBySheet,
  };
}

/**
 * Auto-arranges imported shelves when no `_layout` metadata sheet is present.
 */
function autoPlaceShelf(
  index: number,
  total: number,
  _rows: number,
  cols: number,
  sheetName: string
): Omit<Shelf, 'shelfId' | 'name' | 'rows' | 'cols'> {
  const binWidth = 0.62;
  const binHeight = 0.44;
  const binDepth = 0.52;

  const isWallHint = /墙|靠墙|A区|B区|主架/i.test(sheetName);
  const isEndcapHint = /端头|E区|堆头/i.test(sheetName);
  const isRoundHint = /圆|圆岛|中庭/i.test(sheetName);
  const isArcHint = /弧|半圆/i.test(sheetName);

  const shape: ShelfShape = isRoundHint ? 'round' : isArcHint ? 'arc' : 'rect';

  let type: ShelfType = 'island';
  if (isEndcapHint) type = 'endcap';
  else if (isWallHint || (index < Math.min(2, total) && shape === 'rect')) type = 'wall';
  else if (index === total - 1 && total >= 5) type = 'endcap';

  if (shape === 'round') {
    return {
      zone: '中心圆岛区',
      type: 'island',
      shape: 'round',
      posX: 0,
      posY: 0,
      posZ: 0.6,
      rotationY: 0,
      radius: Math.max(1.1, Math.min(2.2, (cols * (binWidth + 0.08)) / (Math.PI * 2))),
      startAngle: 0,
      sweepAngle: Math.PI * 2,
      binWidth,
      binHeight,
      binDepth: 0.48,
    };
  }

  if (index === 0) {
    return {
      zone: '靠墙主陈列带',
      type: 'wall',
      shape,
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
      shape,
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
      shape,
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
      shape,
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
      shape,
      posX: 3.15,
      posY: 0,
      posZ: 0.52,
      rotationY: -Math.PI / 2,
      binWidth,
      binHeight,
      binDepth,
    };
  }

  const extraIdx = index - 5;
  const rowBand = Math.floor(extraIdx / 2);
  const side = extraIdx % 2 === 0 ? -2.2 : 2.2;
  const shelfW = Math.max(cols, 4) * binWidth;
  return {
    zone: `扩展陈列区 ${rowBand + 1}`,
    type,
    shape,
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
  let roundOrArcCount = 0;

  // Read optional _layout metadata sheet (exported from 3D Store Studio)
  const layoutSheet = wb.Sheets['_layout'];
  const parsedMeta = layoutSheet ? parseLayoutMetaSheet(layoutSheet) : null;
  const hasCustomLayout = Boolean(parsedMeta && parsedMeta.shelfMetaBySheet.size > 0);

  const dataSheetNames = wb.SheetNames.filter((name) => !name.trim().startsWith('_'));
  const sheetNames = dataSheetNames.slice(0, 24);
  if (dataSheetNames.length > 24) {
    warnings.push(`工作簿包含 ${dataSheetNames.length} 个货架 Sheet，已按上限截取前 24 组货架。`);
  }

  sheetNames.forEach((sheetName, sheetIdx) => {
    const ws = wb.Sheets[sheetName];
    const customMeta = parsedMeta?.shelfMetaBySheet.get(sheetName.trim());

    if (!ws && !customMeta) {
      warnings.push(`Sheet "${sheetName}" 为空，已跳过。`);
      return;
    }

    const hasRef = Boolean(ws && ws['!ref']);
    const range = hasRef
      ? XLSX.utils.decode_range(ws['!ref'] as string)
      : { s: { r: 0, c: 0 }, e: { r: (customMeta?.rows ?? 3) - 1, c: (customMeta?.cols ?? 6) - 1 } };

    const rawRows = hasRef ? range.e.r - range.s.r + 1 : customMeta?.rows ?? 0;
    const rawCols = hasRef ? range.e.c - range.s.c + 1 : customMeta?.cols ?? 0;

    // If exported from Studio (_layout present), respect declared rows/cols even if sheet is partially blank
    const effectiveRawRows = customMeta?.rows ? Math.max(customMeta.rows, rawRows) : rawRows;
    const effectiveRawCols = customMeta?.cols ? Math.max(customMeta.cols, rawCols) : rawCols;

    if (effectiveRawRows <= 0 || effectiveRawCols <= 0) {
      warnings.push(`Sheet "${sheetName}" 为空，已跳过。`);
      return;
    }

    const rows = Math.min(Math.max(effectiveRawRows, 1), 8);
    const cols = Math.min(Math.max(effectiveRawCols, 1), 16);

    if (effectiveRawRows > 8 || effectiveRawCols > 16) {
      warnings.push(
        `Sheet "${sheetName}" 尺寸为 ${effectiveRawRows}×${effectiveRawCols}，已截取至 ${rows}层×${cols}列。`
      );
    }

    const matrix: (string | null)[][] = Array.from({ length: rows }, () =>
      Array.from({ length: cols }, () => null)
    );

    if (ws && hasRef) {
      const startRow = customMeta ? 0 : range.s.r;
      const startCol = customMeta ? 0 : range.s.c;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const addr = XLSX.utils.encode_cell({ r: startRow + r, c: startCol + c });
          const cellObj = ws[addr];
          if (cellObj && cellObj.v !== undefined && cellObj.v !== null) {
            const val = String(cellObj.v).trim();
            if (val) matrix[r][c] = val;
          }
        }
      }

      const merges = ws['!merges'] ?? [];
      for (const m of merges) {
        const startR = m.s.r - startRow;
        const startC = m.s.c - startCol;
        const endR = Math.min(m.e.r - startRow, rows - 1);
        const endC = Math.min(m.e.c - startCol, cols - 1);
        if (startR < 0 || startC < 0 || startR >= rows || startC >= cols) continue;
        const masterVal = matrix[startR][startC];
        mergedRegionCount += 1;
        for (let r = startR; r <= endR; r++) {
          for (let c = startC; c <= endC; c++) {
            matrix[r][c] = masterVal;
          }
        }
      }
    }

    const shelfId = customMeta?.shelfId
      ? sanitizeId(customMeta.shelfId, `shelf_${sheetIdx + 1}`)
      : sanitizeId(`shelf_${sheetIdx + 1}_${sheetName}`, `shelf_${sheetIdx + 1}`);

    let shelf: Shelf;
    if (customMeta) {
      shelf = {
        shelfId,
        name: customMeta.name || sheetName.trim() || `货架 ${sheetIdx + 1}`,
        zone: customMeta.zone ?? '定制陈列区',
        type: customMeta.type ?? 'island',
        shape: customMeta.shape ?? 'rect',
        rows,
        cols,
        posX: customMeta.posX ?? 0,
        posY: customMeta.posY ?? 0,
        posZ: customMeta.posZ ?? 0,
        rotationY: customMeta.rotationY ?? 0,
        ...(customMeta.radius !== undefined ? { radius: customMeta.radius } : {}),
        ...(customMeta.startAngle !== undefined ? { startAngle: customMeta.startAngle } : {}),
        ...(customMeta.sweepAngle !== undefined ? { sweepAngle: customMeta.sweepAngle } : {}),
        binWidth: customMeta.binWidth ?? 0.62,
        binHeight: customMeta.binHeight ?? 0.44,
        binDepth: customMeta.binDepth ?? 0.52,
      };
    } else {
      const placement = autoPlaceShelf(sheetIdx, sheetNames.length, rows, cols, sheetName);
      shelf = {
        shelfId,
        name: sheetName.trim() || `货架 ${sheetIdx + 1}`,
        rows,
        cols,
        ...placement,
      };
    }

    if (normalizeShelfShape(shelf.shape) !== 'rect') {
      roundOrArcCount += 1;
    }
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
          w: coords.w,
          h: shelf.binHeight,
          d: coords.d,
          facingAngle: coords.facingAngle,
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
    floorplan: parsedMeta?.floorplan,
    hasCustomLayout,
    roundOrArcCount,
    discoveredSkuCodes,
    unknownSkuCodes,
    crossShelfDuplicates,
    emptyCellCount,
    mergedRegionCount,
    warnings,
  };
}

/**
 * Generates a store-specific binding Excel workbook containing:
 * 1) One sheet per shelf (exact rows × cols or tiers × clockwise sectors)
 * 2) `_layout` metadata sheet preserving room dimensions & 3D coordinates/shapes
 * 3) `_填写说明` guide sheet
 */
export function buildStoreBindingWorkbook(
  bundle: StoreBundle,
  options?: { includeCurrentBindings?: boolean }
): XLSX.WorkBook {
  const includeBindings = options?.includeCurrentBindings ?? false;
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>(['_layout', '_填写说明']);

  const cellLookup = new Map<string, string>();
  if (includeBindings) {
    for (const c of bundle.layout.cells) {
      if (c.skuCode) {
        cellLookup.set(`${c.shelfId}__${c.row}__${c.col}`, c.skuCode);
      }
    }
  }

  const floorplan = bundle.layout.floorplan ?? DEFAULT_FLOORPLAN;
  const layoutMetaRows: (string | number)[][] = [
    ['metaKey', 'metaValue'],
    ['storeName', bundle.meta.name],
    ['widthMeters', floorplan.widthMeters],
    ['depthMeters', floorplan.depthMeters],
    ['wallHeight', floorplan.wallHeight],
    ['entranceSide', floorplan.entranceSide],
    [],
    [
      'sheetName',
      'shelfId',
      'name',
      'zone',
      'type',
      'shape',
      'rows',
      'cols',
      'posX',
      'posY',
      'posZ',
      'rotationY',
      'radius',
      'startAngle',
      'sweepAngle',
      'binWidth',
      'binHeight',
      'binDepth',
    ],
  ];

  bundle.layout.shelves.forEach((shelf, idx) => {
    const sheetName = sanitizeSheetName(shelf.name, usedNames, idx);
    const shape = normalizeShelfShape(shelf.shape);

    const aoa: string[][] = Array.from({ length: shelf.rows }, (_, r) =>
      Array.from({ length: shelf.cols }, (_, c) =>
        includeBindings ? cellLookup.get(`${shelf.shelfId}__${r}__${c}`) ?? '' : ''
      )
    );

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = Array.from({ length: shelf.cols }, () => ({ wch: 13 }));
    XLSX.utils.book_append_sheet(wb, ws, sheetName);

    layoutMetaRows.push([
      sheetName,
      shelf.shelfId,
      shelf.name,
      shelf.zone ?? '',
      shelf.type,
      shape,
      shelf.rows,
      shelf.cols,
      Number(shelf.posX.toFixed(3)),
      Number(shelf.posY.toFixed(3)),
      Number(shelf.posZ.toFixed(3)),
      Number(shelf.rotationY.toFixed(4)),
      shape === 'rect' ? '' : Number(getShelfRadius(shelf).toFixed(3)),
      shape === 'rect' ? '' : Number((shelf.startAngle ?? (shape === 'round' ? 0 : -Math.PI / 2)).toFixed(4)),
      shape === 'rect' ? '' : Number(getShelfSweepAngle(shelf).toFixed(4)),
      Number(shelf.binWidth.toFixed(3)),
      Number(shelf.binHeight.toFixed(3)),
      Number(shelf.binDepth.toFixed(3)),
    ]);
  });

  if (bundle.layout.shelves.length === 0) {
    const emptyWs = XLSX.utils.aoa_to_sheet([['', '', ''], ['', '', '']]);
    XLSX.utils.book_append_sheet(wb, emptyWs, '示例货架1');
  }

  const wsLayout = XLSX.utils.aoa_to_sheet(layoutMetaRows);
  XLSX.utils.book_append_sheet(wb, wsLayout, '_layout');

  const wsHelp = XLSX.utils.aoa_to_sheet([
    [`【${bundle.meta.name}】专属 3D 陈列绑品表填写说明`],
    ['1. 每个货架对应一个独立工作表（不含 _ 开头的工作表）。'],
    ['2. 行 = 货架层数（第 1 行为最顶层，往下依次降低）；列 = 缸格编号。'],
    ['3. 矩形货架：从左到右对应第 1~N 列；圆形/弧形岛台：从 12 点钟方向顺时针对应第 1~N 扇区。'],
    ['4. 在每个单元格中填入商品打秤码（如 ML101），合并单元格会自动展开，留空视为空缸。'],
    ['5. 请勿删除 `_layout` 工作表！导入系统时会自动依据 `_layout` 还原本门店精确 3D 坐标与圆岛/弧形造型。'],
  ]);
  XLSX.utils.book_append_sheet(wb, wsHelp, '_填写说明');

  return wb;
}

export async function exportStoreBindingExcel(
  bundle: StoreBundle,
  options?: { includeCurrentBindings?: boolean }
): Promise<FileDownloadResult> {
  const wb = buildStoreBindingWorkbook(bundle, options);
  const safeName = bundle.meta.name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 28) || '定制门店';
  const suffix = options?.includeCurrentBindings ? '当前绑品表' : '空白绑品模板';
  return downloadExcelWorkbook(wb, `${safeName}_${suffix}.xlsx`);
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

  const wsHelp = XLSX.utils.aoa_to_sheet([
    ['店中店棚格图导入填写说明（本 Sheet 以 _ 开头，导入时自动跳过）'],
    ['1. 每个非 _ 开头的工作表对应 1 组 3D 货架，工作表名称即为货架名称。'],
    ['2. 工作表中的每一行对应货架的每一层（从上到下），每一列对应一个缸格（从左到右）。'],
    ['3. 单元格内填写商品打秤码（如 ML101）；横向或纵向合并单元格会自动展开为对应缸数。'],
    ['4. 留空的单元格将识别为空白缸格（待绑码）。'],
    ['5. 如需保留特定门店的 3D 坐标与圆形/弧形货架，请在“3D 空间建模器”中导出专属绑品模板。'],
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
