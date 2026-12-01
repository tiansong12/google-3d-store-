import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Compass,
  FileCheck2,
  Layers,
  Plus,
  Search,
  ShieldCheck,
  Store,
  X,
} from 'lucide-react';
import { createBlankStoreBundle } from '../domain/demoData';
import { DEFAULT_FLOORPLAN, getShelfRadius, normalizeShelfShape } from '../domain/geometry';
import type { FloorBlock, StoreBundle } from '../types/store';

interface StoreBlueprintHubProps {
  stores: StoreBundle[];
  activeStoreId: string;
  onEnterEditor: (storeId: string) => void;
  onEnterWorkspace: (storeId: string) => void;
  onCreateNewStore: (newBundle: StoreBundle) => void;
}

type PresetShape = 'rect' | 'lshape' | 'atrium';

function buildPresetBlocks(shape: PresetShape, w: number, d: number): FloorBlock[] {
  if (shape === 'lshape') {
    const cw = Number(Math.max(1.8, w * 0.34).toFixed(1));
    const cd = Number(Math.max(1.6, d * 0.36).toFixed(1));
    return [
      {
        id: `blk_${Date.now().toString(36)}_cut`,
        label: '东南缺角(禁摆区)',
        kind: 'cutout',
        x: Number((w / 2 - cw / 2).toFixed(2)),
        z: Number((d / 2 - cd / 2).toFixed(2)),
        w: cw,
        d: cd,
      },
    ];
  }
  if (shape === 'atrium') {
    return [
      {
        id: `blk_${Date.now().toString(36)}_arc`,
        label: '入口弧形迎宾前厅',
        kind: 'arc',
        x: 0,
        z: Number((d / 2).toFixed(2)),
        w: Number(Math.min(w * 0.55, 5.4).toFixed(1)),
        d: 2.0,
      },
    ];
  }
  return [];
}

function suggestNextStoreCode(stores: StoreBundle[]): string {
  const used = new Set(
    stores.map((s) => (s.meta.storeCode || '').trim().toUpperCase()).filter(Boolean)
  );
  for (let i = 1; i < 999; i++) {
    const candidate = `MD-${String(i).padStart(3, '0')}`;
    if (!used.has(candidate)) return candidate;
  }
  return `MD-${Date.now().toString().slice(-4)}`;
}

const MiniFloorplanPreview: React.FC<{ bundle: StoreBundle }> = ({ bundle }) => {
  const fp = bundle.layout.floorplan ?? DEFAULT_FLOORPLAN;
  const blocks = fp.floorBlocks ?? [];
  const w = fp.widthMeters;
  const d = fp.depthMeters;
  const pad = 1.6;
  const vbW = w + pad * 2;
  const vbD = d + pad * 2;

  return (
    <svg
      viewBox={`${-vbW / 2} ${-vbD / 2} ${vbW} ${vbD}`}
      className="w-full h-36 bg-[#F8FAFC] rounded-xl border border-slate-200/80"
    >
      {/* Main Room Slab */}
      <rect
        x={-w / 2}
        y={-d / 2}
        width={w}
        height={d}
        fill="#FFFFFF"
        stroke="#64748B"
        strokeWidth={0.14}
        rx={0.15}
      />

      {/* Irregular Floor Blocks */}
      {blocks.map((blk) => {
        if (blk.kind === 'arc') {
          return (
            <ellipse
              key={blk.id}
              cx={blk.x}
              cy={blk.z}
              rx={blk.w / 2}
              ry={blk.d / 2}
              fill="#FFFFFF"
              stroke="#64748B"
              strokeWidth={0.12}
            />
          );
        }
        if (blk.kind === 'cutout') {
          return (
            <rect
              key={blk.id}
              x={blk.x - blk.w / 2}
              y={blk.z - blk.d / 2}
              width={blk.w}
              height={blk.d}
              fill="#E2E8F0"
              stroke="#94A3B8"
              strokeDasharray="0.3 0.2"
              strokeWidth={0.12}
            />
          );
        }
        if (blk.kind === 'pillar') {
          return (
            <rect
              key={blk.id}
              x={blk.x - blk.w / 2}
              y={blk.z - blk.d / 2}
              width={blk.w}
              height={blk.d}
              fill="#475569"
            />
          );
        }
        return (
          <rect
            key={blk.id}
            x={blk.x - blk.w / 2}
            y={blk.z - blk.d / 2}
            width={blk.w}
            height={blk.d}
            fill="#FFFFFF"
            stroke="#64748B"
            strokeWidth={0.12}
          />
        );
      })}

      {/* Shelves Miniature */}
      {bundle.layout.shelves.map((shelf) => {
        const shape = normalizeShelfShape(shelf.shape);
        const svgRot = -(shelf.rotationY * 180) / Math.PI;
        if (shape === 'round') {
          return (
            <circle
              key={shelf.shelfId}
              cx={shelf.posX}
              cy={shelf.posZ}
              r={getShelfRadius(shelf)}
              fill="#DBEAFE"
              stroke="#1D4ED8"
              strokeWidth={0.14}
            />
          );
        }
        if (shape === 'arc') {
          return (
            <circle
              key={shelf.shelfId}
              cx={shelf.posX}
              cy={shelf.posZ}
              r={getShelfRadius(shelf) * 0.85}
              fill="#D1FAE5"
              stroke="#059669"
              strokeWidth={0.14}
            />
          );
        }
        const sw = shelf.cols * shelf.binWidth + (shelf.cols - 1) * 0.04 + 0.14;
        const sd = shelf.binDepth + 0.1;
        return (
          <rect
            key={shelf.shelfId}
            x={-sw / 2}
            y={-sd / 2}
            width={sw}
            height={sd}
            rx={0.08}
            transform={`translate(${shelf.posX}, ${shelf.posZ}) rotate(${svgRot})`}
            fill="#EFF6FF"
            stroke="#2563EB"
            strokeWidth={0.12}
          />
        );
      })}

      {bundle.layout.shelves.length === 0 && (
        <text
          x={0}
          y={0}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize={Math.max(0.65, w * 0.07)}
          fill="#94A3B8"
        >
          空白底图 · 待绘制
        </text>
      )}
    </svg>
  );
};

export const StoreBlueprintHub: React.FC<StoreBlueprintHubProps> = ({
  stores,
  activeStoreId,
  onEnterEditor,
  onEnterWorkspace,
  onCreateNewStore,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [createModalOpen, setCreateModalOpen] = useState(false);

  // Standalone Create-New-Store form (Strict StoreCode + StoreName Gate)
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newWidth, setNewWidth] = useState('12');
  const [newDepth, setNewDepth] = useState('9');
  const [newShape, setNewShape] = useState<PresetShape>('rect');

  const openCreateModal = () => {
    setNewCode(suggestNextStoreCode(stores));
    setNewName('');
    setNewWidth('12');
    setNewDepth('9');
    setNewShape('rect');
    setCreateModalOpen(true);
  };

  const normalizedCodes = useMemo(
    () =>
      new Set(
        stores.map((s) => (s.meta.storeCode || '').trim().toUpperCase()).filter(Boolean)
      ),
    [stores]
  );

  const normalizedNames = useMemo(
    () => new Set(stores.map((s) => s.meta.name.trim()).filter(Boolean)),
    [stores]
  );

  const codeClean = newCode.trim().toUpperCase();
  const nameClean = newName.trim();
  const isCodeDuplicate = Boolean(codeClean && normalizedCodes.has(codeClean));
  const isNameDuplicate = Boolean(nameClean && normalizedNames.has(nameClean));
  const parsedW = Number(newWidth);
  const parsedD = Number(newDepth);
  const isSizeValid =
    Number.isFinite(parsedW) &&
    parsedW >= 3 &&
    parsedW <= 60 &&
    Number.isFinite(parsedD) &&
    parsedD >= 3 &&
    parsedD <= 60;

  const canConfirmCreate =
    codeClean.length >= 2 &&
    nameClean.length >= 2 &&
    !isCodeDuplicate &&
    !isNameDuplicate &&
    isSizeValid;

  const handleConfirmCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfirmCreate) return;
    const fresh = createBlankStoreBundle(nameClean, parsedW, parsedD, 'local-studio', codeClean);
    const presetBlocks = buildPresetBlocks(newShape, parsedW, parsedD);
    if (fresh.layout.floorplan && presetBlocks.length > 0) {
      fresh.layout.floorplan.floorBlocks = presetBlocks;
    }
    setCreateModalOpen(false);
    onCreateNewStore(fresh);
  };

  const filteredStores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return stores;
    return stores.filter(
      (s) =>
        s.meta.name.toLowerCase().includes(q) ||
        (s.meta.storeCode || '').toLowerCase().includes(q)
    );
  }, [stores, searchQuery]);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#F6F7F9] p-4 sm:p-6 scrollbar-thin">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Top Section Header & Standalone Create CTA */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Store className="w-5 h-5 text-[#1D4ED8]" />
              <h1 className="text-base sm:text-lg font-bold text-slate-900">
                门店与专属底图管理台（一店一底图）
              </h1>
            </div>
            <p className="text-xs text-slate-500">
              每家门店凭唯一「门店编号 + 门店名称」绑定 1 张专属 3D 底图。点击下方任意门店卡片即可进入编辑本店底图；如需新增门店，请点击右侧独立建店入口。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜门店编号或名称..."
                className="h-9 pl-8 pr-3 w-48 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            <button
              type="button"
              onClick={openCreateModal}
              className="h-9 px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" />
              新建门店（独立建图入口）
            </button>
          </div>
        </div>

        {/* Store Blueprint Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredStores.map((store) => {
            const fp = store.layout.floorplan ?? DEFAULT_FLOORPLAN;
            const shelfCount = store.layout.shelves.length;
            const cellCount = store.layout.cells.length;
            const boundCount = store.layout.cells.filter((c) => Boolean(c.skuCode)).length;
            const blockCount = fp.floorBlocks?.length ?? 0;
            const isActive = store.meta.id === activeStoreId;
            const code = store.meta.storeCode || '未编号';

            return (
              <div
                key={store.meta.id}
                className={`bg-white rounded-2xl border p-4 flex flex-col gap-3 transition-all ${
                  isActive
                    ? 'border-[#1D4ED8] ring-1 ring-[#BFDBFE]'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                {/* Card Header: Store Code + Name + Status */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
                        {code}
                      </span>
                      {isActive && (
                        <span className="text-[10px] font-medium text-[#059669]">当前选中</span>
                      )}
                    </div>
                    <h2 className="text-sm font-bold text-slate-900 mt-1 truncate">
                      {store.meta.name}
                    </h2>
                  </div>

                  <span
                    className={`shrink-0 px-2 py-0.5 text-[10px] font-medium rounded-md ${
                      shelfCount === 0
                        ? 'bg-slate-100 text-slate-600'
                        : boundCount > 0
                        ? 'bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]'
                        : 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]'
                    }`}
                  >
                    {shelfCount === 0
                      ? '空白底图'
                      : boundCount > 0
                      ? `已绑 ${boundCount} 缸`
                      : '已建底图'}
                  </span>
                </div>

                {/* Live Mini 2D Floorplan Preview */}
                <MiniFloorplanPreview bundle={store} />

                {/* Specs Strip */}
                <div className="flex flex-wrap items-center justify-between gap-y-1 text-[11px] text-slate-600">
                  <span className="font-mono font-semibold text-slate-800">
                    {fp.widthMeters.toFixed(1)}m × {fp.depthMeters.toFixed(1)}m
                  </span>
                  <span className="flex items-center gap-2">
                    <span>{shelfCount} 组货架</span>
                    <span>·</span>
                    <span>{cellCount} 缸</span>
                    {blockCount > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-[#1D4ED8]">不规则拼块×{blockCount}</span>
                      </>
                    )}
                  </span>
                </div>

                {/* Actions */}
                <div className="grid grid-cols-5 gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => onEnterEditor(store.meta.id)}
                    className="col-span-3 h-9 px-3 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-medium rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>{shelfCount === 0 ? '绘制本店底图' : '编辑本店底图'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onEnterWorkspace(store.meta.id)}
                    className="col-span-2 h-9 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-xl flex items-center justify-center gap-1 cursor-pointer transition-colors"
                  >
                    <Compass className="w-3.5 h-3.5" />
                    <span>3D 品效</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Standalone New Store Modal with Mandatory StoreCode + StoreName Gate */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleConfirmCreate}
            className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#1D4ED8]" />
                <h2 className="text-sm font-bold text-slate-900">
                  新建门店档案（绑定专属 1 张底图）
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="h-8 w-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="p-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl text-[#1E3A8A] flex items-start gap-2">
                <FileCheck2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  必须先确定唯一的<strong>门店编号</strong>与<strong>门店名称</strong>，系统才会为该门店创建专属底图空间（1 店严格对应 1 张底图，避免误改老店）。
                </span>
              </div>

              <div className="grid grid-cols-5 gap-3">
                <label className="col-span-2 flex flex-col gap-1">
                  <span className="font-semibold text-slate-700">
                    门店编号 <span className="text-[#DC2626]">*</span>
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={24}
                    placeholder="如 MD-005"
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    className={`h-9 px-2.5 font-mono border rounded-xl focus:outline-none ${
                      isCodeDuplicate
                        ? 'border-[#DC2626] bg-[#FEF2F2]'
                        : 'border-slate-200 focus:border-[#1D4ED8]'
                    }`}
                  />
                </label>

                <label className="col-span-3 flex flex-col gap-1">
                  <span className="font-semibold text-slate-700">
                    门店名称 <span className="text-[#DC2626]">*</span>
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    placeholder="如：大悦城 B1 主题店"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className={`h-9 px-3 border rounded-xl focus:outline-none ${
                      isNameDuplicate
                        ? 'border-[#DC2626] bg-[#FEF2F2]'
                        : 'border-slate-200 focus:border-[#1D4ED8]'
                    }`}
                  />
                </label>
              </div>

              {(isCodeDuplicate || isNameDuplicate) && (
                <div className="flex items-center gap-1.5 text-[#B91C1C] font-medium">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {isCodeDuplicate
                      ? `门店编号「${codeClean}」已存在，请更换唯一编号（若要修改老店，请直接点击该店卡片）。`
                      : `门店名称「${nameClean}」已存在，请更换店名。`}
                  </span>
                </div>
              )}

              {/* Initial Floorplan Size (Direct numeric input + quick presets) */}
              <div className="space-y-2">
                <span className="font-semibold text-slate-700 block">
                  初始底图尺寸（宽 × 深，进入后随时可改）
                </span>
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex items-center gap-2 border border-slate-200 rounded-xl px-3 h-9 bg-slate-50">
                    <span className="text-slate-500">宽</span>
                    <input
                      type="number"
                      min={3}
                      max={60}
                      step={0.5}
                      value={newWidth}
                      onChange={(e) => setNewWidth(e.target.value)}
                      className="flex-1 bg-transparent font-mono font-semibold text-slate-900 focus:outline-none text-right"
                    />
                    <span className="text-slate-400">m</span>
                  </label>
                  <label className="flex items-center gap-2 border border-slate-200 rounded-xl px-3 h-9 bg-slate-50">
                    <span className="text-slate-500">深</span>
                    <input
                      type="number"
                      min={3}
                      max={60}
                      step={0.5}
                      value={newDepth}
                      onChange={(e) => setNewDepth(e.target.value)}
                      className="flex-1 bg-transparent font-mono font-semibold text-slate-900 focus:outline-none text-right"
                    />
                    <span className="text-slate-400">m</span>
                  </label>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: '迷你 6.5×5m', w: '6.5', d: '5' },
                    { label: '标准 10×8m', w: '10', d: '8' },
                    { label: '中大 13×10m', w: '13', d: '10' },
                    { label: '旗舰 16×11m', w: '16', d: '11' },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setNewWidth(p.w);
                        setNewDepth(p.d);
                      }}
                      className="px-2 py-1 text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Initial Irregular Shape Template */}
              <div className="space-y-1.5">
                <span className="font-semibold text-slate-700 block">
                  初始底图轮廓（进入后可自由拼接不规则方块）
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'rect', title: '标准矩形', desc: '方正店型' },
                      { id: 'lshape', title: 'L 型转角', desc: '自带缺角禁摆区' },
                      { id: 'atrium', title: '凸字中庭', desc: '带弧形迎宾前厅' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setNewShape(opt.id)}
                      className={`p-2 rounded-xl border text-left cursor-pointer transition-colors ${
                        newShape === opt.id
                          ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1E3A8A]'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="font-semibold text-[11px]">{opt.title}</div>
                      <div className="text-[10px] opacity-75 mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  className="h-9 px-3.5 text-slate-600 hover:text-slate-900 rounded-xl cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={!canConfirmCreate}
                  className="h-9 px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 text-white font-semibold rounded-xl cursor-pointer transition-colors"
                >
                  确认建店并绘制专属底图
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
