import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error?.message || 'An unexpected application error occurred.';
    try {
      const parsed = JSON.parse(readable);
      if (parsed && typeof parsed.error === 'string') {
        const meta = [
          parsed.operationType ? `operation: ${parsed.operationType}` : '',
          parsed.path ? `path: ${parsed.path}` : '',
        ]
          .filter(Boolean)
          .join(', ');
        readable = `${parsed.error}${meta ? ` (${meta})` : ''}`;
      }
    } catch {
      // keep raw message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error) {
    console.error('SupplyFlow ErrorBoundary caught error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="sf-shell min-h-screen bg-[#EEF3FA] text-[#0F172A] flex items-center justify-center p-6">
          <div className="sf-card w-full max-w-lg p-7 space-y-5">
            <div className="flex items-start gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#DC2626]">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#64748B]">SupplyFlow · Global Waves Limited</div>
                <h1 className="mt-0.5 text-lg font-bold text-[#0F172A]">Unable to Complete Request</h1>
              </div>
            </div>
            <p className="text-sm text-[#475569] leading-relaxed">
              A data or permission error prevented the workspace from continuing. Verify your approved account permissions or reload the portal.
            </p>
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-mono-tabular text-[#475569] break-words">
              {this.state.message}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1660F6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1250D4] transition-colors cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Reload Portal
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
