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
        readable = `${parsed.error}${parsed.path ? ` (path: ${parsed.path})` : ''}`;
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
        <div className="classic-shell min-h-screen bg-[#F4F1EA] text-[#1C242B] flex items-center justify-center p-6">
          <div className="w-full max-w-lg rounded-[4px] border border-[#B8AE9A] border-t-4 border-t-[#991B1B] bg-white p-7 space-y-4">
            <div className="flex items-center gap-2.5 text-[#991B1B]">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h1 className="text-lg font-bold">Unable to Complete Request</h1>
            </div>
            <p className="text-sm text-[#36332C]">
              A Firebase data or permission error prevented the workspace from continuing. Please verify your approved account permissions or reload the portal.
            </p>
            <div className="rounded-[3px] border border-[#D5CEBE] bg-[#FAF8F4] px-3 py-2 text-xs font-mono-tabular text-[#5C584F] break-words">
              {this.state.message}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 rounded-[3px] bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744]"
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
