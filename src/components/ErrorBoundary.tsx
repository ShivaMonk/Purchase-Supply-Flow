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
          <div className="w-full max-w-lg rounded-[4px] border border-[#CBD5E1] border-t-4 border-t-red-600 bg-white p-7 space-y-4">
            <div className="flex items-center gap-2.5 text-[#B91C1C]">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h1 className="text-lg font-bold">Unable to Complete Request</h1>
            </div>
            <p className="text-sm text-[#334155]">
              A Firebase data or permission error prevented the workspace from continuing. Please verify your approved account permissions or reload the portal.
            </p>
            <div className="rounded-[3px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-mono-tabular text-[#475569] break-words">
              {this.state.message}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 rounded-[3px] bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0]"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Reload Portal
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
