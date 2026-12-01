import React, { useState } from 'react';
import { Check, Copy, ExternalLink, FileSpreadsheet, Smartphone, X } from 'lucide-react';
import { isIOSDevice, type FileDownloadResult } from '../lib/fileDownload';

interface FileDownloadGuideModalProps {
  result: FileDownloadResult | null;
  onClose: () => void;
}

export const FileDownloadGuideModal: React.FC<FileDownloadGuideModalProps> = ({
  result,
  onClose,
}) => {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  if (!result) return null;

  const ios = isIOSDevice();
  const targetUrl =
    result.directUrl || (typeof window !== 'undefined' ? window.location.href : '');
  const isExcel = /\.(xlsx|xls)$/i.test(result.filename);

  const copyToClipboard = async (text: string, kind: 'url' | 'text') => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      if (kind === 'url') {
        setCopiedUrl(true);
        window.setTimeout(() => setCopiedUrl(false), 2000);
      } else {
        setCopiedText(true);
        window.setTimeout(() => setCopiedText(false), 2000);
      }
    } catch {
      // Clipboard blocked in restricted WebView; user can manually select the input text
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/55 p-4">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-md overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2 min-w-0">
            <Smartphone className="w-4 h-4 text-[#1D4ED8] shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              {ios ? '苹果微信保存 / 下载文件指引' : '微信内保存 / 下载文件指引'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs text-slate-600">
          <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-xl text-[#92400E] leading-relaxed">
            <div className="font-semibold text-slate-900 mb-1 flex items-center gap-1.5">
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
              <span className="truncate">{result.filename}</span>
            </div>
            微信内置浏览器不支持直接弹出系统下载框保存文件，请选择以下任一方式获取：
          </div>

          {/* Option 1: Direct HTTPS file preview in WeChat (triggers native QuickLook on iOS WeChat!) */}
          {result.directUrl && (
            <div className="space-y-1.5">
              <div className="font-semibold text-slate-800">
                方式一（推荐）：在微信中直接打开文件预览并转发/保存
              </div>
              <a
                href={result.directUrl}
                download={result.filename}
                className="w-full min-h-[42px] px-4 bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-medium rounded-xl flex items-center justify-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {isExcel ? '直接打开 Excel 模板（右上角可保存/转发）' : '直接打开文件链接'}
              </a>
              <p className="text-[11px] text-slate-500">
                打开预览后，点右上角「···」即可「发送给朋友 / 文件传输助手」或「用其他应用打开 / 存储到文件」。
              </p>
            </div>
          )}

          {/* Option 2: Open in Safari / system browser */}
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-800">
              {result.directUrl ? '方式二：在默认浏览器（Safari）中直接下载' : '方式一：在默认浏览器中直接下载'}
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              点击微信页面右上角「···」→ 选择「在默认浏览器中打开」（iPhone 为 Safari），再点击下载按钮即可弹出系统下载弹窗；或复制下方链接到浏览器/电脑下载：
            </p>
            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                readOnly
                value={targetUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 h-9 px-2.5 text-[11px] font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void copyToClipboard(targetUrl, 'url')}
                className="min-h-[36px] px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium rounded-lg flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedUrl ? '已复制' : '复制链接'}
              </button>
            </div>
          </div>

          {/* Option 3: Copy plain CSV/text content for dynamic exports without static file */}
          {result.copyableText && (
            <div className="pt-2 border-t border-slate-200 space-y-1.5">
              <div className="font-semibold text-slate-800">
                快捷方式：直接复制明细内容（可粘贴到微信或表格）
              </div>
              <button
                type="button"
                onClick={() => void copyToClipboard(result.copyableText!, 'text')}
                className="w-full min-h-[38px] px-3.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium rounded-xl flex items-center justify-center gap-1.5 transition-colors"
              >
                {copiedText ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedText ? '已复制全部内容' : '一键复制文件内容'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
