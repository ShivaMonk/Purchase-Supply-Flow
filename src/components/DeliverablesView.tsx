import React, { useEffect, useState } from 'react';
import { Archive, CheckCircle2, Database, Download, FileCode2, FileText, ShieldCheck } from 'lucide-react';

const DELIVERABLES = [
  {
    id: 'zip',
    title: 'SupplyFlow-V2.2-GitHub.zip',
    subtitle: 'Complete GitHub Pages static bundle + SQL migration + docs + rollback',
    href: '/deliverables/SupplyFlow-V2.2-GitHub.zip',
    filename: 'SupplyFlow-V2.2-GitHub.zip',
    primary: true,
  },
  {
    id: 'sql',
    title: 'migration_v2_2.sql',
    subtitle: 'Additive PostgreSQL migration, RLS isolation policies & RPCs',
    href: '/deliverables/migration_v2_2.sql',
    filename: 'migration_v2_2.sql',
  },
  {
    id: 'rollback_sql',
    title: 'rollback_v2_2.sql',
    subtitle: 'Clean transaction removing only sf22_* objects (preserves V2.1)',
    href: '/deliverables/rollback_v2_2.sql',
    filename: 'rollback_v2_2.sql',
  },
  {
    id: 'rollback_md',
    title: 'ROLLBACK-V2.2.md',
    subtitle: 'Step-by-step database & GitHub Pages rollback instructions',
    href: '/deliverables/ROLLBACK-V2.2.md',
    filename: 'ROLLBACK-V2.2.md',
  },
  {
    id: 'deploy',
    title: 'DEPLOYMENT-GUIDE.md',
    subtitle: 'Production cutover & Supabase/GitHub Pages acceptance checklist',
    href: '/deliverables/DEPLOYMENT-GUIDE.md',
    filename: 'DEPLOYMENT-GUIDE.md',
  },
  {
    id: 'report',
    title: 'TEST-REPORT.md',
    subtitle: 'Automated verification results across math, 110-line PO & RLS',
    href: '/deliverables/TEST-REPORT.md',
    filename: 'TEST-REPORT.md',
  },
];

export const DeliverablesView: React.FC = () => {
  const [activeFile, setActiveFile] = useState('migration_v2_2.sql');
  const [previewText, setPreviewText] = useState('Loading file preview...');

  useEffect(() => {
    fetch(`/deliverables/${activeFile}`)
      .then((res) => (res.ok ? res.text() : 'Unable to load preview.'))
      .then(setPreviewText)
      .catch(() => setPreviewText('Unable to load preview.'));
  }, [activeFile]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Deliverables & Deployment Package</h1>
          <p className="text-sm text-[#475569]">
            Download SupplyFlow-V2.2-GitHub.zip, SQL migrations, rollback instructions, and verified test reports. Production GitHub and Supabase remain untouched.
          </p>
        </div>
        <a
          href="/deliverables/SupplyFlow-V2.2-GitHub.zip"
          download="SupplyFlow-V2.2-GitHub.zip"
          className="inline-flex items-center gap-2 rounded-lg bg-[#1D5CF0] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#174CD0] whitespace-nowrap"
        >
          <Archive className="h-4 w-4" /> Download SupplyFlow-V2.2-GitHub.zip
        </a>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
            <ShieldCheck className="h-4 w-4 text-emerald-600" /> Non-Destructive Upgrade
          </div>
          <p className="text-xs text-[#475569]">
            All V2.1 tables (`records`, `suppliers`, `profiles`, `alerts`, `messages`, `sf21_*`) and credentials remain intact.
          </p>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
            <Database className="h-4 w-4 text-[#1D5CF0]" /> Additive `sf22_*` Schema
          </div>
          <p className="text-xs text-[#475569]">
            Normalized 100+ line PO storage, Master Product Catalogue, partial shipment allocations, and audit history.
          </p>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Verified Test Suite
          </div>
          <p className="text-xs text-[#475569]">
            BigInt decimal precision, 110-line PO aggregation, CSV formula protection, and supplier isolation verified.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {DELIVERABLES.map((item) => (
          <div
            key={item.id}
            className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-3"
          >
            <div>
              <div className="flex items-center gap-2 font-mono-tabular text-sm font-semibold text-[#0F172A]">
                {item.id === 'zip' ? <Archive className="h-4 w-4 text-[#1D5CF0]" /> : item.id.includes('sql') ? <FileCode2 className="h-4 w-4 text-[#334155]" /> : <FileText className="h-4 w-4 text-[#334155]" />}
                {item.title}
              </div>
              <p className="mt-1 text-xs text-[#475569]">{item.subtitle}</p>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={item.href}
                download={item.filename}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                  item.primary
                    ? 'bg-[#1D5CF0] text-white hover:bg-[#174CD0]'
                    : 'border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9]'
                }`}
              >
                <Download className="h-3.5 w-3.5" /> Download
              </a>
              {item.id !== 'zip' && (
                <button
                  type="button"
                  onClick={() => setActiveFile(item.filename)}
                  className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC]"
                >
                  Inspect
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5">
          <span className="font-mono-tabular text-xs font-semibold text-[#0F172A]">
            Inspecting: {activeFile}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {['migration_v2_2.sql', 'rollback_v2_2.sql', 'TEST-REPORT.md', 'DEPLOYMENT-GUIDE.md', 'ROLLBACK-V2.2.md'].map((fname) => (
              <button
                key={fname}
                type="button"
                onClick={() => setActiveFile(fname)}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  activeFile === fname ? 'bg-slate-900 text-white' : 'bg-white border border-[#E2E8F0] text-[#334155]'
                }`}
              >
                {fname}
              </button>
            ))}
          </div>
        </div>
        <pre className="max-h-[440px] overflow-auto p-4 font-mono-tabular text-xs text-[#0F172A] leading-relaxed">
          {previewText}
        </pre>
      </div>
    </div>
  );
};
