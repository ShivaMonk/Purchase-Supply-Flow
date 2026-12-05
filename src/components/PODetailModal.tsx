import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  Factory,
  FileText,
  FolderOpen,
  PackageCheck,
  Plane,
  Plus,
  Search,
  Ship,
  Truck,
  Wrench,
  X,
} from 'lucide-react';
import {
  calculateFreightConsolidationSummary,
  calculateLineMetrics,
  formatPlainScaled,
  moneyText,
  summarizePOLines,
} from '../lib/calculations';
import { analyzePoPlaceholderLineSku, isNewSkuPlaceholder } from '../lib/catalogueEngine';
import { exportCommercialInvoicePDF, exportPackingListPDF, exportPOLinesCSV } from '../lib/exports';
import {
  PO_LINE_STATUSES,
  derivePOLineStatus,
  getPOLineQuantityBreakdown,
  parseNonNegativeQty,
  parsePositiveQty,
} from '../lib/procurementWorkflow';
import { detectBrowserTimeZone, formatDateTimeInTimezone } from '../lib/timezone';
import type {
  ActivityEntry,
  CatalogueProduct,
  CustomDocument,
  InvoiceMeta,
  MessageItem,
  POLine,
  POLineStatus,
  SFRecord,
  ShipmentAllocation,
  Supplier,
} from '../lib/types';
import { AuthorizedImage } from './AuthorizedMedia';

interface PODetailModalProps {
  po: SFRecord;
  supplier: Supplier | undefined;
  catalogue: CatalogueProduct[];
  messages: MessageItem[];
  activity: ActivityEntry[];
  allocations?: ShipmentAllocation[];
  linkedCustomDocs?: CustomDocument[];
  recordById?: Map<string, SFRecord>;
  isStaff: boolean;
  canWriteOrders: boolean;
  canConfirm: boolean;
  canChat: boolean;
  canConsolidateFreight?: boolean;
  viewerTimezone?: string;
  currentUserName: string;
  onClose: () => void;
  onUpdateLines: (poId: string, lines: POLine[], summaryText: string) => void;
  onConfirmLines: (poId: string, lineIds: string[], party: 'supplier' | 'importer', confirmed: boolean) => void;
  onUpdateProduction?: (
    poId: string,
    lines: POLine[],
    summaryText: string,
    notifyCounterparty: boolean,
    quantityChange?: string,
  ) => void;
  onMoveReadyToShipments?: (po: SFRecord, readyLineIds: string[]) => void;
  onOpenConsolidateFreight?: (po: SFRecord, preselectedLineIds: string[]) => void;
  onOpenCustomDoc?: (docId: string, recordId: string) => void;
  onViewAllCustomDocs?: (recordId: string) => void;
  onSendMessage: (recordId: string, body: string) => void;
  onLogDocument: (docType: 'Commercial Invoice' | 'Packing List', docNumber: string, po: SFRecord) => void;
  onRepairPlaceholderSku?: (params: {
    poId: string;
    lineId: string;
    targetInternalSku: string;
    linkExistingProductId?: string | null;
  }) => Promise<void>;
}

export const PODetailModal: React.FC<PODetailModalProps> = ({
  po,
  supplier,
  catalogue,
  messages,
  activity,
  allocations = [],
  linkedCustomDocs = [],
  recordById,
  isStaff,
  canWriteOrders,
  canConfirm,
  canChat,
  canConsolidateFreight = false,
  viewerTimezone = detectBrowserTimeZone(),
  onClose,
  onUpdateLines,
  onConfirmLines,
  onUpdateProduction,
  onMoveReadyToShipments,
  onOpenConsolidateFreight,
  onOpenCustomDoc,
  onViewAllCustomDocs,
  onSendMessage,
  onLogDocument,
  onRepairPlaceholderSku,
}) => {
  const PAGE_SIZE = 50;
  const lines = po.po_lines || [];
  const [filter, setFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | POLineStatus>('ALL');
  const [page, setPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [msgText, setMsgText] = useState('');
  const [skuAdd, setSkuAdd] = useState('');
  const [bulkEstDate, setBulkEstDate] = useState('');
  const [bulkProgress, setBulkProgress] = useState('50');
  const [prodNotice, setProdNotice] = useState('');
  const [repairSkuInputs, setRepairSkuInputs] = useState<Record<string, string>>({});
  const [repairingLineId, setRepairingLineId] = useState<string | null>(null);
  const [repairError, setRepairError] = useState('');
  const [invoiceMeta, setInvoiceMeta] = useState<InvoiceMeta>({
    invoice_no: `CI-${po.reference}`,
    invoice_date: new Date().toISOString().slice(0, 10),
    incoterms: po.incoterms || 'FOB Shenzhen',
    payment_terms: '30% TT Deposit / 70% Balance against B/L',
    pol: po.pol || 'Yantian, CN',
    pod: po.pod || 'Auckland, NZ',
    consignee: 'Global Waves Limited, Auckland, New Zealand',
  });

  const placeholderLineAnalyses = useMemo(
    () =>
      lines
        .filter((l) => isNewSkuPlaceholder(l.internal_sku))
        .map((line) =>
          analyzePoPlaceholderLineSku({
            po,
            line,
            catalogue,
            overrideSku: repairSkuInputs[line.id],
          }),
        ),
    [lines, po, catalogue, repairSkuInputs],
  );

  const handleRunSkuRepair = async (
    lineId: string,
    targetInternalSku: string,
    linkExistingProductId?: string | null,
  ) => {
    if (!onRepairPlaceholderSku) return;
    setRepairError('');
    setRepairingLineId(lineId);
    try {
      await onRepairPlaceholderSku({
        poId: po.id,
        lineId,
        targetInternalSku,
        linkExistingProductId: linkExistingProductId || null,
      });
      setRepairSkuInputs((prev) => {
        const next = { ...prev };
        delete next[lineId];
        return next;
      });
    } catch (err) {
      setRepairError(err instanceof Error ? err.message : 'Could not repair Internal SKU.');
    } finally {
      setRepairingLineId(null);
    }
  };

  const lineBreakdownById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getPOLineQuantityBreakdown>>();
    for (const l of lines) {
      map.set(l.id, getPOLineQuantityBreakdown(l, allocations));
    }
    return map;
  }, [lines, allocations]);

  const filtered = useMemo(() => {
    const q = filter.toLowerCase().trim();
    return lines.filter((l) => {
      if (statusFilter !== 'ALL') {
        const effStatus = derivePOLineStatus(l, allocations);
        if (effStatus !== statusFilter) return false;
      }
      if (!q) return true;
      return [l.internal_sku, l.supplier_sku, l.name, l.source_rfq_ref, l.remarks, l.supplier_notes].some((v) =>
        String(v || '')
          .toLowerCase()
          .includes(q),
      );
    });
  }, [lines, filter, statusFilter, allocations]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageLines = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const summary = useMemo(() => summarizePOLines(lines), [lines]);
  const selectedLines = useMemo(() => lines.filter((l) => selectedIds.has(l.id)), [lines, selectedIds]);
  const exportScope = selectedLines.length > 0 ? selectedLines : lines;
  const scopeLabel = selectedLines.length > 0 ? `selected-${selectedLines.length}` : 'all';

  const allocatedByLine = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of allocations) {
      map.set(a.po_line_id, (map.get(a.po_line_id) || 0) + Number(a.allocated_qty || 0));
    }
    return map;
  }, [allocations]);

  const pipelineTotals = useMemo(() => {
    let totalReady = 0;
    let totalAllocated = 0;
    let totalRemainingReady = 0;
    let totalInProduction = 0;
    let totalReceived = 0;
    let readyLineCount = 0;
    for (const l of lines) {
      const b = lineBreakdownById.get(l.id);
      if (!b) continue;
      totalReady += b.readyQty;
      totalAllocated += b.allocatedQty;
      totalRemainingReady += b.remainingReadyQty;
      totalInProduction += b.remainingInProductionQty;
      totalReceived += b.receivedQty;
      if (b.remainingReadyQty > 0) readyLineCount += 1;
    }
    return { totalReady, totalAllocated, totalRemainingReady, totalInProduction, totalReceived, readyLineCount };
  }, [lines, lineBreakdownById]);

  const selectedFreightSummary = useMemo(
    () =>
      selectedLines.length > 0
        ? calculateFreightConsolidationSummary(
            selectedLines.map((l) => ({
              quantity: Math.max(0, Number(l.quantity) - (allocatedByLine.get(l.id) || 0)) || Number(l.quantity),
              units_per_carton: l.units_per_carton || 1,
              carton_cbm: l.carton_cbm || '0',
              carton_gross_kg: l.carton_gross_kg || '0',
              carton_net_kg: l.carton_net_kg || '0',
            })),
          )
        : null,
    [selectedLines, allocatedByLine],
  );

  const poActivity = useMemo(
    () => activity.filter((a) => a.entity_id === po.id || a.entity_ref === po.reference),
    [activity, po.id, po.reference],
  );

  const toggleLine = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const applyProductionUpdate = (
    updatedLines: POLine[],
    summaryDesc: string,
    notifyCounterparty: boolean,
    quantityChange?: string,
  ) => {
    if (onUpdateProduction) {
      onUpdateProduction(po.id, updatedLines, summaryDesc, notifyCounterparty, quantityChange);
    } else {
      onUpdateLines(po.id, updatedLines, summaryDesc);
    }
  };

  const handleFieldChange = (lineId: string, patch: Partial<POLine>, summaryDesc: string) => {
    const updated = lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l));
    onUpdateLines(po.id, updated, summaryDesc);
  };

  const handleReadyQtyChange = (line: POLine, rawValue: string) => {
    const ordered = parsePositiveQty(line.quantity);
    const allocated = allocatedByLine.get(line.id) || 0;
    const parsed = parseNonNegativeQty(rawValue);
    const clamped = Math.max(allocated, Math.min(ordered, parsed));
    const nextStatus: POLineStatus =
      clamped >= ordered
        ? allocated >= ordered
          ? 'Fully Allocated'
          : allocated > 0
          ? 'Partially Allocated'
          : 'Ready to Ship'
        : clamped > 0
        ? allocated > 0
          ? 'Partially Allocated'
          : 'Ready to Ship'
        : line.production_status || 'In Production';
    const updated = lines.map((l) =>
      l.id === line.id
        ? {
            ...l,
            ready_qty: String(clamped),
            production_status: nextStatus,
            ready_date: clamped > 0 ? l.ready_date || new Date().toISOString().slice(0, 10) : l.ready_date,
          }
        : l,
    );
    applyProductionUpdate(
      updated,
      `Updated ready qty on ${line.internal_sku} to ${clamped}/${ordered} ${line.unit}`,
      clamped > 0,
      `${line.internal_sku}: ready ${clamped}/${ordered}`,
    );
  };

  const handleBulkProductionAction = (
    action: 'po_confirmed' | 'in_production' | 'production_completed' | 'ready_to_ship' | 'move_to_shipments',
  ) => {
    setProdNotice('');
    const targetIds = selectedIds.size > 0 ? selectedIds : new Set(lines.map((l) => l.id));
    if (targetIds.size === 0) return;

    const today = new Date().toISOString().slice(0, 10);

    if (action === 'move_to_shipments') {
      const eligibleIds: string[] = [];
      const blockedSkus: string[] = [];
      const updated = lines.map((l) => {
        if (!targetIds.has(l.id)) return l;
        const b = lineBreakdownById.get(l.id);
        if (!b || b.remainingReadyQty <= 0) {
          blockedSkus.push(l.internal_sku);
          return l;
        }
        eligibleIds.push(l.id);
        return {
          ...l,
          moved_to_shipments: true,
          production_status: (b.allocatedQty > 0 ? 'Partially Allocated' : 'Ready to Ship') as POLineStatus,
          ready_date: l.ready_date || today,
        };
      });
      if (eligibleIds.length === 0) {
        setProdNotice(
          'None of the selected lines have Ready to Ship quantity available. Enter Ready Qty or mark lines Ready to Ship first (in-production lines remain on the PO).',
        );
        return;
      }
      applyProductionUpdate(
        updated,
        `Moved ${eligibleIds.length} ready SKU line(s) from ${po.reference} to Shipments (Awaiting Consolidation)`,
        true,
        `${eligibleIds.length} line(s) moved to Ready to Ship`,
      );
      if (blockedSkus.length > 0) {
        setProdNotice(
          `Moved ${eligibleIds.length} ready line(s) to Shipments. ${blockedSkus.length} line(s) still in production remained on ${po.reference}.`,
        );
      }
      if (onMoveReadyToShipments) {
        onMoveReadyToShipments({ ...po, po_lines: updated }, eligibleIds);
      }
      return;
    }

    const updated = lines.map((l) => {
      if (!targetIds.has(l.id)) return l;
      const ordered = parsePositiveQty(l.quantity);
      const existingReady = parseNonNegativeQty(l.ready_qty);
      if (action === 'po_confirmed') {
        return {
          ...l,
          supplier_confirmed: !isStaff ? true : l.supplier_confirmed,
          production_status: 'PO Confirmed' as POLineStatus,
        };
      }
      if (action === 'in_production') {
        return {
          ...l,
          supplier_confirmed: !isStaff ? true : l.supplier_confirmed,
          production_status: 'In Production' as POLineStatus,
          production_progress: Math.max(10, Math.min(95, Number(bulkProgress) || 50)),
          est_completion_date: bulkEstDate || l.est_completion_date,
        };
      }
      if (action === 'production_completed') {
        return {
          ...l,
          production_status: 'Production Completed' as POLineStatus,
          production_progress: 100,
          est_completion_date: bulkEstDate || l.est_completion_date || today,
        };
      }
      // ready_to_ship
      const nextReady = existingReady > 0 ? Math.min(ordered, existingReady) : ordered;
      return {
        ...l,
        supplier_confirmed: !isStaff ? true : l.supplier_confirmed,
        production_status: 'Ready to Ship' as POLineStatus,
        production_progress: 100,
        ready_qty: String(nextReady),
        ready_date: today,
        moved_to_shipments: true,
      };
    });

    const labelMap = {
      po_confirmed: 'PO Confirmed',
      in_production: 'In Production',
      production_completed: 'Production Completed',
      ready_to_ship: 'Ready to Ship',
    };
    applyProductionUpdate(
      updated,
      `Marked ${targetIds.size} SKU line(s) on ${po.reference} as ${labelMap[action]}`,
      true,
      `${targetIds.size} line(s) -> ${labelMap[action]}`,
    );
    setProdNotice(`Updated ${targetIds.size} SKU line(s) to "${labelMap[action]}".`);
  };

  const handleAddCatalogueLine = () => {
    const q = skuAdd.trim().toLowerCase();
    const match = catalogue.find(
      (p) => p.internal_sku.toLowerCase() === q || p.supplier_sku.toLowerCase() === q || p.name.toLowerCase().includes(q),
    );
    if (!match) return;
    const newLine: POLine = {
      id: `pol-${Date.now()}`,
      po_id: po.id,
      line_no: lines.length + 1,
      product_id: match.id,
      internal_sku: match.internal_sku,
      supplier_sku: match.supplier_sku,
      name: match.name,
      quantity: '50',
      unit: match.unit,
      unit_price: match.last_unit_price,
      units_per_carton: match.units_per_carton,
      carton_cbm: match.carton_cbm,
      carton_gross_kg: match.carton_gross_kg,
      carton_net_kg: match.carton_net_kg,
      supplier_confirmed: false,
      importer_confirmed: false,
      production_status: 'Awaiting Production',
      ready_qty: '0',
      remarks: '',
    };
    onUpdateLines(po.id, [...lines, newLine], `Added SKU ${match.internal_sku} to ${po.reference}`);
    setSkuAdd('');
  };

  const supplierLocked = !isStaff; // Supplier CANNOT edit PO unit prices or ordered quantities
  const canEditProduction = !isStaff || canWriteOrders;

  const prodBadgeClass = (st: POLineStatus) => {
    switch (st) {
      case 'Ready to Ship':
        return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      case 'Fully Allocated':
      case 'Fully Shipped':
      case 'Delivered':
      case 'Completed':
        return 'bg-blue-50 text-[#1D5CF0] border-[#BFDBFE]';
      case 'Partially Allocated':
      case 'Partially Shipped':
      case 'Production Completed':
        return 'bg-indigo-50 text-indigo-800 border-indigo-200';
      case 'In Production':
        return 'bg-amber-50 text-amber-800 border-amber-200';
      case 'Cancelled':
        return 'bg-red-50 text-red-700 border-red-200';
      default:
        return 'bg-slate-100 text-[#334155] border-[#CBD5E1]';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
      <div className="max-h-[94vh] w-full max-w-[1380px] overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
              <span className="font-mono-tabular font-semibold text-[#0F172A]">{po.reference}</span>
              <span aria-hidden="true">·</span>
              <span>{supplier?.name || 'Supplier'}</span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  ['Confirmed', 'Completed', 'Received'].includes(po.status)
                    ? 'font-semibold text-emerald-700'
                    : po.status === 'In Production'
                    ? 'font-semibold text-amber-700'
                    : po.status === 'In Transit'
                    ? 'font-semibold text-[#1D5CF0]'
                    : 'font-semibold text-[#334155]'
                }
              >
                Status: {po.status}
              </span>
              <span aria-hidden="true">·</span>
              <span>{lines.length} product lines</span>
            </div>
            <h2 className="mt-1 text-xl font-bold text-[#0F172A]">{po.title}</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportPOLinesCSV(po, exportScope, scopeLabel)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" /> CSV ({selectedLines.length ? `Selected ${selectedLines.length}` : 'All'})
            </button>
            <button
              type="button"
              onClick={() => {
                exportCommercialInvoicePDF(po, exportScope, supplier, invoiceMeta);
                onLogDocument('Commercial Invoice', invoiceMeta.invoice_no, po);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5" /> Commercial Invoice PDF
            </button>
            <button
              type="button"
              onClick={() => {
                const packed = exportScope.map((l) => {
                  const m = calculateLineMetrics(l);
                  return {
                    internal_sku: l.internal_sku,
                    supplier_sku: l.supplier_sku,
                    name: l.name,
                    quantity: l.quantity,
                    unit: l.unit,
                    units_per_carton: l.units_per_carton,
                    cartons: m.cartons,
                    cbm: m.cbmText,
                    gross_kg: m.grossKgText,
                    net_kg: m.netKgText,
                  };
                });
                exportPackingListPDF(po.reference, packed, supplier, invoiceMeta);
                onLogDocument('Packing List', `PL-${po.reference}`, po);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5" /> Packing List PDF
            </button>
            {canConsolidateFreight && onOpenConsolidateFreight && (
              <button
                type="button"
                disabled={pipelineTotals.totalRemainingReady <= 0}
                title={
                  pipelineTotals.totalRemainingReady <= 0
                    ? 'Mark SKU lines Ready to Ship before adding to a booked shipment'
                    : 'Add ready-to-ship SKU quantities to an existing Booked sea container or air freight shipment'
                }
                onClick={() => {
                  const preselect =
                    selectedLines.length > 0
                      ? selectedLines
                          .filter((l) => (lineBreakdownById.get(l.id)?.remainingReadyQty || 0) > 0)
                          .map((l) => l.id)
                      : lines
                          .filter((l) => (lineBreakdownById.get(l.id)?.remainingReadyQty || 0) > 0)
                          .map((l) => l.id);
                  onOpenConsolidateFreight(po, preselect);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                <Ship className="h-3.5 w-3.5" />
                <Plane className="h-3.5 w-3.5" />
                Add to Booked Shipment ({pipelineTotals.readyLineCount})
              </button>
            )}
            {onViewAllCustomDocs && (
              <button
                type="button"
                onClick={() => onViewAllCustomDocs(po.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs font-semibold text-[#1D5CF0] hover:bg-blue-100 whitespace-nowrap cursor-pointer"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Custom Docs ({linkedCustomDocs.length})
              </button>
            )}
            <button onClick={onClose} className="rounded-lg border border-[#CBD5E1] p-2 text-[#64748B] hover:text-[#0F172A]">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {selectedFreightSummary && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#BFDBFE] bg-blue-50/70 px-3.5 py-2 text-xs text-[#0F172A]">
            <span className="font-semibold text-[#1D5CF0]">
              Selected for Container / Air Freight ({selectedFreightSummary.lineCount} lines):
            </span>
            <span className="font-mono-tabular">
              <b>{selectedFreightSummary.totalUnits.toLocaleString()}</b> units ·{' '}
              <b>{selectedFreightSummary.totalCartons}</b> ctns ·{' '}
              <b>{selectedFreightSummary.grossKgText} kg</b> GW ({selectedFreightSummary.netKgText} kg NW) ·{' '}
              <b>{selectedFreightSummary.cbmText} CBM</b> · Air Chargeable: <b>{selectedFreightSummary.chargeableKgText} kg</b>
            </span>
          </div>
        )}

        {/* Live Automatic Totals Strip */}
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs">
          <div>
            <div className="text-[#64748B]">Order Total</div>
            <div className="mt-1 text-base font-bold font-mono-tabular text-[#0F172A]">
              {moneyText(summary.totalAmountCents, po.currency)}
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Ordered / Ready</div>
            <div className="mt-1 text-base font-bold font-mono-tabular text-[#0F172A]">
              {summary.totalQty.toLocaleString()} / <span className="text-emerald-700">{pipelineTotals.totalReady.toLocaleString()}</span>
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Allocated / Awaiting</div>
            <div className="mt-1 text-base font-bold font-mono-tabular text-[#0F172A]">
              <span className="text-[#1D5CF0]">{pipelineTotals.totalAllocated.toLocaleString()}</span> / {pipelineTotals.totalRemainingReady.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">In Production / Received</div>
            <div className="mt-1 text-base font-bold font-mono-tabular text-[#0F172A]">
              <span className="text-amber-700">{pipelineTotals.totalInProduction.toLocaleString()}</span> / {pipelineTotals.totalReceived.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Cartons · Volume · GW</div>
            <div className="mt-1 text-xs font-bold font-mono-tabular text-[#0F172A]">
              {summary.totalCartons.toLocaleString()} ctns · {formatPlainScaled(summary.totalCbmScaled4, 4)} CBM · {formatPlainScaled(summary.totalGrossKgScaled2, 2)} kg
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Confirmations</div>
            <div className="mt-1 text-xs font-mono-tabular font-semibold text-[#0F172A]">
              Sup: {summary.supplierConfirmedCount}/{lines.length} · Imp: {summary.importerConfirmedCount}/{lines.length}
            </div>
          </div>
        </div>

        {/* Importer-Only Placeholder Internal SKU Reconciliation & Conflict Resolver */}
        {isStaff && canWriteOrders && onRepairPlaceholderSku && placeholderLineAnalyses.length > 0 && (
          <div className="rounded-xl border border-amber-300 bg-amber-50/80 p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-950">
                <div className="font-semibold">
                  Placeholder Internal SKU Detected ({placeholderLineAnalyses.length} line
                  {placeholderLineAnalyses.length === 1 ? '' : 's'})
                </div>
                <p className="mt-0.5 text-amber-900">
                  Repair each placeholder SKU (&ldquo;new&rdquo; / &ldquo;New SKU&rdquo;) and reconcile the Master Product Catalogue while keeping the existing PO line ID, shipment allocations, and claim links intact.
                </p>
              </div>
            </div>
            {repairError && (
              <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                {repairError}
              </div>
            )}
            <div className="space-y-2.5">
              {placeholderLineAnalyses.map((item) => {
                const inputVal = repairSkuInputs[item.line.id] ?? item.proposedSku;
                const isBusy = repairingLineId === item.line.id;
                const conflict = item.status === 'conflict_different_product' ? item.existingTargetProduct : null;
                return (
                  <div
                    key={item.line.id}
                    className={`rounded-lg border p-3 text-xs space-y-2 ${
                      conflict ? 'border-red-300 bg-red-50/70' : 'border-amber-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-[#0F172A]">{item.line.name}</span>{' '}
                        <span className="font-mono-tabular text-amber-800">
                          (Current: &ldquo;{item.line.internal_sku}&rdquo; · Supplier SKU:{' '}
                          {item.line.supplier_sku || '—'})
                        </span>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-[#64748B]">Line ID: {item.line.id}</span>
                    </div>
                    <p className={conflict ? 'text-red-900 font-medium' : 'text-[#475569]'}>{item.reason}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={inputVal}
                        onChange={(e) => {
                          setRepairError('');
                          setRepairSkuInputs((prev) => ({ ...prev, [item.line.id]: e.target.value }));
                        }}
                        placeholder="Enter unique Internal SKU (e.g. WA2325)"
                        className="w-56 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-[#0F172A]"
                      />
                      {conflict ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRunSkuRepair(item.line.id, conflict.internal_sku, conflict.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50 cursor-pointer"
                          >
                            Link to {conflict.internal_sku} ({conflict.name})
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || !inputVal.trim() || isNewSkuPlaceholder(inputVal)}
                            onClick={() => handleRunSkuRepair(item.line.id, inputVal.trim(), null)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 cursor-pointer"
                          >
                            <Wrench className="h-3.5 w-3.5" />
                            {isBusy ? 'Saving...' : 'Save Unique SKU & Reconcile'}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy || !inputVal.trim() || isNewSkuPlaceholder(inputVal)}
                          onClick={() =>
                            handleRunSkuRepair(
                              item.line.id,
                              inputVal.trim(),
                              item.existingTargetProduct?.id || null,
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                        >
                          <Wrench className="h-3.5 w-3.5" />
                          {isBusy ? 'Reconciling...' : `Apply ${inputVal.trim() || 'SKU'} & Reconcile Catalogue`}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Supplier & Production Workflow Control Strip */}
        {canEditProduction && (
          <div className="rounded-xl border border-[#BFDBFE] bg-[#F8FAFC] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
                <Factory className="h-4 w-4 text-[#1D5CF0]" />
                <span>
                  SKU Production &amp; Readiness Controls ({selectedIds.size > 0 ? `${selectedIds.size} selected` : `All ${lines.length} lines`})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="inline-flex items-center gap-1.5 text-[#475569]">
                  Est. Completion:
                  <input
                    type="date"
                    value={bulkEstDate}
                    onChange={(e) => setBulkEstDate(e.target.value)}
                    className="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs font-mono-tabular"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-[#475569]">
                  Progress %:
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={bulkProgress}
                    onChange={(e) => setBulkProgress(e.target.value)}
                    className="w-16 rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs font-mono-tabular"
                  />
                </label>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleBulkProductionAction('po_confirmed')}
                className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer"
              >
                Confirm PO Receipt
              </button>
              <button
                type="button"
                onClick={() => handleBulkProductionAction('in_production')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
              >
                <Factory className="h-3.5 w-3.5" /> Mark In Production
              </button>
              <button
                type="button"
                onClick={() => handleBulkProductionAction('production_completed')}
                className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer"
              >
                Mark Production Completed
              </button>
              <button
                type="button"
                onClick={() => handleBulkProductionAction('ready_to_ship')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
              >
                <PackageCheck className="h-3.5 w-3.5" /> Confirm Ready Qty &amp; Mark Ready to Ship
              </button>
              <button
                type="button"
                onClick={() => handleBulkProductionAction('move_to_shipments')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
              >
                <Truck className="h-3.5 w-3.5" /> Move Ready Items to Shipments
              </button>
            </div>
            {prodNotice && (
              <div className="rounded-lg border border-[#BFDBFE] bg-blue-50 px-3 py-1.5 text-xs font-medium text-[#1D5CF0]">
                {prodNotice}
              </div>
            )}
            {supplierLocked && (
              <p className="text-[11px] text-[#64748B]">
                Approved unit prices and ordered quantities are locked. Update production progress, enter partial/full Ready Qty per SKU, and move ready units to Shipments while remaining units stay in production.
              </p>
            )}
          </div>
        )}

        {/* Invoice / Document Header Fields */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 rounded-xl border border-[#E2E8F0] p-3 text-xs">
          <label className="block font-medium text-[#475569]">
            Invoice No
            <input
              value={invoiceMeta.invoice_no}
              onChange={(e) => setInvoiceMeta({ ...invoiceMeta, invoice_no: e.target.value })}
              className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 font-mono-tabular text-[#0F172A]"
            />
          </label>
          <label className="block font-medium text-[#475569]">
            Incoterms
            <input
              value={invoiceMeta.incoterms}
              onChange={(e) => setInvoiceMeta({ ...invoiceMeta, incoterms: e.target.value })}
              className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 text-[#0F172A]"
            />
          </label>
          <label className="block font-medium text-[#475569]">
            POL
            <input
              value={invoiceMeta.pol}
              onChange={(e) => setInvoiceMeta({ ...invoiceMeta, pol: e.target.value })}
              className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 text-[#0F172A]"
            />
          </label>
          <label className="block font-medium text-[#475569]">
            POD
            <input
              value={invoiceMeta.pod}
              onChange={(e) => setInvoiceMeta({ ...invoiceMeta, pod: e.target.value })}
              className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 text-[#0F172A]"
            />
          </label>
          <label className="block font-medium text-[#475569]">
            Payment Terms
            <input
              value={invoiceMeta.payment_terms}
              onChange={(e) => setInvoiceMeta({ ...invoiceMeta, payment_terms: e.target.value })}
              className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 text-[#0F172A]"
            />
          </label>
        </div>

        {/* Filter, Bulk Selection & Confirmation Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setPage(0);
                }}
                placeholder="Filter SKUs, RFQ ref, or notes..."
                className="w-56 rounded-lg border border-[#CBD5E1] pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'ALL' | POLineStatus);
                setPage(0);
              }}
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#334155]"
            >
              <option value="ALL">All Statuses ({lines.length})</option>
              {PO_LINE_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                const next = new Set(selectedIds);
                pageLines.forEach((l) => next.add(l.id));
                setSelectedIds(next);
              }}
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
            >
              Select Page ({pageLines.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(filtered.map((l) => l.id)))}
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
            >
              Select All ({filtered.length})
            </button>
            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#475569]"
              >
                Clear ({selectedIds.size})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isStaff && canWriteOrders && (
              <div className="flex items-center gap-1.5">
                <input
                  value={skuAdd}
                  onChange={(e) => setSkuAdd(e.target.value)}
                  list="po-sku-datalist"
                  placeholder="Add SKU from catalogue..."
                  className="w-48 rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono-tabular"
                />
                <datalist id="po-sku-datalist">
                  {catalogue.map((c) => (
                    <option key={c.id} value={c.internal_sku}>
                      {c.supplier_sku} — {c.name}
                    </option>
                  ))}
                </datalist>
                <button
                  type="button"
                  onClick={handleAddCatalogueLine}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
                >
                  <Plus className="h-3.5 w-3.5" /> Add SKU
                </button>
              </div>
            )}

            {canConfirm && (
              <button
                type="button"
                disabled={selectedIds.size === 0}
                onClick={() => onConfirmLines(po.id, [...selectedIds], isStaff ? 'importer' : 'supplier', true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 whitespace-nowrap"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isStaff ? `Importer Confirm (${selectedIds.size})` : `Supplier Confirm (${selectedIds.size})`}
              </button>
            )}
          </div>
        </div>

        {/* High-Density 100+ Line Table */}
        <div className="overflow-x-auto rounded-xl border border-[#E2E8F0]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
              <tr>
                <th className="px-2.5 py-2.5 w-8">
                  <input
                    type="checkbox"
                    checked={pageLines.length > 0 && pageLines.every((l) => selectedIds.has(l.id))}
                    onChange={(e) => {
                      const next = new Set(selectedIds);
                      pageLines.forEach((l) => (e.target.checked ? next.add(l.id) : next.delete(l.id)));
                      setSelectedIds(next);
                    }}
                  />
                </th>
                <th className="px-2 py-2.5">#</th>
                <th className="px-2.5 py-2.5">Internal / Supplier SKU</th>
                <th className="px-2.5 py-2.5">Product &amp; RFQ Ref</th>
                <th className="px-2.5 py-2.5 text-right">Ordered</th>
                <th className="px-2.5 py-2.5 text-right">Unit ({po.currency})</th>
                <th className="px-2.5 py-2.5 text-right">Value</th>
                <th className="px-2.5 py-2.5 text-right">Pack / CBM / GW</th>
                <th className="px-2.5 py-2.5">Production Status</th>
                <th className="px-2.5 py-2.5">Est. Ready</th>
                <th className="px-2.5 py-2.5 text-right">Ready Qty</th>
                <th className="px-2.5 py-2.5 text-right">Alloc / Rem</th>
                <th className="px-2.5 py-2.5">Supplier Notes</th>
                <th className="px-2.5 py-2.5">Confirm</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {pageLines.map((l) => {
                const m = calculateLineMetrics(l);
                const b = lineBreakdownById.get(l.id) || getPOLineQuantityBreakdown(l, allocations);
                const effStatus = derivePOLineStatus(l, allocations);
                return (
                  <tr key={l.id} className="hover:bg-slate-50/80">
                    <td className="px-2.5 py-2">
                      <input type="checkbox" checked={selectedIds.has(l.id)} onChange={() => toggleLine(l.id)} />
                    </td>
                    <td className="px-2 py-2 font-mono-tabular text-[#64748B]">{l.line_no}</td>
                    <td className="px-2.5 py-2 whitespace-nowrap">
                      <div className="font-mono-tabular font-semibold text-[#0F172A]">{l.internal_sku}</div>
                      <div className="font-mono-tabular text-[11px] text-[#64748B]">{l.supplier_sku || '—'}</div>
                    </td>
                    <td className="px-2.5 py-2 min-w-[210px]">
                      <div className="flex items-start gap-2">
                        {l.product_image?.url && (
                          <AuthorizedImage
                            url={l.product_image.url}
                            alt={l.name}
                            className="h-9 w-9 shrink-0 rounded border border-[#E2E8F0] object-cover"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-[#0F172A]">{l.name}</div>
                          <div className="text-[11px] text-[#64748B] font-mono-tabular">
                            {po.reference}
                            {l.source_rfq_ref ? ` · ${l.source_rfq_ref}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-2.5 py-2 text-right whitespace-nowrap">
                      {isStaff && canWriteOrders ? (
                        <input
                          type="number"
                          min="0.0001"
                          step="any"
                          value={l.quantity}
                          onChange={(e) =>
                            handleFieldChange(l.id, { quantity: e.target.value }, `Updated qty on ${l.internal_sku} to ${e.target.value}`)
                          }
                          className="w-16 rounded border border-[#CBD5E1] px-1.5 py-1 text-right font-mono-tabular"
                        />
                      ) : (
                        <span className="font-mono-tabular font-semibold text-[#0F172A]">
                          {l.quantity} {l.unit}
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-right whitespace-nowrap">
                      {!supplierLocked && canWriteOrders ? (
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={l.unit_price}
                          onChange={(e) =>
                            handleFieldChange(l.id, { unit_price: e.target.value }, `Updated unit price on ${l.internal_sku} to ${e.target.value}`)
                          }
                          className="w-16 rounded border border-[#CBD5E1] px-1.5 py-1 text-right font-mono-tabular"
                        />
                      ) : (
                        <span className="font-mono-tabular text-[#334155]" title="Approved unit price is locked for supplier">
                          {Number(l.unit_price).toFixed(2)}
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                      {moneyText(m.lineTotalCents, po.currency)}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono-tabular text-[11px] text-[#475569] whitespace-nowrap">
                      <div>
                        {m.cartons} ctns ({l.units_per_carton}/ctn)
                      </div>
                      <div>
                        {m.cbmText} CBM · {m.grossKgText} kg
                      </div>
                    </td>
                    <td className="px-2.5 py-2 whitespace-nowrap">
                      {canEditProduction ? (
                        <select
                          value={effStatus}
                          onChange={(e) => {
                            const nextSt = e.target.value as POLineStatus;
                            const ordered = parsePositiveQty(l.quantity);
                            const nextReady =
                              nextSt === 'Ready to Ship' && parseNonNegativeQty(l.ready_qty) <= 0
                                ? String(ordered)
                                : l.ready_qty;
                            const updated = lines.map((item) =>
                              item.id === l.id
                                ? {
                                    ...item,
                                    production_status: nextSt,
                                    ready_qty: nextReady,
                                    moved_to_shipments: nextSt === 'Ready to Ship' ? true : item.moved_to_shipments,
                                  }
                                : item,
                            );
                            applyProductionUpdate(
                              updated,
                              `Changed ${l.internal_sku} production status to ${nextSt}`,
                              true,
                              `${l.internal_sku}: ${effStatus} -> ${nextSt}`,
                            );
                          }}
                          className={`rounded border px-1.5 py-1 text-[11px] font-semibold ${prodBadgeClass(effStatus)}`}
                        >
                          {PO_LINE_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${prodBadgeClass(effStatus)}`}>
                          {effStatus}
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 whitespace-nowrap">
                      <input
                        type="date"
                        disabled={!canEditProduction}
                        value={l.est_completion_date || ''}
                        onChange={(e) =>
                          applyProductionUpdate(
                            lines.map((item) =>
                              item.id === l.id ? { ...item, est_completion_date: e.target.value } : item,
                            ),
                            `Updated est. completion date on ${l.internal_sku} to ${e.target.value || 'TBD'}`,
                            false,
                          )
                        }
                        className="w-28 rounded border border-[#CBD5E1] px-1.5 py-1 text-[11px] font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </td>
                    <td className="px-2.5 py-2 text-right whitespace-nowrap">
                      <input
                        type="number"
                        min={b.allocatedQty}
                        max={b.orderedQty}
                        step="any"
                        disabled={!canEditProduction}
                        value={l.ready_qty !== undefined ? l.ready_qty : String(b.readyQty)}
                        onChange={(e) => handleReadyQtyChange(l, e.target.value)}
                        title={`Ready to ship quantity (min ${b.allocatedQty} already allocated, max ${b.orderedQty} ordered)`}
                        className="w-16 rounded border border-[#CBD5E1] px-1.5 py-1 text-right font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono-tabular text-[11px] whitespace-nowrap">
                      <div className="text-[#1D5CF0] font-semibold">Alloc: {b.allocatedQty}</div>
                      <div className="text-emerald-700">Ready: {b.remainingReadyQty}</div>
                      {b.remainingInProductionQty > 0 && (
                        <div className="text-amber-700">Prod: {b.remainingInProductionQty}</div>
                      )}
                    </td>
                    <td className="px-2.5 py-2 min-w-[140px]">
                      <input
                        disabled={!canEditProduction}
                        value={l.supplier_notes || ''}
                        onChange={(e) =>
                          applyProductionUpdate(
                            lines.map((item) =>
                              item.id === l.id ? { ...item, supplier_notes: e.target.value } : item,
                            ),
                            `Updated supplier notes on ${l.internal_sku}`,
                            false,
                          )
                        }
                        placeholder="Production / packing note..."
                        className="w-full rounded border border-[#CBD5E1] px-1.5 py-1 text-[11px] disabled:bg-[#F8FAFC]"
                      />
                    </td>
                    <td className="px-2.5 py-2 whitespace-nowrap text-[11px]">
                      <div className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          disabled={isStaff || !canConfirm}
                          onClick={() => onConfirmLines(po.id, [l.id], 'supplier', !l.supplier_confirmed)}
                          className={`text-left font-semibold ${l.supplier_confirmed ? 'text-emerald-700' : 'text-amber-700'} disabled:opacity-80`}
                        >
                          Sup: {l.supplier_confirmed ? 'OK' : 'Pending'}
                        </button>
                        <button
                          type="button"
                          disabled={!isStaff || !canConfirm}
                          onClick={() => onConfirmLines(po.id, [l.id], 'importer', !l.importer_confirmed)}
                          className={`text-left font-semibold ${l.importer_confirmed ? 'text-emerald-700' : 'text-amber-700'} disabled:opacity-80`}
                        >
                          Imp: {l.importer_confirmed ? 'OK' : 'Pending'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {pageCount > 1 && (
          <div className="flex items-center justify-between text-xs text-[#475569]">
            <span className="font-mono-tabular">
              Showing {safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} of {filtered.length} lines
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="rounded-lg border border-[#CBD5E1] px-3 py-1.5 font-medium disabled:opacity-45"
              >
                Previous
              </button>
              <span className="font-mono-tabular">
                Page {safePage + 1} / {pageCount}
              </span>
              <button
                type="button"
                disabled={safePage >= pageCount - 1}
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                className="rounded-lg border border-[#CBD5E1] px-3 py-1.5 font-medium disabled:opacity-45"
              >
                Next
              </button>
            </div>
          </div>
        )}

        {/* Linked Custom Documents (PO & Linked Shipments) */}
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderOpen className="h-4 w-4 text-[#1D5CF0]" />
              <h3 className="text-sm font-semibold text-[#0F172A]">
                Linked Custom Documents ({linkedCustomDocs.length})
              </h3>
              <span className="text-[11px] text-[#64748B]">
                Includes docs uploaded directly to {po.reference} and its linked shipments
              </span>
            </div>
            {onViewAllCustomDocs && (
              <button
                type="button"
                onClick={() => onViewAllCustomDocs(po.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-semibold text-[#1D5CF0] hover:bg-[#EFF6FF] cursor-pointer"
              >
                Open in Custom Docs <ExternalLink className="h-3 w-3" />
              </button>
            )}
          </div>
          {linkedCustomDocs.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {linkedCustomDocs.map((doc) => {
                const sourceRec = recordById?.get(doc.record_id);
                return (
                  <div
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[#0F172A]">{doc.doc_category}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            doc.review_status === 'Approved'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : doc.review_status === 'Corrections Requested'
                              ? 'bg-red-50 text-red-700 border border-red-200'
                              : 'bg-[#F1F5F9] text-[#334155] border border-[#E2E8F0]'
                          }`}
                        >
                          {doc.review_status}
                        </span>
                      </div>
                      <div className="truncate text-[#334155] mt-0.5">{doc.doc_title}</div>
                      <div className="font-mono-tabular text-[11px] text-[#64748B]">
                        {doc.filename}
                        {sourceRec && sourceRec.id !== po.id ? ` · via ${sourceRec.reference}` : ''}
                      </div>
                    </div>
                    {onOpenCustomDoc && (
                      <button
                        type="button"
                        onClick={() => onOpenCustomDoc(doc.id, po.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] shrink-0 cursor-pointer"
                      >
                        <Eye className="h-3 w-3" /> Open
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-[#64748B]">
              No custom documents uploaded for {po.reference} or its shipments yet.
            </p>
          )}
        </div>

        {/* Messages & Automatic Activity History */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[#E2E8F0] pt-4">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-[#0F172A]">Messages ({messages.length})</h3>
            <div className="max-h-44 overflow-y-auto space-y-2 rounded-lg border border-[#E2E8F0] p-3 bg-[#F8FAFC]">
              {messages.map((m) => (
                <div key={m.id} className="rounded-lg bg-white border border-[#E2E8F0] p-2.5 text-xs">
                  <div className="font-semibold text-[#0F172A]">
                    {m.author_name} · <span className="font-normal text-[#64748B]">{formatDateTimeInTimezone(m.created_at, viewerTimezone)}</span>
                  </div>
                  <p className="mt-1 text-[#334155]">{m.body}</p>
                </div>
              ))}
              {messages.length === 0 && <p className="text-xs text-[#64748B]">No messages yet.</p>}
            </div>
            {canChat && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!msgText.trim()) return;
                  onSendMessage(po.id, msgText.trim());
                  setMsgText('');
                }}
                className="flex gap-2"
              >
                <input
                  value={msgText}
                  onChange={(e) => setMsgText(e.target.value)}
                  placeholder="Write message to supplier/team..."
                  className="flex-1 rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs"
                />
                <button type="submit" className="rounded-lg bg-[#1D5CF0] px-3 py-1.5 text-xs font-semibold text-white">
                  Send
                </button>
              </form>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-[#0F172A]">Automatic Activity History ({poActivity.length})</h3>
            <div className="max-h-56 overflow-y-auto space-y-1.5 rounded-lg border border-[#E2E8F0] p-3 bg-[#F8FAFC] text-xs">
              {poActivity.map((a) => (
                <div key={a.id} className="rounded-lg bg-white border border-[#E2E8F0] p-2">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#64748B]">
                    <span className="font-semibold text-[#0F172A]">
                      {a.actor_name} · {a.actor_role}
                      {a.actor_country ? ` (${a.actor_country})` : ''}
                    </span>
                    <span className="font-mono-tabular">{formatDateTimeInTimezone(a.happened_at, viewerTimezone)}</span>
                  </div>
                  {a.actor_local_datetime && (
                    <div className="text-[10px] font-mono-tabular text-[#64748B] mt-0.5">
                      Actor Country Time: {a.actor_local_datetime}
                    </div>
                  )}
                  <div className="mt-0.5 text-[#334155]">{a.summary}</div>
                </div>
              ))}
              {poActivity.length === 0 && <p className="text-[#64748B]">No activity recorded yet.</p>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
