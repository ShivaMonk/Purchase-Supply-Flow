import React from 'react';
import { Download } from 'lucide-react';
import { triggerAuthorizedDownload, useAuthorizedUrl } from '../lib/fileUpload';

export const AuthorizedImage: React.FC<{
  url?: string | null;
  alt: string;
  className?: string;
}> = ({ url, alt, className }) => {
  const src = useAuthorizedUrl(url);
  if (!src) {
    return (
      <div
        className={`${className || ''} flex items-center justify-center bg-slate-100 text-[11px] text-slate-400`}
      >
        Loading image...
      </div>
    );
  }
  return <img src={src} alt={alt} className={className} />;
};

export const AuthorizedVideo: React.FC<{
  url?: string | null;
  className?: string;
}> = ({ url, className }) => {
  const src = useAuthorizedUrl(url);
  if (!src) {
    return (
      <div
        className={`${className || ''} flex items-center justify-center bg-slate-900 text-xs text-slate-300`}
      >
        Loading video...
      </div>
    );
  }
  return <video src={src} controls preload="metadata" className={className} />;
};

export const AuthorizedIframe: React.FC<{
  url?: string | null;
  title: string;
  className?: string;
}> = ({ url, title, className }) => {
  const src = useAuthorizedUrl(url);
  if (!src) {
    return (
      <div
        className={`${className || ''} flex items-center justify-center bg-slate-50 text-xs text-slate-500`}
      >
        Loading document preview...
      </div>
    );
  }
  return <iframe src={src} title={title} className={className} />;
};

export const AuthorizedDownloadButton: React.FC<{
  url?: string | null;
  filename: string;
  className?: string;
  children?: React.ReactNode;
}> = ({ url, filename, className, children }) => {
  if (!url) return null;
  return (
    <button
      type="button"
      onClick={() => {
        void triggerAuthorizedDownload(url, filename);
      }}
      className={className}
    >
      {children || (
        <>
          <Download className="h-3 w-3" /> Save
        </>
      )}
    </button>
  );
};
