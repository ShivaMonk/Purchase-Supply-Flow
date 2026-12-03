import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  Download,
  Eye,
  Lock,
  Package,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import {
  buildWorkspaceBackupPayload,
  classifyWorkspaceDataForCleanup,
  type CleanupCandidate,
} from '../lib/catalogueEngine';
import { buildCSV, downloadTextFile } from '../lib/csv';
import { AUTO_SEED_DISABLED } from '../lib/seedData';
import type {
  ActivityEntry,
  AlertItem,
  CatalogueProduct,
  ClaimReplacementRecord,
  CustomDocument,
  FreightQuote,
  LandedCostSheet,
  MessageItem,
  PaymentInstallment,
  PriceHistoryEntry,
  SFRecord,
  ShipmentAllocation,
  ShipmentExpense,
  SkuLandedCostHistoryEntry,
  Supplier,
  SupplierCreditRecord,
  UserProfile,
} from '../lib/types';

interface SettingsTestDataViewProps {
  currentUserName: string;
  isAdmin: boolean;
  records: SFRecord[];
  allocations: ShipmentAllocation[];
  customDocs: CustomDocument[];
  paymentInstallments: PaymentInstallment[];
  alerts: AlertItem[];
  messages: MessageItem[];
  activity: ActivityEntry[];
  freightQuotes: FreightQuote[];
  supplierCredits: SupplierCreditRecord[];
  claimReplacements: ClaimReplacementRecord[];
  landedCostSheets: LandedCostSheet[];
  shipmentExpenses: ShipmentExpense[];
  skuLandedCostHistory: SkuLandedCostHistoryEntry[];
  priceHistory: PriceHistoryEntry[];
  catalogue: CatalogueProduct[];
  users: UserProfile[];
  suppliers: Supplier[];
  onExecuteCleanup: (candidates: CleanupCandidate[]) => Promise<{ deletedCount: number; deletedByCollection: Record<string, number> }>;
  onArchiveProductsBatch: (productIds: string[], nextStatus: 'Active' | 'Archived') => Promise<number>;
}

export const SettingsTestDataView: React.FC<SettingsTestDataViewProps> = ({
  currentUserName,
  isAdmin,
  records,
  allocations,
  customDocs,
  paymentInstallments,
  alerts,
  messages,
  activity,
  freightQuotes,
  supplierCredits,
  claimReplacements,
  landedCostSheets,
  shipmentExpenses,
  skuLandedCostHistory,
  priceHistory,
  catalogue,
  users,
  suppliers,
  onExecuteCleanup,
  onArchiveProductsBatch,
}) => {
  const [includeOperationalReset, setIncludeOperationalReset] = useState(false);
  const [showPreviewTable, setShowPreviewTable] = useState(true);
  const [backupDownloaded, setBackupDownloaded] = useState(false);
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [runningCleanup, setRunningCleanup] = useState(false);
  const [runningArchive, setRunningArchive] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [customRetainIds, setCustomRetainIds] = useState<Set<string> | null>(null);

  const audit = useMemo(
    () =>
      classifyWorkspaceDataForCleanup({
        records,
        allocations,
        customDocs,
        paymentInstallments,
        alerts,
        messages,
        activity,
        freightQuotes,
        supplierCredits,
        claimReplacements,
        landedCostSheets,
        shipmentExpenses,
        skuLandedCostHistory,
        priceHistory,
        catalogue,
        users,
        suppliers,
        targetActiveProductLimit: 10,
      }),
    [
      records,
      allocations,
      customDocs,
      paymentInstallments,
      alerts,
      messages,
      activity,
      freightQuotes,
      supplierCredits,
      claimReplacements,
      landedCostSheets,
      shipmentExpenses,
      skuLandedCostHistory,
      priceHistory,
      catalogue,
      users,
      suppliers,
    ],
  );

  // Strict UI-level fail-safe (backend Firestore rules also enforce isImporterAdmin())
  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center space-y-2">
        <Lock className="mx-auto h-7 w-7 text-red-600" />
        <div className="text-sm font-bold text-red-900">Administrator Access Required</div>
        <p className="text-xs text-red-700">
          Settings and Test Data Management are restricted strictly to approved Global Waves Limited Importer Administrators.
        </p>
      </div>
    );
  }

  const selectedCandidates = includeOperationalReset
    ? [...audit.verifiedDemoCandidates, ...audit.operationalRecordCandidates]
    : audit.verifiedDemoCandidates;

  const activeRetainSet = customRetainIds ?? new Set(audit.recommendedRetainIds);
  const productsProposedToArchive = audit.activeProducts.filter((p) => !activeRetainSet.has(p.id));

  const handleDownloadJsonBackup = () => {
    const json = buildWorkspaceBackupPayload({
      exportedBy: currentUserName,
      records,
      allocations,
      customDocs,
      paymentInstallments,
      alerts,
      messages,
      activity,
      freightQuotes,
      supplierCredits,
      claimReplacements,
      landedCostSheets,
      shipmentExpenses,
      skuLandedCostHistory,
      priceHistory,
      catalogue,
      suppliers,
    });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    downloadTextFile(`SupplyFlow-Global-Waves-Backup-${stamp}.json`, json, 'application/json;charset=utf-8;');
    setBackupDownloaded(true);
    setStatusMessage({
      kind: 'success',
      text: `Full Firestore workspace backup downloaded (${records.length} records, ${catalogue.length} products, ${suppliers.length} suppliers).`,
    });
  };

  const handleDownloadPreviewCsv = () => {
    const headers = ['Module', 'Collection', 'Document ID', 'Reference', 'Title', 'Classification', 'Reason', 'Created At'];
    const rows = selectedCandidates.map((c) => [
      c.moduleLabel,
      c.collection,
      c.id,
      c.reference,
      c.title,
      c.classification === 'verified_demo' ? 'Verified Demo Data' : 'Operational Test Transaction',
      c.reason,
      (c.createdAt || '').slice(0, 19),
    ]);
    downloadTextFile(`SupplyFlow-Deletion-Preview-${new Date().toISOString().slice(0, 10)}.csv`, buildCSV(headers, rows));
  };

  const handleConfirmPermanentDelete = async () => {
    if (confirmPhrase.trim().toUpperCase() !== 'CONFIRM DELETE' || selectedCandidates.length === 0) return;
    setRunningCleanup(true);
    setStatusMessage(null);
    try {
      const res = await onExecuteCleanup(selectedCandidates);
      setConfirmPhrase('');
      setStatusMessage({
        kind: 'success',
        text: `Permanently removed ${res.deletedCount} selected test/demonstration document(s). All user accounts, supplier companies, products, and security audit logs were preserved.`,
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Cleanup failed. No additional records were modified.',
      });
    } finally {
      setRunningCleanup(false);
    }
  };

  const handleArchiveExcessProducts = async () => {
    if (productsProposedToArchive.length === 0) return;
    setRunningArchive(true);
    setStatusMessage(null);
    try {
      const count = await onArchiveProductsBatch(
        productsProposedToArchive.map((p) => p.id),
        'Archived',
      );
      setCustomRetainIds(null);
      setStatusMessage({
        kind: 'success',
        text: `Archived ${count} excess product(s). Retained ${audit.activeProducts.length - count} active product(s) for initial operational testing. Archived products can be restored anytime.`,
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not archive excess products.',
      });
    } finally {
      setRunningArchive(false);
    }
  };

  const handleRestoreAllArchived = async () => {
    if (audit.archivedProducts.length === 0) return;
    setRunningArchive(true);
    setStatusMessage(null);
    try {
      const count = await onArchiveProductsBatch(
        audit.archivedProducts.map((p) => p.id),
        'Active',
      );
      setStatusMessage({
        kind: 'success',
        text: `Restored ${count} archived product(s) back to Active status.`,
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not restore archived products.',
      });
    } finally {
      setRunningArchive(false);
    }
  };

  const toggleRetainProduct = (pid: string) => {
    const next = new Set(activeRetainSet);
    if (next.has(pid)) next.delete(pid);
    else next.add(pid);
    setCustomRetainIds(next);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">
            Settings &amp; Test Data Management
          </h1>
          <p className="text-sm text-[#64748B]">
            Administrator-only workspace audit, full database backup, safe demonstration data cleanup, and 10-product testing dataset controls.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
          <ShieldCheck className="h-4 w-4" />
          Auto-Seeding Permanently Disabled ({AUTO_SEED_DISABLED ? 'Verified' : 'Active'})
        </div>
      </div>

      {statusMessage && (
        <div
          className={`flex items-center justify-between rounded-xl border px-4 py-3 text-xs font-medium ${
            statusMessage.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <span>{statusMessage.text}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Preserved Assets Summary */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Preserved User Accounts</span>
            <Users className="h-4 w-4 text-[#1D5CF0]" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular text-[#0F172A]">
            {audit.preservedUsersCount}
          </div>
          <div className="mt-1 text-[11px] text-emerald-700 font-medium">
            Protected · Never deleted
          </div>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Supplier Companies</span>
            <Database className="h-4 w-4 text-[#1D5CF0]" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular text-[#0F172A]">
            {audit.preservedSuppliersCount}
          </div>
          <div className="mt-1 text-[11px] text-emerald-700 font-medium">
            Protected · Links preserved
          </div>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Security Audit Logs</span>
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular text-[#0F172A]">
            {audit.preservedSecurityAuditCount}
          </div>
          <div className="mt-1 text-[11px] text-emerald-700 font-medium">
            Immutable · Team &amp; Admin logs
          </div>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Active / Archived Products</span>
            <Package className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular text-[#0F172A]">
            {audit.activeProducts.length}{' '}
            <span className="text-sm font-normal text-[#64748B]">/ {audit.archivedProducts.length} arch</span>
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            Target initial testing set: 10 active
          </div>
        </div>
      </div>

      {/* SECTION 1: Dummy & Test Data Audit, Backup & Cleanup */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
          <div>
            <h2 className="text-base font-bold text-[#0F172A]">
              1. Demonstration &amp; Test Transaction Cleanup
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Inspect verified demonstration records across all procurement, shipment, payment, claim, and landed cost modules. Download a full JSON backup before executing permanent deletion.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadJsonBackup}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              {backupDownloaded ? 'Backup Downloaded (Re-download)' : 'Step 1: Download Full JSON Backup'}
            </button>
            <button
              type="button"
              disabled={selectedCandidates.length === 0}
              onClick={handleDownloadPreviewCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-45 cursor-pointer"
            >
              <Eye className="h-3.5 w-3.5" /> Export Preview CSV ({selectedCandidates.length})
            </button>
          </div>
        </div>

        {/* Scope selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-semibold text-[#0F172A]">
              Verified Demo Records Detected:{' '}
              <span className="font-mono-tabular text-[#1D5CF0]">{audit.verifiedDemoCandidates.length}</span>
            </span>
            <span className="text-[#475569]">
              Other Operational Transactions:{' '}
              <span className="font-mono-tabular font-semibold">{audit.operationalRecordCandidates.length}</span>
            </span>
          </div>
          <label className="inline-flex items-center gap-2 font-medium text-[#334155] cursor-pointer">
            <input
              type="checkbox"
              checked={includeOperationalReset}
              onChange={(e) => setIncludeOperationalReset(e.target.checked)}
            />
            Also include all existing operational test transactions (full fresh operational reset)
          </label>
        </div>

        {/* Per-module breakdown */}
        {Object.keys(audit.byModuleCounts).length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 text-xs">
            {Object.entries(audit.byModuleCounts).map(([mod, counts]) => {
              const activeCount = includeOperationalReset ? counts.demo + counts.operational : counts.demo;
              return (
                <div
                  key={mod}
                  className={`rounded-lg border px-3 py-2 ${
                    activeCount > 0 ? 'border-amber-200 bg-amber-50/50' : 'border-[#E2E8F0] bg-white'
                  }`}
                >
                  <div className="font-medium text-[#334155] truncate">{mod}</div>
                  <div className="mt-1 flex items-center justify-between font-mono-tabular">
                    <span className="text-sm font-bold text-[#0F172A]">{activeCount}</span>
                    <span className="text-[10px] text-[#64748B]">
                      {counts.demo} demo · {counts.operational} ops
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            Workspace is clean — 0 demonstration or transactional test records remain in Firestore.
          </div>
        )}

        {/* Preview Table */}
        {selectedCandidates.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowPreviewTable((v) => !v)}
                className="text-xs font-semibold text-[#1D5CF0] hover:underline cursor-pointer"
              >
                {showPreviewTable ? 'Hide' : 'Show'} Deletion Preview ({selectedCandidates.length} document(s))
              </button>
              <span className="text-[11px] text-[#64748B]">
                Deleted in strict child-before-parent referential order
              </span>
            </div>

            {showPreviewTable && (
              <div className="max-h-72 overflow-y-auto rounded-lg border border-[#E2E8F0]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569]">
                    <tr>
                      <th className="px-3 py-2">Module</th>
                      <th className="px-3 py-2">Collection / ID</th>
                      <th className="px-3 py-2">Reference &amp; Title</th>
                      <th className="px-3 py-2">Classification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {selectedCandidates.map((c) => (
                      <tr key={`${c.collection}-${c.id}`}>
                        <td className="px-3 py-2 font-medium text-[#0F172A] whitespace-nowrap">{c.moduleLabel}</td>
                        <td className="px-3 py-2 font-mono-tabular text-[11px] text-[#475569] whitespace-nowrap">
                          {c.collection}/{c.id}
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-mono-tabular font-semibold text-[#0F172A]">{c.reference}</div>
                          <div className="text-[11px] text-[#64748B] truncate max-w-md">{c.title}</div>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                              c.classification === 'verified_demo'
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : 'border-red-200 bg-red-50 text-red-700'
                            }`}
                          >
                            {c.classification === 'verified_demo' ? 'Verified Demo' : 'Operational Test'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Explicit Administrator Confirmation Box */}
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 space-y-3">
              <div className="flex items-start gap-2 text-xs text-red-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                <div>
                  <span className="font-bold">Step 2: Administrator Confirmation Required.</span>{' '}
                  Permanent deletion will remove <b>{selectedCandidates.length}</b> previewed document(s) from Firestore.
                  User accounts, supplier companies, master products, and Team/Settings security audit logs will NOT be touched.
                  {!backupDownloaded && (
                    <span className="block mt-1 font-semibold text-red-800">
                      Recommended: Click &ldquo;Step 1: Download Full JSON Backup&rdquo; above before deleting.
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  value={confirmPhrase}
                  onChange={(e) => setConfirmPhrase(e.target.value)}
                  placeholder="Type CONFIRM DELETE to unlock"
                  className="w-64 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-mono-tabular text-[#0F172A] focus:border-red-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={
                    runningCleanup ||
                    confirmPhrase.trim().toUpperCase() !== 'CONFIRM DELETE' ||
                    selectedCandidates.length === 0
                  }
                  onClick={handleConfirmPermanentDelete}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-45 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {runningCleanup
                    ? 'Removing Records...'
                    : `Permanently Delete ${selectedCandidates.length} Record(s)`}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* SECTION 2: 10-Product Initial Testing Dataset Manager (Archive Excess, Never Delete) */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
          <div>
            <h2 className="text-base font-bold text-[#0F172A]">
              2. Initial Testing Product Catalogue (Retain 10 Active Products)
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Select up to 10 existing catalogue products to retain as Active for initial operational testing. Any remaining products are safely archived (never permanently deleted) and can be restored at any time. Future confirmed POs can add new SKUs without cap.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {audit.archivedProducts.length > 0 && (
              <button
                type="button"
                disabled={runningArchive}
                onClick={handleRestoreAllArchived}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-45 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Restore All Archived ({audit.archivedProducts.length})
              </button>
            )}
            <button
              type="button"
              disabled={runningArchive || productsProposedToArchive.length === 0}
              onClick={handleArchiveExcessProducts}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
            >
              <Archive className="h-3.5 w-3.5" />
              {runningArchive
                ? 'Archiving...'
                : `Archive ${productsProposedToArchive.length} Unchecked Product(s) (Keep ${activeRetainSet.size})`}
            </button>
          </div>
        </div>

        <div className="text-xs text-[#475569]">
          Currently <span className="font-mono-tabular font-bold text-[#0F172A]">{audit.activeProducts.length}</span> active product(s) and{' '}
          <span className="font-mono-tabular font-bold text-[#0F172A]">{audit.archivedProducts.length}</span> archived product(s).
          {audit.activeProducts.length <= 10 && (
            <span className="ml-2 font-semibold text-emerald-700">
              Within the 10-product initial testing guideline.
            </span>
          )}
        </div>

        {audit.activeProducts.length > 0 && (
          <div className="max-h-72 overflow-y-auto rounded-lg border border-[#E2E8F0]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569]">
                <tr>
                  <th className="px-3 py-2 w-12">Keep</th>
                  <th className="px-3 py-2">Internal SKU</th>
                  <th className="px-3 py-2">Supplier SKU</th>
                  <th className="px-3 py-2">Product Name</th>
                  <th className="px-3 py-2 text-right">Last Price</th>
                  <th className="px-3 py-2">Action on Save</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {audit.activeProducts.map((p) => {
                  const kept = activeRetainSet.has(p.id);
                  return (
                    <tr key={p.id} className={kept ? 'bg-white' : 'bg-amber-50/40'}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={kept}
                          onChange={() => toggleRetainProduct(p.id)}
                        />
                      </td>
                      <td className="px-3 py-2 font-mono-tabular font-semibold text-[#0F172A]">{p.internal_sku}</td>
                      <td className="px-3 py-2 font-mono-tabular text-[#475569]">{p.supplier_sku || '—'}</td>
                      <td className="px-3 py-2 text-[#0F172A]">{p.name}</td>
                      <td className="px-3 py-2 text-right font-mono-tabular text-[#334155]">
                        {p.default_currency} {p.last_unit_price}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                            kept
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
                        >
                          {kept ? 'Keep Active' : 'Archive'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
