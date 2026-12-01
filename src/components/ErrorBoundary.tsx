import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
  detail?: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = '页面加载或数据读写出现异常';
    let detail = error.message;
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && parsed.operationType && parsed.error) {
        message = `云端数据访问受限（${parsed.operationType}）`;
        detail = `${parsed.error}${parsed.path ? ` · 路径: ${parsed.path}` : ''}`;
      }
    } catch {
      // plain error message
    }
    return { hasError: true, message, detail };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F6F7F9] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
            <div className="flex items-center gap-3 text-[#B91C1C] mb-3">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h2 className="text-base font-semibold">{this.state.message}</h2>
            </div>
            {this.state.detail && (
              <p className="text-xs font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 mb-4 break-all">
                {this.state.detail}
              </p>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[44px] px-4 py-2.5 bg-[#1D4ED8] text-white text-sm font-medium rounded-xl hover:bg-[#1E40AF] transition-colors flex items-center justify-center gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              重新加载页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
