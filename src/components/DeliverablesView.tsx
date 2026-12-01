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
          <h1 className="text-2xl font-bold text-[#1C242B]">Deliverables & Deployment Package</h1>
          <p className="text-sm text-[#5C584F]">
            Download SupplyFlow-V2.2-GitHub.zip, SQL migrations, rollback instructions, and verified test reports. Production GitHub and Supabase remain untouched.
          </p>
        </div>
        <a
          href="/deliverables/SupplyFlow-V2.2-GitHub.zip"
          download="SupplyFlow-V2.2-GitHub.zip"
          className="inline-flex items-center gap-2 rounded-lg bg-[#1B365D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#132744] whitespace-nowrap"
        >
          <Archive className="h-4 w-4" /> Download SupplyFlow-V2.2-GitHub.zip
        </a>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[#D5CEBE] bg-white p-4 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#1C242B]">
            <ShieldCheck className="h-4 w-4 text-emerald-600" /> Non-Destructive Upgrade
          </div>
          <p className="text-xs text-[#5C584F]">
            All V2.1 tables (`records`, `suppliers`, `profiles`, `alerts`, `messages`, `sf21_*`) and credentials remain intact.
          </p>
        </div>
        <div className="rounded-xl border border-[#D5CEBE] bg-white p-4 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#1C242B]">
            <Database className="h-4 w-4 text-[#1B365D]" /> Additive `sf22_*` Schema
          </div>
          <p className="text-xs text-[#5C584F]">
            Normalized 100+ line PO storage, Master Product Catalogue, partial shipment allocations, and audit history.
          </p>
        </div>
        <div className="rounded-xl border border-[#D5CEBE] bg-white p-4 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#1C242B]">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Verified Test Suite
          </div>
          <p className="text-xs text-[#5C584F]">
            BigInt decimal precision, 110-line PO aggregation, CSV formula protection, and supplier isolation verified.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {DELIVERABLES.map((item) => (
          <div
            key={item.id}
            className="flex flex-col justify-between rounded-xl border border-[#D5CEBE] bg-white p-4 space-y-3"
          >
            <div>
              <div className="flex items-center gap-2 font-mono-tabular text-sm font-semibold text-[#1C242B]">
                {item.id === 'zip' ? <Archive className="h-4 w-4 text-[#1B365D]" /> : item.id.includes('sql') ? <FileCode2 className="h-4 w-4 text-[#36332C]" /> : <FileText className="h-4 w-4 text-[#36332C]" />}
                {item.title}
              </div>
              <p className="mt-1 text-xs text-[#5C584F]">{item.subtitle}</p>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={item.href}
                download={item.filename}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                  item.primary
                    ? 'bg-[#1B365D] text-white hover:bg-[#132744]'
                    : 'border border-[#B8AE9A] bg-[#FAF8F4] text-[#292621] hover:bg-[#EFECE4]'
                }`}
              >
                <Download className="h-3.5 w-3.5" /> Download
              </a>
              {item.id !== 'zip' && (
                <button
                  type="button"
                  onClick={() => setActiveFile(item.filename)}
                  className="rounded-lg border border-[#D5CEBE] px-3 py-1.5 text-xs font-medium text-[#5C584F] hover:bg-[#FAF8F4]"
                >
                  Inspect
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-[#D5CEBE] bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D5CEBE] bg-[#FAF8F4] px-4 py-2.5">
          <span className="font-mono-tabular text-xs font-semibold text-[#292621]">
            Inspecting: {activeFile}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {['migration_v2_2.sql', 'rollback_v2_2.sql', 'TEST-REPORT.md', 'DEPLOYMENT-GUIDE.md', 'ROLLBACK-V2.2.md'].map((fname) => (
              <button
                key={fname}
                type="button"
                onClick={() => setActiveFile(fname)}
                className={`rounded px-2.5 py-1 text-xs font-medium ${
                  activeFile === fname ? 'bg-slate-900 text-white' : 'bg-white border border-[#D5CEBE] text-[#36332C]'
                }`}
              >
                {fname}
              </button>
            ))}
          </div>
        </div>
        <pre className="max-h-[440px] overflow-auto p-4 font-mono-tabular text-xs text-[#292621] leading-relaxed">
          {previewText}
        </pre>
      </div>
    </div>
  );
};
