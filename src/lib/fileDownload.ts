import * as XLSX from 'xlsx';

export const XLSX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const CSV_MIME_TYPE = 'text/csv;charset=utf-8;';

export interface FileDownloadOptions {
  /**
   * Optional static HTTP(S) path (e.g. "/downloads/layout-template.xlsx").
   * Essential for iOS/Android WeChat WebViews, which silently block `blob:` downloads
   * but allow opening real HTTPS files in WeChat's built-in document preview.
   */
  staticFallbackUrl?: string;
  /**
   * Optional plain-text / CSV copy fallback for dynamic exports inside restricted WebViews.
   */
  copyableText?: string;
}

export interface FileDownloadResult {
  status: 'downloaded' | 'shared' | 'wechat-fallback' | 'cancelled' | 'failed';
  method: 'web-share' | 'anchor-blob' | 'static-link' | 'wechat-guide';
  filename: string;
  directUrl?: string;
  blobUrl?: string;
  copyableText?: string;
  message: string;
}

export function isWeChatBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /MicroMessenger|wxwork/i.test(navigator.userAgent);
}

export function isRestrictedMobileWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /MicroMessenger|wxwork|QQ\/|DingTalk|Weibo|AlipayClient/i.test(navigator.userAgent);
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return (
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isIOSThirdPartyBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return isIOSDevice() && /CriOS|FxiOS|EdgiOS|OPiOS|UCBrowser|Quark/i.test(navigator.userAgent);
}

export function resolveAbsoluteUrl(pathOrUrl?: string): string | undefined {
  if (!pathOrUrl) return undefined;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  if (typeof window === 'undefined') return pathOrUrl;
  try {
    return new URL(pathOrUrl, window.location.origin).toString();
  } catch {
    return pathOrUrl;
  }
}

async function tryNativeWebShare(
  blob: Blob,
  filename: string
): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (typeof navigator === 'undefined') return 'unsupported';
  if (typeof navigator.share !== 'function' || typeof File === 'undefined') {
    return 'unsupported';
  }
  try {
    const file = new File([blob], filename, {
      type: blob.type || 'application/octet-stream',
    });
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
      return 'unsupported';
    }
    await navigator.share({
      files: [file],
      title: filename,
    });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
}

function triggerAnchorDownload(href: string, filename: string, shouldRevokeBlob: boolean): void {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  anchor.style.position = 'fixed';
  anchor.style.left = '-9999px';
  anchor.style.top = '-9999px';
  anchor.style.opacity = '0';

  document.body.appendChild(anchor);
  anchor.click();

  // Keep the anchor briefly and delay revoking Blob URLs by 60s so iOS Safari
  // ("您要下载此文件吗？") and mobile download managers have ample time to read the Blob.
  window.setTimeout(() => {
    anchor.remove();
  }, 1000);

  if (shouldRevokeBlob) {
    window.setTimeout(() => {
      URL.revokeObjectURL(href);
    }, 60_000);
  }
}

/**
 * Unified cross-platform file download utility.
 * Handles Desktop browsers, iOS Safari, iOS Chrome/Edge/Firefox, Android browsers,
 * and iOS/Android WeChat / Enterprise WeChat / DingTalk / QQ WebViews.
 */
export async function downloadBlobFile(
  blob: Blob,
  filename: string,
  options: FileDownloadOptions = {}
): Promise<FileDownloadResult> {
  const directUrl = resolveAbsoluteUrl(options.staticFallbackUrl);
  const inRestrictedWebView = isRestrictedMobileWebView();
  const onIOS = isIOSDevice();

  // 1. WeChat / Enterprise WeChat / DingTalk / QQ WebViews silently block `blob:` `<a download>`.
  //    Try Web Share Level 2 first; if unavailable, return a structured fallback so the UI opens
  //    the WeChat download/preview guide (with real HTTPS `.xlsx` QuickLook preview + copy link).
  if (inRestrictedWebView) {
    const shareOutcome = await tryNativeWebShare(blob, filename);
    if (shareOutcome === 'shared') {
      return {
        status: 'shared',
        method: 'web-share',
        filename,
        message: `已调起系统分享/保存面板：${filename}`,
      };
    }
    if (shareOutcome === 'cancelled') {
      return {
        status: 'cancelled',
        method: 'web-share',
        filename,
        message: '已取消保存',
      };
    }

    return {
      status: 'wechat-fallback',
      method: 'wechat-guide',
      filename,
      directUrl,
      copyableText: options.copyableText,
      message: '当前 App 内置浏览器限制直接下载文件，请通过下方方式预览保存或在默认浏览器中打开。',
    };
  }

  // 2. iOS third-party browsers (Chrome/Edge/Firefox on iOS use WKWebView and often fail on blob downloads).
  //    Try native iOS Share Sheet ("存储到文件") first, then fall back to real HTTPS URL if available.
  if (isIOSThirdPartyBrowser()) {
    const shareOutcome = await tryNativeWebShare(blob, filename);
    if (shareOutcome === 'shared') {
      return {
        status: 'shared',
        method: 'web-share',
        filename,
        message: `已调起系统保存/分享面板：${filename}`,
      };
    }
    if (shareOutcome === 'cancelled') {
      return {
        status: 'cancelled',
        method: 'web-share',
        filename,
        message: '已取消保存',
      };
    }
    if (directUrl) {
      triggerAnchorDownload(directUrl, filename, false);
      return {
        status: 'downloaded',
        method: 'static-link',
        filename,
        directUrl,
        message: `已开始下载：${filename}`,
      };
    }
  }

  // 3. iOS Safari: prefer real HTTPS static file when available (always triggers iOS native download prompt
  //    even if user pauses on the confirmation dialog), otherwise use Blob anchor with 60s delayed revoke.
  if (onIOS && directUrl) {
    triggerAnchorDownload(directUrl, filename, false);
    return {
      status: 'downloaded',
      method: 'static-link',
      filename,
      directUrl,
      message: `已弹出下载提示：${filename}`,
    };
  }

  // 4. Desktop browsers (Chrome/Edge/Safari/Firefox) & Android mobile browsers & dynamic Blob on iOS Safari
  try {
    const blobUrl = URL.createObjectURL(blob);
    triggerAnchorDownload(blobUrl, filename, true);
    return {
      status: 'downloaded',
      method: 'anchor-blob',
      filename,
      blobUrl,
      directUrl,
      message: `已开始下载：${filename}`,
    };
  } catch {
    if (directUrl) {
      triggerAnchorDownload(directUrl, filename, false);
      return {
        status: 'downloaded',
        method: 'static-link',
        filename,
        directUrl,
        message: `已开始下载：${filename}`,
      };
    }
    return {
      status: 'failed',
      method: 'anchor-blob',
      filename,
      copyableText: options.copyableText,
      message: `下载失败，请尝试在系统默认浏览器中打开页面后重试。`,
    };
  }
}

/**
 * Shared Excel (.xlsx) workbook export helper.
 * Replaces `XLSX.writeFile()` with Blob serialization + cross-platform download handling.
 */
export async function downloadExcelWorkbook(
  workbook: XLSX.WorkBook,
  filename: string,
  options: FileDownloadOptions = {}
): Promise<FileDownloadResult> {
  const safeName = filename.toLowerCase().endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  const buffer = XLSX.write(workbook, {
    bookType: 'xlsx',
    type: 'array',
    compression: true,
  }) as ArrayBuffer;

  const blob = new Blob([buffer], { type: XLSX_MIME_TYPE });
  return downloadBlobFile(blob, safeName, options);
}

/**
 * Shared text / CSV file export helper (UTF-8 with BOM for Excel Chinese compatibility).
 */
export async function downloadTextFile(
  content: string,
  filename: string,
  mimeType: string = CSV_MIME_TYPE,
  options: FileDownloadOptions = {}
): Promise<FileDownloadResult> {
  const payload = content.startsWith('\uFEFF') ? content : `\uFEFF${content}`;
  const blob = new Blob([payload], { type: mimeType });
  return downloadBlobFile(blob, filename, {
    ...options,
    copyableText: options.copyableText ?? content.replace(/^\uFEFF/, ''),
  });
}

/**
 * Shared static asset download helper (e.g. .zip packs or pre-generated .xlsx templates).
 */
export async function downloadStaticFile(
  url: string,
  filename: string
): Promise<FileDownloadResult> {
  const directUrl = resolveAbsoluteUrl(url);
  if (isRestrictedMobileWebView()) {
    return {
      status: 'wechat-fallback',
      method: 'wechat-guide',
      filename,
      directUrl,
      message: '当前 App 内置浏览器限制直接下载文件，请复制链接或在默认浏览器中打开。',
    };
  }

  if (!directUrl) {
    return {
      status: 'failed',
      method: 'static-link',
      filename,
      message: '无效的下载链接',
    };
  }

  triggerAnchorDownload(directUrl, filename, false);
  return {
    status: 'downloaded',
    method: 'static-link',
    filename,
    directUrl,
    message: `已开始下载：${filename}`,
  };
}
