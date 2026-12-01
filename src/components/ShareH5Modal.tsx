import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, Globe, Lock, Smartphone, X } from 'lucide-react';
import { downloadStaticFile, type FileDownloadResult } from '../lib/fileDownload';
import type { StoreMeta } from '../types/store';
import { FileDownloadGuideModal } from './FileDownloadGuideModal';

interface ShareH5ModalProps {
  open: boolean;
  storeMeta: StoreMeta;
  isCloudSynced: boolean;
  canEdit: boolean;
  onClose: () => void;
  onTogglePublicShare: (enabled: boolean) => Promise<void>;
  onPublishDemoToCloud: () => Promise<void>;
}

export const ShareH5Modal: React.FC<ShareH5ModalProps> = ({
  open,
  storeMeta,
  isCloudSynced,
  canEdit,
  onClose,
  onTogglePublicShare,
  onPublishDemoToCloud,
}) => {
  const [qrSvg, setQrSvg] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [downloadGuide, setDownloadGuide] = useState<FileDownloadResult | null>(null);

  const shareUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?store=${encodeURIComponent(storeMeta.id)}&share=1`
      : '';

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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-[#1D4ED8]" />
            <h2 className="text-base font-semibold text-slate-900">分享手机 H5 3D 陈列页</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!isCloudSynced && (
            <div className="p-3.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-xl text-xs text-[#92400E] space-y-2">
              <p className="font-medium">当前门店为本地示例预览，尚未发布至云端数据库。</p>
              <p>发布到云端后，他人即可通过手机浏览器或微信扫码查看实时同步的 3D 货架数据。</p>
              {canEdit && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onPublishDemoToCloud();
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 bg-[#1D4ED8] text-white font-medium rounded-lg hover:bg-[#1E40AF] transition-colors"
                >
                  {busy ? '发布中...' : '一键发布当前门店到云端'}
                </button>
              )}
            </div>
          )}

          {/* QR Code */}
          <div className="flex flex-col items-center justify-center p-4 bg-[#F8FAFC] border border-slate-200 rounded-2xl">
            {qrSvg ? (
              <div
                className="w-[188px] h-[188px] bg-white p-2.5 rounded-xl border border-slate-200 [&>svg]:w-full [&>svg]:h-full"
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
            ) : (
              <div className="w-[188px] h-[188px] flex items-center justify-center text-xs text-slate-400">
                生成二维码中...
              </div>
            )}
            <p className="mt-3 text-xs font-medium text-slate-900">{storeMeta.name}</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              手机扫码或复制链接，免登录即可旋转查看 3D 货架品效
            </p>
          </div>

          {/* Public Access Toggle */}
          <div className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="flex items-start gap-2.5">
              {storeMeta.isPublicShare ? (
                <Globe className="w-4 h-4 text-[#059669] mt-0.5 shrink-0" />
              ) : (
                <Lock className="w-4 h-4 text-slate-500 mt-0.5 shrink-0" />
              )}
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {storeMeta.isPublicShare ? '已开启免登录只读分享' : '仅管理员登录后可见'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  访客仅可查看 3D/2D 热力与排行，无法修改数据
                </div>
              </div>
            </div>
            {canEdit && isCloudSynced && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onTogglePublicShare(!storeMeta.isPublicShare);
                  } finally {
                    setBusy(false);
                  }
                }}
                className={`min-h-[34px] px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  storeMeta.isPublicShare
                    ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                    : 'border-[#1D4ED8] bg-[#1D4ED8] text-white hover:bg-[#1E40AF]'
                }`}
              >
                {storeMeta.isPublicShare ? '关闭公开' : '开启公开'}
              </button>
            )}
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
              className="min-h-[40px] px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-medium rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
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
