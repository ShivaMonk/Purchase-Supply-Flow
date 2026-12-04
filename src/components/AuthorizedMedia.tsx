import React, { useEffect, useState } from 'react';
import {
  resolveAuthorizedMediaUrl,
  triggerAuthorizedDownload,
  type AuthorizedMediaResolution,
} from '../lib/fileUpload';

export function useAuthorizedMediaResolution(
  rawUrl?: string | null,
  recordId?: string | null,
): { resolvedUrl: string | null; status: 'loading' | AuthorizedMediaResolution['status'] } {
  const [state, setState] = useState<{
    resolvedUrl: string | null;
    status: 'loading' | AuthorizedMediaResolution['status'];
  }>(() => {
    if (!rawUrl || !rawUrl.trim()) return { resolvedUrl: null, status: 'missing' };
    if (!rawUrl.startsWith('/api/uploads/')) return { resolvedUrl: rawUrl, status: 'ok' };
    return { resolvedUrl: null, status: 'loading' };
  });

  useEffect(() => {
    let active = true;
    if (!rawUrl || !rawUrl.trim()) {
      setState({ resolvedUrl: null, status: 'missing' });
      return;
    }
    if (!rawUrl.startsWith('/api/uploads/')) {
      setState({ resolvedUrl: rawUrl, status: 'ok' });
      return;
    }
    setState({ resolvedUrl: null, status: 'loading' });
    void resolveAuthorizedMediaUrl(rawUrl, { recordId }).then((res) => {
      if (active) {
        setState({ resolvedUrl: res.url, status: res.status });
      }
    });
    return () => {
      active = false;
    };
  }, [rawUrl, recordId]);

  return state;
}

export function useAuthorizedMediaUrl(rawUrl?: string | null, recordId?: string | null): string | null {
  return useAuthorizedMediaResolution(rawUrl, recordId).resolvedUrl;
}

export const AuthorizedImage: React.FC<
  React.ImgHTMLAttributes<HTMLImageElement> & {
    url?: string | null;
    recordId?: string | null;
    fallback?: React.ReactNode;
    onAvailabilityChange?: (available: boolean) => void;
  }
> = ({ url, recordId, fallback, onAvailabilityChange, alt, className, onError, onLoad, ...rest }) => {
  const { resolvedUrl, status } = useAuthorizedMediaResolution(url, recordId);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [url, resolvedUrl]);

  useEffect(() => {
    if (status === 'missing' || status === 'denied' || status === 'error' || imgFailed) {
      onAvailabilityChange?.(false);
    }
  }, [status, imgFailed, onAvailabilityChange]);

  if (status === 'loading') {
    return (
      <div
        className={`flex items-center justify-center bg-slate-100 text-[10px] text-slate-400 ${className || ''}`}
      >
        Loading…
      </div>
    );
  }

  if (!resolvedUrl || imgFailed) {
    if (fallback !== undefined) return <>{fallback}</>;
    return (
      <div
        className={`flex items-center justify-center bg-slate-100 text-[11px] text-slate-500 px-2 text-center ${className || ''}`}
      >
        Image unavailable
      </div>
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt || ''}
      className={className}
      onLoad={(e) => {
        onAvailabilityChange?.(true);
        onLoad?.(e);
      }}
      onError={(e) => {
        setImgFailed(true);
        onAvailabilityChange?.(false);
        onError?.(e);
      }}
      {...rest}
    />
  );
};

export const AuthorizedVideo: React.FC<
  React.VideoHTMLAttributes<HTMLVideoElement> & { url?: string | null; recordId?: string | null }
> = ({ url, recordId, className, ...rest }) => {
  const { resolvedUrl, status } = useAuthorizedMediaResolution(url, recordId);
  if (status === 'loading') {
    return (
      <div
        className={`flex items-center justify-center bg-slate-900 text-xs text-slate-400 ${className || ''}`}
      >
        Loading video…
      </div>
    );
  }
  if (!resolvedUrl) {
    return (
      <div
        className={`flex items-center justify-center bg-slate-900 text-xs text-slate-300 px-3 text-center ${className || ''}`}
      >
        Video unavailable
      </div>
    );
  }
  return <video src={resolvedUrl} controls className={className} {...rest} />;
};

export const AuthorizedIframe: React.FC<
  React.IframeHTMLAttributes<HTMLIFrameElement> & { url?: string | null; recordId?: string | null }
> = ({ url, recordId, title, className, ...rest }) => {
  const { resolvedUrl, status } = useAuthorizedMediaResolution(url, recordId);
  if (status === 'loading') {
    return (
      <div
        className={`flex items-center justify-center bg-white text-xs text-slate-400 ${className || ''}`}
      >
        Loading preview…
      </div>
    );
  }
  if (!resolvedUrl) {
    return (
      <div
        className={`flex items-center justify-center bg-white text-xs text-slate-500 px-4 text-center ${className || ''}`}
      >
        Document preview unavailable.
      </div>
    );
  }
  return <iframe src={resolvedUrl} title={title} className={className} {...rest} />;
};

export const AuthorizedDownloadButton: React.FC<{
  url?: string | null;
  filename: string;
  recordId?: string | null;
  className?: string;
  title?: string;
  onError?: (message: string) => void;
  children: React.ReactNode;
}> = ({ url, filename, recordId, className, title, onError, children }) => {
  const [busy, setBusy] = useState(false);

  return (
    <button
      type="button"
      title={title || `Download ${filename}`}
      disabled={busy || !url}
      onClick={() => {
        if (!url || busy) return;
        setBusy(true);
        void triggerAuthorizedDownload(url, filename, { recordId })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : 'Download failed.';
            onError?.(msg);
          })
          .finally(() => setBusy(false));
      }}
      className={className}
    >
      {children}
    </button>
  );
};
