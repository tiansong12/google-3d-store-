import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Globe,
  Layers,
  Lock,
  RefreshCw,
  Smartphone,
  X,
} from 'lucide-react';
import { downloadStaticFile, type FileDownloadResult } from '../lib/fileDownload';
import type { StoreBundle, StoreMeta } from '../types/store';
import { FileDownloadGuideModal } from './FileDownloadGuideModal';

interface ShareH5ModalProps {
  open: boolean;
  stores: StoreBundle[];
  storeMeta: StoreMeta;
  isCloudSynced: boolean;
  canEdit: boolean;
  onClose: () => void;
  onSelectStore?: (storeId: string) => void;
  onSyncStoresToServer: () => Promise<number>;
  onTogglePublicShare: (enabled: boolean) => Promise<void>;
  onPublishDemoToCloud: () => Promise<void>;
}

type ShareScope = 'multi' | 'single';

export const ShareH5Modal: React.FC<ShareH5ModalProps> = ({
  open,
  stores,
  storeMeta,
  canEdit,
  onClose,
  onSelectStore,
  onSyncStoresToServer,
}) => {
  const [selectedStoreId, setSelectedStoreId] = useState(storeMeta.id);
  const [shareScope, setShareScope] = useState<ShareScope>('multi');
  const [qrSvg, setQrSvg] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncedCount, setSyncedCount] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [downloadGuide, setDownloadGuide] = useState<FileDownloadResult | null>(null);

  // Reset selected store to active store & auto-sync all stores to server when opening modal
  useEffect(() => {
    if (!open) return;
    setSelectedStoreId(storeMeta.id);
    let cancelled = false;
    setSyncing(true);
    setSyncError(null);
    void onSyncStoresToServer()
      .then((count) => {
        if (!cancelled) setSyncedCount(count);
      })
      .catch(() => {
        if (!cancelled) setSyncError('同步演示服务器失败，请稍后重试');
      })
      .finally(() => {
        if (!cancelled) setSyncing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, storeMeta.id, onSyncStoresToServer]);

  const targetStore = useMemo(
    () => stores.find((s) => s.meta.id === selectedStoreId) ?? stores[0],
    [stores, selectedStoreId]
  );

  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const base = `${window.location.origin}${window.location.pathname}`;
    const id = encodeURIComponent(selectedStoreId || storeMeta.id);
    return shareScope === 'single'
      ? `${base}?store=${id}&share=1&lock=1`
      : `${base}?store=${id}&share=1`;
  }, [selectedStoreId, storeMeta.id, shareScope]);

  useEffect(() => {
    if (!open || !shareUrl) return;
    let cancelled = false;
    QRCode.toString(shareUrl, {
      type: 'svg',
      width: 220,
      margin: 1,
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    })
      .then((svg) => {
        if (!cancelled) setQrSvg(svg);
      })
      .catch(() => {
        if (!cancelled) setQrSvg('');
      });
    return () => {
      cancelled = true;
    };
  }, [open, shareUrl]);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback select
    }
  };

  const handleManualResync = async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      const count = await onSyncStoresToServer();
      setSyncedCount(count);
    } catch {
      setSyncError('同步失败，请检查服务连接');
    } finally {
      setSyncing(false);
    }
  };

  const targetBoundCount = targetStore
    ? targetStore.layout.cells.filter((c) => Boolean(c.skuCode)).length
    : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden">
        <div className="shrink-0 flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-[#1D4ED8]" />
            <h2 className="text-base font-semibold text-slate-900">分享 H5 3D 门店演示</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 scrollbar-thin">
          {/* Server Sync Status Strip */}
          <div
            className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
              syncError
                ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {syncing ? (
                <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="truncate">
                {syncing
                  ? '正在将您的自建门店、底图与销售同步至演示服务器...'
                  : syncError
                  ? syncError
                  : `已同步 ${syncedCount ?? stores.length} 家门店至演示服务器（扫码跨设备可看最新自建门店）`}
              </span>
            </div>
            {canEdit && (
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleManualResync()}
                className="text-[11px] font-medium underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                重新同步
              </button>
            )}
          </div>

          {/* Target Store Selector */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-800 block">
              1. 选择打开链接时默认展示的门店
            </label>
            <select
              value={selectedStoreId}
              onChange={(e) => {
                setSelectedStoreId(e.target.value);
                onSelectStore?.(e.target.value);
              }}
              className="w-full h-9 px-3 text-xs font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#1D4ED8] cursor-pointer"
            >
              {stores.map((s) => {
                const bound = s.layout.cells.filter((c) => Boolean(c.skuCode)).length;
                return (
                  <option key={s.meta.id} value={s.meta.id}>
                    {s.meta.name}（{s.layout.shelves.length}组架 · {s.layout.cells.length}缸 · 已绑{bound}缸）
                  </option>
                );
              })}
            </select>
          </div>

          {/* Share Scope: Multi-store Switchable vs Single Store Locked */}
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-slate-800">
              2. 选择访客演示权限（单店 / 多店切换）
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShareScope('multi')}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  shareScope === 'multi'
                    ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1E3A8A]'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span>多门店可切换演示</span>
                </div>
                <p className="text-[11px] opacity-80 mt-1 leading-snug">
                  默认打开所选门店，访客可在左上角自由切换查看全部 {stores.length} 家门店
                </p>
              </button>

              <button
                type="button"
                onClick={() => setShareScope('single')}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  shareScope === 'single'
                    ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1E3A8A]'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>仅锁定展示此单店</span>
                </div>
                <p className="text-[11px] opacity-80 mt-1 leading-snug">
                  隐藏门店切换列表，访客仅能旋转查看当前选中的这 1 家门店
                </p>
              </button>
            </div>
          </div>

          {/* QR Code */}
          <div className="flex flex-col items-center justify-center p-4 bg-[#F8FAFC] border border-slate-200 rounded-2xl">
            {qrSvg ? (
              <div
                className="w-[172px] h-[172px] bg-white p-2 rounded-xl border border-slate-200 [&>svg]:w-full [&>svg]:h-full"
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
            ) : (
              <div className="w-[172px] h-[172px] flex items-center justify-center text-xs text-slate-400">
                生成二维码中...
              </div>
            )}
            <p className="mt-2.5 text-xs font-semibold text-slate-900">
              {targetStore?.meta.name ?? storeMeta.name}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 flex items-center gap-1">
              <Globe className="w-3 h-3 text-[#059669]" />
              {shareScope === 'multi'
                ? `多店演示链接 · 默认进此店（已绑 ${targetBoundCount} 缸）· 支持切换全部 ${stores.length} 店`
                : `单店锁定链接 · 仅展示此店（已绑 ${targetBoundCount} 缸）· 只读免登录`}
            </p>
          </div>

          {/* Copy URL Row */}
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={shareUrl}
              className="flex-1 h-10 px-3 text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-[40px] px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-medium rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copied ? '已复制' : '复制链接'}
            </button>
          </div>

          {/* Tencent Cloud Migration Package Download */}
          <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900">腾讯云自建迁移包 (.zip)</div>
              <div className="text-[11px] text-slate-500">
                含全部源码、CloudBase 适配代码、安全规则与 Agent 重建指引
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                const res = await downloadStaticFile(
                  '/downloads/shopinshop-3d-tencent-cloud-pack.zip',
                  'shopinshop-3d-tencent-cloud-pack.zip'
                );
                if (res.status === 'wechat-fallback' || res.status === 'failed') {
                  setDownloadGuide(res);
                }
              }}
              className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              下载迁移包
            </button>
          </div>
        </div>
      </div>

      <FileDownloadGuideModal
        result={downloadGuide}
        onClose={() => setDownloadGuide(null)}
      />
    </div>
  );
};
