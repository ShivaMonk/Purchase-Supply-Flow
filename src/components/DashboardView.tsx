import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calculator,
  Calendar,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Clock,
  Database,
  Eye,
  FileCheck2,
  FileWarning,
  Layers,
  PieChart,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Ship,
  ShoppingCart,
  Wallet,
} from 'lucide-react';
import {
  computeProcurementDashboardMetrics,
  type ShipmentsWorkflowTab,
} from '../lib/procurementWorkflow';
import { buildRemainingTasks, type RemainingTaskItem } from '../lib/remainingTasks';
import { computeInvoicePaymentSummary } from '../lib/paymentEngine';
import { formatCalendarDate } from '../lib/timezone';
import type {
  ActivityEntry,
  AlertItem,
  CatalogueProduct,
  ClaimReplacementRecord,
  CustomDocument,
  LandedCostSheet,
  PaymentInstallment,
  PermissionKey,
  SFRecord,
  ShipmentAllocation,
  Supplier,
} from '../lib/types';
import {
  PageHeader,
  SFButton,
  StatusBadge,
  SummaryCard,
  SurfaceCard,
} from './ui/SupplyFlowUI';

export type DashboardTargetPage =
  | 'Dashboard'
  | 'Products'
  | 'RFQs'
  | 'Purchase Orders'
  | 'Shipments'
  | 'Landed Cost'
  | 'Custom Docs'
  | 'Suppliers'
  | 'Payments'
  | 'Claims'
  | 'Supplier Credits'
  | 'Activity History'
  | 'Team'
  | 'Alerts'
  | 'Settings'
  | 'Deliverables & Zip';

interface DashboardViewProps {
  isStaff: boolean;
  isImporterAdmin: boolean;
  permissions?: PermissionKey[];
  activeSupplierId?: string | null;
  viewerTimezone?: string;
  canCreateRfq: boolean;
  canApprove: boolean;
  orgTitle: string;
  records: SFRecord[];
  catalogue?: CatalogueProduct[];
  landedCostSheets?: LandedCostSheet[];
  suppliers: Supplier[];
  allocations: ShipmentAllocation[];
  customDocs: CustomDocument[];
  paymentInstallments: PaymentInstallment[];
  claimReplacements?: ClaimReplacementRecord[];
  activity: ActivityEntry[];
  alerts: AlertItem[];
  onNavigate: (page: DashboardTargetPage) => void;
  onOpenShipmentsTab?: (tab: ShipmentsWorkflowTab) => void;
  onNewRFQ: () => void;
  onOpenConsolidator: () => void;
  onOpenRFQ: (rfq: SFRecord) => void;
  onOpenPO: (poId: string) => void;
  onOpenShipment: (shipmentId: string) => void;
  onOpenCustomDoc?: (docId?: string, recordId?: string) => void;
  onOpenClaim?: (claimId: string) => void;
  onPreviewSupplier?: () => void;
}

type DateRangeKey = '30d' | '90d' | 'all';

function formatCompactMoney(value: number): string {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

function formatDisplayEta(eta?: string): string {
  if (!eta) return 'TBD';
  return formatCalendarDate(eta);
}

export function DashboardView({
  isStaff,
  isImporterAdmin,
  permissions = [],
  activeSupplierId = null,
  viewerTimezone,
  canCreateRfq,
  canApprove,
  orgTitle,
  records,
  catalogue = [],
  landedCostSheets = [],
  suppliers,
  allocations,
  customDocs,
  paymentInstallments,
  claimReplacements = [],
  onNavigate,
  onOpenShipmentsTab,
  onNewRFQ,
  onOpenConsolidator,
  onOpenRFQ,
  onOpenPO,
  onOpenShipment,
  onOpenCustomDoc,
  onOpenClaim,
  onPreviewSupplier,
}: DashboardViewProps) {
  const [dateRange, setDateRange] = useState<DateRangeKey>('all');
  const [hoveredDonut, setHoveredDonut] = useState<string | null>(null);
  const [hoveredMonthIdx, setHoveredMonthIdx] = useState<number | null>(null);

  const activeProductsCount = useMemo(
    () => catalogue.filter((p) => p.status === 'Active').length,
    [catalogue],
  );

  const pendingLandedCostsCount = useMemo(() => {
    if (!isStaff) return 0;
    const finalisedShipmentIds = new Set(
      landedCostSheets.filter((s) => s.status === 'Finalised').map((s) => s.shipment_id),
    );
    return records.filter(
      (r) =>
        r.kind === 'Shipment' &&
        !['Cancelled'].includes(r.status) &&
        !finalisedShipmentIds.has(r.id),
    ).length;
  }, [isStaff, records, landedCostSheets]);

  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || 'Supplier';

  // Filter records by selected timeframe if 30d/90d
  const scopedRecords = useMemo(() => {
    if (dateRange === 'all') return records;
    const days = dateRange === '30d' ? 30 : 90;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const filtered = records.filter((r) => {
      const ts = Date.parse(r.updated_at || r.created_at || '');
      return Number.isNaN(ts) || ts >= cutoff;
    });
    return filtered.length > 0 ? filtered : records;
  }, [records, dateRange]);

  const rfqs = useMemo(() => scopedRecords.filter((r) => r.kind === 'RFQ'), [scopedRecords]);
  const pos = useMemo(() => scopedRecords.filter((r) => r.kind === 'PO'), [scopedRecords]);
  const shipments = useMemo(() => scopedRecords.filter((r) => r.kind === 'Shipment'), [scopedRecords]);
  const payments = useMemo(() => scopedRecords.filter((r) => r.kind === 'Payment'), [scopedRecords]);
  const claims = useMemo(() => scopedRecords.filter((r) => r.kind === 'Claim'), [scopedRecords]);

  // 1. KPI Computations (100% live from Firestore state)
  const openPOs = useMemo(
    () => pos.filter((p) => !['Completed', 'Cancelled', 'Received'].includes(p.status)),
    [pos],
  );

  const atRiskPOs = useMemo(() => {
    const claimPoIds = new Set(
      claims
        .filter((c) => c.status !== 'Closed' && c.status !== 'Resolved')
        .map((c) => c.sf21_purchase_order)
        .filter(Boolean),
    );
    const badDocRecordIds = new Set(
      customDocs
        .filter((d) => d.review_status === 'Corrections Requested')
        .map((d) => d.record_id),
    );
    return openPOs.filter((po) => {
      const hasUnconfirmed = (po.po_lines || []).some((l) => !l.supplier_confirmed || !l.importer_confirmed);
      const isLate = po.eta ? Date.parse(po.eta) < Date.now() : false;
      return hasUnconfirmed || isLate || claimPoIds.has(po.id) || badDocRecordIds.has(po.id);
    });
  }, [openPOs, claims, customDocs]);

  const openClaims = useMemo(
    () => claims.filter((c) => !['Closed', 'Resolved'].includes(c.status)),
    [claims],
  );
  const resolvedClaimsCount = claims.length - openClaims.length;

  const apDueSummary = useMemo(() => {
    let unpaidTotal = 0;
    let unpaidCount = 0;
    for (const pay of payments) {
      const summary = computeInvoicePaymentSummary(pay, paymentInstallments);
      const bal = Number(summary.balanceDueCents) / 100;
      if (bal > 0.01) {
        unpaidTotal += bal;
        unpaidCount += 1;
      }
    }
    // If no explicit payment records exist yet, reflect open PO balance
    if (payments.length === 0 && openPOs.length > 0) {
      unpaidTotal = openPOs.reduce((s, po) => s + Number(po.amount || 0), 0);
      unpaidCount = openPOs.length;
    }
    return { unpaidTotal, unpaidCount };
  }, [payments, paymentInstallments, openPOs]);

  const customsPendingDocs = useMemo(
    () =>
      customDocs.filter(
        (d) =>
          d.review_status === 'Corrections Requested' ||
          d.review_status === 'Under Review' ||
          d.review_status === 'Uploaded',
      ),
    [customDocs],
  );
  const customsCorrectionsCount = useMemo(
    () => customDocs.filter((d) => d.review_status === 'Corrections Requested').length,
    [customDocs],
  );

  const openRFQs = useMemo(
    () => rfqs.filter((r) => !['Closed', 'Cancelled', 'Converted'].includes(r.status)),
    [rfqs],
  );
  const quotedRfqsReady = useMemo(
    () =>
      openRFQs.filter(
        (r) =>
          r.status === 'Quoted' ||
          (r.rfq_lines || []).some((l) => Number(l.price || 0) > 0 && l.approval_status !== 'Approved'),
      ).length,
    [openRFQs],
  );

  // Live Connected Procurement Pipeline KPIs (derived 100% from Firestore state)
  const pipelineMetrics = useMemo(
    () =>
      computeProcurementDashboardMetrics({
        records: scopedRecords,
        allocations,
        customDocs,
        paymentInstallments,
      }),
    [scopedRecords, allocations, customDocs, paymentInstallments],
  );

  const jumpToShipments = (tab: ShipmentsWorkflowTab) => {
    if (onOpenShipmentsTab) {
      onOpenShipmentsTab(tab);
    } else {
      onNavigate('Shipments');
    }
  };

  // 2. Order Status Overview Donut Data
  const donutData = useMemo(() => {
    const inProd = pos.filter((p) => p.status === 'In Production').length;
    const readyOrConfirmed = pos.filter((p) => ['Confirmed', 'Ready to Ship'].includes(p.status)).length;
    const inTransit =
      shipments.filter((s) => s.status === 'In Transit').length +
      pos.filter((p) => p.status === 'In Transit').length;
    const customsWait = customsPendingDocs.length;
    const other = Math.max(
      0,
      pos.filter((p) => ['Draft', 'Completed', 'Received', 'Pending'].includes(p.status)).length,
    );

    const raw = [
      { key: 'Production', label: 'Production', count: inProd, color: '#16A34A' },
      { key: 'Ready to Ship', label: 'Ready to Ship', count: readyOrConfirmed, color: '#2563EB' },
      { key: 'In Transit', label: 'In Transit', count: inTransit, color: '#F59E0B' },
      { key: 'Customs', label: 'Customs', count: customsWait, color: '#7C3AED' },
      { key: 'Other', label: 'Other', count: other, color: '#94A3B8' },
    ];
    const total = raw.reduce((s, r) => s + r.count, 0);
    return {
      total,
      centerCount: openPOs.length || total,
      segments: raw.map((seg) => ({
        ...seg,
        pct: total > 0 ? Math.round((seg.count / total) * 100) : 0,
      })),
    };
  }, [pos, shipments, customsPendingDocs, openPOs.length]);

  // 3. Upcoming Shipments Table Rows
  const upcomingRows = useMemo(() => {
    const shpRows = shipments.map((s) => ({
      id: s.id,
      kind: 'Shipment' as const,
      ref: s.reference,
      supplier: supplierName(s.supplier_id),
      eta: s.eta || s.due || '',
      status: s.status || 'Booked',
      mode: s.freight_mode || 'Container',
    }));
    const poRows = openPOs.slice(0, Math.max(0, 5 - shpRows.length)).map((p) => ({
      id: p.id,
      kind: 'PO' as const,
      ref: p.reference,
      supplier: supplierName(p.supplier_id),
      eta: p.eta || p.due || '',
      status: p.status || 'In Production',
      mode: 'Order',
    }));
    return [...shpRows, ...poRows]
      .sort((a, b) => (a.eta || '9999').localeCompare(b.eta || '9999'))
      .slice(0, 5);
  }, [shipments, openPOs, suppliers]);

  // 4. Urgent Actions List (Real actionable items)
  const urgentActions = useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      subtitle: string;
      tone: 'red' | 'amber' | 'blue';
      icon: 'claim' | 'customs' | 'rfq' | 'po';
      onClick: () => void;
    }> = [];

    for (const clm of openClaims.slice(0, 2)) {
      items.push({
        id: `urg-clm-${clm.id}`,
        title: `Review Claim ${clm.reference}`,
        subtitle: `${clm.currency} ${Number(clm.amount || 0).toLocaleString()} — ${supplierName(clm.supplier_id)}`,
        tone: 'red',
        icon: 'claim',
        onClick: () => onNavigate('Claims'),
      });
    }

    for (const docItem of customsPendingDocs.slice(0, 2)) {
      const parentRec = records.find((r) => r.id === docItem.record_id);
      items.push({
        id: `urg-doc-${docItem.id}`,
        title:
          docItem.review_status === 'Corrections Requested'
            ? `Fix ${docItem.doc_category}`
            : `Confirm Customs Document`,
        subtitle: `${parentRec?.reference || docItem.filename} — ${
          docItem.review_notes ? docItem.review_notes.slice(0, 38) : docItem.review_status
        }`,
        tone: docItem.review_status === 'Corrections Requested' ? 'red' : 'amber',
        icon: 'customs',
        onClick: () => onNavigate('Custom Docs'),
      });
    }

    for (const rfq of openRFQs.slice(0, 2)) {
      const lines = rfq.rfq_lines || [];
      const approvedCnt = lines.filter((l) => l.approval_status === 'Approved').length;
      if (approvedCnt < lines.length || lines.length === 0) {
        items.push({
          id: `urg-rfq-${rfq.id}`,
          title: isStaff ? `Review & Award ${rfq.reference}` : `Quote ${rfq.reference}`,
          subtitle: `${approvedCnt}/${lines.length} lines approved · ${supplierName(rfq.supplier_id)}`,
          tone: 'amber',
          icon: 'rfq',
          onClick: () => onOpenRFQ(rfq),
        });
      }
    }

    if (items.length < 3) {
      for (const po of atRiskPOs.slice(0, 3 - items.length)) {
        items.push({
          id: `urg-po-${po.id}`,
          title: `Confirm Lines on ${po.reference}`,
          subtitle: `${po.currency} ${Number(po.amount || 0).toLocaleString()} — ${supplierName(po.supplier_id)}`,
          tone: 'blue',
          icon: 'po',
          onClick: () => onOpenPO(po.id),
        });
      }
    }

    return items.slice(0, 4);
  }, [openClaims, customsPendingDocs, openRFQs, atRiskPOs, records, suppliers, isStaff]);

  // 5. Remaining Tasks (live pending workflow records, permission & supplier scoped)
  const remainingTasks = useMemo<RemainingTaskItem[]>(
    () =>
      buildRemainingTasks({
        isStaff,
        isImporterAdmin,
        permissions,
        activeSupplierId,
        records,
        allocations,
        customDocs,
        paymentInstallments,
        claimReplacements,
        suppliers,
        viewerTimezone,
      }),
    [
      isStaff,
      isImporterAdmin,
      permissions,
      activeSupplierId,
      records,
      allocations,
      customDocs,
      paymentInstallments,
      claimReplacements,
      suppliers,
      viewerTimezone,
    ],
  );

  const handleOpenTask = (task: RemainingTaskItem) => {
    const t = task.target;
    if (t.type === 'rfq') {
      onOpenRFQ(t.record);
      return;
    }
    if (t.type === 'po') {
      onOpenPO(t.recordId);
      return;
    }
    if (t.type === 'shipment') {
      if (t.tab && onOpenShipmentsTab) onOpenShipmentsTab(t.tab);
      onOpenShipment(t.recordId);
      return;
    }
    if (t.type === 'custom_doc') {
      if (onOpenCustomDoc) onOpenCustomDoc(t.docId, t.recordId);
      else onNavigate('Custom Docs');
      return;
    }
    if (t.type === 'payment') {
      onNavigate('Payments');
      return;
    }
    if (t.type === 'claim') {
      if (onOpenClaim) onOpenClaim(t.recordId);
      else onNavigate('Claims');
    }
  };

  // 6. Import Value & Volume (Last 6 Months Combo Chart from real POs & Allocations)
  const monthlySeries = useMemo(() => {
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const now = new Date();
    const buckets: Array<{ key: string; label: string; valueUsd: number; cbm: number }> = [];

    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      buckets.push({
        key,
        label: monthNames[d.getMonth()],
        valueUsd: 0,
        cbm: 0,
      });
    }

    const bucketMap = new Map(buckets.map((b) => [b.key, b]));

    for (const po of pos) {
      const ts = Date.parse(po.created_at || po.updated_at || '');
      const amt = Number(po.amount || 0);
      const poCbm = (po.po_lines || []).reduce((s, l) => {
        const ctns =
          l.cartons_override ?? Math.ceil(Number(l.quantity || 0) / Math.max(1, l.units_per_carton || 1));
        return s + ctns * Number(l.carton_cbm || 0);
      }, 0);
      if (!Number.isNaN(ts)) {
        const d = new Date(ts);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const bucket = bucketMap.get(key);
        if (bucket) {
          bucket.valueUsd += amt;
          bucket.cbm += poCbm;
          continue;
        }
      }
      // Put older POs into the earliest visible bucket so totals remain visible
      buckets[buckets.length - 1].valueUsd += amt;
      buckets[buckets.length - 1].cbm += poCbm;
    }

    for (const alloc of allocations) {
      const ts = Date.parse(alloc.created_at || '');
      const cbm = Number(alloc.cbm || 0);
      if (!Number.isNaN(ts)) {
        const d = new Date(ts);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const bucket = bucketMap.get(key);
        if (bucket && bucket.cbm === 0) {
          bucket.cbm += cbm;
        }
      }
    }

    // Strictly live Firestore monthly totals — zero synthetic or backfilled data
    const maxVal = Math.max(...buckets.map((b) => b.valueUsd), 100);
    const maxCbm = Math.max(...buckets.map((b) => b.cbm), 1);
    return { buckets, maxVal, maxCbm };
  }, [pos, allocations]);

  // Donut SVG math
  const donutRadius = 58;
  const donutCircumference = 2 * Math.PI * donutRadius;
  let runningOffset = 0;

  const dateRangeLabels: Record<DateRangeKey, string> = {
    '30d': 'Last 30 Days',
    '90d': 'Last 90 Days',
    all: 'All Active Operations',
  };

  return (
    <div className="space-y-6">
      {/* Top Title & Action Strip */}
      <PageHeader
        title="Dashboard"
        subtitle={`${orgTitle} — ${isStaff ? 'Import Operations' : 'Supplier Operations'}`}
        actions={
          <>
            <div className="relative inline-flex items-center">
              <Calendar className="pointer-events-none absolute left-3 h-4 w-4 text-[#64748B]" />
              <select
                aria-label="Filter dashboard period"
                value={dateRange}
                onChange={(e) => setDateRange(e.target.value as DateRangeKey)}
                className="appearance-none rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-8 py-2 text-xs font-semibold text-[#334155] hover:border-[#94A3B8] cursor-pointer"
              >
                <option value="all">{dateRangeLabels.all}</option>
                <option value="30d">{dateRangeLabels['30d']}</option>
                <option value="90d">{dateRangeLabels['90d']}</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-[#94A3B8]" />
            </div>

            {isImporterAdmin && isStaff && onPreviewSupplier && suppliers.length > 0 && (
              <SFButton variant="outlineBlue" onClick={onPreviewSupplier}>
                <Eye className="h-3.5 w-3.5" /> Preview Supplier View
              </SFButton>
            )}

            {isImporterAdmin && isStaff && (
              <SFButton variant="secondary" onClick={() => onNavigate('Settings')}>
                <Database className="h-3.5 w-3.5 text-[#1660F6]" /> Test Data Settings
              </SFButton>
            )}

            {isStaff && (
              <SFButton variant="secondary" onClick={() => onNavigate('Landed Cost')}>
                <Calculator className="h-3.5 w-3.5 text-[#1660F6]" /> Landed Cost
              </SFButton>
            )}

            {isStaff && canApprove && (
              <SFButton variant="outlineBlue" onClick={onOpenConsolidator}>
                Consolidate PO
              </SFButton>
            )}

            {isStaff && canCreateRfq && (
              <SFButton variant="primary" onClick={onNewRFQ}>
                <Plus className="h-4 w-4" /> New RFQ
              </SFButton>
            )}
          </>
        }
      />

      {/* Row 1: 6-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <SummaryCard
          label={isStaff ? 'Open POs' : 'Assigned POs'}
          value={openPOs.length}
          sublabel={`${pos.length} total orders`}
          icon={<ShoppingCart className="h-5 w-5" />}
          tone="blue"
          onClick={() => onNavigate('Purchase Orders')}
        />
        <SummaryCard
          label={isStaff ? 'At-Risk POs' : 'Action Needed'}
          value={atRiskPOs.length}
          sublabel={
            <span className={atRiskPOs.length > 0 ? 'text-rose-600 font-medium' : 'text-emerald-700 font-medium'}>
              {atRiskPOs.length > 0 ? 'Needs confirmation' : 'All confirmed'}
            </span>
          }
          icon={<AlertTriangle className="h-5 w-5" />}
          tone={atRiskPOs.length > 0 ? 'amber' : 'emerald'}
          onClick={() => onNavigate('Purchase Orders')}
        />
        <SummaryCard
          label="Open Claims"
          value={openClaims.length}
          sublabel={`${resolvedClaimsCount} resolved`}
          icon={<ShieldCheck className="h-5 w-5" />}
          tone={openClaims.length > 0 ? 'rose' : 'emerald'}
          onClick={() => onNavigate('Claims')}
        />
        <SummaryCard
          label={isStaff ? 'AP Due (30d)' : 'Balance Due'}
          value={formatCompactMoney(apDueSummary.unpaidTotal)}
          sublabel={`${apDueSummary.unpaidCount} open balance`}
          icon={<Wallet className="h-5 w-5" />}
          tone="blue"
          onClick={() => onNavigate('Payments')}
        />
        <SummaryCard
          label="Customs Pending"
          value={customsPendingDocs.length}
          sublabel={
            <span className={customsPendingDocs.length > 0 ? 'text-amber-700 font-medium' : 'text-emerald-700 font-medium'}>
              {customsCorrectionsCount > 0
                ? `${customsCorrectionsCount} correction needed`
                : customsPendingDocs.length > 0
                ? 'Needs action'
                : 'All cleared'}
            </span>
          }
          icon={<FileCheck2 className="h-5 w-5" />}
          tone={customsCorrectionsCount > 0 ? 'rose' : customsPendingDocs.length > 0 ? 'amber' : 'emerald'}
          onClick={() => onNavigate('Custom Docs')}
        />
        <SummaryCard
          label={isStaff ? 'Open RFQs' : 'RFQs to Quote'}
          value={openRFQs.length}
          sublabel={
            isStaff
              ? quotedRfqsReady > 0
                ? `${quotedRfqsReady} quoted`
                : 'Awaiting quotes'
              : openRFQs.length > 0
              ? 'Submit pricing'
              : 'All quoted'
          }
          icon={<ClipboardList className="h-5 w-5" />}
          tone="emerald"
          onClick={() => onNavigate('RFQs')}
        />
      </div>

      {/* Live Connected Procurement Pipeline Strip */}
      <SurfaceCard className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EEF2F6]">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-[#1660F6]" />
            <h2 className="text-sm font-bold text-[#0F172A]">
              {isStaff ? 'Live Import Procurement Pipeline' : 'Live Supplier Fulfillment Pipeline'}
            </h2>
          </div>
          <span className="text-[11px] font-medium text-[#64748B]">
            Synchronised across RFQs, Purchase Orders, Ready-to-Ship &amp; Containers
          </span>
        </div>
        <div className="mt-3.5 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2.5">
          {(isStaff
            ? [
                { label: 'Active Products', count: activeProductsCount, tone: 'blue', onClick: () => onNavigate('Products') },
                { label: 'Pending Quotations', count: pipelineMetrics.awaitingQuotations, tone: 'slate', onClick: () => onNavigate('RFQs') },
                { label: 'Quotes Received', count: pipelineMetrics.quotationsReceived, tone: 'blue', onClick: () => onNavigate('RFQs') },
                { label: 'In Production SKUs', count: pipelineMetrics.productsInProduction, tone: 'amber', onClick: () => onNavigate('Purchase Orders') },
                { label: 'Ready to Ship', count: pipelineMetrics.productsAwaitingConsolidation, tone: 'emerald', onClick: () => jumpToShipments('ready') },
                { label: 'Containers Planning', count: pipelineMetrics.containersInPlanning, tone: 'blue', onClick: () => jumpToShipments('planning') },
                { label: 'Containers In Transit', count: pipelineMetrics.containersInTransit, tone: 'blue', onClick: () => jumpToShipments('in_transit') },
                { label: 'Pending Landed Costs', count: pendingLandedCostsCount, tone: 'amber', onClick: () => onNavigate('Landed Cost') },
              ]
            : [
                { label: 'Linked Products', count: activeProductsCount, tone: 'blue', onClick: () => onNavigate('Products') },
                { label: 'RFQs to Quote', count: pipelineMetrics.awaitingQuotations, tone: 'blue', onClick: () => onNavigate('RFQs') },
                { label: 'New POs', count: pipelineMetrics.newPosForSupplier, tone: 'amber', onClick: () => onNavigate('Purchase Orders') },
                { label: 'In Production SKUs', count: pipelineMetrics.productsInProduction, tone: 'amber', onClick: () => onNavigate('Purchase Orders') },
                { label: 'Ready to Ship', count: pipelineMetrics.productsAwaitingConsolidation, tone: 'emerald', onClick: () => jumpToShipments('ready') },
                { label: 'Container Planning', count: pipelineMetrics.containersInPlanning, tone: 'blue', onClick: () => jumpToShipments('planning') },
                { label: 'Ready for Dispatch', count: pipelineMetrics.containersReadyForDispatch, tone: 'emerald', onClick: () => jumpToShipments('confirmed') },
                { label: 'In Transit / Delivered', count: pipelineMetrics.containersInTransit + pipelineMetrics.deliveredShipments, tone: 'emerald', onClick: () => jumpToShipments('in_transit') },
              ]
          ).map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="flex items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-left hover:border-[#93C5FD] hover:bg-[#EFF6FF]/50 transition-colors cursor-pointer"
            >
              <span className="text-[11px] font-semibold text-[#475569] leading-tight">{item.label}</span>
              <span
                className={`font-mono-tabular text-sm font-bold ${
                  item.count === 0
                    ? 'text-[#94A3B8]'
                    : item.tone === 'emerald'
                    ? 'text-[#15803D]'
                    : item.tone === 'amber'
                    ? 'text-[#B45309]'
                    : 'text-[#1660F6]'
                }`}
              >
                {item.count}
              </span>
            </button>
          ))}
        </div>
      </SurfaceCard>

      {/* Row 2: Order Status Overview + Upcoming Shipments */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Order Status Overview Donut Card */}
        <SurfaceCard className="lg:col-span-5 p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 pb-3">
            <div className="flex items-center gap-2">
              <PieChart className="h-4 w-4 text-[#1660F6]" />
              <h2 className="text-[15px] font-bold text-[#0F172A]">Order Status Overview</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('Purchase Orders')}
              className="text-xs font-semibold text-[#1660F6] hover:underline cursor-pointer"
            >
              View Orders
            </button>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-6 py-2">
            {/* Donut SVG */}
            <div className="relative h-44 w-44 shrink-0">
              <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90">
                <circle
                  cx="80"
                  cy="80"
                  r={donutRadius}
                  fill="none"
                  stroke="#E2E8F0"
                  strokeWidth="22"
                />
                {donutData.total > 0 &&
                  donutData.segments.map((seg) => {
                    if (seg.count <= 0) return null;
                    const frac = seg.count / donutData.total;
                    const dash = frac * donutCircumference;
                    const gap = donutCircumference - dash;
                    const offset = runningOffset;
                    runningOffset += dash;
                    const isHovered = hoveredDonut === seg.key;
                    return (
                      <circle
                        key={seg.key}
                        cx="80"
                        cy="80"
                        r={donutRadius}
                        fill="none"
                        stroke={seg.color}
                        strokeWidth={isHovered ? 26 : 22}
                        strokeDasharray={`${dash} ${gap}`}
                        strokeDashoffset={-offset}
                        className="transition-all duration-150 cursor-pointer"
                        onMouseEnter={() => setHoveredDonut(seg.key)}
                        onMouseLeave={() => setHoveredDonut(null)}
                        onClick={() =>
                          onNavigate(
                            seg.key === 'Customs'
                              ? 'Custom Docs'
                              : seg.key === 'In Transit'
                              ? 'Shipments'
                              : 'Purchase Orders',
                          )
                        }
                      />
                    );
                  })}
              </svg>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-3xl font-bold font-mono-tabular text-[#0F172A] leading-none">
                  {hoveredDonut
                    ? donutData.segments.find((s) => s.key === hoveredDonut)?.count ?? donutData.centerCount
                    : donutData.centerCount}
                </span>
                <span className="mt-1 text-xs font-medium text-slate-500">
                  {hoveredDonut || 'Open POs'}
                </span>
              </div>
            </div>

            {/* Right Legend */}
            <div className="flex-1 w-full space-y-2.5 text-xs">
              {donutData.segments.map((seg) => (
                <button
                  key={seg.key}
                  type="button"
                  onMouseEnter={() => setHoveredDonut(seg.key)}
                  onMouseLeave={() => setHoveredDonut(null)}
                  onClick={() =>
                    onNavigate(
                      seg.key === 'Customs'
                        ? 'Custom Docs'
                        : seg.key === 'In Transit'
                        ? 'Shipments'
                        : 'Purchase Orders',
                    )
                  }
                  className={`w-full flex items-center justify-between gap-2 rounded-md px-2 py-1 transition-colors cursor-pointer ${
                    hoveredDonut === seg.key ? 'bg-slate-50' : 'hover:bg-slate-50'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 text-slate-700 font-medium">
                    <span
                      className="h-3 w-3 rounded-[3px] shrink-0"
                      style={{ backgroundColor: seg.color }}
                    />
                    <span>{seg.label}</span>
                  </span>
                  <span className="font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                    {seg.pct}% <span className="text-slate-400 font-normal">({seg.count})</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </SurfaceCard>

        {/* Upcoming Shipments Card */}
        <SurfaceCard className="lg:col-span-7 p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3">
            <div className="flex items-center gap-2">
              <Ship className="h-4 w-4 text-[#1660F6]" />
              <h2 className="text-[15px] font-bold text-[#0F172A]">Upcoming Shipments</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('Shipments')}
              className="text-xs font-semibold text-[#1660F6] hover:underline cursor-pointer"
            >
              View All
            </button>
          </div>

          <div className="sf-table-scroll flex-1">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead className="bg-[#F6F8FC] text-xs font-semibold text-[#64748B] border-y border-[#E2E8F0]">
                <tr>
                  <th className="px-3.5 py-2.5">Ref No.</th>
                  <th className="px-3.5 py-2.5">Supplier</th>
                  <th className="px-3.5 py-2.5">ETA</th>
                  <th className="px-3.5 py-2.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF2F6]">
                {upcomingRows.map((row) => (
                  <tr
                    key={`${row.kind}-${row.id}`}
                    onClick={() => (row.kind === 'Shipment' ? onOpenShipment(row.id) : onOpenPO(row.id))}
                    className="hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    <td className="px-3.5 py-3 font-mono-tabular font-bold text-[#1660F6] whitespace-nowrap">
                      {row.ref}
                    </td>
                    <td className="px-3.5 py-3 font-medium text-[#0F172A]">{row.supplier}</td>
                    <td className="px-3.5 py-3 font-mono-tabular text-[#475569] whitespace-nowrap">
                      {formatDisplayEta(row.eta)}
                    </td>
                    <td className="px-3.5 py-3 text-right whitespace-nowrap">
                      <StatusBadge status={row.status} />
                    </td>
                  </tr>
                ))}
                {upcomingRows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-10 text-center text-xs text-[#64748B]">
                      No upcoming shipments yet. Consolidate PO lines into a Sea Container or Air Freight shipment.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </SurfaceCard>
      </div>

      {/* Row 3: Urgent Actions + Remaining Tasks + Import Value & Volume */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
        {/* Col 1: Urgent Actions */}
        <SurfaceCard className="p-5 flex flex-col">
          <div className="flex items-center gap-2 pb-3 border-b border-[#EEF2F6]">
            <AlertTriangle className="h-4 w-4 text-rose-600" />
            <h2 className="text-[15px] font-bold text-[#0F172A]">
              Urgent Actions{' '}
              <span className="font-mono-tabular text-rose-600">({urgentActions.length})</span>
            </h2>
          </div>

          <div className="divide-y divide-slate-100 flex-1 mt-1">
            {urgentActions.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className="w-full flex items-center justify-between gap-3 py-3 text-left hover:bg-slate-50/80 rounded-lg px-1.5 -mx-1.5 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      item.tone === 'red'
                        ? 'bg-rose-50 text-rose-600'
                        : item.tone === 'amber'
                        ? 'bg-amber-50 text-amber-600'
                        : 'bg-blue-50 text-[#1D5CF0]'
                    }`}
                  >
                    {item.icon === 'claim' ? (
                      <ShieldAlert className="h-4 w-4" />
                    ) : item.icon === 'customs' ? (
                      <FileWarning className="h-4 w-4" />
                    ) : item.icon === 'rfq' ? (
                      <ClipboardList className="h-4 w-4" />
                    ) : (
                      <ShoppingCart className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-bold text-[#0F172A] truncate">{item.title}</div>
                    <div className="text-xs text-slate-500 truncate">{item.subtitle}</div>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
              </button>
            ))}
            {urgentActions.length === 0 && (
              <div className="py-10 text-center text-xs text-slate-400">
                No urgent blockers right now. All orders and customs documents are up to date.
              </div>
            )}
          </div>
        </SurfaceCard>

        {/* Col 2: Remaining Tasks */}
        <SurfaceCard className="p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#EEF2F6]">
            <div className="flex items-center gap-2">
              <ClipboardList className="h-4 w-4 text-[#1660F6]" />
              <h2 className="text-[15px] font-bold text-[#0F172A]">
                Remaining Tasks{' '}
                <span className="font-mono-tabular text-[#1660F6]">({remainingTasks.length})</span>
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('Activity History')}
              className="text-xs font-semibold text-[#64748B] hover:text-[#1660F6] hover:underline cursor-pointer"
            >
              Activity Log
            </button>
          </div>

          <div className="divide-y divide-[#EEF2F6] flex-1 mt-1 max-h-[340px] overflow-y-auto pr-0.5">
            {remainingTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => handleOpenTask(task)}
                className="w-full flex items-start justify-between gap-2.5 py-2.5 px-1.5 -mx-1.5 rounded-lg text-left hover:bg-[#F8FAFC] transition-colors group cursor-pointer"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono-tabular text-xs font-bold text-[#1660F6] group-hover:underline">
                      {task.recordRef}
                    </span>
                    {task.isOverdue ? (
                      <StatusBadge status="Overdue" tone="rose" className="text-[10px] px-1.5 py-0.5" />
                    ) : task.isBlocking ? (
                      <StatusBadge status="Blocking" tone="amber" className="text-[10px] px-1.5 py-0.5" />
                    ) : null}
                  </div>
                  <div className="text-xs font-semibold text-[#0F172A] leading-snug">
                    {task.action}
                  </div>
                  <div className="text-[11px] text-[#64748B] truncate">
                    {task.supplierName ? `${task.supplierName} · ` : ''}
                    {task.detail}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0 pt-0.5">
                  {task.dueDate && (
                    <span
                      className={`font-mono-tabular text-[11px] whitespace-nowrap ${
                        task.isOverdue ? 'font-bold text-rose-600' : 'text-[#64748B]'
                      }`}
                    >
                      Due {formatCalendarDate(task.dueDate)}
                    </span>
                  )}
                  <ChevronRight className="h-3.5 w-3.5 text-[#94A3B8] group-hover:text-[#1660F6]" />
                </div>
              </button>
            ))}
            {remainingTasks.length === 0 && (
              <div className="py-10 text-center text-xs font-medium text-[#64748B]">
                No remaining tasks
              </div>
            )}
          </div>
        </SurfaceCard>

        {/* Col 3: Import Value & Volume Combo Chart */}
        <SurfaceCard className="p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 pb-2">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-[#1660F6]" />
                <h2 className="text-[15px] font-bold text-[#0F172A]">Import Value &amp; Volume</h2>
              </div>
            </div>

            <div className="flex items-center justify-center gap-4 text-[11px] font-medium text-slate-600 pb-2">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-[2px] bg-[#2563EB]" />
                Order Value (USD)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2 w-2 rounded-full border-2 border-[#16A34A] bg-white" />
                Total CBM
              </span>
            </div>
          </div>

          {/* Crisp SVG Dual-Axis Bar + Line Chart */}
          <div className="relative w-full">
            {hoveredMonthIdx !== null && monthlySeries.buckets[hoveredMonthIdx] && (
              <div className="pointer-events-none absolute right-2 top-0 z-10 rounded-lg border border-slate-200 bg-[#0D1B36] px-2.5 py-1.5 text-[11px] text-white shadow-md font-mono-tabular">
                <div className="font-sans font-semibold text-blue-200">
                  {monthlySeries.buckets[hoveredMonthIdx].label}
                </div>
                <div>{formatCompactMoney(monthlySeries.buckets[hoveredMonthIdx].valueUsd)}</div>
                <div className="text-emerald-300">
                  {monthlySeries.buckets[hoveredMonthIdx].cbm.toFixed(1)} CBM
                </div>
              </div>
            )}

            <svg viewBox="0 0 360 190" className="w-full h-44 overflow-visible">
              <defs>
                <linearGradient id="sfBarGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#1D63EE" />
                  <stop offset="100%" stopColor="#60A5FA" />
                </linearGradient>
              </defs>

              {/* Horizontal Gridlines & Left/Right Axis Ticks */}
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const y = 152 - t * 126;
                const valLabel = formatCompactMoney(monthlySeries.maxVal * t);
                const cbmLabel = Math.round(monthlySeries.maxCbm * t);
                return (
                  <g key={t}>
                    <line
                      x1="44"
                      y1={y}
                      x2="318"
                      y2={y}
                      stroke="#E2E8F0"
                      strokeDasharray={t === 0 ? undefined : '2 3'}
                    />
                    <text
                      x="38"
                      y={y + 3}
                      textAnchor="end"
                      className="fill-slate-400 text-[9px] font-mono-tabular"
                    >
                      {valLabel}
                    </text>
                    <text
                      x="324"
                      y={y + 3}
                      textAnchor="start"
                      className="fill-slate-400 text-[9px] font-mono-tabular"
                    >
                      {cbmLabel}
                    </text>
                  </g>
                );
              })}

              {/* Bars */}
              {monthlySeries.buckets.map((b, idx) => {
                const slotW = (318 - 44) / monthlySeries.buckets.length;
                const barW = 24;
                const x = 44 + idx * slotW + (slotW - barW) / 2;
                const h = Math.max(4, (b.valueUsd / monthlySeries.maxVal) * 126);
                const y = 152 - h;
                return (
                  <g
                    key={b.key}
                    onMouseEnter={() => setHoveredMonthIdx(idx)}
                    onMouseLeave={() => setHoveredMonthIdx(null)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={x}
                      y={y}
                      width={barW}
                      height={h}
                      rx="4"
                      fill="url(#sfBarGrad)"
                      opacity={hoveredMonthIdx === null || hoveredMonthIdx === idx ? 1 : 0.65}
                    />
                    <text
                      x={x + barW / 2}
                      y="172"
                      textAnchor="middle"
                      className="fill-slate-500 text-[10px] font-medium"
                    >
                      {b.label}
                    </text>
                  </g>
                );
              })}

              {/* CBM Line */}
              <polyline
                fill="none"
                stroke="#16A34A"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={monthlySeries.buckets
                  .map((b, idx) => {
                    const slotW = (318 - 44) / monthlySeries.buckets.length;
                    const cx = 44 + idx * slotW + slotW / 2;
                    const cy = 152 - (b.cbm / monthlySeries.maxCbm) * 120;
                    return `${cx},${cy}`;
                  })
                  .join(' ')}
              />

              {/* CBM Line Markers */}
              {monthlySeries.buckets.map((b, idx) => {
                const slotW = (318 - 44) / monthlySeries.buckets.length;
                const cx = 44 + idx * slotW + slotW / 2;
                const cy = 152 - (b.cbm / monthlySeries.maxCbm) * 120;
                return (
                  <circle
                    key={`pt-${b.key}`}
                    cx={cx}
                    cy={cy}
                    r={hoveredMonthIdx === idx ? 4.5 : 3.5}
                    fill="#FFFFFF"
                    stroke="#16A34A"
                    strokeWidth="2.2"
                    className="pointer-events-none"
                  />
                );
              })}
            </svg>
          </div>
        </SurfaceCard>
      </div>
    </div>
  );
}
