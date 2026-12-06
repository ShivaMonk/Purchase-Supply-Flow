import React, { useEffect, useState } from 'react';
import { Archive, CheckCircle2, Database, Download, FileCode2, FileText, ShieldCheck } from 'lucide-react';
import { PageHeader, SFButton, SummaryCard, SurfaceCard } from './ui/SupplyFlowUI';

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
      <PageHeader
        title="Exports & Zip"
        subtitle="Download SupplyFlow-V2.2-GitHub.zip, SQL migrations, rollback instructions, and verified test reports."
        actions={
          <a
            href="/deliverables/SupplyFlow-V2.2-GitHub.zip"
            download="SupplyFlow-V2.2-GitHub.zip"
            className="inline-flex items-center gap-2 rounded-lg bg-[#1660F6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1250D4] shadow-[0_1px_2px_rgba(22,96,246,0.2)] whitespace-nowrap transition-colors"
          >
            <Archive className="h-4 w-4" /> Download SupplyFlow-V2.2-GitHub.zip
          </a>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <SummaryCard
          label="Upgrade Architecture"
          value="Non-Destructive"
          sublabel="Existing tables and credentials remain intact"
          icon={<ShieldCheck className="h-5 w-5" />}
          tone="emerald"
        />
        <SummaryCard
          label="Schema Model"
          value="Additive sf22_*"
          sublabel="100+ line POs, Master Catalogue & audit history"
          icon={<Database className="h-5 w-5" />}
          tone="blue"
        />
        <SummaryCard
          label="Quality Verification"
          value="Automated Suite"
          sublabel="Precision math, CSV safety & supplier isolation"
          icon={<CheckCircle2 className="h-5 w-5" />}
          tone="emerald"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {DELIVERABLES.map((item) => (
          <SurfaceCard key={item.id} className="flex flex-col justify-between p-5 space-y-4">
            <div>
              <div className="flex items-center gap-2 font-mono-tabular text-sm font-semibold text-[#0F172A]">
                {item.id === 'zip' ? (
                  <Archive className="h-4 w-4 text-[#1660F6] shrink-0" />
                ) : item.id.includes('sql') ? (
                  <FileCode2 className="h-4 w-4 text-[#475569] shrink-0" />
                ) : (
                  <FileText className="h-4 w-4 text-[#475569] shrink-0" />
                )}
                <span className="truncate">{item.title}</span>
              </div>
              <p className="mt-1.5 text-xs text-[#64748B] leading-relaxed">{item.subtitle}</p>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={item.href}
                download={item.filename}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  item.primary
                    ? 'bg-[#1660F6] text-white hover:bg-[#1250D4]'
                    : 'border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                }`}
              >
                <Download className="h-3.5 w-3.5" /> Download
              </a>
              {item.id !== 'zip' && (
                <SFButton
                  size="sm"
                  variant={activeFile === item.filename ? 'outlineBlue' : 'secondary'}
                  onClick={() => setActiveFile(item.filename)}
                >
                  Inspect
                </SFButton>
              )}
            </div>
          </SurfaceCard>
        ))}
      </div>

      <SurfaceCard className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EEF2F6] bg-[#F6F8FC] px-5 py-3">
          <span className="font-mono-tabular text-xs font-semibold text-[#0F172A]">
            Inspecting: {activeFile}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {['migration_v2_2.sql', 'rollback_v2_2.sql', 'TEST-REPORT.md', 'DEPLOYMENT-GUIDE.md', 'ROLLBACK-V2.2.md'].map((fname) => (
              <button
                key={fname}
                type="button"
                onClick={() => setActiveFile(fname)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  activeFile === fname
                    ? 'bg-[#1660F6] text-white'
                    : 'bg-white border border-[#D5DFEC] text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {fname}
              </button>
            ))}
          </div>
        </div>
        <pre className="max-h-[440px] overflow-auto p-5 font-mono-tabular text-xs text-[#0F172A] leading-relaxed bg-white">
          {previewText}
        </pre>
      </SurfaceCard>
    </div>
  );
};
