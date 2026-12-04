import * as XLSX from 'xlsx';
import type {
  Cell,
  EntranceSide,
  FloorBlock,
  SaleRecord,
  Shelf,
  ShelfRowSpec,
  ShelfShape,
  ShelfType,
  Sku,
  StoreBundle,
  StoreFloorplan,
} from '../types/store';
import { getReferenceToday, offsetDateISO } from './demoData';
import {
  buildCellSlotCode,
  computeCellWorldCoords,
  DEFAULT_FLOORPLAN,
  getShelfGeometryMetrics,
  getShelfRadius,
  getShelfRowSpecs,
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
  importFormat: 'list' | 'matrix';
  shelves: Shelf[];
  cells: Cell[];
  floorplan?: StoreFloorplan;
  hasCustomLayout: boolean;
  roundOrArcCount: number;
  totalVolumeM3: number;
  discoveredSkuCodes: string[];
  discoveredSkus?: Sku[];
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
  let floorBlocks: FloorBlock[] | undefined;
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
      widthMeters = Math.max(3, Math.min(60, toFiniteNumber(row[1], widthMeters)));
      foundRoomMeta = true;
    } else if (c0 === 'depthMeters') {
      depthMeters = Math.max(3, Math.min(60, toFiniteNumber(row[1], depthMeters)));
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
    } else if (c0 === 'floorBlocksJson') {
      try {
        const parsed = JSON.parse(String(row[1] ?? ''));
        if (Array.isArray(parsed)) {
          floorBlocks = parsed as FloorBlock[];
          foundRoomMeta = true;
        }
      } catch {
        // ignore invalid JSON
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
      const rowSpecsIdx = idxOf('rowSpecsJson');
      let parsedRowSpecs: ShelfRowSpec[] | undefined;
      if (rowSpecsIdx >= 0 && row[rowSpecsIdx]) {
        try {
          const parsed = JSON.parse(String(row[rowSpecsIdx]));
          if (Array.isArray(parsed) && parsed.length > 0) {
            parsedRowSpecs = parsed as ShelfRowSpec[];
          }
        } catch {
          // ignore malformed rowSpecsJson
        }
      }

      shelfMetaBySheet.set(sheetName, {
        sheetName,
        shelfId: String(row[idxOf('shelfId')] ?? '').trim() || undefined,
        name: String(row[idxOf('name')] ?? '').trim() || sheetName,
        zone: String(row[idxOf('zone')] ?? '').trim() || undefined,
        type,
        shape,
        rows: Math.max(1, Math.min(8, Math.round(toFiniteNumber(row[idxOf('rows')], 3)))),
        cols: Math.max(1, Math.min(16, Math.round(toFiniteNumber(row[idxOf('cols')], 6)))),
        ...(parsedRowSpecs ? { rowSpecs: parsedRowSpecs } : {}),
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
        binWidth: Math.max(0.25, Math.min(1.8, toFiniteNumber(row[idxOf('binWidth')], 0.62))),
        binHeight: Math.max(0.2, Math.min(1.2, toFiniteNumber(row[idxOf('binHeight')], 0.44))),
        binDepth: Math.max(0.2, Math.min(1.2, toFiniteNumber(row[idxOf('binDepth')], 0.52))),
      });
    }
  }

  return {
    floorplan: foundRoomMeta
      ? { widthMeters, depthMeters, wallHeight, entranceSide, ...(floorBlocks ? { floorBlocks } : {}) }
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
  existingSkus: Sku[],
  currentBundle?: StoreBundle
): Promise<LayoutImportPreview> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });

  const knownSkuSet = new Set(existingSkus.map((s) => s.code));
  const warnings: string[] = [];

  // Read optional _layout metadata sheet (exported from 3D Store Studio)
  const layoutSheet = wb.Sheets['_layout'];
  const parsedMeta = layoutSheet ? parseLayoutMetaSheet(layoutSheet) : null;
  const hasCustomLayout = Boolean(parsedMeta && parsedMeta.shelfMetaBySheet.size > 0);

  // Detect LIST-BASED binding sheet (`格位绑品清单` or any first non-_ sheet containing 格位号 / 打秤码 header)
  const listSheetName = wb.SheetNames.find((name) => {
    const trimmed = name.trim();
    if (trimmed === '格位绑品清单' || trimmed === '格位绑定清单') return true;
    if (trimmed.startsWith('_')) return false;
    const ws = wb.Sheets[name];
    if (!ws) return false;
    const firstRow = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, range: 0, defval: '' })[0];
    if (!Array.isArray(firstRow)) return false;
    const joined = firstRow.map((x) => String(x ?? '').trim()).join('|');
    return (joined.includes('格位号') || joined.includes('货架ID')) && joined.includes('打秤码');
  });

  if (listSheetName) {
    const wsList = wb.Sheets[listSheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wsList, { defval: '' });

    const pick = (row: Record<string, unknown>, keys: string[]): unknown => {
      for (const k of Object.keys(row)) {
        const norm = k.trim().toLowerCase();
        if (keys.some((c) => norm === c || norm.includes(c))) return row[k];
      }
      return '';
    };

    // Build shelf map from _layout meta (preferred) or currentBundle fallback
    const shelfById = new Map<string, Shelf>();
    const shelfByName = new Map<string, Shelf>();

    if (parsedMeta && parsedMeta.shelfMetaBySheet.size > 0) {
      let idx = 0;
      for (const meta of parsedMeta.shelfMetaBySheet.values()) {
        const sid = meta.shelfId
          ? sanitizeId(meta.shelfId, `shelf_${idx + 1}`)
          : sanitizeId(`shelf_${idx + 1}`, `shelf_${idx + 1}`);
        const built: Shelf = {
          shelfId: sid,
          name: meta.name || meta.sheetName || `货架 ${idx + 1}`,
          zone: meta.zone ?? '定制陈列区',
          type: meta.type ?? 'island',
          shape: meta.shape ?? 'rect',
          rows: meta.rows ?? 3,
          cols: meta.cols ?? 6,
          ...(meta.rowSpecs ? { rowSpecs: meta.rowSpecs } : {}),
          posX: meta.posX ?? 0,
          posY: meta.posY ?? 0,
          posZ: meta.posZ ?? 0,
          rotationY: meta.rotationY ?? 0,
          ...(meta.radius !== undefined ? { radius: meta.radius } : {}),
          ...(meta.startAngle !== undefined ? { startAngle: meta.startAngle } : {}),
          ...(meta.sweepAngle !== undefined ? { sweepAngle: meta.sweepAngle } : {}),
          binWidth: meta.binWidth ?? 0.62,
          binHeight: meta.binHeight ?? 0.44,
          binDepth: meta.binDepth ?? 0.52,
        };
        shelfById.set(sid, built);
        shelfByName.set(built.name, built);
        idx += 1;
      }
    } else if (currentBundle) {
      for (const s of currentBundle.layout.shelves) {
        const clone: Shelf = {
          ...s,
          ...(s.rowSpecs ? { rowSpecs: s.rowSpecs.map((r) => ({ ...r, ...(r.cellWidths ? { cellWidths: [...r.cellWidths] } : {}) })) } : {}),
        };
        shelfById.set(clone.shelfId, clone);
        shelfByName.set(clone.name, clone);
      }
    }

    // Group parsed list entries by shelfId -> row -> col
    interface ParsedSlotEntry {
      shelfId: string;
      shelfName: string;
      row: number;
      col: number;
      slotCode: string;
      wM?: number;
      hM?: number;
      dM?: number;
      skuCode: string | null;
      skuName: string;
      skuCategory: string;
    }

    const parsedEntries: ParsedSlotEntry[] = [];
    const discoveredSkuMap = new Map<string, Sku>();

    for (const row of rows) {
      const rawShelfId = String(pick(row, ['货架id', 'shelfid']) ?? '').trim();
      const rawShelfName = String(pick(row, ['货架名称', '货架名', 'shelf']) ?? '').trim();
      const rawSlotCode = String(pick(row, ['格位号', 'slot']) ?? '').trim();
      if (!rawShelfId && !rawShelfName && !rawSlotCode) continue;

      let matchedShelf =
        (rawShelfId ? shelfById.get(rawShelfId) : undefined) ??
        (rawShelfName ? shelfByName.get(rawShelfName) : undefined);

      const resolvedShelfId =
        matchedShelf?.shelfId ??
        sanitizeId(rawShelfId || rawShelfName, `shelf_${shelfById.size + 1}`);
      const resolvedShelfName = matchedShelf?.name ?? (rawShelfName || resolvedShelfId);

      if (!matchedShelf) {
        const placement = autoPlaceShelf(shelfById.size, Math.max(1, shelfById.size + 1), 3, 4, resolvedShelfName);
        matchedShelf = {
          shelfId: resolvedShelfId,
          name: resolvedShelfName,
          rows: 1,
          cols: 1,
          ...placement,
        };
        shelfById.set(resolvedShelfId, matchedShelf);
        shelfByName.set(resolvedShelfName, matchedShelf);
      }

      const rawRowNum = Number(pick(row, ['层号', 'row', '层级']));
      const rawColNum = Number(pick(row, ['格序号', '列号', 'col', '格位序号']));
      const rowIdx = Number.isFinite(rawRowNum) && rawRowNum >= 1 ? Math.round(rawRowNum) - 1 : 0;
      const colIdx = Number.isFinite(rawColNum) && rawColNum >= 1 ? Math.round(rawColNum) - 1 : 0;

      const rawWcm = Number(pick(row, ['宽(cm)', '宽度', 'width']));
      const rawHcm = Number(pick(row, ['高(cm)', '高度', 'height']));
      const rawDcm = Number(pick(row, ['深(cm)', '深度', 'depth']));

      const rawSku = String(pick(row, ['打秤码', 'sku', '商品编码', '编码']) ?? '')
        .trim()
        .replace(/\s+/g, '');
      const skuName = String(pick(row, ['商品名称', '品名']) ?? '').trim();
      const skuCategory = String(pick(row, ['品类', '分类']) ?? '').trim();

      if (rawSku && (skuName || skuCategory)) {
        discoveredSkuMap.set(rawSku, {
          code: rawSku,
          name: skuName || rawSku,
          category: skuCategory || '未分类',
        });
      }

      parsedEntries.push({
        shelfId: resolvedShelfId,
        shelfName: resolvedShelfName,
        row: Math.max(0, Math.min(7, rowIdx)),
        col: Math.max(0, Math.min(15, colIdx)),
        slotCode: rawSlotCode,
        wM: Number.isFinite(rawWcm) && rawWcm >= 15 && rawWcm <= 300 ? Number((rawWcm / 100).toFixed(3)) : undefined,
        hM: Number.isFinite(rawHcm) && rawHcm >= 15 && rawHcm <= 150 ? Number((rawHcm / 100).toFixed(3)) : undefined,
        dM: Number.isFinite(rawDcm) && rawDcm >= 15 && rawDcm <= 150 ? Number((rawDcm / 100).toFixed(3)) : undefined,
        skuCode: rawSku || null,
        skuName,
        skuCategory,
      });
    }

    // Reconstruct per-row specs for each shelf from the imported list (honoring any edited L×W×H in Excel!)
    const entriesByShelf = new Map<string, ParsedSlotEntry[]>();
    for (const e of parsedEntries) {
      const list = entriesByShelf.get(e.shelfId) ?? [];
      list.push(e);
      entriesByShelf.set(e.shelfId, list);
    }

    const shelves: Shelf[] = [];
    const cells: Cell[] = [];
    const discoveredSet = new Set<string>();
    const skuToShelves = new Map<string, Set<string>>();
    let emptyCellCount = 0;
    let roundOrArcCount = 0;
    let totalVolumeM3 = 0;

    for (const shelf of shelfById.values()) {
      const slotList = entriesByShelf.get(shelf.shelfId);
      if (slotList && slotList.length > 0) {
        const byRow = new Map<number, ParsedSlotEntry[]>();
        let maxRowIdx = 0;
        for (const item of slotList) {
          if (item.row > maxRowIdx) maxRowIdx = item.row;
          const arr = byRow.get(item.row) ?? [];
          arr.push(item);
          byRow.set(item.row, arr);
        }

        const totalRows = Math.max(1, Math.min(8, maxRowIdx + 1));
        const existingSpecs = getShelfRowSpecs(shelf);
        const rebuiltSpecs: ShelfRowSpec[] = [];

        for (let r = 0; r < totalRows; r++) {
          const rowItems = (byRow.get(r) ?? []).sort((a, b) => a.col - b.col);
          const fallbackSpec = existingSpecs[r] ?? {
            cols: shelf.cols,
            binHeight: shelf.binHeight,
            binDepth: shelf.binDepth,
          };
          if (rowItems.length === 0) {
            rebuiltSpecs.push(fallbackSpec);
            continue;
          }
          const rowCols = Math.max(1, Math.min(16, rowItems.length));
          const heights = rowItems.map((i) => i.hM ?? fallbackSpec.binHeight);
          const depths = rowItems.map((i) => i.dM ?? fallbackSpec.binDepth);
          const widths = rowItems.map((i) => i.wM ?? shelf.binWidth);
          const rowH = heights[0] ?? fallbackSpec.binHeight;
          const rowD = depths[0] ?? fallbackSpec.binDepth;
          const allSameW = widths.every((w) => Math.abs(w - widths[0]) < 0.005);
          const allSameH = heights.every((h) => Math.abs(h - heights[0]) < 0.005);
          const allSameD = depths.every((d) => Math.abs(d - depths[0]) < 0.005);

          rebuiltSpecs.push({
            cols: rowCols,
            binHeight: rowH,
            binDepth: rowD,
            ...(!allSameW || rowItems.some((i) => i.wM !== undefined) ? { cellWidths: widths } : {}),
            ...(!allSameH ? { cellHeights: heights } : {}),
            ...(!allSameD ? { cellDepths: depths } : {}),
          });
        }

        const updatedShelf: Shelf = {
          ...shelf,
          rows: totalRows,
          cols: Math.max(...rebuiltSpecs.map((s) => s.cols)),
          rowSpecs: rebuiltSpecs,
        };
        if (normalizeShelfShape(updatedShelf.shape) !== 'rect') {
          roundOrArcCount += 1;
        }
        shelves.push(updatedShelf);

        for (let r = 0; r < totalRows; r++) {
          const rowItems = (byRow.get(r) ?? []).sort((a, b) => a.col - b.col);
          const spec = rebuiltSpecs[r];
          for (let c = 0; c < spec.cols; c++) {
            const matchedItem = rowItems[c];
            const skuCode = matchedItem?.skuCode ?? null;
            if (!skuCode) {
              emptyCellCount += 1;
            } else {
              discoveredSet.add(skuCode);
              let set = skuToShelves.get(skuCode);
              if (!set) {
                set = new Set<string>();
                skuToShelves.set(skuCode, set);
              }
              set.add(updatedShelf.name);
            }

            const coords = computeCellWorldCoords(updatedShelf, r, c);
            const finalW = matchedItem?.wM ?? coords.w;
            const finalH = matchedItem?.hM ?? coords.h;
            const finalD = matchedItem?.dM ?? coords.d;
            const vol = Number((finalW * finalH * finalD).toFixed(4));
            totalVolumeM3 += vol;

            cells.push({
              cellId: `${updatedShelf.shelfId}_r${r}_c${c}`,
              slotCode: matchedItem?.slotCode || buildCellSlotCode(updatedShelf, r, c),
              shelfId: updatedShelf.shelfId,
              row: r,
              col: c,
              x: coords.x,
              y: coords.y,
              z: coords.z,
              w: finalW,
              h: finalH,
              d: finalD,
              volume: vol,
              facingAngle: coords.facingAngle,
              skuCode,
            });
          }
        }
      }
    }

    const discoveredSkuCodes = Array.from(discoveredSet);
    const unknownSkuCodes = discoveredSkuCodes.filter((code) => !knownSkuSet.has(code));
    const crossShelfDuplicates = Array.from(skuToShelves.entries())
      .filter(([, set]) => set.size > 1)
      .map(([code, set]) => ({ code, shelves: Array.from(set) }));

    if (cells.length > 600) {
      warnings.push(`总格位数 ${cells.length} 超过单店 600 格上限，已截取前 600 格。`);
    }

    return {
      fileName: file.name,
      importFormat: 'list',
      shelves,
      cells: cells.slice(0, 600),
      floorplan: parsedMeta?.floorplan ?? currentBundle?.layout.floorplan,
      hasCustomLayout: hasCustomLayout || Boolean(currentBundle),
      roundOrArcCount,
      totalVolumeM3: Number(totalVolumeM3.toFixed(3)),
      discoveredSkuCodes,
      discoveredSkus: Array.from(discoveredSkuMap.values()),
      unknownSkuCodes,
      crossShelfDuplicates,
      emptyCellCount,
      mergedRegionCount: 0,
      warnings,
    };
  }

  // Fallback: Matrix-style Excel workbook (1 sheet = 1 shelf, merged cells expanded)
  const shelves: Shelf[] = [];
  const cells: Cell[] = [];
  const discoveredSet = new Set<string>();
  const skuToShelves = new Map<string, Set<string>>();

  let emptyCellCount = 0;
  let mergedRegionCount = 0;
  let roundOrArcCount = 0;
  let totalVolumeM3 = 0;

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
        ...(customMeta.rowSpecs ? { rowSpecs: customMeta.rowSpecs } : {}),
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

    const rowSpecs = getShelfRowSpecs(shelf);
    for (let r = 0; r < rowSpecs.length; r++) {
      const rowCols = rowSpecs[r].cols;
      for (let c = 0; c < rowCols; c++) {
        const rawCode = matrix[r]?.[c] ?? null;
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
        const vol = Number((coords.w * coords.h * coords.d).toFixed(4));
        totalVolumeM3 += vol;
        cells.push({
          cellId: `${shelfId}_r${r}_c${c}`,
          slotCode: buildCellSlotCode(shelf, r, c),
          shelfId,
          row: r,
          col: c,
          x: coords.x,
          y: coords.y,
          z: coords.z,
          w: coords.w,
          h: coords.h,
          d: coords.d,
          volume: vol,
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
    importFormat: 'matrix',
    shelves,
    cells: cells.slice(0, 600),
    floorplan: parsedMeta?.floorplan,
    hasCustomLayout,
    roundOrArcCount,
    totalVolumeM3: Number(totalVolumeM3.toFixed(3)),
    discoveredSkuCodes,
    unknownSkuCodes,
    crossShelfDuplicates,
    emptyCellCount,
    mergedRegionCount,
    warnings,
  };
}

/**
 * Generates a store-specific LIST-BASED binding Excel workbook (compatible with variable per-row
 * bin counts & custom L×W×H dimensions):
 * 1) Sheet 1: `格位绑品清单` (1 row = 1 physical slot with unique slotCode, W×H×D cm, Volume L, and SKU code column)
 * 2) `_layout` metadata sheet preserving room dimensions, floorBlocks, 3D coordinates, and rowSpecsJson
 * 3) `_填写说明` guide sheet
 */
export function buildStoreBindingWorkbook(
  bundle: StoreBundle,
  options?: { includeCurrentBindings?: boolean }
): XLSX.WorkBook {
  const includeBindings = options?.includeCurrentBindings ?? false;
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>(['格位绑品清单', '_layout', '_填写说明']);

  const cellLookup = new Map<string, Cell>();
  for (const c of bundle.layout.cells) {
    cellLookup.set(`${c.shelfId}__${c.row}__${c.col}`, c);
  }
  const skuLookup = new Map<string, Sku>(bundle.layout.skus.map((s) => [s.code, s]));

  const listRows: (string | number)[][] = [
    [
      '格位号',
      '货架ID',
      '货架名称',
      '层号(从上到下)',
      '格序号',
      '宽(cm)',
      '高(cm)',
      '深(cm)',
      '体积(L)',
      '打秤码(填写此列)',
      '商品名称(可选)',
      '品类(可选)',
    ],
  ];

  const floorplan = bundle.layout.floorplan ?? DEFAULT_FLOORPLAN;
  const layoutMetaRows: (string | number)[][] = [
    ['metaKey', 'metaValue'],
    ['storeName', bundle.meta.name],
    ['storeCode', bundle.meta.storeCode ?? ''],
    ['widthMeters', floorplan.widthMeters],
    ['depthMeters', floorplan.depthMeters],
    ['wallHeight', floorplan.wallHeight],
    ['entranceSide', floorplan.entranceSide],
    ['floorBlocksJson', JSON.stringify(floorplan.floorBlocks ?? [])],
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
      'rowSpecsJson',
    ],
  ];

  bundle.layout.shelves.forEach((shelf, idx) => {
    const sheetName = sanitizeSheetName(shelf.name, usedNames, idx);
    const shape = normalizeShelfShape(shelf.shape);
    const metrics = getShelfGeometryMetrics(shelf);

    for (const tier of metrics.tiers) {
      for (let c = 0; c < tier.cols; c++) {
        const existing = cellLookup.get(`${shelf.shelfId}__${tier.row}__${c}`);
        const w = existing?.w ?? tier.cellWidths[c] ?? shelf.binWidth;
        const h = existing?.h ?? tier.binHeight;
        const d = existing?.d ?? tier.binDepth;
        const volLiters = Math.round(w * h * d * 1000);
        const slotCode = existing?.slotCode || buildCellSlotCode(shelf, tier.row, c);
        const boundCode = includeBindings ? existing?.skuCode ?? '' : '';
        const skuInfo = boundCode ? skuLookup.get(boundCode) : undefined;

        listRows.push([
          slotCode,
          shelf.shelfId,
          shelf.name,
          tier.row + 1,
          c + 1,
          Math.round(w * 100),
          Math.round(h * 100),
          Math.round(d * 100),
          volLiters,
          boundCode,
          skuInfo?.name ?? '',
          skuInfo?.category ?? '',
        ]);
      }
    }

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
      shape === 'rect'
        ? ''
        : Number((shelf.startAngle ?? (shape === 'round' ? 0 : -Math.PI / 2)).toFixed(4)),
      shape === 'rect' ? '' : Number(getShelfSweepAngle(shelf).toFixed(4)),
      Number(shelf.binWidth.toFixed(3)),
      Number(shelf.binHeight.toFixed(3)),
      Number(shelf.binDepth.toFixed(3)),
      shelf.rowSpecs ? JSON.stringify(shelf.rowSpecs) : '',
    ]);
  });

  const wsList = XLSX.utils.aoa_to_sheet(listRows);
  wsList['!cols'] = [
    { wch: 14 },
    { wch: 18 },
    { wch: 22 },
    { wch: 14 },
    { wch: 8 },
    { wch: 9 },
    { wch: 9 },
    { wch: 9 },
    { wch: 10 },
    { wch: 18 },
    { wch: 16 },
    { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, wsList, '格位绑品清单');

  const wsLayout = XLSX.utils.aoa_to_sheet(layoutMetaRows);
  XLSX.utils.book_append_sheet(wb, wsLayout, '_layout');

  const wsHelp = XLSX.utils.aoa_to_sheet([
    [`【${bundle.meta.name}】3D 棚格清单式绑品表填写说明`],
    ['1. 请在「格位绑品清单」工作表的「打秤码(填写此列)」中填入每个格位对应的商品打秤码，留空即为空格。'],
    ['2. 系统已按 3D 建模器里的分层规格生成每个格位的精确 宽/高/深(cm) 与 体积(L)，支持同组货架每层不同格数（如顶3/中5/底2大高深格）。'],
    ['3. 如需在 Excel 里直接调整个别格子的物理尺寸，直接改 宽(cm)/高(cm)/深(cm) 即可，导回系统会自动更新 3D 尺寸并按体积重算坪效！'],
    ['4. 请勿删除 `_layout` 工作表，它保存了本门店的 3D 坐标、不规则底图拼块与货架朝向。'],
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
  const suffix = options?.includeCurrentBindings ? '当前清单绑品表' : '空白清单绑品模板';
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
