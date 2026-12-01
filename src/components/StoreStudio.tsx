import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Check,
  CircleDot,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCheck2,
  FileSpreadsheet,
  Grid3X3,
  ImagePlus,
  Layers,
  LayoutGrid,
  Magnet,
  Maximize2,
  Plus,
  RotateCw,
  Save,
  Sparkles,
  SplitSquareHorizontal,
  Trash2,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  createBlankStoreBundle,
  populateMockMerchandisingAndSales,
} from '../domain/demoData';
import { calculateEfficiencyReport } from '../domain/efficiency';
import { exportStoreBindingExcel } from '../domain/excelParser';
import {
  DEFAULT_FLOORPLAN,
  getShelfRadius,
  getShelfSweepAngle,
  normalizeShelfShape,
  rebuildCellsForShelves,
} from '../domain/geometry';
import type { FileDownloadResult } from '../lib/fileDownload';
import {
  deleteGlbAsset,
  exportStorePackage,
  saveGlbAsset,
} from '../lib/localStoreVault';
import type {
  EntranceSide,
  FloorBlock,
  FloorBlockKind,
  GlbShellMeta,
  Shelf,
  ShelfShape,
  ShelfType,
  StoreBundle,
  StoreFloorplan,
} from '../types/store';
import { FileDownloadGuideModal } from './FileDownloadGuideModal';
import { StoreScene3D } from './StoreScene3D';
import sampleAtriumUrl from '../assets/images/atrium_round_floorplan_1796132857328.jpg';
import sampleBoutiqueUrl from '../assets/images/boutique_dual_island_1796132857047.jpg';

const SAMPLE_BLUEPRINTS = [
  {
    id: 'sample-atrium',
    title: '中庭圆岛店 3ds Max 图',
    subtitle: '12m × 9m · 含 360° 圆岛 + 弧形端头',
    fileName: '3dsMax_中庭圆岛店_12x9m.jpg',
    url: sampleAtriumUrl,
    width: '12',
    depth: '9',
    notes: '北墙2排靠墙架、左墙1排货架、中央大型360度8扇区圆形岛台、右侧180度弧形端头展台',
  },
  {
    id: 'sample-boutique',
    title: 'L型双岛精品店 3ds Max 图',
    subtitle: '10m × 8m · L型墙架 + 双岛 + 迷你圆台',
    fileName: '3dsMax_L型双岛店_10x8m.jpg',
    url: sampleBoutiqueUrl,
    width: '10',
    depth: '8',
    notes: '北墙与西墙L型靠墙货架、中间2排平行双面中岛柜、右下入口处1个小型圆形促销堆头',
  },
] as const;

interface StoreStudioProps {
  bundle: StoreBundle;
  glbBuffer: ArrayBuffer | null;
  onGlbBufferChange: (buffer: ArrayBuffer | null) => void;
  onSaveAndEnterWorkspace: (nextBundle: StoreBundle) => void;
  onCreateNewStore: (newBundle: StoreBundle) => void;
  onBackToHub?: () => void;
}

type LeftTab = 'library' | 'blocks' | 'ai' | 'glb';
type StudioViewLayout = 'split' | '2d' | '3d';

interface AiInferShelfRaw {
  name?: string;
  zone?: string;
  type?: string;
  shape?: string;
  rows?: number;
  cols?: number;
  posX?: number;
  posZ?: number;
  rotationDeg?: number;
  radius?: number;
}

interface AiInferResponse {
  widthMeters?: number;
  depthMeters?: number;
  entranceSide?: EntranceSide;
  reasoning?: string;
  shelves?: AiInferShelfRaw[];
  error?: string;
}

const FIXTURE_TEMPLATES: {
  id: string;
  title: string;
  desc: string;
  type: ShelfType;
  shape: ShelfShape;
  rows: number;
  cols: number;
  radius?: number;
  sweepAngle?: number;
  binWidth: number;
  binHeight: number;
  binDepth: number;
}[] = [
  {
    id: 'tpl-wall',
    title: '靠墙直排架',
    desc: '4 层 × 6 列 · 24 缸',
    type: 'wall',
    shape: 'rect',
    rows: 4,
    cols: 6,
    binWidth: 0.62,
    binHeight: 0.44,
    binDepth: 0.54,
  },
  {
    id: 'tpl-island',
    title: '中岛直排柜',
    desc: '3 层 × 6 列 · 18 缸',
    type: 'island',
    shape: 'rect',
    rows: 3,
    cols: 6,
    binWidth: 0.62,
    binHeight: 0.44,
    binDepth: 0.5,
  },
  {
    id: 'tpl-endcap',
    title: '矩形端头架',
    desc: '3 层 × 4 列 · 12 缸',
    type: 'endcap',
    shape: 'rect',
    rows: 3,
    cols: 4,
    binWidth: 0.6,
    binHeight: 0.44,
    binDepth: 0.5,
  },
  {
    id: 'tpl-round',
    title: '圆形 360° 岛台',
    desc: '3 层 × 8 扇区 · 24 缸',
    type: 'island',
    shape: 'round',
    rows: 3,
    cols: 8,
    radius: 1.5,
    sweepAngle: Math.PI * 2,
    binWidth: 0.6,
    binHeight: 0.42,
    binDepth: 0.48,
  },
  {
    id: 'tpl-arc',
    title: '弧形 180° 端头',
    desc: '3 层 × 5 扇区 · 15 缸',
    type: 'endcap',
    shape: 'arc',
    rows: 3,
    cols: 5,
    radius: 1.25,
    sweepAngle: Math.PI,
    binWidth: 0.56,
    binHeight: 0.42,
    binDepth: 0.46,
  },
];

function radToDeg(rad: number): number {
  return Math.round((rad * 180) / Math.PI);
}

function degToRad(deg: number): number {
  return Number(((deg * Math.PI) / 180).toFixed(4));
}

function compressImageSourceToDataUrl(
  src: string,
  maxDim = 1024
): Promise<{ dataUrl: string; base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onerror = () => reject(new Error('图片格式无法解码'));
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('无法初始化图片画布'));
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const mimeType = 'image/jpeg';
      const dataUrl = canvas.toDataURL(mimeType, 0.72);
      const base64 = dataUrl.split(',')[1] || '';
      resolve({ dataUrl, base64, mimeType });
    };
    img.src = src;
  });
}

function compressImageToDataUrl(
  file: File,
  maxDim = 1024
): Promise<{ dataUrl: string; base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      compressImageSourceToDataUrl(String(reader.result || ''), maxDim)
        .then(resolve)
        .catch(reject);
    };
    reader.readAsDataURL(file);
  });
}

function describeArcWedgePath(
  outerR: number,
  innerR: number,
  startAngle: number,
  sweepAngle: number
): string {
  // SVG coordinates: x = sin(a)*r, y = cos(a)*r (since +Z points downward in SVG 2D top-down plan)
  const endAngle = startAngle + sweepAngle;
  const x1 = Math.sin(startAngle) * outerR;
  const y1 = Math.cos(startAngle) * outerR;
  const x2 = Math.sin(endAngle) * outerR;
  const y2 = Math.cos(endAngle) * outerR;
  const x3 = Math.sin(endAngle) * innerR;
  const y3 = Math.cos(endAngle) * innerR;
  const x4 = Math.sin(startAngle) * innerR;
  const y4 = Math.cos(startAngle) * innerR;
  const largeArc = sweepAngle > Math.PI ? 1 : 0;
  // In screen space (+x right, +y down), increasing angle goes from (0,+R) toward (+R,0) which is CCW (sweep=0)
  return `M ${x1} ${y1} A ${outerR} ${outerR} 0 ${largeArc} 0 ${x2} ${y2} L ${x3} ${y3} A ${innerR} ${innerR} 0 ${largeArc} 1 ${x4} ${y4} Z`;
}

export const StoreStudio: React.FC<StoreStudioProps> = ({
  bundle,
  glbBuffer,
  onGlbBufferChange,
  onSaveAndEnterWorkspace,
  onCreateNewStore,
  onBackToHub,
}) => {
  // Editable draft copy of active store
  const [storeName, setStoreName] = useState(bundle.meta.name);
  const [floorplan, setFloorplan] = useState<StoreFloorplan>(() => ({
    ...DEFAULT_FLOORPLAN,
    ...(bundle.layout.floorplan ?? {}),
  }));
  const [shelves, setShelves] = useState<Shelf[]>(() => bundle.layout.shelves.map((s) => ({ ...s })));
  const [undoStack, setUndoStack] = useState<{ shelves: Shelf[]; floorplan: StoreFloorplan }[]>([]);
  const [selectedShelfId, setSelectedShelfId] = useState<string | null>(
    () => bundle.layout.shelves[0]?.shelfId ?? null
  );
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);

  // Inline editable 2D canvas dimension inputs (synced with floorplan)
  const [widthInputText, setWidthInputText] = useState(() =>
    String((bundle.layout.floorplan?.widthMeters ?? DEFAULT_FLOORPLAN.widthMeters).toFixed(1))
  );
  const [depthInputText, setDepthInputText] = useState(() =>
    String((bundle.layout.floorplan?.depthMeters ?? DEFAULT_FLOORPLAN.depthMeters).toFixed(1))
  );
  const widthInputRef = useRef<HTMLInputElement | null>(null);
  const depthInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setWidthInputText(Number(floorplan.widthMeters.toFixed(1)).toString());
  }, [floorplan.widthMeters]);

  useEffect(() => {
    setDepthInputText(Number(floorplan.depthMeters.toFixed(1)).toString());
  }, [floorplan.depthMeters]);

  // Sync draft when user switches stores
  useEffect(() => {
    setStoreName(bundle.meta.name);
    setFloorplan({ ...DEFAULT_FLOORPLAN, ...(bundle.layout.floorplan ?? {}) });
    setShelves(bundle.layout.shelves.map((s) => ({ ...s })));
    setSelectedShelfId(bundle.layout.shelves[0]?.shelfId ?? null);
    setSelectedBlockId(null);
    setUndoStack([]);
  }, [bundle.meta.id]);

  // Studio UI controls
  const [leftTab, setLeftTab] = useState<LeftTab>('library');
  const [viewLayout, setViewLayout] = useState<StudioViewLayout>('split');
  const [snapGrid, setSnapGrid] = useState(true);
  const [cameraSeq, setCameraSeq] = useState(0);
  const [canvasZoom, setCanvasZoom] = useState(1);
  const [canvasPan, setCanvasPan] = useState<{ x: number; z: number }>({ x: 0, z: 0 });
  const [activeResizeEdge, setActiveResizeEdge] = useState<string | null>(null);
  const frozenBaseVbRef = useRef<{ width: number; depth: number } | null>(null);

  // AI floorplan inference state
  const [aiImagePayload, setAiImagePayload] = useState<{
    fileName: string;
    dataUrl: string;
    base64: string;
    mimeType: string;
  } | null>(null);
  const [aiWidthHint, setAiWidthHint] = useState('');
  const [aiDepthHint, setAiDepthHint] = useState('');
  const [aiNotes, setAiNotes] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiReasoning, setAiReasoning] = useState<string | null>(null);

  // Status & Download modal
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [downloadGuide, setDownloadGuide] = useState<FileDownloadResult | null>(null);

  // Guardrail modals for protecting existing floorplans & bound SKUs
  const [saveGuardMode, setSaveGuardMode] = useState<null | 'save' | 'mock'>(null);
  const [aiOverwriteGuardOpen, setAiOverwriteGuardOpen] = useState(false);

  // SVG 2D drag, wall-resize, floor-block drag & pan refs
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    shelfId: string;
    startClientX: number;
    startClientY: number;
    origPosX: number;
    origPosZ: number;
    pushedUndo: boolean;
  } | null>(null);
  const blockDragRef = useRef<{
    blockId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origZ: number;
    pushedUndo: boolean;
  } | null>(null);
  const roomResizeRef = useRef<{
    edge: 'east' | 'west' | 'south' | 'north' | 'se';
    startClientX: number;
    startClientY: number;
    origWidth: number;
    origDepth: number;
    pushedUndo: boolean;
  } | null>(null);
  const panRef = useRef<{
    startClientX: number;
    startClientY: number;
    origPanX: number;
    origPanZ: number;
    moved: boolean;
  } | null>(null);

  const pushUndoSnapshot = useCallback(
    (currShelves: Shelf[], currFloorplan: StoreFloorplan) => {
      setUndoStack((prev) => [
        ...prev.slice(-19),
        {
          shelves: currShelves.map((s) => ({ ...s })),
          floorplan: { ...currFloorplan },
        },
      ]);
    },
    []
  );

  const handleUndo = () => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setShelves(last.shelves);
      setFloorplan(last.floorplan);
      return prev.slice(0, -1);
    });
  };

  // Recompute live cells (preserving existing SKU bindings per slot)
  const liveCells = useMemo(
    () => rebuildCellsForShelves(shelves, bundle.layout.cells),
    [shelves, bundle.layout.cells]
  );

  const draftBundle = useMemo<StoreBundle>(
    () => ({
      ...bundle,
      meta: {
        ...bundle.meta,
        name: storeName.trim() || bundle.meta.name,
        shelfCount: shelves.length,
        cellCount: liveCells.length,
      },
      layout: {
        ...bundle.layout,
        floorplan,
        shelves,
        cells: liveCells,
      },
    }),
    [bundle, storeName, floorplan, shelves, liveCells]
  );

  // Compute lightweight efficiency report so already-bound bins preview their semantic colors
  const liveReport = useMemo(() => {
    const dates = bundle.sales.map((s) => s.date).sort();
    return calculateEfficiencyReport({
      shelves,
      cells: liveCells,
      skus: bundle.layout.skus,
      sales: bundle.sales,
      dateFrom: dates[0] ?? '2026-01-01',
      dateTo: dates[dates.length - 1] ?? '2026-12-31',
      config: bundle.meta.config,
    });
  }, [shelves, liveCells, bundle.layout.skus, bundle.sales, bundle.meta.config]);

  const selectedShelf = useMemo(
    () => shelves.find((s) => s.shelfId === selectedShelfId) ?? null,
    [shelves, selectedShelfId]
  );

  const selectedBlock = useMemo(
    () => (floorplan.floorBlocks ?? []).find((b) => b.id === selectedBlockId) ?? null,
    [floorplan.floorBlocks, selectedBlockId]
  );

  // Irregular floorplan block helpers
  const handleAddFloorBlock = (kind: FloorBlockKind) => {
    pushUndoSnapshot(shelves, floorplan);
    const hw = floorplan.widthMeters / 2;
    const hd = floorplan.depthMeters / 2;
    const id = `blk_${Date.now().toString(36)}`;
    const defaults: Record<FloorBlockKind, Omit<FloorBlock, 'id'>> = {
      rect: {
        label: '地面扩展区',
        kind: 'rect',
        x: Number((hw + 1.2).toFixed(2)),
        z: 0,
        w: 2.4,
        d: Number(Math.min(4.0, floorplan.depthMeters * 0.55).toFixed(1)),
      },
      cutout: {
        label: '缺角/禁摆区',
        kind: 'cutout',
        x: Number((hw - 1.4).toFixed(2)),
        z: Number((hd - 1.2).toFixed(2)),
        w: 2.8,
        d: 2.4,
      },
      pillar: {
        label: '结构承重柱',
        kind: 'pillar',
        x: 0,
        z: 0,
        w: 0.7,
        d: 0.7,
      },
      arc: {
        label: '弧形迎宾前厅',
        kind: 'arc',
        x: 0,
        z: Number(hd.toFixed(2)),
        w: Number(Math.min(5.2, floorplan.widthMeters * 0.45).toFixed(1)),
        d: 2.0,
      },
    };
    const nextBlock: FloorBlock = { id, ...defaults[kind] };
    setFloorplan((prev) => ({
      ...prev,
      floorBlocks: [...(prev.floorBlocks ?? []), nextBlock],
    }));
    setSelectedShelfId(null);
    setSelectedBlockId(id);
    setNotice({
      type: 'ok',
      text: `已添加「${nextBlock.label}」，可在 2D 画布直接拖拽位置或在右侧精确调宽高。`,
    });
  };

  const handleApplyIrregularPreset = (preset: 'rect' | 'lshape' | 'tshape' | 'pillars') => {
    pushUndoSnapshot(shelves, floorplan);
    const hw = floorplan.widthMeters / 2;
    const hd = floorplan.depthMeters / 2;
    const ts = Date.now().toString(36);
    let nextBlocks: FloorBlock[] = [];
    if (preset === 'lshape') {
      const cw = Number(Math.max(1.8, floorplan.widthMeters * 0.34).toFixed(1));
      const cd = Number(Math.max(1.6, floorplan.depthMeters * 0.36).toFixed(1));
      nextBlocks = [
        {
          id: `blk_${ts}_1`,
          label: '东南缺角(电梯/楼梯)',
          kind: 'cutout',
          x: Number((hw - cw / 2).toFixed(2)),
          z: Number((hd - cd / 2).toFixed(2)),
          w: cw,
          d: cd,
        },
      ];
    } else if (preset === 'tshape') {
      nextBlocks = [
        {
          id: `blk_${ts}_1`,
          label: '中庭弧形前厅',
          kind: 'arc',
          x: 0,
          z: Number(hd.toFixed(2)),
          w: Number(Math.min(5.6, floorplan.widthMeters * 0.48).toFixed(1)),
          d: 2.1,
        },
      ];
    } else if (preset === 'pillars') {
      nextBlocks = [
        {
          id: `blk_${ts}_1`,
          label: '左前立柱',
          kind: 'pillar',
          x: Number((-hw * 0.72).toFixed(2)),
          z: Number((hd * 0.65).toFixed(2)),
          w: 0.7,
          d: 0.7,
        },
        {
          id: `blk_${ts}_2`,
          label: '右前立柱',
          kind: 'pillar',
          x: Number((hw * 0.72).toFixed(2)),
          z: Number((hd * 0.65).toFixed(2)),
          w: 0.7,
          d: 0.7,
        },
      ];
    }
    setFloorplan((prev) => ({ ...prev, floorBlocks: nextBlocks }));
    setSelectedBlockId(nextBlocks[0]?.id ?? null);
  };

  const updateFloorBlock = (blockId: string, patch: Partial<FloorBlock>) => {
    setFloorplan((prev) => ({
      ...prev,
      floorBlocks: (prev.floorBlocks ?? []).map((b) =>
        b.id === blockId ? { ...b, ...patch } : b
      ),
    }));
  };

  const deleteFloorBlock = (blockId: string) => {
    pushUndoSnapshot(shelves, floorplan);
    setFloorplan((prev) => ({
      ...prev,
      floorBlocks: (prev.floorBlocks ?? []).filter((b) => b.id !== blockId),
    }));
    if (selectedBlockId === blockId) setSelectedBlockId(null);
  };

  const commitRoomSize = (axis: 'w' | 'd', rawVal: string) => {
    const num = Number(rawVal);
    if (!Number.isFinite(num)) {
      setWidthInputText(Number(floorplan.widthMeters.toFixed(1)).toString());
      setDepthInputText(Number(floorplan.depthMeters.toFixed(1)).toString());
      return;
    }
    const clamped = Math.max(3, Math.min(60, Number(num.toFixed(1))));
    setFloorplan((prev) =>
      axis === 'w' ? { ...prev, widthMeters: clamped } : { ...prev, depthMeters: clamped }
    );
  };

  // One-store-one-floorplan ownership & bound-SKU protection telemetry
  const floorplanGuardStats = useMemo(() => {
    const savedShelfCount = bundle.layout.shelves.length;
    const savedBoundCount = bundle.layout.cells.filter((c) => Boolean(c.skuCode)).length;
    const savedSalesCount = bundle.sales.length;
    const keptBoundCount = liveCells.filter((c) => Boolean(c.skuCode)).length;
    const lostBoundCount = Math.max(0, savedBoundCount - keptBoundCount);
    const has2dBlueprint = Boolean(floorplan.referenceImageDataUrl);
    const has3dGlb = Boolean(floorplan.glbShell);
    const savedFloorplan = { ...DEFAULT_FLOORPLAN, ...(bundle.layout.floorplan ?? {}) };
    const hasUnsavedChanges =
      storeName.trim() !== bundle.meta.name.trim() ||
      savedFloorplan.widthMeters !== floorplan.widthMeters ||
      savedFloorplan.depthMeters !== floorplan.depthMeters ||
      savedFloorplan.entranceSide !== floorplan.entranceSide ||
      (savedFloorplan.referenceImageDataUrl ?? '') !== (floorplan.referenceImageDataUrl ?? '') ||
      JSON.stringify(savedFloorplan.floorBlocks ?? []) !==
        JSON.stringify(floorplan.floorBlocks ?? []) ||
      JSON.stringify(bundle.layout.shelves) !== JSON.stringify(shelves);

    return {
      savedShelfCount,
      savedBoundCount,
      savedSalesCount,
      keptBoundCount,
      lostBoundCount,
      has2dBlueprint,
      has3dGlb,
      hasUnsavedChanges,
    };
  }, [bundle, storeName, floorplan, shelves, liveCells]);

  const buildSaveAsNewCopyBundle = useCallback(
    (source: StoreBundle): StoreBundle => {
      const newId = `store_${Date.now().toString(36)}`;
      const baseName = (storeName.trim() || source.meta.name).replace(/\s*\(副本\)$/, '');
      const copyName = `${baseName} (新底图副本)`;
      return {
        ...source,
        meta: {
          ...source.meta,
          id: newId,
          name: copyName,
          updatedAt: new Date().toISOString(),
        },
        layout: {
          ...source.layout,
          storeId: newId,
          version: 1,
        },
        isCloudSynced: false,
      };
    },
    [storeName]
  );

  const handleRequestSaveAndEnter = () => {
    if (floorplanGuardStats.savedBoundCount > 0 && floorplanGuardStats.hasUnsavedChanges) {
      setSaveGuardMode('save');
      return;
    }
    onSaveAndEnterWorkspace(draftBundle);
  };

  const handleRequestPopulateMock = () => {
    if (shelves.length === 0) {
      setNotice({
        type: 'err',
        text: '请先在左侧添加货架或用 AI 识图生成货架，再一键填充模拟商品与销售数据。',
      });
      return;
    }
    if (floorplanGuardStats.savedBoundCount > 0 || floorplanGuardStats.savedSalesCount > 0) {
      setSaveGuardMode('mock');
      return;
    }
    const populated = populateMockMerchandisingAndSales(draftBundle);
    onSaveAndEnterWorkspace(populated);
  };

  const updateShelf = useCallback(
    (shelfId: string, patch: Partial<Shelf>, recordUndo = false) => {
      setShelves((prev) => {
        if (recordUndo) pushUndoSnapshot(prev, floorplan);
        return prev.map((s) => (s.shelfId === shelfId ? { ...s, ...patch } : s));
      });
    },
    [floorplan, pushUndoSnapshot]
  );

  const handleAddTemplateShelf = (tpl: (typeof FIXTURE_TEMPLATES)[number]) => {
    pushUndoSnapshot(shelves, floorplan);
    const nextNum = shelves.length + 1;
    const shelfId = `shelf_${Date.now().toString(36)}_${nextNum}`;
    const offset = ((shelves.length % 5) - 2) * 0.45;
    const posZ = tpl.type === 'wall' ? -floorplan.depthMeters / 2 + 0.65 : offset;
    const posX = tpl.type === 'wall' ? offset * 2 : offset;

    const created: Shelf = {
      shelfId,
      name: `${String.fromCharCode(65 + (shelves.length % 26))}${nextNum} · ${tpl.title}`,
      zone: tpl.type === 'wall' ? '靠墙陈列带' : tpl.shape === 'round' ? '中心圆岛区' : '中岛陈列区',
      type: tpl.type,
      shape: tpl.shape,
      rows: tpl.rows,
      cols: tpl.cols,
      posX: Number(posX.toFixed(2)),
      posY: 0,
      posZ: Number(posZ.toFixed(2)),
      rotationY: 0,
      ...(tpl.radius ? { radius: tpl.radius } : {}),
      ...(tpl.shape === 'round'
        ? { startAngle: 0, sweepAngle: Math.PI * 2 }
        : tpl.shape === 'arc'
        ? { startAngle: -Math.PI / 2, sweepAngle: tpl.sweepAngle ?? Math.PI }
        : {}),
      binWidth: tpl.binWidth,
      binHeight: tpl.binHeight,
      binDepth: tpl.binDepth,
    };
    setShelves((prev) => [...prev, created]);
    setSelectedShelfId(shelfId);
    setNotice({ type: 'ok', text: `已添加 ${created.name}（${created.rows * created.cols} 缸），可在 2D 平面图拖拽定位。` });
  };

  const handleDuplicateSelected = () => {
    if (!selectedShelf) return;
    pushUndoSnapshot(shelves, floorplan);
    const copyId = `shelf_${Date.now().toString(36)}`;
    const clone: Shelf = {
      ...selectedShelf,
      shelfId: copyId,
      name: `${selectedShelf.name} (副本)`,
      posX: Number(Math.min(floorplan.widthMeters / 2 - 0.5, selectedShelf.posX + 0.8).toFixed(2)),
      posZ: Number(Math.min(floorplan.depthMeters / 2 - 0.5, selectedShelf.posZ + 0.8).toFixed(2)),
    };
    setShelves((prev) => [...prev, clone]);
    setSelectedShelfId(copyId);
  };

  const handleRotateSelected90 = useCallback(() => {
    if (!selectedShelf) return;
    const currDeg = radToDeg(selectedShelf.rotationY);
    const snapped = Math.round(currDeg / 90) * 90;
    let nextDeg = snapped + 90;
    if (nextDeg > 180) nextDeg -= 360;
    if (nextDeg === -180) nextDeg = 180;
    updateShelf(selectedShelf.shelfId, { rotationY: degToRad(nextDeg) }, true);
  }, [selectedShelf, updateShelf]);

  useEffect(() => {
    if (!selectedShelf) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        handleRotateSelected90();
        return;
      }
      const step = e.shiftKey ? 0.5 : 0.1;
      const halfW = floorplan.widthMeters / 2 - 0.3;
      const halfD = floorplan.depthMeters / 2 - 0.3;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        updateShelf(selectedShelf.shelfId, {
          posX: Number(Math.max(-halfW, selectedShelf.posX - step).toFixed(2)),
        });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        updateShelf(selectedShelf.shelfId, {
          posX: Number(Math.min(halfW, selectedShelf.posX + step).toFixed(2)),
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        updateShelf(selectedShelf.shelfId, {
          posZ: Number(Math.max(-halfD, selectedShelf.posZ - step).toFixed(2)),
        });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        updateShelf(selectedShelf.shelfId, {
          posZ: Number(Math.min(halfD, selectedShelf.posZ + step).toFixed(2)),
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedShelf, floorplan.widthMeters, floorplan.depthMeters, handleRotateSelected90, updateShelf]);

  const handleDeleteSelected = () => {
    if (!selectedShelf) return;
    pushUndoSnapshot(shelves, floorplan);
    setShelves((prev) => prev.filter((s) => s.shelfId !== selectedShelf.shelfId));
    setSelectedShelfId(null);
  };

  // AI Image upload handler
  const handleSelectAiImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNotice(null);
    setAiReasoning(null);
    try {
      const compressed = await compressImageToDataUrl(file);
      setAiImagePayload({
        fileName: file.name,
        ...compressed,
      });
      // Immediately show as tracing underlay in 2D canvas
      setFloorplan((prev) => ({
        ...prev,
        referenceImageDataUrl: compressed.dataUrl,
        referenceOpacity: prev.referenceOpacity ?? 0.35,
      }));
      setNotice({ type: 'ok', text: `已加载参考图「${file.name}」，可点击 AI 识别自动生成货架，或直接在 2D 底图上临摹摆放。` });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : '读取参考图失败',
      });
    }
  };

  const handleLoadSampleBlueprint = async (sample: (typeof SAMPLE_BLUEPRINTS)[number]) => {
    setNotice(null);
    setAiReasoning(null);
    try {
      const compressed = await compressImageSourceToDataUrl(sample.url);
      setAiImagePayload({
        fileName: sample.fileName,
        ...compressed,
      });
      setAiWidthHint(sample.width);
      setAiDepthHint(sample.depth);
      setAiNotes(sample.notes);
      setFloorplan((prev) => ({
        ...prev,
        widthMeters: Number(sample.width),
        depthMeters: Number(sample.depth),
        referenceImageDataUrl: compressed.dataUrl,
        referenceOpacity: prev.referenceOpacity ?? 0.38,
      }));
      setNotice({
        type: 'ok',
        text: `已载入模拟测试图纸「${sample.title}」，点击下方蓝色按钮即可实测 AI 识图建 3D 货架！`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : '载入测试图纸失败',
      });
    }
  };

  const handleRequestAiInference = () => {
    if (!aiImagePayload && !floorplan.referenceImageDataUrl) {
      setNotice({ type: 'err', text: '请先上传一张平面布局图、3ds Max 渲染图或门店照片。' });
      return;
    }
    if (shelves.length > 0) {
      setAiOverwriteGuardOpen(true);
      return;
    }
    void executeAiInference();
  };

  const executeAiInference = async () => {
    const activeDataUrl = aiImagePayload?.dataUrl || floorplan.referenceImageDataUrl || '';
    const activeBase64 =
      aiImagePayload?.base64 ||
      (activeDataUrl.includes(',') ? activeDataUrl.split(',')[1] : '');
    const activeMime = aiImagePayload?.mimeType || 'image/jpeg';

    if (!activeBase64) {
      setNotice({ type: 'err', text: '请先上传一张平面布局图、3ds Max 渲染图或门店照片。' });
      return;
    }
    setAiBusy(true);
    setNotice(null);
    setAiReasoning(null);
    try {
      const resp = await fetch('/api/layout/infer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: activeBase64,
          mimeType: activeMime,
          widthHintMeters: aiWidthHint ? Number(aiWidthHint) : undefined,
          depthHintMeters: aiDepthHint ? Number(aiDepthHint) : undefined,
          userNotes: aiNotes.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as AiInferResponse;
      if (!resp.ok) {
        throw new Error(data.error || `服务端识图返回 ${resp.status}`);
      }

      const rawShelves = Array.isArray(data.shelves) ? data.shelves : [];
      if (rawShelves.length === 0) {
        throw new Error('AI 未从图中识别出有效货架，请尝试上传更清晰的平面图或补充说明。');
      }

      pushUndoSnapshot(shelves, floorplan);

      const nextW = Math.max(4, Math.min(30, Number(data.widthMeters) || floorplan.widthMeters));
      const nextD = Math.max(4, Math.min(30, Number(data.depthMeters) || floorplan.depthMeters));
      const nextEntrance: EntranceSide =
        data.entranceSide === 'north' ||
        data.entranceSide === 'south' ||
        data.entranceSide === 'east' ||
        data.entranceSide === 'west'
          ? data.entranceSide
          : floorplan.entranceSide;

      const generatedShelves: Shelf[] = rawShelves.slice(0, 20).map((raw, idx) => {
        const shape = normalizeShelfShape(raw.shape);
        const type: ShelfType =
          raw.type === 'wall' || raw.type === 'endcap' ? raw.type : 'island';
        const rows = Math.max(1, Math.min(6, Math.round(Number(raw.rows) || 3)));
        const cols = Math.max(2, Math.min(12, Math.round(Number(raw.cols) || (shape === 'round' ? 8 : 6))));
        const rotRad = degToRad(Number(raw.rotationDeg) || 0);
        const posX = Math.max(-nextW / 2 + 0.4, Math.min(nextW / 2 - 0.4, Number(raw.posX) || 0));
        const posZ = Math.max(-nextD / 2 + 0.4, Math.min(nextD / 2 - 0.4, Number(raw.posZ) || 0));

        return {
          shelfId: `ai_shelf_${Date.now().toString(36)}_${idx + 1}`,
          name: String(raw.name || `识别货架 ${idx + 1}`).slice(0, 40),
          zone: String(raw.zone || (shape === 'round' ? '中心圆岛区' : 'AI 识别陈列区')).slice(0, 30),
          type,
          shape,
          rows,
          cols,
          posX: Number(posX.toFixed(2)),
          posY: 0,
          posZ: Number(posZ.toFixed(2)),
          rotationY: rotRad,
          ...(shape !== 'rect'
            ? {
                radius: Math.max(
                  0.85,
                  Math.min(2.8, Number(raw.radius) || (shape === 'round' ? 1.45 : 1.2))
                ),
                startAngle: shape === 'round' ? 0 : -Math.PI / 2,
                sweepAngle: shape === 'round' ? Math.PI * 2 : Math.PI,
              }
            : {}),
          binWidth: 0.62,
          binHeight: 0.44,
          binDepth: shape === 'rect' ? 0.52 : 0.46,
        };
      });

      setFloorplan((prev) => ({
        ...prev,
        widthMeters: Number(nextW.toFixed(1)),
        depthMeters: Number(nextD.toFixed(1)),
        entranceSide: nextEntrance,
        referenceImageDataUrl: activeDataUrl || prev.referenceImageDataUrl,
        referenceOpacity: prev.referenceOpacity ?? 0.35,
      }));
      setShelves(generatedShelves);
      setSelectedShelfId(generatedShelves[0]?.shelfId ?? null);
      setCameraSeq((n) => n + 1);
      setAiReasoning(data.reasoning || null);
      setNotice({
        type: 'ok',
        text: `AI 已识别 ${nextW.toFixed(1)}m × ${nextD.toFixed(1)}m 空间并生成 ${generatedShelves.length} 组货架，请在 2D/3D 中微调后导出空白绑品 Excel。`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: `AI 识图失败：${err instanceof Error ? err.message : '网络或模型服务异常'}`,
      });
    } finally {
      setAiBusy(false);
    }
  };

  // 3ds Max GLB / GLTF shell upload handler
  const handleUploadGlb = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNotice(null);
    if (file.size > 45 * 1024 * 1024) {
      setNotice({ type: 'err', text: 'GLB 模型超过 45MB 上限，建议在 3ds Max 导出时开启 Draco 压缩或精简面数。' });
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const assetKey = `glb_${bundle.meta.id}_${Date.now().toString(36)}`;
      if (floorplan.glbShell?.assetKey) {
        await deleteGlbAsset(floorplan.glbShell.assetKey);
      }
      await saveGlbAsset(assetKey, buffer);
      const glbMeta: GlbShellMeta = {
        assetKey,
        fileName: file.name,
        sizeBytes: file.size,
        scale: 1,
        offsetX: 0,
        offsetY: 0,
        offsetZ: 0,
        rotationY: 0,
        opacity: 1,
        visible: true,
      };
      setFloorplan((prev) => ({ ...prev, glbShell: glbMeta }));
      onGlbBufferChange(buffer);
      setNotice({
        type: 'ok',
        text: `已载入 3ds Max 建筑底模「${file.name}」（${(file.size / 1024 / 1024).toFixed(2)} MB），可在左侧面板微调缩放与对齐。`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: `载入 GLB 失败：${err instanceof Error ? err.message : '格式不支持'}`,
      });
    }
  };

  const handleRemoveGlb = async () => {
    if (floorplan.glbShell?.assetKey) {
      await deleteGlbAsset(floorplan.glbShell.assetKey);
    }
    setFloorplan((prev) => ({ ...prev, glbShell: undefined }));
    onGlbBufferChange(null);
    setNotice({ type: 'ok', text: '已移除 3ds Max 建筑底模。' });
  };

  const updateGlbMeta = (patch: Partial<GlbShellMeta>) => {
    setFloorplan((prev) =>
      prev.glbShell ? { ...prev, glbShell: { ...prev.glbShell, ...patch } } : prev
    );
  };

  // Download helper with iOS/WeChat guide support
  const runDownload = async (action: () => Promise<FileDownloadResult>) => {
    setNotice(null);
    try {
      const res = await action();
      if (res.status === 'wechat-fallback' || res.status === 'failed') {
        setDownloadGuide(res);
      } else if (res.status === 'downloaded' || res.status === 'shared') {
        setNotice({ type: 'ok', text: res.message });
      }
    } catch (err) {
      setNotice({
        type: 'err',
        text: `导出失败：${err instanceof Error ? err.message : '请稍后重试'}`,
      });
    }
  };

  // 2D SVG Metric Floorplan Coordinate Conversion (with Zoom, Pan & Frozen ViewBox during wall drag)
  const padMeters = 2.1;
  const liveBaseVbWidth = floorplan.widthMeters + padMeters * 2;
  const liveBaseVbDepth = floorplan.depthMeters + padMeters * 2;
  const baseVbWidth = frozenBaseVbRef.current?.width ?? liveBaseVbWidth;
  const baseVbDepth = frozenBaseVbRef.current?.depth ?? liveBaseVbDepth;
  const vbWidth = baseVbWidth / canvasZoom;
  const vbDepth = baseVbDepth / canvasZoom;
  const vbMinX = canvasPan.x - vbWidth / 2;
  const vbMinZ = canvasPan.z - vbDepth / 2;

  const clientDeltaToMeters = (dxPx: number, dyPx: number): { dxM: number; dzM: number } => {
    const svg = svgRef.current;
    if (!svg) return { dxM: 0, dzM: 0 };
    const rect = svg.getBoundingClientRect();
    const scale = Math.min(rect.width / vbWidth, rect.height / vbDepth);
    if (scale <= 0) return { dxM: 0, dzM: 0 };
    return { dxM: dxPx / scale, dzM: dyPx / scale };
  };

  const clampZoom = (z: number) => Math.max(0.45, Math.min(2.8, Number(z.toFixed(2))));

  const handleCanvasWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setCanvasZoom((prev) => clampZoom(prev * factor));
  };

  const handleCanvasBgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    panRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPanX: canvasPan.x,
      origPanZ: canvasPan.z,
      moved: false,
    };
  };

  const handleCanvasBgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pan = panRef.current;
    if (!pan) return;
    const dxPx = e.clientX - pan.startClientX;
    const dyPx = e.clientY - pan.startClientY;
    if (Math.hypot(dxPx, dyPx) > 4) pan.moved = true;
    const { dxM, dzM } = clientDeltaToMeters(dxPx, dyPx);
    const maxPanX = floorplan.widthMeters * 0.85;
    const maxPanZ = floorplan.depthMeters * 0.85;
    setCanvasPan({
      x: Math.max(-maxPanX, Math.min(maxPanX, pan.origPanX - dxM)),
      z: Math.max(-maxPanZ, Math.min(maxPanZ, pan.origPanZ - dzM)),
    });
  };

  const handleCanvasBgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const pan = panRef.current;
    if (pan) {
      try {
        (e.currentTarget as Element).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (!pan.moved) {
        setSelectedShelfId(null);
        setSelectedBlockId(null);
      }
      panRef.current = null;
    }
  };

  // Draggable room boundary wall resize handlers (freezes viewBox during drag for crisp 1:1 tracking)
  const handleRoomResizeDown = (
    e: React.PointerEvent,
    edge: 'east' | 'west' | 'south' | 'north' | 'se'
  ) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    frozenBaseVbRef.current = { width: liveBaseVbWidth, depth: liveBaseVbDepth };
    setActiveResizeEdge(edge);
    roomResizeRef.current = {
      edge,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origWidth: floorplan.widthMeters,
      origDepth: floorplan.depthMeters,
      pushedUndo: false,
    };
  };

  const handleRoomResizeMove = (e: React.PointerEvent) => {
    const r = roomResizeRef.current;
    if (!r) return;
    e.stopPropagation();
    const dxPx = e.clientX - r.startClientX;
    const dyPx = e.clientY - r.startClientY;
    if (!r.pushedUndo && Math.hypot(dxPx, dyPx) > 4) {
      pushUndoSnapshot(shelves, floorplan);
      r.pushedUndo = true;
    }
    const { dxM, dzM } = clientDeltaToMeters(dxPx, dyPx);
    const snap = (v: number) => (snapGrid ? Math.round(v * 5) / 5 : Math.round(v * 10) / 10);

    let nextW = r.origWidth;
    let nextD = r.origDepth;
    if (r.edge === 'east' || r.edge === 'se') {
      nextW = snap(r.origWidth + dxM * 2);
    } else if (r.edge === 'west') {
      nextW = snap(r.origWidth - dxM * 2);
    }
    if (r.edge === 'south' || r.edge === 'se') {
      nextD = snap(r.origDepth + dzM * 2);
    } else if (r.edge === 'north') {
      nextD = snap(r.origDepth - dzM * 2);
    }

    nextW = Math.max(3, Math.min(60, Number(nextW.toFixed(1))));
    nextD = Math.max(3, Math.min(60, Number(nextD.toFixed(1))));
    setFloorplan((prev) => ({
      ...prev,
      widthMeters: nextW,
      depthMeters: nextD,
    }));
  };

  const handleRoomResizeUp = (e: React.PointerEvent) => {
    if (roomResizeRef.current) {
      e.stopPropagation();
      try {
        (e.currentTarget as Element).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      roomResizeRef.current = null;
      frozenBaseVbRef.current = null;
      setActiveResizeEdge(null);
    }
  };

  // FloorBlock 2D drag handlers
  const handleBlockPointerDown = (e: React.PointerEvent, blk: FloorBlock) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setSelectedShelfId(null);
    setSelectedBlockId(blk.id);
    blockDragRef.current = {
      blockId: blk.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: blk.x,
      origZ: blk.z,
      pushedUndo: false,
    };
  };

  const handleBlockPointerMove = (e: React.PointerEvent) => {
    const drag = blockDragRef.current;
    if (!drag) return;
    e.stopPropagation();
    const dxPx = e.clientX - drag.startClientX;
    const dyPx = e.clientY - drag.startClientY;
    if (!drag.pushedUndo && Math.hypot(dxPx, dyPx) > 4) {
      pushUndoSnapshot(shelves, floorplan);
      drag.pushedUndo = true;
    }
    const { dxM, dzM } = clientDeltaToMeters(dxPx, dyPx);
    let nx = drag.origX + dxM;
    let nz = drag.origZ + dzM;
    if (snapGrid) {
      nx = Math.round(nx * 10) / 10;
      nz = Math.round(nz * 10) / 10;
    }
    updateFloorBlock(drag.blockId, {
      x: Number(nx.toFixed(2)),
      z: Number(nz.toFixed(2)),
    });
  };

  const handleBlockPointerUp = (e: React.PointerEvent) => {
    if (blockDragRef.current) {
      e.stopPropagation();
      try {
        (e.currentTarget as Element).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      blockDragRef.current = null;
    }
  };

  const handleShelfPointerDown = (e: React.PointerEvent, shelf: Shelf) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setSelectedBlockId(null);
    setSelectedShelfId(shelf.shelfId);
    dragRef.current = {
      shelfId: shelf.shelfId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPosX: shelf.posX,
      origPosZ: shelf.posZ,
      pushedUndo: false,
    };
  };

  const handleShelfPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dxPx = e.clientX - drag.startClientX;
    const dyPx = e.clientY - drag.startClientY;
    if (!drag.pushedUndo && Math.hypot(dxPx, dyPx) > 4) {
      pushUndoSnapshot(shelves, floorplan);
      drag.pushedUndo = true;
    }
    const { dxM, dzM } = clientDeltaToMeters(dxPx, dyPx);
    let nextX = drag.origPosX + dxM;
    let nextZ = drag.origPosZ + dzM;
    if (snapGrid) {
      nextX = Math.round(nextX * 10) / 10;
      nextZ = Math.round(nextZ * 10) / 10;
    }
    const maxX = floorplan.widthMeters / 2 + 4.0;
    const maxZ = floorplan.depthMeters / 2 + 4.0;
    nextX = Math.max(-maxX, Math.min(maxX, Number(nextX.toFixed(2))));
    nextZ = Math.max(-maxZ, Math.min(maxZ, Number(nextZ.toFixed(2))));

    setShelves((prev) =>
      prev.map((s) => (s.shelfId === drag.shelfId ? { ...s, posX: nextX, posZ: nextZ } : s))
    );
  };

  const handleShelfPointerUp = (e: React.PointerEvent) => {
    if (dragRef.current) {
      try {
        (e.currentTarget as Element).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragRef.current = null;
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#F6F7F9] overflow-hidden">
      {/* Studio Sub-Toolbar (Locked to Current Store; Store Creation lives separately in StoreBlueprintHub) */}
      <div className="shrink-0 bg-white border-b border-slate-200 px-3.5 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          {onBackToHub && (
            <button
              type="button"
              onClick={onBackToHub}
              className="h-8 px-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              title="返回门店底图管理台（切换门店或新建门店）"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>门店列表</span>
            </button>
          )}
          <span className="h-8 px-2 text-xs font-mono font-bold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg flex items-center whitespace-nowrap shrink-0">
            {bundle.meta.storeCode || 'MD-001'}
          </span>
          <input
            type="text"
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            maxLength={50}
            className="h-8 px-2.5 text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] w-40 sm:w-52"
            aria-label="当前建模门店名称"
          />
          <span className="hidden xl:inline text-xs font-mono tabular-nums text-slate-500 pl-1">
            {floorplan.widthMeters.toFixed(1)}m × {floorplan.depthMeters.toFixed(1)}m · {shelves.length} 组货架 · {liveCells.length} 缸
          </span>
        </div>

        {/* Center View Mode Switcher */}
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
            {(
              [
                ['split', '2D+3D 分屏', SplitSquareHorizontal],
                ['2d', '仅 2D', Grid3X3],
                ['3d', '仅 3D', Box],
              ] as [StudioViewLayout, string, React.ElementType][]
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setViewLayout(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                  viewLayout === key
                    ? 'bg-white text-[#1D4ED8] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSnapGrid((v) => !v)}
            className={`h-8 px-2.5 text-xs font-medium rounded-lg border flex items-center gap-1 whitespace-nowrap cursor-pointer ${
              snapGrid
                ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
            title="开启后拖拽按 0.1m 吸附"
          >
            <Magnet className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">0.1m 吸附</span>
          </button>

          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            className="h-8 px-2.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1 whitespace-nowrap cursor-pointer"
            title="撤销上一步"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">撤销</span>
          </button>
        </div>

        {/* Right Export & Save CTAs */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              void runDownload(() =>
                exportStoreBindingExcel(draftBundle, { includeCurrentBindings: false })
              )
            }
            className="h-8 px-2.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            title="导出与当前 3D 货架完全匹配的空白绑品 Excel（含 _layout 坐标元数据）"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>导出空白绑品 Excel</span>
          </button>

          <button
            type="button"
            onClick={() => void runDownload(() => exportStorePackage(draftBundle))}
            className="hidden sm:flex h-8 px-2.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg items-center gap-1.5 whitespace-nowrap cursor-pointer"
            title="导出完整门店模型包 (.store3d.json)"
          >
            <Download className="w-3.5 h-3.5" />
            <span>模型包</span>
          </button>

          <button
            type="button"
            onClick={handleRequestPopulateMock}
            className="h-8 px-2.5 text-xs font-medium text-[#047857] bg-[#ECFDF5] hover:bg-[#D1FAE5] border border-[#A7F3D0] rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            title="保留当前自建货架布局，一键绑定模拟商品并生成 30 天销售数据，直接查看 3D 品效热力"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>填模拟销售看效果</span>
          </button>

          <button
            type="button"
            onClick={handleRequestSaveAndEnter}
            className="h-8 px-3 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>保存并进入品效工作台</span>
          </button>
        </div>
      </div>

      {/* One-Store-One-Floorplan Ownership & Bound-SKU Protection Status Bar */}
      <div className="shrink-0 bg-[#F8FAFC] border-b border-slate-200 px-3.5 sm:px-5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600">
          <span className="inline-flex items-center gap-1 font-medium text-slate-900">
            <FileCheck2 className="w-3.5 h-3.5 text-[#1D4ED8]" />
            一店一底图 · 当前编辑：
            <strong className="text-[#1D4ED8]">{storeName.trim() || bundle.meta.name}</strong>
          </span>

          <span
            className={`px-2 py-0.5 rounded-md font-medium ${
              floorplanGuardStats.savedShelfCount === 0
                ? 'bg-slate-200/70 text-slate-700'
                : floorplanGuardStats.savedBoundCount > 0
                ? 'bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]'
                : 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]'
            }`}
          >
            {floorplanGuardStats.savedShelfCount === 0
              ? '空底图（尚未建货架）'
              : floorplanGuardStats.savedBoundCount > 0
              ? `已有底图 · 已绑 ${floorplanGuardStats.savedBoundCount} 缸商品（修改受保护）`
              : `已有底图（${floorplanGuardStats.savedShelfCount} 组架 · 未绑商品）`}
          </span>

          <span className="text-slate-500">
            2D 平面参考图：
            <strong className={floorplanGuardStats.has2dBlueprint ? 'text-slate-800' : 'text-slate-400'}>
              {floorplanGuardStats.has2dBlueprint ? '已挂载 1 张' : '无'}
            </strong>
          </span>

          {floorplanGuardStats.has3dGlb && (
            <span className="text-slate-500">
              3ds Max 底模：<strong className="text-slate-800">已挂载</strong>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {floorplanGuardStats.lostBoundCount > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] font-medium">
              <AlertTriangle className="w-3 h-3" />
              本次改动将解绑 {floorplanGuardStats.lostBoundCount} 缸已绑商品
            </span>
          )}
          {floorplanGuardStats.hasUnsavedChanges ? (
            <span className="text-[#B45309] font-medium">
              ● 有未保存修改（保存将更新本店底图，不新建重复店）
            </span>
          ) : (
            <span className="text-slate-400">已与本店保存版本一致</span>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {notice && (
        <div
          className={`shrink-0 px-5 py-2 text-xs flex items-center justify-between border-b ${
            notice.type === 'ok'
              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="ml-3 underline opacity-80 hover:opacity-100 cursor-pointer"
          >
            关闭
          </button>
        </div>
      )}

      {/* Main 3-Column Studio Body */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* LEFT PANEL: Fixture Library / Irregular Floor Blocks / AI Vision / 3ds Max GLB */}
        <aside className="shrink-0 lg:w-[292px] bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col max-h-[34vh] lg:max-h-none overflow-hidden">
          <div className="shrink-0 grid grid-cols-4 border-b border-slate-200 text-[11px] font-semibold">
            {(
              [
                ['library', '货架库', Layers],
                ['blocks', '户型拼块', LayoutGrid],
                ['ai', 'AI 识图', Sparkles],
                ['glb', '3ds Max', Upload],
              ] as [LeftTab, string, React.ElementType][]
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setLeftTab(key)}
                className={`relative py-2.5 px-1 flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  leftTab === key
                    ? 'text-[#1D4ED8] bg-[#F8FAFC]'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
                {leftTab === key && (
                  <span className="absolute bottom-0 inset-x-0 h-0.5 bg-[#1D4ED8]" />
                )}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 scrollbar-thin">
            {/* TAB: IRREGULAR FLOORPLAN BLOCK BUILDER */}
            {leftTab === 'blocks' && (
              <div className="space-y-3.5">
                <div className="text-xs text-slate-600 leading-relaxed">
                  遇到<strong>L型、T型、带电梯缺角或中柱</strong>等非矩形门店，点击下方拼块自由拼出真实底图轮廓，支持 2D 直接拖拽与 3D 同步呈现。
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">一键户型轮廓模板</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'rect', title: '标准矩形', desc: '清空拼块' },
                        { id: 'lshape', title: 'L 型转角', desc: '东南缺角禁摆' },
                        { id: 'tshape', title: '凸字中庭', desc: '入口弧形前厅' },
                        { id: 'pillars', title: '双立柱展厅', desc: '对称承重柱' },
                      ] as const
                    ).map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleApplyIrregularPreset(tpl.id)}
                        className="p-2 rounded-xl border border-slate-200 hover:border-[#1D4ED8] hover:bg-[#EFF6FF] text-left cursor-pointer transition-colors"
                      >
                        <div className="text-xs font-semibold text-slate-900">{tpl.title}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5">{tpl.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">
                    自由拼接底图方块（点击添加）
                  </div>
                  <div className="space-y-1.5">
                    {(
                      [
                        {
                          kind: 'rect',
                          title: '+ 地面扩展方块',
                          desc: '向外拼接 L/T 型外扩陈列地面',
                          badge: '扩地',
                          badgeCls: 'bg-[#EFF6FF] text-[#1D4ED8]',
                        },
                        {
                          kind: 'cutout',
                          title: '+ 缺角 / 禁摆区',
                          desc: '切出楼梯间、电梯井、收银台等不可摆区域',
                          badge: '缺角',
                          badgeCls: 'bg-slate-200 text-slate-700',
                        },
                        {
                          kind: 'arc',
                          title: '+ 弧形外扩前厅',
                          desc: '拼出半圆形中庭入口或弧形挑台',
                          badge: '弧形',
                          badgeCls: 'bg-[#ECFDF5] text-[#047857]',
                        },
                        {
                          kind: 'pillar',
                          title: '+ 结构承重立柱',
                          desc: '放置商场方形立柱避让参考',
                          badge: '立柱',
                          badgeCls: 'bg-slate-700 text-white',
                        },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.kind}
                        type="button"
                        onClick={() => handleAddFloorBlock(item.kind)}
                        className="w-full p-2.5 rounded-xl border border-slate-200 hover:border-[#1D4ED8] hover:bg-[#F8FAFC] text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900">{item.title}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{item.desc}</div>
                        </div>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded shrink-0 ${item.badgeCls}`}
                        >
                          {item.badge}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Current Store FloorBlocks List */}
                <div className="pt-2 border-t border-slate-200 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 flex items-center justify-between">
                    <span>本店已拼接方块</span>
                    <span className="font-mono">{(floorplan.floorBlocks ?? []).length} 块</span>
                  </div>
                  {(floorplan.floorBlocks ?? []).length === 0 ? (
                    <div className="text-xs text-slate-400 py-3 text-center">
                      当前为标准矩形底图，点击上方方块即可拼出不规则户型
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {(floorplan.floorBlocks ?? []).map((blk) => {
                        const active = blk.id === selectedBlockId;
                        return (
                          <div
                            key={blk.id}
                            className={`px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                              active
                                ? 'bg-[#EFF6FF] text-[#1D4ED8] font-semibold'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                            onClick={() => {
                              setSelectedShelfId(null);
                              setSelectedBlockId(blk.id);
                            }}
                          >
                            <span className="truncate">{blk.label}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono text-[10px] opacity-75">
                                {blk.w}×{blk.d}m
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteFloorBlock(blk.id);
                                }}
                                title="删除拼块"
                                className="text-slate-400 hover:text-[#B91C1C] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB: COMPONENT LIBRARY */}
            {leftTab === 'library' && (
              <>
                <div className="text-[11px] font-semibold text-slate-500">
                  点击添加参数化货架组件（支持圆岛与弧形）
                </div>
                <div className="space-y-2">
                  {FIXTURE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleAddTemplateShelf(tpl)}
                      className="w-full text-left p-2.5 rounded-xl border border-slate-200 hover:border-[#1D4ED8] hover:bg-[#F8FAFC] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          {tpl.shape !== 'rect' && (
                            <CircleDot className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />
                          )}
                          <span className="truncate">{tpl.title}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{tpl.desc}</div>
                      </div>
                      <Plus className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                    </button>
                  ))}
                </div>

                {/* Current Store Shelves Quick List */}
                <div className="pt-2 border-t border-slate-200 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 flex items-center justify-between">
                    <span>当前门店货架清单</span>
                    <span className="font-mono">{shelves.length} 组</span>
                  </div>
                  {shelves.length === 0 ? (
                    <div className="text-xs text-slate-400 py-4 text-center">
                      暂无货架，点击上方组件或用 AI 识图快速生成
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {shelves.map((s) => {
                        const shape = normalizeShelfShape(s.shape);
                        const active = s.shelfId === selectedShelfId;
                        return (
                          <button
                            key={s.shelfId}
                            type="button"
                            onClick={() => setSelectedShelfId(s.shelfId)}
                            className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#EFF6FF] text-[#1D4ED8] font-semibold'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <span className="truncate">{s.name}</span>
                            <span className="font-mono text-[11px] opacity-75 shrink-0">
                              {shape === 'round' ? '圆' : shape === 'arc' ? '弧' : '矩'} {s.rows}×{s.cols}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* TAB: AI FLOORPLAN INFERENCE */}
            {leftTab === 'ai' && (
              <div className="space-y-3">
                <div className="text-xs text-slate-600 leading-relaxed">
                  上传门店 CAD 平面图、3ds Max 俯视渲染图或现场照片，AI 将自动推理房间尺寸与矩形/圆形/弧形货架坐标，并将原图作为 2D 临摹底图。
                </div>

                {/* Built-in 3ds Max Test Blueprints */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">
                    内置 3ds Max 模拟测试图纸（点击一键载入）
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {SAMPLE_BLUEPRINTS.map((sample) => {
                      const isLoaded = aiImagePayload?.fileName === sample.fileName;
                      return (
                        <button
                          key={sample.id}
                          type="button"
                          onClick={() => void handleLoadSampleBlueprint(sample)}
                          className={`text-left rounded-xl border overflow-hidden transition-colors cursor-pointer ${
                            isLoaded
                              ? 'border-[#1D4ED8] bg-[#EFF6FF]'
                              : 'border-slate-200 bg-white hover:border-[#1D4ED8]'
                          }`}
                        >
                          <img
                            src={sample.url}
                            alt={sample.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-16 object-cover bg-slate-100"
                          />
                          <div className="p-1.5">
                            <div className="text-[11px] font-semibold text-slate-900 truncate">
                              {sample.title}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {sample.subtitle}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="block border-2 border-dashed border-slate-300 hover:border-[#1D4ED8] rounded-xl p-3 text-center cursor-pointer bg-[#FAFBFC] transition-colors">
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleSelectAiImage}
                    className="hidden"
                  />
                  <ImagePlus className="w-5 h-5 text-slate-400 mx-auto mb-1" />
                  <div className="text-xs font-medium text-slate-800 truncate">
                    {aiImagePayload ? aiImagePayload.fileName : '或上传本地平面图 / 渲染图 / 照片'}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">支持 PNG / JPG / WEBP</div>
                </label>

                {(aiImagePayload?.dataUrl || floorplan.referenceImageDataUrl) && (
                  <div className="p-2 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700">
                        本店当前挂载的 2D 参考底图（1 张）
                      </span>
                      <span className="text-[#059669] font-medium">已就绪</span>
                    </div>
                    <img
                      src={aiImagePayload?.dataUrl || floorplan.referenceImageDataUrl}
                      alt="参考平面图预览"
                      referrerPolicy="no-referrer"
                      className="w-full h-28 object-contain bg-white border border-slate-200 rounded-lg"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-slate-500">实测宽度 (m, 可选)</span>
                    <input
                      type="number"
                      min={4}
                      max={30}
                      step={0.5}
                      placeholder="自动估算"
                      value={aiWidthHint}
                      onChange={(e) => setAiWidthHint(e.target.value)}
                      className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-slate-500">实测进深 (m, 可选)</span>
                    <input
                      type="number"
                      min={4}
                      max={30}
                      step={0.5}
                      placeholder="自动估算"
                      value={aiDepthHint}
                      onChange={(e) => setAiDepthHint(e.target.value)}
                      className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-[11px] text-slate-500">补充提示（可选）</span>
                  <textarea
                    rows={2}
                    placeholder="例：中间是 3 层 8 格圆形岛台，北墙两排 4 层靠墙货架"
                    value={aiNotes}
                    onChange={(e) => setAiNotes(e.target.value)}
                    className="p-2 text-xs border border-slate-200 rounded-lg resize-none focus:outline-none focus:border-[#1D4ED8]"
                  />
                </label>

                <button
                  type="button"
                  disabled={aiBusy || (!aiImagePayload && !floorplan.referenceImageDataUrl)}
                  onClick={handleRequestAiInference}
                  className="w-full min-h-[38px] px-3 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-45 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{aiBusy ? 'AI 正在识别货架与圆岛...' : 'AI 识别布局并生成 3D 货架'}</span>
                </button>

                {aiReasoning && (
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600 leading-relaxed">
                    <div className="font-semibold text-slate-800 mb-0.5">AI 布局解析说明</div>
                    {aiReasoning}
                  </div>
                )}

                {floorplan.referenceImageDataUrl && (
                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600">2D 临摹底图透明度</span>
                      <span className="font-mono text-slate-700">
                        {Math.round((floorplan.referenceOpacity ?? 0.35) * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.85}
                      step={0.05}
                      value={floorplan.referenceOpacity ?? 0.35}
                      onChange={(e) =>
                        setFloorplan((prev) => ({
                          ...prev,
                          referenceOpacity: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setFloorplan((prev) => ({ ...prev, referenceImageDataUrl: undefined }))
                      }
                      className="text-[11px] text-[#B91C1C] hover:underline cursor-pointer"
                    >
                      清除 2D 临摹底图
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* TAB: 3DS MAX GLB SHELL */}
            {leftTab === 'glb' && (
              <div className="space-y-3">
                <div className="text-xs text-slate-600 leading-relaxed">
                  支持导入 3ds Max 导出的 <span className="font-mono">.glb / .gltf</span> 建筑空间底模（含柱子、墙体、收银台、天花），并叠加可交互热力货架。模型保存在浏览器本地 IndexedDB。
                </div>

                <label className="block border-2 border-dashed border-slate-300 hover:border-[#1D4ED8] rounded-xl p-4 text-center cursor-pointer bg-[#FAFBFC] transition-colors">
                  <input
                    type="file"
                    accept=".glb,.gltf"
                    onChange={handleUploadGlb}
                    className="hidden"
                  />
                  <Upload className="w-6 h-6 text-slate-400 mx-auto mb-1.5" />
                  <div className="text-xs font-medium text-slate-800">
                    {floorplan.glbShell ? floorplan.glbShell.fileName : '上传 3ds Max 导出的 GLB 模型'}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    3ds Max 推荐导出 glTF 2.0 (.glb)，单文件 ≤ 45MB
                  </div>
                </label>

                {floorplan.glbShell && (
                  <div className="space-y-2.5 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900 truncate">
                        {floorplan.glbShell.fileName}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateGlbMeta({ visible: !floorplan.glbShell?.visible })}
                        className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                        title={floorplan.glbShell.visible ? '隐藏底模' : '显示底模'}
                      >
                        {floorplan.glbShell.visible ? (
                          <Eye className="w-4 h-4" />
                        ) : (
                          <EyeOff className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    <label className="block space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>比例缩放 (Scale)</span>
                        <span className="font-mono">{floorplan.glbShell.scale.toFixed(2)}x</span>
                      </div>
                      <input
                        type="range"
                        min={0.1}
                        max={5}
                        step={0.05}
                        value={floorplan.glbShell.scale}
                        onChange={(e) => updateGlbMeta({ scale: Number(e.target.value) })}
                        className="w-full accent-[#1D4ED8]"
                      />
                    </label>

                    <label className="block space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>水平旋转 (°)</span>
                        <span className="font-mono">{radToDeg(floorplan.glbShell.rotationY)}°</span>
                      </div>
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={5}
                        value={radToDeg(floorplan.glbShell.rotationY)}
                        onChange={(e) =>
                          updateGlbMeta({ rotationY: degToRad(Number(e.target.value)) })
                        }
                        className="w-full accent-[#1D4ED8]"
                      />
                    </label>

                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          ['offsetX', 'X偏移'],
                          ['offsetY', 'Y高度'],
                          ['offsetZ', 'Z偏移'],
                        ] as ['offsetX' | 'offsetY' | 'offsetZ', string][]
                      ).map(([field, lbl]) => (
                        <label key={field} className="flex flex-col gap-0.5">
                          <span className="text-[10px] text-slate-500">{lbl}</span>
                          <input
                            type="number"
                            step={0.1}
                            value={floorplan.glbShell?.[field] ?? 0}
                            onChange={(e) => updateGlbMeta({ [field]: Number(e.target.value) || 0 })}
                            className="h-7 px-1.5 font-mono text-xs bg-white border border-slate-200 rounded-md"
                          />
                        </label>
                      ))}
                    </div>

                    <label className="block space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>底模透明度</span>
                        <span className="font-mono">
                          {Math.round((floorplan.glbShell.opacity ?? 1) * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.15}
                        max={1}
                        step={0.05}
                        value={floorplan.glbShell.opacity ?? 1}
                        onChange={(e) => updateGlbMeta({ opacity: Number(e.target.value) })}
                        className="w-full accent-[#1D4ED8]"
                      />
                    </label>

                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          updateGlbMeta({
                            scale: 1,
                            offsetX: 0,
                            offsetY: 0,
                            offsetZ: 0,
                            rotationY: 0,
                            opacity: 1,
                          })
                        }
                        className="text-[11px] text-slate-600 hover:text-slate-900 underline cursor-pointer"
                      >
                        重置校准
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveGlb()}
                        className="text-[11px] text-[#B91C1C] hover:underline cursor-pointer"
                      >
                        移除底模
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* CENTER WORKSPACE: Interactive 2D Metric Floorplan + Live 3D Split Preview */}
        <section className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* 2D Interactive SVG Floorplan Canvas */}
          {viewLayout !== '3d' && (
            <div
              className={`relative flex flex-col bg-[#F1F5F9] overflow-hidden ${
                viewLayout === 'split'
                  ? 'h-1/2 md:h-full md:w-1/2 border-b md:border-b-0 md:border-r border-slate-200'
                  : 'w-full h-full'
              }`}
            >
              <div className="shrink-0 px-3 py-1.5 bg-white/95 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-semibold text-slate-800">2D 画布</span>
                  {/* Direct Inline Editable Canvas Width × Depth Inputs */}
                  <div className="inline-flex items-center gap-1 bg-[#EFF6FF] border border-[#BFDBFE] rounded-md px-1.5 py-0.5 text-[#1E3A8A]">
                    <span className="text-[10px] font-medium">宽</span>
                    <input
                      ref={widthInputRef}
                      type="number"
                      min={3}
                      max={60}
                      step={0.5}
                      value={widthInputText}
                      onChange={(e) => {
                        setWidthInputText(e.target.value);
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 3 && v <= 60) {
                          setFloorplan((prev) => ({
                            ...prev,
                            widthMeters: Number(v.toFixed(1)),
                          }));
                        }
                      }}
                      onBlur={(e) => commitRoomSize('w', e.target.value)}
                      aria-label="画布宽度(米)"
                      className="w-12 h-5 px-1 bg-white border border-[#93C5FD] rounded font-mono text-[11px] font-bold text-slate-900 text-center focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <span className="text-[10px]">m × 深</span>
                    <input
                      ref={depthInputRef}
                      type="number"
                      min={3}
                      max={60}
                      step={0.5}
                      value={depthInputText}
                      onChange={(e) => {
                        setDepthInputText(e.target.value);
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 3 && v <= 60) {
                          setFloorplan((prev) => ({
                            ...prev,
                            depthMeters: Number(v.toFixed(1)),
                          }));
                        }
                      }}
                      onBlur={(e) => commitRoomSize('d', e.target.value)}
                      aria-label="画布进深(米)"
                      className="w-12 h-5 px-1 bg-white border border-[#93C5FD] rounded font-mono text-[11px] font-bold text-slate-900 text-center focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <span className="text-[10px]">m</span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <div className="inline-flex items-center bg-slate-100 rounded-md p-0.5 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setCanvasZoom((z) => clampZoom(z - 0.2))}
                      title="缩小画布"
                      className="h-5 w-5 flex items-center justify-center rounded text-slate-600 hover:bg-white hover:text-slate-900 cursor-pointer"
                    >
                      <ZoomOut className="w-3 h-3" />
                    </button>
                    <span className="px-1.5 font-mono text-[10px] text-slate-700 tabular-nums">
                      {Math.round(canvasZoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setCanvasZoom((z) => clampZoom(z + 0.2))}
                      title="放大画布"
                      className="h-5 w-5 flex items-center justify-center rounded text-slate-600 hover:bg-white hover:text-slate-900 cursor-pointer"
                    >
                      <ZoomIn className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCanvasZoom(1);
                        setCanvasPan({ x: 0, z: 0 });
                      }}
                      title="重置画布缩放与居中"
                      className="h-5 px-1 flex items-center justify-center rounded text-slate-600 hover:bg-white hover:text-[#1D4ED8] cursor-pointer"
                    >
                      <Maximize2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>

              {selectedShelf && (
                <div className="shrink-0 px-2.5 py-1.5 bg-[#EFF6FF] border-b border-[#BFDBFE] flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="font-semibold text-[#1E3A8A] truncate max-w-[110px]">
                    {selectedShelf.name}
                  </span>
                  <button
                    type="button"
                    onClick={handleRotateSelected90}
                    className="h-6 px-2 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-medium rounded-md flex items-center gap-1 cursor-pointer transition-colors"
                    title="顺时针旋转 90°（快捷键 R）"
                  >
                    <RotateCw className="w-3 h-3" />
                    旋转 90°（横⇄竖）
                  </button>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { deg: 0, label: '朝下(横)' },
                        { deg: 90, label: '朝右(竖)' },
                        { deg: 180, label: '朝上(横)' },
                        { deg: -90, label: '朝左(竖)' },
                      ] as const
                    ).map((opt) => {
                      const curr = radToDeg(selectedShelf.rotationY);
                      const isActive =
                        Math.abs(curr - opt.deg) <= 5 ||
                        (opt.deg === 180 && Math.abs(curr + 180) <= 5);
                      return (
                        <button
                          key={opt.deg}
                          type="button"
                          onClick={() =>
                            updateShelf(
                              selectedShelf.shelfId,
                              { rotationY: degToRad(opt.deg) },
                              true
                            )
                          }
                          className={`h-6 px-1.5 rounded-md border text-[10px] font-medium cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-white border-[#1D4ED8] text-[#1D4ED8]'
                              : 'bg-white/75 border-slate-200 text-slate-600 hover:bg-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="ml-auto flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleDuplicateSelected}
                      title="复制此货架"
                      className="h-6 w-6 flex items-center justify-center rounded-md bg-white border border-slate-200 text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteSelected}
                      title="删除此货架"
                      className="h-6 w-6 flex items-center justify-center rounded-md bg-white border border-slate-200 text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}

              <div className="flex-1 min-h-0 relative p-2 flex items-center justify-center">
                {activeResizeEdge && (
                  <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1 bg-[#1D4ED8] text-white text-xs font-mono font-semibold rounded-lg shadow-md pointer-events-none">
                    正在调整尺寸：宽 {floorplan.widthMeters.toFixed(1)}m × 深 {floorplan.depthMeters.toFixed(1)}m
                  </div>
                )}
                <svg
                  ref={svgRef}
                  viewBox={`${vbMinX} ${vbMinZ} ${vbWidth} ${vbDepth}`}
                  className="w-full h-full max-w-full max-h-full select-none touch-none cursor-grab active:cursor-grabbing"
                  onWheel={handleCanvasWheel}
                  onPointerDown={handleCanvasBgPointerDown}
                  onPointerMove={handleCanvasBgPointerMove}
                  onPointerUp={handleCanvasBgPointerUp}
                >
                  {/* Room Fill */}
                  <rect
                    x={-floorplan.widthMeters / 2}
                    y={-floorplan.depthMeters / 2}
                    width={floorplan.widthMeters}
                    height={floorplan.depthMeters}
                    fill="#FFFFFF"
                    stroke={activeResizeEdge ? '#1D4ED8' : '#64748B'}
                    strokeWidth={activeResizeEdge ? 0.08 : 0.06}
                  />

                  {/* Optional Reference Tracing Image Underlay */}
                  {floorplan.referenceImageDataUrl && (
                    <image
                      href={floorplan.referenceImageDataUrl}
                      x={-floorplan.widthMeters / 2}
                      y={-floorplan.depthMeters / 2}
                      width={floorplan.widthMeters}
                      height={floorplan.depthMeters}
                      preserveAspectRatio="xMidYMid meet"
                      opacity={floorplan.referenceOpacity ?? 0.35}
                      pointerEvents="none"
                    />
                  )}

                  {/* 1m Metric Grid Lines + Coordinate Ruler Ticks */}
                  {(() => {
                    const hw = floorplan.widthMeters / 2;
                    const hd = floorplan.depthMeters / 2;
                    const tickStepW = floorplan.widthMeters > 16 ? 2 : 1;
                    const tickStepD = floorplan.depthMeters > 14 ? 2 : 1;
                    return (
                      <g pointerEvents="none">
                        {Array.from({ length: Math.floor(floorplan.widthMeters) + 1 }).map((_, idx) => {
                          const x = -hw + idx;
                          if (x > hw + 0.01) return null;
                          return (
                            <g key={`gx-${idx}`}>
                              <line
                                x1={x}
                                y1={-hd}
                                x2={x}
                                y2={hd}
                                stroke={idx % 5 === 0 ? '#CBD5E1' : '#E2E8F0'}
                                strokeWidth={idx % 5 === 0 ? 0.035 : 0.022}
                              />
                              {idx % tickStepW === 0 && (
                                <text
                                  x={x}
                                  y={-hd - 0.14}
                                  textAnchor="middle"
                                  fontSize={0.21}
                                  fill="#94A3B8"
                                  fontFamily="monospace"
                                >
                                  {idx}
                                </text>
                              )}
                            </g>
                          );
                        })}
                        {Array.from({ length: Math.floor(floorplan.depthMeters) + 1 }).map((_, idx) => {
                          const z = -hd + idx;
                          if (z > hd + 0.01) return null;
                          return (
                            <g key={`gz-${idx}`}>
                              <line
                                x1={-hw}
                                y1={z}
                                x2={hw}
                                y2={z}
                                stroke={idx % 5 === 0 ? '#CBD5E1' : '#E2E8F0'}
                                strokeWidth={idx % 5 === 0 ? 0.035 : 0.022}
                              />
                              {idx % tickStepD === 0 && (
                                <text
                                  x={-hw - 0.16}
                                  y={z + 0.07}
                                  textAnchor="end"
                                  fontSize={0.21}
                                  fill="#94A3B8"
                                  fontFamily="monospace"
                                >
                                  {idx}
                                </text>
                              )}
                            </g>
                          );
                        })}

                        {/* Architectural Dimension Lines: Top Width & Left Depth */}
                        {/* Top Width Dimension */}
                        <line
                          x1={-hw}
                          y1={-hd - 0.72}
                          x2={hw}
                          y2={-hd - 0.72}
                          stroke="#1D4ED8"
                          strokeWidth={0.035}
                        />
                        <line
                          x1={-hw}
                          y1={-hd - 0.9}
                          x2={-hw}
                          y2={-hd - 0.52}
                          stroke="#1D4ED8"
                          strokeWidth={0.035}
                        />
                        <line
                          x1={hw}
                          y1={-hd - 0.9}
                          x2={hw}
                          y2={-hd - 0.52}
                          stroke="#1D4ED8"
                          strokeWidth={0.035}
                        />
                        {/* Clickable Top Width Dimension Pill */}
                        <g
                          style={{ cursor: 'pointer', pointerEvents: 'auto' }}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            widthInputRef.current?.focus();
                            widthInputRef.current?.select();
                          }}
                        >
                          <title>点击直接输入修改房间宽度</title>
                          <rect
                            x={-1.25}
                            y={-hd - 0.96}
                            width={2.5}
                            height={0.5}
                            rx={0.14}
                            fill="#EFF6FF"
                            stroke="#60A5FA"
                            strokeWidth={0.035}
                          />
                          <text
                            x={0}
                            y={-hd - 0.69}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={0.28}
                            fontWeight={700}
                            fill="#1E3A8A"
                            fontFamily="monospace"
                          >
                            宽 {floorplan.widthMeters.toFixed(1)}m ✎
                          </text>
                        </g>

                        {/* Left Depth Dimension */}
                        <line
                          x1={-hw - 0.78}
                          y1={-hd}
                          x2={-hw - 0.78}
                          y2={hd}
                          stroke="#1D4ED8"
                          strokeWidth={0.035}
                        />
                        <line
                          x1={-hw - 0.96}
                          y1={-hd}
                          x2={-hw - 0.58}
                          y2={-hd}
                          stroke="#1D4ED8"
                          strokeWidth={0.035}
                        />
                        <line
                          x1={-hw - 0.96}
                          y1={hd}
                          x2={-hw - 0.58}
                          y2={hd}
                          stroke="#1D4ED8"
                          strokeWidth={0.035}
                        />
                        <g
                          transform={`translate(${-hw - 0.78}, 0) rotate(-90)`}
                          style={{ cursor: 'pointer', pointerEvents: 'auto' }}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            depthInputRef.current?.focus();
                            depthInputRef.current?.select();
                          }}
                        >
                          <title>点击直接输入修改房间进深</title>
                          <rect
                            x={-1.25}
                            y={-0.25}
                            width={2.5}
                            height={0.5}
                            rx={0.14}
                            fill="#EFF6FF"
                            stroke="#60A5FA"
                            strokeWidth={0.035}
                          />
                          <text
                            x={0}
                            y={0.02}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={0.28}
                            fontWeight={700}
                            fill="#1E3A8A"
                            fontFamily="monospace"
                          >
                            深 {floorplan.depthMeters.toFixed(1)}m ✎
                          </text>
                        </g>
                      </g>
                    );
                  })()}

                  {/* Interactive Irregular Floorplan Blocks (Extensions, Cutouts, Pillars, Arcs) */}
                  {(floorplan.floorBlocks ?? []).map((blk) => {
                    const isSel = blk.id === selectedBlockId;
                    if (blk.kind === 'arc') {
                      return (
                        <g
                          key={blk.id}
                          onPointerDown={(e) => handleBlockPointerDown(e, blk)}
                          onPointerMove={handleBlockPointerMove}
                          onPointerUp={handleBlockPointerUp}
                          style={{ cursor: 'grab' }}
                        >
                          <ellipse
                            cx={blk.x}
                            cy={blk.z}
                            rx={blk.w / 2}
                            ry={blk.d / 2}
                            fill={isSel ? '#EFF6FF' : '#FFFFFF'}
                            stroke={isSel ? '#1D4ED8' : '#059669'}
                            strokeWidth={isSel ? 0.08 : 0.05}
                          />
                          <text
                            x={blk.x}
                            y={blk.z}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={0.22}
                            fontWeight={600}
                            fill="#047857"
                            pointerEvents="none"
                          >
                            {blk.label}
                          </text>
                        </g>
                      );
                    }
                    const fill =
                      blk.kind === 'cutout'
                        ? isSel
                          ? '#CBD5E1'
                          : '#E2E8F0'
                        : blk.kind === 'pillar'
                        ? isSel
                          ? '#1E293B'
                          : '#475569'
                        : isSel
                        ? '#EFF6FF'
                        : '#FFFFFF';
                    const stroke = isSel
                      ? '#1D4ED8'
                      : blk.kind === 'cutout'
                      ? '#64748B'
                      : blk.kind === 'pillar'
                      ? '#0F172A'
                      : '#2563EB';
                    return (
                      <g
                        key={blk.id}
                        onPointerDown={(e) => handleBlockPointerDown(e, blk)}
                        onPointerMove={handleBlockPointerMove}
                        onPointerUp={handleBlockPointerUp}
                        style={{ cursor: 'grab' }}
                      >
                        <rect
                          x={blk.x - blk.w / 2}
                          y={blk.z - blk.d / 2}
                          width={blk.w}
                          height={blk.d}
                          rx={blk.kind === 'pillar' ? 0.04 : 0.06}
                          fill={fill}
                          stroke={stroke}
                          strokeDasharray={blk.kind === 'cutout' ? '0.22 0.14' : undefined}
                          strokeWidth={isSel ? 0.08 : 0.05}
                        />
                        {blk.kind !== 'pillar' && (
                          <text
                            x={blk.x}
                            y={blk.z}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={0.22}
                            fontWeight={600}
                            fill={blk.kind === 'cutout' ? '#475569' : '#1E3A8A'}
                            pointerEvents="none"
                          >
                            {blk.label} ({blk.w}×{blk.d}m)
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {/* Entrance Indicator */}
                  {(() => {
                    const hw = floorplan.widthMeters / 2;
                    const hd = floorplan.depthMeters / 2;
                    const side = floorplan.entranceSide;
                    const ex = side === 'east' ? hw + 0.62 : side === 'west' ? -hw - 1.35 : 0;
                    const ez = side === 'south' ? hd + 0.66 : side === 'north' ? -hd - 1.35 : 0;
                    return (
                      <g pointerEvents="none">
                        <text
                          x={ex}
                          y={ez}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize={0.32}
                          fontWeight={600}
                          fill="#1D4ED8"
                        >
                          客流入口
                        </text>
                      </g>
                    );
                  })()}

                  {/* Interactive Draggable Shelves */}
                  {shelves.map((shelf) => {
                    const shape = normalizeShelfShape(shelf.shape);
                    const isSelected = shelf.shelfId === selectedShelfId;
                    // Three.js rotationY rotates +Z toward +X; in SVG (+X right, +Y=+Z down), that is -rotationY degrees
                    const svgRotDeg = -(shelf.rotationY * 180) / Math.PI;

                    if (shape === 'round') {
                      const r = getShelfRadius(shelf);
                      const coreR = Math.max(0.24, r - Math.min(shelf.binDepth, r * 0.42) - 0.05);
                      const startA = shelf.startAngle ?? 0;
                      const step = (Math.PI * 2) / Math.max(1, shelf.cols);
                      const firstSectorMid = startA + step / 2;

                      return (
                        <g
                          key={shelf.shelfId}
                          transform={`translate(${shelf.posX}, ${shelf.posZ}) rotate(${svgRotDeg})`}
                          onPointerDown={(e) => handleShelfPointerDown(e, shelf)}
                          onPointerMove={handleShelfPointerMove}
                          onPointerUp={handleShelfPointerUp}
                          style={{ cursor: 'grab' }}
                        >
                          <circle
                            cx={0}
                            cy={0}
                            r={r}
                            fill={isSelected ? '#DBEAFE' : '#E0F2FE'}
                            stroke={isSelected ? '#1D4ED8' : '#0284C7'}
                            strokeWidth={isSelected ? 0.08 : 0.045}
                          />
                          <circle
                            cx={0}
                            cy={0}
                            r={coreR}
                            fill="#FFFFFF"
                            stroke="#94A3B8"
                            strokeWidth={0.03}
                          />
                          {/* Radial Sector Dividers */}
                          {Array.from({ length: shelf.cols }).map((_, ci) => {
                            const a = startA + ci * step;
                            return (
                              <line
                                key={ci}
                                x1={Math.sin(a) * coreR}
                                y1={Math.cos(a) * coreR}
                                x2={Math.sin(a) * r}
                                y2={Math.cos(a) * r}
                                stroke="#0284C7"
                                strokeOpacity={0.35}
                                strokeWidth={0.025}
                              />
                            );
                          })}
                          {/* Sector #1 Start Marker */}
                          <circle
                            cx={Math.sin(firstSectorMid) * ((r + coreR) / 2)}
                            cy={Math.cos(firstSectorMid) * ((r + coreR) / 2)}
                            r={0.14}
                            fill="#1D4ED8"
                          />
                          <text
                            x={Math.sin(firstSectorMid) * ((r + coreR) / 2)}
                            y={Math.cos(firstSectorMid) * ((r + coreR) / 2)}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={0.18}
                            fontWeight={700}
                            fill="#FFFFFF"
                          >
                            1
                          </text>
                          <text
                            x={0}
                            y={-0.06}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={0.22}
                            fontWeight={700}
                            fill="#0F172A"
                            transform={`rotate(${-svgRotDeg})`}
                          >
                            {shelf.name.slice(0, 7)}
                          </text>
                          <text
                            x={0}
                            y={0.2}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={0.17}
                            fill="#475569"
                            transform={`rotate(${-svgRotDeg})`}
                          >
                            圆 {shelf.rows}×{shelf.cols}
                          </text>
                        </g>
                      );
                    }

                    if (shape === 'arc') {
                      const r = getShelfRadius(shelf);
                      const sweep = getShelfSweepAngle(shelf);
                      const startA = shelf.startAngle ?? -sweep / 2;
                      const innerR = Math.max(0.22, r - Math.min(shelf.binDepth, r * 0.42) - 0.05);
                      const pathD = describeArcWedgePath(r, innerR, startA, sweep);
                      const step = sweep / Math.max(1, shelf.cols);
                      const midA = startA + sweep / 2;

                      return (
                        <g
                          key={shelf.shelfId}
                          transform={`translate(${shelf.posX}, ${shelf.posZ}) rotate(${svgRotDeg})`}
                          onPointerDown={(e) => handleShelfPointerDown(e, shelf)}
                          onPointerMove={handleShelfPointerMove}
                          onPointerUp={handleShelfPointerUp}
                          style={{ cursor: 'grab' }}
                        >
                          <path
                            d={pathD}
                            fill={isSelected ? '#D1FAE5' : '#ECFDF5'}
                            stroke={isSelected ? '#1D4ED8' : '#059669'}
                            strokeWidth={isSelected ? 0.08 : 0.045}
                          />
                          {Array.from({ length: shelf.cols - 1 }).map((_, ci) => {
                            const a = startA + (ci + 1) * step;
                            return (
                              <line
                                key={ci}
                                x1={Math.sin(a) * innerR}
                                y1={Math.cos(a) * innerR}
                                x2={Math.sin(a) * r}
                                y2={Math.cos(a) * r}
                                stroke="#059669"
                                strokeOpacity={0.35}
                                strokeWidth={0.025}
                              />
                            );
                          })}
                          <text
                            x={Math.sin(midA) * (r * 0.45)}
                            y={Math.cos(midA) * (r * 0.45)}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={0.2}
                            fontWeight={700}
                            fill="#0F172A"
                            transform={`rotate(${-svgRotDeg}, ${Math.sin(midA) * (r * 0.45)}, ${Math.cos(midA) * (r * 0.45)})`}
                          >
                            {shelf.name.slice(0, 6)}
                          </text>
                        </g>
                      );
                    }

                    // Rectangular Shelf
                    const gap = 0.04;
                    const w = shelf.cols * shelf.binWidth + (shelf.cols - 1) * gap + 0.14;
                    const d = shelf.binDepth + 0.1;

                    return (
                      <g
                        key={shelf.shelfId}
                        transform={`translate(${shelf.posX}, ${shelf.posZ}) rotate(${svgRotDeg})`}
                        onPointerDown={(e) => handleShelfPointerDown(e, shelf)}
                        onPointerMove={handleShelfPointerMove}
                        onPointerUp={handleShelfPointerUp}
                        style={{ cursor: 'grab' }}
                      >
                        <rect
                          x={-w / 2}
                          y={-d / 2}
                          width={w}
                          height={d}
                          rx={0.05}
                          fill={
                            isSelected
                              ? '#DBEAFE'
                              : shelf.type === 'wall'
                              ? '#EFF6FF'
                              : shelf.type === 'endcap'
                              ? '#ECFDF5'
                              : '#F8FAFC'
                          }
                          stroke={isSelected ? '#1D4ED8' : '#475569'}
                          strokeWidth={isSelected ? 0.075 : 0.04}
                        />
                        {/* Front-facing edge & outward direction arrow (+Z side) */}
                        <line
                          x1={-w / 2 + 0.06}
                          y1={d / 2}
                          x2={w / 2 - 0.06}
                          y2={d / 2}
                          stroke={isSelected ? '#1D4ED8' : '#0EA5E9'}
                          strokeWidth={0.09}
                        />
                        <polygon
                          points={`-0.14,${d / 2} 0.14,${d / 2} 0,${d / 2 + 0.2}`}
                          fill={isSelected ? '#1D4ED8' : '#0EA5E9'}
                          pointerEvents="none"
                        />
                        <text
                          x={0}
                          y={0}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize={0.21}
                          fontWeight={700}
                          fill="#0F172A"
                          transform={
                            Math.abs(radToDeg(shelf.rotationY)) > 135 ? 'rotate(180)' : undefined
                          }
                        >
                          {shelf.name.slice(0, 10)} ({shelf.rows}×{shelf.cols})
                        </text>
                      </g>
                    );
                  })}

                  {/* Draggable Room Wall Resize Handles rendered ON TOP with generous hit areas */}
                  {(() => {
                    const hw = floorplan.widthMeters / 2;
                    const hd = floorplan.depthMeters / 2;
                    return (
                      <g>
                        {/* East Wall Handle (Width) */}
                        <g
                          onPointerDown={(e) => handleRoomResizeDown(e, 'east')}
                          onPointerMove={handleRoomResizeMove}
                          onPointerUp={handleRoomResizeUp}
                          style={{ cursor: 'ew-resize' }}
                        >
                          <title>左右拖动调整门店宽度（当前 {floorplan.widthMeters.toFixed(1)}m）</title>
                          <rect x={hw - 0.35} y={-hd + 0.5} width={0.7} height={Math.max(1, floorplan.depthMeters - 1)} fill="transparent" />
                          <rect
                            x={hw - 0.17}
                            y={-0.85}
                            width={0.34}
                            height={1.7}
                            rx={0.14}
                            fill={activeResizeEdge === 'east' ? '#1E40AF' : '#2563EB'}
                            stroke="#FFFFFF"
                            strokeWidth={0.05}
                          />
                          <line x1={hw - 0.05} y1={-0.35} x2={hw - 0.05} y2={0.35} stroke="#FFFFFF" strokeWidth={0.04} />
                          <line x1={hw + 0.05} y1={-0.35} x2={hw + 0.05} y2={0.35} stroke="#FFFFFF" strokeWidth={0.04} />
                        </g>

                        {/* West Wall Handle (Width) */}
                        <g
                          onPointerDown={(e) => handleRoomResizeDown(e, 'west')}
                          onPointerMove={handleRoomResizeMove}
                          onPointerUp={handleRoomResizeUp}
                          style={{ cursor: 'ew-resize' }}
                        >
                          <title>左右拖动调整门店宽度</title>
                          <rect x={-hw - 0.35} y={-hd + 0.5} width={0.7} height={Math.max(1, floorplan.depthMeters - 1)} fill="transparent" />
                          <rect
                            x={-hw - 0.17}
                            y={-0.85}
                            width={0.34}
                            height={1.7}
                            rx={0.14}
                            fill={activeResizeEdge === 'west' ? '#1E40AF' : '#60A5FA'}
                            stroke="#FFFFFF"
                            strokeWidth={0.05}
                          />
                        </g>

                        {/* South Wall Handle (Depth) */}
                        <g
                          onPointerDown={(e) => handleRoomResizeDown(e, 'south')}
                          onPointerMove={handleRoomResizeMove}
                          onPointerUp={handleRoomResizeUp}
                          style={{ cursor: 'ns-resize' }}
                        >
                          <title>上下拖动调整门店进深（当前 {floorplan.depthMeters.toFixed(1)}m）</title>
                          <rect x={-hw + 0.5} y={hd - 0.35} width={Math.max(1, floorplan.widthMeters - 1)} height={0.7} fill="transparent" />
                          <rect
                            x={-0.85}
                            y={hd - 0.17}
                            width={1.7}
                            height={0.34}
                            rx={0.14}
                            fill={activeResizeEdge === 'south' ? '#1E40AF' : '#2563EB'}
                            stroke="#FFFFFF"
                            strokeWidth={0.05}
                          />
                          <line x1={-0.35} y1={hd - 0.05} x2={0.35} y2={hd - 0.05} stroke="#FFFFFF" strokeWidth={0.04} />
                          <line x1={-0.35} y1={hd + 0.05} x2={0.35} y2={hd + 0.05} stroke="#FFFFFF" strokeWidth={0.04} />
                        </g>

                        {/* North Wall Handle (Depth) */}
                        <g
                          onPointerDown={(e) => handleRoomResizeDown(e, 'north')}
                          onPointerMove={handleRoomResizeMove}
                          onPointerUp={handleRoomResizeUp}
                          style={{ cursor: 'ns-resize' }}
                        >
                          <title>上下拖动调整门店进深</title>
                          <rect x={-hw + 0.5} y={-hd - 0.35} width={Math.max(1, floorplan.widthMeters - 1)} height={0.7} fill="transparent" />
                          <rect
                            x={-0.85}
                            y={-hd - 0.17}
                            width={1.7}
                            height={0.34}
                            rx={0.14}
                            fill={activeResizeEdge === 'north' ? '#1E40AF' : '#60A5FA'}
                            stroke="#FFFFFF"
                            strokeWidth={0.05}
                          />
                        </g>

                        {/* South-East Corner Handle (Width + Depth together) */}
                        <g
                          onPointerDown={(e) => handleRoomResizeDown(e, 'se')}
                          onPointerMove={handleRoomResizeMove}
                          onPointerUp={handleRoomResizeUp}
                          style={{ cursor: 'nwse-resize' }}
                        >
                          <title>斜向拖动同时调整门店宽高</title>
                          <rect x={hw - 0.45} y={hd - 0.45} width={0.9} height={0.9} fill="transparent" />
                          <rect
                            x={hw - 0.25}
                            y={hd - 0.25}
                            width={0.5}
                            height={0.5}
                            rx={0.12}
                            fill={activeResizeEdge === 'se' ? '#1E3A8A' : '#1D4ED8'}
                            stroke="#FFFFFF"
                            strokeWidth={0.06}
                          />
                        </g>
                      </g>
                    );
                  })()}
                </svg>
              </div>
            </div>
          )}

          {/* Live 3D Architectural Preview */}
          {viewLayout !== '2d' && (
            <div
              className={`relative flex flex-col bg-[#EEF1F5] overflow-hidden ${
                viewLayout === 'split' ? 'h-1/2 md:h-full md:w-1/2' : 'w-full h-full'
              }`}
            >
              <div className="shrink-0 px-3 py-1.5 bg-white/95 border-b border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
                <span className="font-medium text-slate-800">
                  3D 实时空间预览（点击货架即可选中调参）
                </span>
                <button
                  type="button"
                  onClick={() => setCameraSeq((n) => n + 1)}
                  className="text-[#1D4ED8] hover:underline cursor-pointer"
                >
                  复位全景
                </button>
              </div>
              <div className="flex-1 min-h-0">
                <StoreScene3D
                  shelves={shelves}
                  cells={liveCells}
                  skus={bundle.layout.skus}
                  report={liveReport}
                  floorplan={floorplan}
                  glbBuffer={glbBuffer}
                  selectedSkuCode={null}
                  selectedCategory={null}
                  selectedShelfId={selectedShelfId}
                  heatFilter="all"
                  cameraPreset="overview"
                  cameraPresetSeq={cameraSeq}
                  focusShelfId={null}
                  focusSeq={0}
                  editMode={false}
                  studioMode={true}
                  selectedCellIds={new Set()}
                  storeName={storeName}
                  onSelectBin={(cell) => setSelectedShelfId(cell.shelfId)}
                  onSelectShelf={(id) => setSelectedShelfId(id)}
                  onClearSelection={() => setSelectedShelfId(null)}
                />
              </div>
            </div>
          )}
        </section>

        {/* RIGHT INSPECTOR: Room Dimensions & Selected Shelf Properties */}
        <aside className="shrink-0 lg:w-[288px] bg-white border-t lg:border-t-0 lg:border-l border-slate-200 overflow-y-auto p-3.5 space-y-4 max-h-[34vh] lg:max-h-none scrollbar-thin">
          {/* Room Dimensions Section */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-900">主画布空间尺寸 (3~60m)</div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-500">宽 (m)</span>
                <input
                  type="number"
                  min={3}
                  max={60}
                  step={0.5}
                  value={widthInputText}
                  onChange={(e) => {
                    setWidthInputText(e.target.value);
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 3 && v <= 60) {
                      setFloorplan((prev) => ({ ...prev, widthMeters: Number(v.toFixed(1)) }));
                    }
                  }}
                  onBlur={(e) => commitRoomSize('w', e.target.value)}
                  className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-500">深 (m)</span>
                <input
                  type="number"
                  min={3}
                  max={60}
                  step={0.5}
                  value={depthInputText}
                  onChange={(e) => {
                    setDepthInputText(e.target.value);
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 3 && v <= 60) {
                      setFloorplan((prev) => ({ ...prev, depthMeters: Number(v.toFixed(1)) }));
                    }
                  }}
                  onBlur={(e) => commitRoomSize('d', e.target.value)}
                  className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-500">入口方向</span>
                <select
                  value={floorplan.entranceSide}
                  onChange={(e) =>
                    setFloorplan((prev) => ({
                      ...prev,
                      entranceSide: e.target.value as EntranceSide,
                    }))
                  }
                  className="h-8 px-1.5 border border-slate-200 rounded-lg bg-white text-slate-800"
                >
                  <option value="south">南侧</option>
                  <option value="north">北侧</option>
                  <option value="east">东侧</option>
                  <option value="west">西侧</option>
                </select>
              </label>
            </div>
          </div>

          <hr className="border-slate-200" />

          {/* Selected Irregular FloorBlock Inspector */}
          {selectedBlock ? (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">不规则户型拼块属性</span>
                <span className="text-[11px] font-medium text-[#1D4ED8]">
                  {selectedBlock.kind === 'cutout'
                    ? '缺角/禁摆'
                    : selectedBlock.kind === 'pillar'
                    ? '承重立柱'
                    : selectedBlock.kind === 'arc'
                    ? '弧形外扩'
                    : '扩展地面'}
                </span>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-500">拼块名称</span>
                <input
                  type="text"
                  value={selectedBlock.label}
                  maxLength={24}
                  onChange={(e) => updateFloorBlock(selectedBlock.id, { label: e.target.value })}
                  className="h-8 px-2.5 border border-slate-200 rounded-lg text-slate-900"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-500">宽 (m)</span>
                  <input
                    type="number"
                    min={0.4}
                    max={25}
                    step={0.2}
                    value={selectedBlock.w}
                    onChange={(e) =>
                      updateFloorBlock(selectedBlock.id, {
                        w: Math.max(0.4, Math.min(25, Number(e.target.value) || 1)),
                      })
                    }
                    className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-500">深 (m)</span>
                  <input
                    type="number"
                    min={0.4}
                    max={25}
                    step={0.2}
                    value={selectedBlock.d}
                    onChange={(e) =>
                      updateFloorBlock(selectedBlock.id, {
                        d: Math.max(0.4, Math.min(25, Number(e.target.value) || 1)),
                      })
                    }
                    className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-500">中心 X (m)</span>
                  <input
                    type="number"
                    step={0.2}
                    value={selectedBlock.x}
                    onChange={(e) =>
                      updateFloorBlock(selectedBlock.id, { x: Number(e.target.value) || 0 })
                    }
                    className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-500">中心 Z (m)</span>
                  <input
                    type="number"
                    step={0.2}
                    value={selectedBlock.z}
                    onChange={(e) =>
                      updateFloorBlock(selectedBlock.id, { z: Number(e.target.value) || 0 })
                    }
                    className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={() => deleteFloorBlock(selectedBlock.id)}
                className="w-full h-8 px-2.5 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] hover:bg-[#FEE2E2] rounded-lg flex items-center justify-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                删除此户型拼块
              </button>
            </div>
          ) : !selectedShelf ? (
            <div className="py-6 text-center text-xs text-slate-400 space-y-1">
              <p className="font-medium text-slate-600">未选中货架或拼块</p>
              <p>请在 2D 平面图或 3D 视口中点击任意货架或户型拼块进行精确调整</p>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">货架属性编辑</span>
                <span className="font-mono text-[11px] text-[#1D4ED8] font-semibold">
                  {selectedShelf.rows * selectedShelf.cols} 缸
                </span>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-500">货架名称（即导出 Excel Sheet 名）</span>
                <input
                  type="text"
                  value={selectedShelf.name}
                  maxLength={40}
                  onChange={(e) => updateShelf(selectedShelf.shelfId, { name: e.target.value })}
                  className="h-8 px-2.5 border border-slate-200 rounded-lg text-slate-900"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-500">几何造型</span>
                  <select
                    value={normalizeShelfShape(selectedShelf.shape)}
                    onChange={(e) => {
                      const nextShape = e.target.value as ShelfShape;
                      updateShelf(
                        selectedShelf.shelfId,
                        {
                          shape: nextShape,
                          ...(nextShape === 'round'
                            ? {
                                radius: selectedShelf.radius || 1.45,
                                startAngle: 0,
                                sweepAngle: Math.PI * 2,
                              }
                            : nextShape === 'arc'
                            ? {
                                radius: selectedShelf.radius || 1.25,
                                startAngle: -Math.PI / 2,
                                sweepAngle: Math.PI,
                              }
                            : {}),
                        },
                        true
                      );
                    }}
                    className="h-8 px-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="rect">矩形直排</option>
                    <option value="round">圆形 360° 岛台</option>
                    <option value="arc">弧形端头</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-500">业务类型</span>
                  <select
                    value={selectedShelf.type}
                    onChange={(e) =>
                      updateShelf(selectedShelf.shelfId, { type: e.target.value as ShelfType })
                    }
                    className="h-8 px-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="wall">靠墙架</option>
                    <option value="island">中岛柜</option>
                    <option value="endcap">端头架</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-500">层数 (1~8)</span>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={selectedShelf.rows}
                    onChange={(e) =>
                      updateShelf(
                        selectedShelf.shelfId,
                        { rows: Math.max(1, Math.min(8, Math.round(Number(e.target.value) || 1))) },
                        true
                      )
                    }
                    className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-500">
                    {normalizeShelfShape(selectedShelf.shape) === 'rect'
                      ? '列数 (1~16)'
                      : '扇区数 (3~16)'}
                  </span>
                  <input
                    type="number"
                    min={normalizeShelfShape(selectedShelf.shape) === 'rect' ? 1 : 3}
                    max={16}
                    value={selectedShelf.cols}
                    onChange={(e) =>
                      updateShelf(
                        selectedShelf.shelfId,
                        {
                          cols: Math.max(
                            normalizeShelfShape(selectedShelf.shape) === 'rect' ? 1 : 3,
                            Math.min(16, Math.round(Number(e.target.value) || 4))
                          ),
                        },
                        true
                      )
                    }
                    className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                  />
                </label>
              </div>

              {/* Radius & Sweep controls for round / arc */}
              {normalizeShelfShape(selectedShelf.shape) !== 'rect' && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600">
                      <span>外径半径 (m)</span>
                      <span className="font-mono font-semibold">
                        {getShelfRadius(selectedShelf).toFixed(2)} m
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.75}
                      max={2.8}
                      step={0.05}
                      value={getShelfRadius(selectedShelf)}
                      onChange={(e) =>
                        updateShelf(selectedShelf.shelfId, { radius: Number(e.target.value) })
                      }
                      className="w-full accent-[#1D4ED8]"
                    />
                  </label>

                  {normalizeShelfShape(selectedShelf.shape) === 'arc' && (
                    <div className="space-y-1">
                      <span className="text-[11px] text-slate-600">弧形张角</span>
                      <div className="grid grid-cols-4 gap-1">
                        {[90, 120, 180, 240].map((deg) => {
                          const rad = degToRad(deg);
                          const isCurr =
                            Math.abs(getShelfSweepAngle(selectedShelf) - rad) < 0.1;
                          return (
                            <button
                              key={deg}
                              type="button"
                              onClick={() =>
                                updateShelf(selectedShelf.shelfId, {
                                  sweepAngle: rad,
                                  startAngle: -rad / 2,
                                })
                              }
                              className={`py-1 font-mono text-[11px] rounded-md border cursor-pointer ${
                                isCurr
                                  ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1D4ED8] font-semibold'
                                  : 'bg-white border-slate-200 text-slate-600'
                              }`}
                            >
                              {deg}°
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Coordinates & Rotation */}
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-500">X 坐标 (m)</span>
                  <input
                    type="number"
                    step={0.1}
                    value={selectedShelf.posX}
                    onChange={(e) =>
                      updateShelf(selectedShelf.shelfId, { posX: Number(e.target.value) || 0 })
                    }
                    className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-500">Z 坐标 (m)</span>
                  <input
                    type="number"
                    step={0.1}
                    value={selectedShelf.posZ}
                    onChange={(e) =>
                      updateShelf(selectedShelf.shelfId, { posZ: Number(e.target.value) || 0 })
                    }
                    className="h-8 px-2 font-mono border border-slate-200 rounded-lg"
                  />
                </label>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span className="flex items-center gap-1">
                    <RotateCw className="w-3 h-3" />
                    朝向角度
                  </span>
                  <span className="font-mono text-slate-800 font-semibold">
                    {radToDeg(selectedShelf.rotationY)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={5}
                  value={radToDeg(selectedShelf.rotationY)}
                  onChange={(e) =>
                    updateShelf(selectedShelf.shelfId, {
                      rotationY: degToRad(Number(e.target.value)),
                    })
                  }
                  className="w-full accent-[#1D4ED8]"
                />
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { deg: 0, degLabel: '0°', dir: '横朝下' },
                      { deg: 90, degLabel: '90°', dir: '竖朝右' },
                      { deg: 180, degLabel: '180°', dir: '横朝上' },
                      { deg: -90, degLabel: '270°', dir: '竖朝左' },
                    ] as const
                  ).map((item) => {
                    const curr = radToDeg(selectedShelf.rotationY);
                    const isActive =
                      Math.abs(curr - item.deg) <= 5 ||
                      (item.deg === 180 && Math.abs(curr + 180) <= 5);
                    return (
                      <button
                        key={item.deg}
                        type="button"
                        onClick={() =>
                          updateShelf(
                            selectedShelf.shelfId,
                            { rotationY: degToRad(item.deg) },
                            true
                          )
                        }
                        className={`py-1 px-0.5 rounded-md border text-center cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1D4ED8] font-semibold'
                            : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                        }`}
                      >
                        <div className="font-mono text-[10px] leading-tight">{item.degLabel}</div>
                        <div className="text-[10px] leading-tight">{item.dir}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Bin Dimensions */}
              <div className="grid grid-cols-3 gap-1.5 pt-1">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500">单缸宽(m)</span>
                  <input
                    type="number"
                    min={0.3}
                    max={1.2}
                    step={0.02}
                    value={selectedShelf.binWidth}
                    onChange={(e) =>
                      updateShelf(selectedShelf.shelfId, {
                        binWidth: Math.max(0.3, Math.min(1.2, Number(e.target.value) || 0.62)),
                      })
                    }
                    className="h-7 px-1.5 font-mono border border-slate-200 rounded-md"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500">单缸高(m)</span>
                  <input
                    type="number"
                    min={0.28}
                    max={0.75}
                    step={0.02}
                    value={selectedShelf.binHeight}
                    onChange={(e) =>
                      updateShelf(selectedShelf.shelfId, {
                        binHeight: Math.max(0.28, Math.min(0.75, Number(e.target.value) || 0.44)),
                      })
                    }
                    className="h-7 px-1.5 font-mono border border-slate-200 rounded-md"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500">单缸深(m)</span>
                  <input
                    type="number"
                    min={0.3}
                    max={0.85}
                    step={0.02}
                    value={selectedShelf.binDepth}
                    onChange={(e) =>
                      updateShelf(selectedShelf.shelfId, {
                        binDepth: Math.max(0.3, Math.min(0.85, Number(e.target.value) || 0.52)),
                      })
                    }
                    className="h-7 px-1.5 font-mono border border-slate-200 rounded-md"
                  />
                </label>
              </div>

              {/* Duplicate & Delete Actions */}
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={handleDuplicateSelected}
                  className="h-8 px-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  复制货架
                </button>
                <button
                  type="button"
                  onClick={handleDeleteSelected}
                  className="h-8 px-2.5 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] hover:bg-[#FEE2E2] rounded-lg flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  删除货架
                </button>
              </div>
            </div>
          )}

          {/* Workflow Tip Card */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600 space-y-1">
            <div className="font-semibold text-slate-800 flex items-center gap-1">
              <Check className="w-3.5 h-3.5 text-[#059669]" />
              建底图 → 绑商品 闭环流程
            </div>
            <p>
              1. 用 AI 识图、3ds Max 底模或拖放组件完成本门店 3D 空间建模；
            </p>
            <p>
              2. 点击顶部「导出空白绑品 Excel」发给营运人员填入打秤码；
            </p>
            <p>
              3. 保存后回到品效工作台导入填好的 Excel，自动还原精确 3D 造型与热力。
            </p>
          </div>
        </aside>
      </div>

      {/* Guardrail Modal 1: Protecting Existing Floorplan & Bound SKUs on Save / Mock Overwrite */}
      {saveGuardMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2.5">
              <AlertTriangle
                className={`w-5 h-5 shrink-0 ${
                  saveGuardMode === 'mock' || floorplanGuardStats.lostBoundCount > 0
                    ? 'text-[#D97706]'
                    : 'text-[#1D4ED8]'
                }`}
              />
              <h3 className="text-sm font-semibold text-slate-900">
                {saveGuardMode === 'mock'
                  ? '覆盖现有商品与销售数据确认'
                  : floorplanGuardStats.lostBoundCount > 0
                  ? '底图变更将影响已绑商品，请确认'
                  : '修改已绑品门店底图确认'}
              </h3>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-600 leading-relaxed">
              <p>
                当前操作门店：
                <strong className="text-slate-900">
                  「{storeName.trim() || bundle.meta.name}」
                </strong>
                （1 店对应 1 套 3D 底图）
              </p>

              {saveGuardMode === 'mock' ? (
                <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-xl text-[#92400E] space-y-1">
                  <p className="font-semibold">
                    本店已有 {floorplanGuardStats.savedBoundCount} 缸商品绑定、
                    {floorplanGuardStats.savedSalesCount} 条销售记录。
                  </p>
                  <p>
                    重新填充模拟数据会覆盖本店现有的商品绑定与销售数据。如想保留原数据，请选择「另存为新测试门店」。
                  </p>
                </div>
              ) : floorplanGuardStats.lostBoundCount > 0 ? (
                <div className="p-3 bg-[#FEF2F2] border border-[#FECACA] rounded-xl text-[#991B1B] space-y-1">
                  <p className="font-semibold">
                    检测到删减货架或缩减层列：原有 {floorplanGuardStats.savedBoundCount} 缸已绑商品中，
                    将保留 {floorplanGuardStats.keptBoundCount} 缸，
                    <strong>解绑丢失 {floorplanGuardStats.lostBoundCount} 缸</strong>。
                  </p>
                  <p>
                    如果不想破坏原门店的陈列绑品数据，建议选择「另存为新门店副本」。
                  </p>
                </div>
              ) : (
                <div className="p-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl text-[#1E3A8A] space-y-1">
                  <p className="font-semibold">
                    安全变更：原有 {floorplanGuardStats.savedBoundCount} 缸商品绑定将 100% 完整保留。
                  </p>
                  <p>
                    本次仅更新了货架位置、朝向、尺寸或新增了空缸位，不会破坏原店商品与销售关系。
                  </p>
                </div>
              )}

              <div className="flex flex-col gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    const mode = saveGuardMode;
                    setSaveGuardMode(null);
                    if (mode === 'mock') {
                      onSaveAndEnterWorkspace(populateMockMerchandisingAndSales(draftBundle));
                    } else {
                      onSaveAndEnterWorkspace(draftBundle);
                    }
                  }}
                  className={`w-full h-9 text-xs font-medium text-white rounded-lg cursor-pointer transition-colors ${
                    saveGuardMode === 'mock' || floorplanGuardStats.lostBoundCount > 0
                      ? 'bg-[#D97706] hover:bg-[#B45309]'
                      : 'bg-[#1D4ED8] hover:bg-[#1E40AF]'
                  }`}
                >
                  {saveGuardMode === 'mock'
                    ? '确认覆盖当前门店并填充模拟销售'
                    : '确认修改当前门店底图（不新建重复店）'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const mode = saveGuardMode;
                    setSaveGuardMode(null);
                    const copy = buildSaveAsNewCopyBundle(draftBundle);
                    if (mode === 'mock') {
                      onSaveAndEnterWorkspace(populateMockMerchandisingAndSales(copy));
                    } else {
                      onSaveAndEnterWorkspace(copy);
                    }
                  }}
                  className="w-full h-9 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg cursor-pointer transition-colors"
                >
                  另存为新门店副本（保护原店数据不动）
                </button>

                <button
                  type="button"
                  onClick={() => setSaveGuardMode(null)}
                  className="w-full h-8 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  取消，返回继续编辑
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Guardrail Modal 2: Protecting Existing Floorplan before AI Re-inference */}
      {aiOverwriteGuardOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-[#D97706] shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900">
                当前门店已有底图，是否覆盖重新识别？
              </h3>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-600 leading-relaxed">
              <p>
                门店 <strong className="text-slate-900">「{storeName.trim() || bundle.meta.name}」</strong>{' '}
                当前已有 <strong>{shelves.length} 组货架</strong>
                {floorplanGuardStats.savedBoundCount > 0 && (
                  <>
                    ，且已绑定{' '}
                    <strong className="text-[#B91C1C]">
                      {floorplanGuardStats.savedBoundCount} 缸商品
                    </strong>
                  </>
                )}
                。
              </p>
              <p>
                执行 AI 识图将按新图纸重新生成全部货架。若要保留现有门店底图与商品绑定，建议先新建空白门店再识图。
              </p>
              <div className="flex flex-col gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setAiOverwriteGuardOpen(false);
                    void executeAiInference();
                  }}
                  className="w-full h-9 text-xs font-medium text-white bg-[#D97706] hover:bg-[#B45309] rounded-lg cursor-pointer"
                >
                  覆盖当前门店底图并开始 AI 识别
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAiOverwriteGuardOpen(false);
                    onBackToHub?.();
                  }}
                  className="w-full h-9 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg cursor-pointer"
                >
                  返回门店列表新建空白门店（保护当前门店不动）
                </button>
                <button
                  type="button"
                  onClick={() => setAiOverwriteGuardOpen(false)}
                  className="w-full h-8 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  取消
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <FileDownloadGuideModal
        result={downloadGuide}
        onClose={() => setDownloadGuide(null)}
      />
    </div>
  );
};
