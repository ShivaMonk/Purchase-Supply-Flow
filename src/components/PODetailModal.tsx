import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Download,
  ExternalLink,
  Eye,
  Factory,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Info,
  Lock,
  MessageSquare,
  PackageCheck,
  Plane,
  Plus,
  Search,
  Ship,
  Truck,
  Wrench,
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
import { triggerAuthorizedDownload } from '../lib/fileUpload';
import {
  computePOLinkedShipments,
  computePONextAction,
  getPOSelectAllScopeLabel,
  isPOLineLockedForEdit,
} from '../lib/poDetailHelpers';
import {
  PO_LINE_STATUSES,
  derivePOLineStatus,
  getPOLineQuantityBreakdown,
  parseNonNegativeQty,
  parsePositiveQty,
} from '../lib/procurementWorkflow';
import { detectBrowserTimeZone, formatCalendarDate, formatDateTimeInTimezone } from '../lib/timezone';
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
import { EmptyState, SFBanner, SFButton, StatusBadge, SurfaceCard } from './ui/SupplyFlowUI';

type PODetailTab = 'lines' | 'production' | 'details' | 'documents';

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
  onOpenShipment?: (shipmentId: string) => void;
  onOpenCustomDoc?: (docId: string, recordId: string) => void;
  onDownloadCustomDoc?: (doc: CustomDocument) => Promise<void> | void;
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
  onOpenShipment,
  onOpenCustomDoc,
  onDownloadCustomDoc,
  onViewAllCustomDocs,
  onSendMessage,
  onLogDocument,
  onRepairPlaceholderSku,
}) => {
  const PAGE_SIZE = 50;
  const lines = po.po_lines || [];

  const [activeTab, setActiveTab] = useState<PODetailTab>('lines');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const [filter, setFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | POLineStatus>('ALL');
  const [page, setPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedLineIds, setExpandedLineIds] = useState<Set<string>>(new Set());

  const [msgText, setMsgText] = useState('');
  const [skuAdd, setSkuAdd] = useState('');
  const [bulkEstDate, setBulkEstDate] = useState('');
  const [bulkProgress, setBulkProgress] = useState('50');
  const [prodNotice, setProdNotice] = useState('');
  const [docDownloadError, setDocDownloadError] = useState('');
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

  // Reset per-PO view state when switching between POs
  useEffect(() => {
    setActiveTab('lines');
    setFilter('');
    setStatusFilter('ALL');
    setPage(0);
    setSelectedIds(new Set());
    setExpandedLineIds(new Set());
    setProdNotice('');
    setDocDownloadError('');
    setRepairError('');
    setInvoiceMeta({
      invoice_no: `CI-${po.reference}`,
      invoice_date: new Date().toISOString().slice(0, 10),
      incoterms: po.incoterms || 'FOB Shenzhen',
      payment_terms: '30% TT Deposit / 70% Balance against B/L',
      pol: po.pol || 'Yantian, CN',
      pod: po.pod || 'Auckland, NZ',
      consignee: 'Global Waves Limited, Auckland, New Zealand',
    });
  }, [po.id, po.reference, po.incoterms, po.pol, po.pod]);

  // Close Export dropdown on outside click or Escape
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [exportMenuOpen]);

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

  const lineLockById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof isPOLineLockedForEdit>>();
    for (const l of lines) {
      map.set(l.id, isPOLineLockedForEdit(po, l, allocations));
    }
    return map;
  }, [po, lines, allocations]);

  const allocationsByLineId = useMemo(() => {
    const map = new Map<string, ShipmentAllocation[]>();
    for (const a of allocations) {
      if (a.po_id !== po.id || Number(a.allocated_qty || 0) <= 0) continue;
      const list = map.get(a.po_line_id) || [];
      list.push(a);
      map.set(a.po_line_id, list);
    }
    return map;
  }, [allocations, po.id]);

  const linkedShipments = useMemo(
    () => computePOLinkedShipments(po.id, allocations, recordById),
    [po.id, allocations, recordById],
  );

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
    let editableLineCount = 0;
    for (const l of lines) {
      const b = lineBreakdownById.get(l.id);
      if (!b) continue;
      totalReady += b.readyQty;
      totalAllocated += b.allocatedQty;
      totalRemainingReady += b.remainingReadyQty;
      totalInProduction += b.remainingInProductionQty;
      totalReceived += b.receivedQty;
      if (b.remainingReadyQty > 0) readyLineCount += 1;
      const lock = lineLockById.get(l.id);
      if (!lock?.productionLocked) editableLineCount += 1;
    }
    return {
      totalReady,
      totalAllocated,
      totalRemainingReady,
      totalInProduction,
      totalReceived,
      readyLineCount,
      editableLineCount,
    };
  }, [lines, lineBreakdownById, lineLockById]);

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

  const selectedReadyLineIds = useMemo(
    () => selectedLines.filter((l) => (lineBreakdownById.get(l.id)?.remainingReadyQty || 0) > 0).map((l) => l.id),
    [selectedLines, lineBreakdownById],
  );

  const selectedEditableLineIds = useMemo(
    () => selectedLines.filter((l) => !lineLockById.get(l.id)?.productionLocked).map((l) => l.id),
    [selectedLines, lineLockById],
  );

  const poActivity = useMemo(
    () => activity.filter((a) => a.entity_id === po.id || a.entity_ref === po.reference),
    [activity, po.id, po.reference],
  );

  const supplierLocked = !isStaff; // Supplier CANNOT edit PO unit prices or ordered quantities
  const canEditProduction = !isStaff || canWriteOrders;

  const selectAllScope = useMemo(
    () => getPOSelectAllScopeLabel(filtered.length, lines.length),
    [filtered.length, lines.length],
  );

  const nextAction = useMemo(
    () =>
      computePONextAction({
        po,
        lines,
        totalOrderedQty: summary.totalQty,
        totalReadyQty: pipelineTotals.totalReady,
        totalAllocatedQty: pipelineTotals.totalAllocated,
        totalRemainingReadyQty: pipelineTotals.totalRemainingReady,
        totalInProductionQty: pipelineTotals.totalInProduction,
        totalReceivedQty: pipelineTotals.totalReceived,
        supplierConfirmedCount: summary.supplierConfirmedCount,
        importerConfirmedCount: summary.importerConfirmedCount,
        linkedShipmentsCount: linkedShipments.length,
        isStaff,
        canConfirm,
        canEditProduction,
        canConsolidateFreight,
      }),
    [
      po,
      lines,
      summary,
      pipelineTotals,
      linkedShipments.length,
      isStaff,
      canConfirm,
      canEditProduction,
      canConsolidateFreight,
    ],
  );

  const toggleLine = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const toggleExpandedLine = (id: string) => {
    const next = new Set(expandedLineIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpandedLineIds(next);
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
    const lock = lineLockById.get(lineId);
    if (lock?.priceAndQtyLocked && ('quantity' in patch || 'unit_price' in patch)) return;
    const updated = lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l));
    onUpdateLines(po.id, updated, summaryDesc);
  };

  const handleReadyQtyChange = (line: POLine, rawValue: string) => {
    const lock = lineLockById.get(line.id);
    if (lock?.productionLocked) return;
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
    const candidateIds = selectedIds.size > 0 ? selectedIds : new Set(lines.map((l) => l.id));
    const targetIds = new Set(
      Array.from(candidateIds).filter((id) => !lineLockById.get(id)?.productionLocked),
    );
    if (targetIds.size === 0) {
      setProdNotice('All targeted lines are already completed or locked and cannot be modified.');
      return;
    }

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
          'None of the selected lines have Ready to Ship quantity available. Enter Ready Qty or confirm Ready Quantity first (in-production lines remain on the PO).',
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
    setProdNotice(`Updated ${targetIds.size} open SKU line(s) to "${labelMap[action]}".`);
  };

  const handleOpenAddToBookedShipment = () => {
    if (!onOpenConsolidateFreight) return;
    const preselect =
      selectedReadyLineIds.length > 0
        ? selectedReadyLineIds
        : lines
            .filter((l) => (lineBreakdownById.get(l.id)?.remainingReadyQty || 0) > 0)
            .map((l) => l.id);
    onOpenConsolidateFreight(po, preselect);
  };

  const handleExportCSV = (scope: 'all' | 'selected') => {
    const targetLines = scope === 'selected' && selectedLines.length > 0 ? selectedLines : lines;
    const tag = scope === 'selected' && selectedLines.length > 0 ? `selected-${selectedLines.length}` : 'all';
    exportPOLinesCSV(po, targetLines, tag);
    setExportMenuOpen(false);
  };

  const handleExportCommercialInvoice = () => {
    exportCommercialInvoicePDF(po, exportScope, supplier, invoiceMeta);
    onLogDocument('Commercial Invoice', invoiceMeta.invoice_no, po);
    setExportMenuOpen(false);
  };

  const handleExportPackingList = () => {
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
    setExportMenuOpen(false);
  };

  const handleDownloadDocument = async (doc: CustomDocument) => {
    setDocDownloadError('');
    if (onDownloadCustomDoc) {
      try {
        await onDownloadCustomDoc(doc);
      } catch (err) {
        setDocDownloadError(err instanceof Error ? err.message : 'Download failed.');
      }
      return;
    }
    if (doc.data_url) {
      try {
        await triggerAuthorizedDownload(doc.data_url, doc.filename, { recordId: doc.record_id });
      } catch (err) {
        setDocDownloadError(err instanceof Error ? err.message : 'Download failed.');
      }
      return;
    }
    if (onOpenCustomDoc) {
      onOpenCustomDoc(doc.id, po.id);
    }
  };

  const handleAddCatalogueLine = () => {
    if (po.status === 'Completed' || po.status === 'Cancelled') return;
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

  const prodSelectClass = (st: POLineStatus) => {
    switch (st) {
      case 'Ready to Ship':
        return 'bg-[#ECFDF5] text-[#15803D] border-[#A7F3D0]';
      case 'Fully Allocated':
      case 'Fully Shipped':
      case 'Delivered':
      case 'Completed':
        return 'bg-[#EFF6FF] text-[#1660F6] border-[#BFDBFE]';
      case 'Partially Allocated':
      case 'Partially Shipped':
      case 'Production Completed':
        return 'bg-[#EEF2FF] text-[#3730A3] border-[#C7D2FE]';
      case 'In Production':
        return 'bg-[#FEFCE8] text-[#A16207] border-[#FDE68A]';
      case 'Cancelled':
        return 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]';
      default:
        return 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]';
    }
  };

  const renderNextActionBanner = () => {
    const toneClasses =
      nextAction.tone === 'success'
        ? 'bg-[#ECFDF5] border-[#BBF7D0] text-[#065F46]'
        : nextAction.tone === 'warning'
        ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
        : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A]';

    const iconEl =
      nextAction.tone === 'success' ? (
        <CheckCircle2 className="h-4.5 w-4.5 text-[#15803D] shrink-0" />
      ) : nextAction.tone === 'warning' ? (
        <AlertTriangle className="h-4.5 w-4.5 text-[#D97706] shrink-0" />
      ) : (
        <Info className="h-4.5 w-4.5 text-[#1660F6] shrink-0" />
      );

    return (
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${toneClasses}`}>
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          {iconEl}
          <div className="min-w-0">
            <div className="text-[13px] font-semibold leading-snug">{nextAction.headline}</div>
            {nextAction.detail && <div className="text-xs opacity-85 mt-0.5">{nextAction.detail}</div>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {(nextAction.kind === 'all_allocated' || nextAction.kind === 'completed') &&
            linkedShipments.length > 0 &&
            onOpenShipment && (
              <>
                {linkedShipments.map((shp) => (
                  <SFButton
                    key={shp.shipmentId}
                    size="sm"
                    variant="outlineBlue"
                    onClick={() => onOpenShipment(shp.shipmentId)}
                  >
                    <span>
                      {linkedShipments.length === 1 ? 'View Shipment' : `View ${shp.reference}`}
                    </span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </SFButton>
                ))}
              </>
            )}

          {nextAction.primaryActionId === 'add_to_booked_shipment' &&
            canConsolidateFreight &&
            onOpenConsolidateFreight && (
              <SFButton size="sm" variant="primary" onClick={handleOpenAddToBookedShipment}>
                <Ship className="h-3.5 w-3.5" />
                <span>Add to Booked Shipment ({pipelineTotals.readyLineCount})</span>
              </SFButton>
            )}

          {nextAction.primaryActionId === 'move_ready_to_shipments' && canEditProduction && (
            <SFButton
              size="sm"
              variant="primary"
              onClick={() => handleBulkProductionAction('move_to_shipments')}
            >
              <Truck className="h-3.5 w-3.5" />
              <span>Move Ready Items to Shipments</span>
            </SFButton>
          )}

          {nextAction.primaryActionId === 'confirm_lines' && canConfirm && (
            <SFButton
              size="sm"
              variant="primary"
              onClick={() => {
                const pendingIds = lines
                  .filter((l) =>
                    !lineLockById.get(l.id)?.productionLocked &&
                    (isStaff ? !l.importer_confirmed : !l.supplier_confirmed),
                  )
                  .map((l) => l.id);
                if (pendingIds.length > 0) {
                  onConfirmLines(po.id, pendingIds, isStaff ? 'importer' : 'supplier', true);
                }
              }}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{nextAction.primaryActionLabel}</span>
            </SFButton>
          )}

          {nextAction.primaryActionId === 'open_production' && activeTab !== 'production' && (
            <SFButton size="sm" variant="outlineBlue" onClick={() => setActiveTab('production')}>
              <Factory className="h-3.5 w-3.5" />
              <span>Production &amp; Readiness</span>
            </SFButton>
          )}

          {nextAction.kind !== 'all_allocated' &&
            nextAction.kind !== 'completed' &&
            linkedShipments.length > 0 &&
            onOpenShipment && (
              <SFButton
                size="sm"
                variant="secondary"
                onClick={() => onOpenShipment(linkedShipments[0].shipmentId)}
              >
                <span>
                  {linkedShipments.length === 1
                    ? `Shipment ${linkedShipments[0].reference}`
                    : `${linkedShipments.length} Linked Shipments`}
                </span>
                <ExternalLink className="h-3 w-3" />
              </SFButton>
            )}
        </div>
      </div>
    );
  };

  const tabs: Array<{ id: PODetailTab; label: string; icon: React.ReactNode }> = [
    { id: 'lines', label: 'Line Items', icon: <ClipboardList className="h-4 w-4" /> },
    { id: 'production', label: 'Production & Readiness', icon: <Factory className="h-4 w-4" /> },
    { id: 'details', label: 'Order Details', icon: <Info className="h-4 w-4" /> },
    { id: 'documents', label: `Documents (${linkedCustomDocs.length})`, icon: <FileText className="h-4 w-4" /> },
  ];

  const isPoClosed = po.status === 'Completed' || po.status === 'Cancelled';

  return (
    <div className="space-y-5">
      {/* Breadcrumb Back Navigation + PO Header Row */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#1660F6] transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Purchase Orders</span>
        </button>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0">
            <h1 className="text-[26px] font-bold tracking-tight text-[#0F172A] leading-tight">
              {po.title}
            </h1>
            <span className="hidden sm:inline-block h-5 w-px bg-[#CBD5E1]" aria-hidden="true" />
            <span className="font-mono-tabular text-sm font-semibold text-[#0F172A] whitespace-nowrap">
              {po.reference}
            </span>
            <span className="hidden sm:inline-block h-4 w-px bg-[#CBD5E1]" aria-hidden="true" />
            <span className="text-sm font-medium text-[#334155] truncate max-w-[260px]">
              {supplier?.name || 'Supplier'}
            </span>
            <StatusBadge status={po.status} />
            <span className="text-xs font-medium text-[#64748B] font-mono-tabular whitespace-nowrap">
              · {lines.length} {lines.length === 1 ? 'line' : 'lines'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {/* Grouped Export Menu */}
            <div ref={exportMenuRef} className="relative">
              <SFButton
                size="md"
                variant="secondary"
                onClick={() => setExportMenuOpen((o) => !o)}
                aria-expanded={exportMenuOpen}
                aria-haspopup="menu"
              >
                <Download className="h-3.5 w-3.5 text-[#334155]" />
                <span>Export</span>
                <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
              </SFButton>

              {exportMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 z-30 w-64 rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-xl space-y-0.5"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleExportCSV('all')}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <FileSpreadsheet className="h-3.5 w-3.5 text-[#1660F6]" />
                      CSV — All Lines ({lines.length})
                    </span>
                  </button>
                  {selectedLines.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleExportCSV('selected')}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#1660F6] hover:bg-[#EFF6FF] cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <FileSpreadsheet className="h-3.5 w-3.5 text-[#1660F6]" />
                        CSV — Selected ({selectedLines.length})
                      </span>
                    </button>
                  )}
                  <div className="my-1 border-t border-[#F1F5F9]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportCommercialInvoice}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <FileText className="h-3.5 w-3.5 text-[#334155]" />
                      Commercial Invoice PDF
                    </span>
                    <span className="text-[11px] font-mono-tabular text-[#64748B]">
                      {selectedLines.length > 0 ? `${selectedLines.length} sel` : 'All'}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportPackingList}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <FileText className="h-3.5 w-3.5 text-[#334155]" />
                      Packing List PDF
                    </span>
                    <span className="text-[11px] font-mono-tabular text-[#64748B]">
                      {selectedLines.length > 0 ? `${selectedLines.length} sel` : 'All'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {onViewAllCustomDocs && (
              <SFButton size="md" variant="outlineBlue" onClick={() => onViewAllCustomDocs(po.id)}>
                <FolderOpen className="h-3.5 w-3.5" />
                <span>Customs Docs ({linkedCustomDocs.length})</span>
              </SFButton>
            )}
          </div>
        </div>
      </div>

      {/* 4 Compact Live Summary Cards (matching mockup layout) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="text-xs font-medium text-[#64748B]">Order Total</div>
          <div className="mt-1.5 text-[22px] font-bold font-mono-tabular tracking-tight text-[#0F172A]">
            {moneyText(summary.totalAmountCents, po.currency)}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="text-xs font-medium text-[#64748B]">Ordered / Ready</div>
          <div className="mt-1.5 text-[22px] font-bold font-mono-tabular tracking-tight text-[#0F172A]">
            {summary.totalQty.toLocaleString()}{' '}
            <span className="text-[#94A3B8] font-normal">/</span>{' '}
            <span className="text-[#15803D]">{pipelineTotals.totalReady.toLocaleString()}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="text-xs font-medium text-[#64748B]">Allocated / Awaiting</div>
          <div className="mt-1.5 text-[22px] font-bold font-mono-tabular tracking-tight text-[#0F172A]">
            <span className="text-[#1660F6]">{pipelineTotals.totalAllocated.toLocaleString()}</span>{' '}
            <span className="text-[#94A3B8] font-normal">/</span>{' '}
            <span>{pipelineTotals.totalRemainingReady.toLocaleString()}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="text-xs font-medium text-[#64748B]">Cartons · Volume · Gross Weight</div>
          <div className="mt-2 text-[14px] font-bold font-mono-tabular tracking-tight text-[#0F172A] leading-snug">
            {summary.totalCartons.toLocaleString()} ctns · {formatPlainScaled(summary.totalCbmScaled4, 4)} CBM ·{' '}
            {formatPlainScaled(summary.totalGrossKgScaled2, 2)} kg
          </div>
        </div>
      </div>

      {/* Importer-Only Placeholder Internal SKU Reconciliation & Conflict Resolver */}
      {isStaff && canWriteOrders && onRepairPlaceholderSku && placeholderLineAnalyses.length > 0 && (
        <div className="rounded-2xl border border-[#FCD34D] bg-[#FFFBEB] p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-[#B45309] shrink-0 mt-0.5" />
            <div className="text-xs text-[#78350F]">
              <div className="font-semibold">
                Placeholder Internal SKU Detected ({placeholderLineAnalyses.length} line
                {placeholderLineAnalyses.length === 1 ? '' : 's'})
              </div>
              <p className="mt-0.5 text-[#92400E]">
                Repair each placeholder SKU (&ldquo;new&rdquo; / &ldquo;New SKU&rdquo;) and reconcile the Master Product
                Catalogue while keeping the existing PO line ID, shipment allocations, and claim links intact.
              </p>
            </div>
          </div>
          {repairError && <SFBanner tone="error">{repairError}</SFBanner>}
          <div className="space-y-2.5">
            {placeholderLineAnalyses.map((item) => {
              const inputVal = repairSkuInputs[item.line.id] ?? item.proposedSku;
              const isBusy = repairingLineId === item.line.id;
              const conflict = item.status === 'conflict_different_product' ? item.existingTargetProduct : null;
              return (
                <div
                  key={item.line.id}
                  className={`rounded-xl border p-3 text-xs space-y-2 ${
                    conflict ? 'border-[#FCA5A5] bg-[#FEF2F2]' : 'border-[#FDE68A] bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-[#0F172A]">{item.line.name}</span>{' '}
                      <span className="font-mono-tabular text-[#B45309]">
                        (Current: &ldquo;{item.line.internal_sku}&rdquo; · Supplier SKU:{' '}
                        {item.line.supplier_sku || '—'})
                      </span>
                    </div>
                    <span className="font-mono-tabular text-[11px] text-[#64748B]">Line ID: {item.line.id}</span>
                  </div>
                  <p className={conflict ? 'text-[#991B1B] font-medium' : 'text-[#475569]'}>{item.reason}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={inputVal}
                      onChange={(e) => {
                        setRepairError('');
                        setRepairSkuInputs((prev) => ({ ...prev, [item.line.id]: e.target.value }));
                      }}
                      placeholder="Enter unique Internal SKU (e.g. WA2325)"
                      className="w-56 rounded-xl border border-[#D5DFEC] bg-white px-3 py-1.5 text-xs font-mono-tabular text-[#0F172A]"
                    />
                    {conflict ? (
                      <>
                        <SFButton
                          size="sm"
                          variant="primary"
                          disabled={isBusy}
                          onClick={() => handleRunSkuRepair(item.line.id, conflict.internal_sku, conflict.id)}
                        >
                          Link to {conflict.internal_sku} ({conflict.name})
                        </SFButton>
                        <SFButton
                          size="sm"
                          variant="secondary"
                          disabled={isBusy || !inputVal.trim() || isNewSkuPlaceholder(inputVal)}
                          onClick={() => handleRunSkuRepair(item.line.id, inputVal.trim(), null)}
                        >
                          <Wrench className="h-3.5 w-3.5" />
                          {isBusy ? 'Saving...' : 'Save Unique SKU & Reconcile'}
                        </SFButton>
                      </>
                    ) : (
                      <SFButton
                        size="sm"
                        variant="success"
                        disabled={isBusy || !inputVal.trim() || isNewSkuPlaceholder(inputVal)}
                        onClick={() =>
                          handleRunSkuRepair(
                            item.line.id,
                            inputVal.trim(),
                            item.existingTargetProduct?.id || null,
                          )
                        }
                      >
                        <Wrench className="h-3.5 w-3.5" />
                        {isBusy ? 'Reconciling...' : `Apply ${inputVal.trim() || 'SKU'} & Reconcile Catalogue`}
                      </SFButton>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Folder-Style Tabs Bar */}
      <div className="space-y-4">
        <div
          role="tablist"
          aria-label="Purchase Order sections"
          className="flex items-center gap-2 overflow-x-auto pb-0.5 border-b border-[#DCE5F1]"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`relative inline-flex items-center gap-2 rounded-t-xl px-4 py-2.5 text-[13px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white text-[#1660F6] font-semibold border border-b-0 border-[#E2E8F0] shadow-[0_-1px_2px_rgba(15,23,42,0.02)]'
                    : 'bg-white/65 text-[#334155] font-medium border border-b-0 border-[#E2E8F0]/80 hover:bg-white hover:text-[#0F172A]'
                }`}
              >
                <span className={active ? 'text-[#1660F6]' : 'text-[#64748B]'}>{tab.icon}</span>
                <span>{tab.label}</span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[1px] h-[2.5px] bg-[#1660F6] rounded-full"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* =============================================================== */}
        {/* TAB 1: LINE ITEMS (DEFAULT)                                     */}
        {/* =============================================================== */}
        {activeTab === 'lines' && (
          <div className="space-y-5">
            <SurfaceCard className="p-5 space-y-4">
              {renderNextActionBanner()}

              {/* Search, Status Filter, Select Page, Explicit Select All & Add SKU */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#94A3B8]" />
                    <input
                      value={filter}
                      onChange={(e) => {
                        setFilter(e.target.value);
                        setPage(0);
                      }}
                      placeholder="Search SKU, product or RFQ..."
                      className="w-60 sm:w-64 rounded-xl border border-[#D5DFEC] bg-white pl-9 pr-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
                    />
                  </div>

                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value as 'ALL' | POLineStatus);
                      setPage(0);
                    }}
                    aria-label="Filter line items by production status"
                    className="rounded-xl border border-[#D5DFEC] bg-white px-3 py-2 text-xs font-medium text-[#334155]"
                  >
                    <option value="ALL">All Statuses ({lines.length})</option>
                    {PO_LINE_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>

                  {pageCount > 1 && (
                    <SFButton
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const next = new Set(selectedIds);
                        pageLines.forEach((l) => next.add(l.id));
                        setSelectedIds(next);
                      }}
                    >
                      Select Page ({pageLines.length})
                    </SFButton>
                  )}

                  <SFButton
                    size="sm"
                    variant="secondary"
                    title={selectAllScope.scopeNote}
                    onClick={() => setSelectedIds(new Set(filtered.map((l) => l.id)))}
                  >
                    {selectAllScope.buttonLabel}
                  </SFButton>

                  {selectedIds.size > 0 && (
                    <SFButton size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                      Clear ({selectedIds.size})
                    </SFButton>
                  )}
                </div>

                {isStaff && canWriteOrders && !isPoClosed && (
                  <div className="flex items-center gap-1.5">
                    <input
                      value={skuAdd}
                      onChange={(e) => setSkuAdd(e.target.value)}
                      list="po-sku-datalist"
                      placeholder="Add SKU from catalogue..."
                      className="w-44 rounded-xl border border-[#D5DFEC] bg-white px-3 py-1.5 text-xs font-mono-tabular text-[#0F172A]"
                    />
                    <datalist id="po-sku-datalist">
                      {catalogue.map((c) => (
                        <option key={c.id} value={c.internal_sku}>
                          {c.supplier_sku} — {c.name}
                        </option>
                      ))}
                    </datalist>
                    <SFButton size="sm" variant="secondary" onClick={handleAddCatalogueLine} disabled={!skuAdd.trim()}>
                      <Plus className="h-3.5 w-3.5" /> Add SKU
                    </SFButton>
                  </div>
                )}
              </div>

              {/* Explicit filter scope hint */}
              {selectAllScope.isFiltered && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
                  <span>
                    Showing <b className="font-mono-tabular text-[#0F172A]">{filtered.length}</b> of{' '}
                    <b className="font-mono-tabular text-[#0F172A]">{lines.length}</b> lines · {selectAllScope.scopeNote}.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setFilter('');
                      setStatusFilter('ALL');
                      setPage(0);
                    }}
                    className="font-semibold text-[#1660F6] hover:underline cursor-pointer"
                  >
                    Reset filters
                  </button>
                </div>
              )}

              {/* Active Selection & Applicable Bulk Actions Bar */}
              {selectedIds.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/80 px-4 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2 text-[#0F172A]">
                    <span className="font-semibold text-[#1660F6] font-mono-tabular">
                      {selectedIds.size} {selectedIds.size === 1 ? 'line' : 'lines'} selected
                    </span>
                    {selectedFreightSummary && (
                      <span className="font-mono-tabular text-[#334155]">
                        · {selectedFreightSummary.totalUnits.toLocaleString()} units ·{' '}
                        {selectedFreightSummary.totalCartons} ctns · {selectedFreightSummary.cbmText} CBM ·{' '}
                        {selectedFreightSummary.grossKgText} kg GW
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canConfirm && selectedEditableLineIds.length > 0 && (
                      <SFButton
                        size="sm"
                        variant="success"
                        onClick={() =>
                          onConfirmLines(po.id, selectedEditableLineIds, isStaff ? 'importer' : 'supplier', true)
                        }
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {isStaff
                          ? `Importer Confirm (${selectedEditableLineIds.length})`
                          : `Supplier Confirm (${selectedEditableLineIds.length})`}
                      </SFButton>
                    )}

                    {canConsolidateFreight && onOpenConsolidateFreight && selectedReadyLineIds.length > 0 && (
                      <SFButton size="sm" variant="primary" onClick={handleOpenAddToBookedShipment}>
                        <Ship className="h-3.5 w-3.5" />
                        Add to Booked Shipment ({selectedReadyLineIds.length})
                      </SFButton>
                    )}

                    {canEditProduction && selectedEditableLineIds.length > 0 && (
                      <SFButton size="sm" variant="outlineBlue" onClick={() => setActiveTab('production')}>
                        <Factory className="h-3.5 w-3.5" />
                        Production Actions ({selectedEditableLineIds.length})
                      </SFButton>
                    )}

                    <SFButton size="sm" variant="secondary" onClick={() => handleExportCSV('selected')}>
                      <Download className="h-3.5 w-3.5" />
                      CSV Selected
                    </SFButton>
                  </div>
                </div>
              )}

              {/* High-Density 100+ Line Table with Sticky Header & Expandable Row Details */}
              <div className="sf-table-scroll max-h-[600px] overflow-y-auto rounded-xl border border-[#E2E8F0]">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="sticky top-0 z-10 bg-[#F6F8FC] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="px-3 py-3 w-9">
                        <input
                          type="checkbox"
                          aria-label="Select all lines on current page"
                          checked={pageLines.length > 0 && pageLines.every((l) => selectedIds.has(l.id))}
                          onChange={(e) => {
                            const next = new Set(selectedIds);
                            pageLines.forEach((l) => (e.target.checked ? next.add(l.id) : next.delete(l.id)));
                            setSelectedIds(next);
                          }}
                        />
                      </th>
                      <th className="px-2.5 py-3 w-10">#</th>
                      <th className="px-3 py-3">SKU</th>
                      <th className="px-3 py-3">Product</th>
                      <th className="px-3 py-3 text-right whitespace-nowrap">Ordered</th>
                      <th className="px-3 py-3 text-right whitespace-nowrap">Unit ({po.currency})</th>
                      <th className="px-3 py-3 text-right whitespace-nowrap">Value ({po.currency})</th>
                      <th className="px-3 py-3 whitespace-nowrap">Production Status</th>
                      <th className="px-3 py-3 whitespace-nowrap">Est. Ready</th>
                      <th className="px-3 py-3 text-right whitespace-nowrap">Ready Qty</th>
                      <th className="px-3 py-3 text-right whitespace-nowrap">Allocated Qty</th>
                      <th className="px-2.5 py-3 w-10 text-right">
                        <span className="sr-only">Details</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] bg-white">
                    {pageLines.map((l) => {
                      const m = calculateLineMetrics(l);
                      const b = lineBreakdownById.get(l.id) || getPOLineQuantityBreakdown(l, allocations);
                      const effStatus = derivePOLineStatus(l, allocations);
                      const lock = lineLockById.get(l.id) || isPOLineLockedForEdit(po, l, allocations);
                      const isExpanded = expandedLineIds.has(l.id);
                      const lineAllocs = allocationsByLineId.get(l.id) || [];
                      const canEditQtyOrPrice = !supplierLocked && canWriteOrders && !lock.priceAndQtyLocked;
                      const canEditLineProd = canEditProduction && !lock.productionLocked;
                      const readyLocked = !canEditLineProd || (b.orderedQty > 0 && b.allocatedQty >= b.orderedQty);

                      return (
                        <React.Fragment key={l.id}>
                          <tr className={`hover:bg-[#F8FAFD] ${selectedIds.has(l.id) ? 'bg-[#EFF6FF]/40' : ''}`}>
                            <td className="px-3 py-3">
                              <input
                                type="checkbox"
                                aria-label={`Select line ${l.line_no} ${l.internal_sku}`}
                                checked={selectedIds.has(l.id)}
                                onChange={() => toggleLine(l.id)}
                              />
                            </td>
                            <td className="px-2.5 py-3 font-mono-tabular text-xs text-[#64748B]">{l.line_no}</td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <div className="font-mono-tabular text-[13px] font-semibold text-[#0F172A]">
                                {l.internal_sku}
                              </div>
                              <div
                                className="font-mono-tabular text-[11px] text-[#64748B]"
                                title="Supplier SKU"
                              >
                                {l.supplier_sku ? l.supplier_sku : '—'}
                              </div>
                            </td>
                            <td className="px-3 py-3 min-w-[180px]">
                              <div className="flex items-center gap-2.5">
                                {l.product_image?.url && (
                                  <AuthorizedImage
                                    url={l.product_image.url}
                                    alt={l.name}
                                    className="h-9 w-9 shrink-0 rounded-lg border border-[#E2E8F0] object-cover"
                                  />
                                )}
                                <div className="min-w-0">
                                  <div className="font-medium text-[#0F172A] truncate max-w-[240px]" title={l.name}>
                                    {l.name}
                                  </div>
                                  {l.source_rfq_ref && (
                                    <div className="font-mono-tabular text-[11px] text-[#64748B]">
                                      {l.source_rfq_ref}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right whitespace-nowrap">
                              {canEditQtyOrPrice ? (
                                <div className="inline-flex items-center justify-end gap-1">
                                  <input
                                    type="number"
                                    min="0.0001"
                                    step="any"
                                    aria-label={`Ordered quantity for ${l.internal_sku}`}
                                    value={l.quantity}
                                    onChange={(e) =>
                                      handleFieldChange(
                                        l.id,
                                        { quantity: e.target.value },
                                        `Updated qty on ${l.internal_sku} to ${e.target.value}`,
                                      )
                                    }
                                    className="w-16 rounded-lg border border-[#D5DFEC] px-2 py-1 text-right text-xs font-mono-tabular"
                                  />
                                  <span className="text-xs text-[#64748B]">{l.unit}</span>
                                </div>
                              ) : (
                                <span
                                  className="font-mono-tabular font-semibold text-[#0F172A]"
                                  title={
                                    supplierLocked
                                      ? 'Approved quantity is locked for supplier'
                                      : lock.reason || undefined
                                  }
                                >
                                  {l.quantity} {l.unit}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right whitespace-nowrap">
                              {canEditQtyOrPrice ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  aria-label={`Unit price for ${l.internal_sku}`}
                                  value={l.unit_price}
                                  onChange={(e) =>
                                    handleFieldChange(
                                      l.id,
                                      { unit_price: e.target.value },
                                      `Updated unit price on ${l.internal_sku} to ${e.target.value}`,
                                    )
                                  }
                                  className="w-20 rounded-lg border border-[#D5DFEC] px-2 py-1 text-right text-xs font-mono-tabular"
                                />
                              ) : (
                                <span
                                  className="font-mono-tabular text-[#334155]"
                                  title={
                                    supplierLocked
                                      ? 'Approved unit price is locked for supplier'
                                      : lock.reason || undefined
                                  }
                                >
                                  {Number(l.unit_price).toFixed(2)}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                              {moneyText(m.lineTotalCents, po.currency)}
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              {canEditLineProd ? (
                                <select
                                  aria-label={`Production status for ${l.internal_sku}`}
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
                                            moved_to_shipments:
                                              nextSt === 'Ready to Ship' ? true : item.moved_to_shipments,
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
                                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${prodSelectClass(effStatus)}`}
                                >
                                  {PO_LINE_STATUSES.map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <StatusBadge status={effStatus} />
                              )}
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              {canEditLineProd ? (
                                <input
                                  type="date"
                                  aria-label={`Estimated ready date for ${l.internal_sku}`}
                                  value={l.est_completion_date || ''}
                                  onChange={(e) =>
                                    applyProductionUpdate(
                                      lines.map((item) =>
                                        item.id === l.id
                                          ? { ...item, est_completion_date: e.target.value }
                                          : item,
                                      ),
                                      `Updated est. completion date on ${l.internal_sku} to ${e.target.value || 'TBD'}`,
                                      false,
                                    )
                                  }
                                  className="w-32 rounded-lg border border-[#D5DFEC] px-2 py-1 text-xs font-mono-tabular text-[#0F172A]"
                                />
                              ) : (
                                <span className="font-mono-tabular text-xs text-[#475569]">
                                  {l.est_completion_date ? formatCalendarDate(l.est_completion_date) : '—'}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right whitespace-nowrap">
                              {!readyLocked ? (
                                <input
                                  type="number"
                                  min={b.allocatedQty}
                                  max={b.orderedQty}
                                  step="any"
                                  aria-label={`Ready quantity for ${l.internal_sku}`}
                                  value={l.ready_qty !== undefined ? l.ready_qty : String(b.readyQty)}
                                  onChange={(e) => handleReadyQtyChange(l, e.target.value)}
                                  title={`Ready to ship quantity (min ${b.allocatedQty} allocated, max ${b.orderedQty} ordered)`}
                                  className="w-16 rounded-lg border border-[#D5DFEC] px-2 py-1 text-right text-xs font-mono-tabular"
                                />
                              ) : (
                                <span className="font-mono-tabular font-medium text-[#0F172A]">
                                  {b.readyQty.toLocaleString()}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right font-mono-tabular whitespace-nowrap">
                              <div className="font-semibold text-[#0F172A]">{b.allocatedQty.toLocaleString()}</div>
                              {(b.remainingReadyQty > 0 || b.remainingInProductionQty > 0) && (
                                <div className="text-[11px] text-[#64748B]">
                                  {b.remainingReadyQty > 0 ? `${b.remainingReadyQty} ready` : ''}
                                  {b.remainingReadyQty > 0 && b.remainingInProductionQty > 0 ? ' · ' : ''}
                                  {b.remainingInProductionQty > 0 ? `${b.remainingInProductionQty} prod` : ''}
                                </div>
                              )}
                            </td>
                            <td className="px-2.5 py-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => toggleExpandedLine(l.id)}
                                aria-expanded={isExpanded}
                                title={isExpanded ? 'Hide line details' : 'Show packaging, CBM, weight & notes'}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-4 w-4" />
                                ) : (
                                  <ChevronRight className="h-4 w-4" />
                                )}
                              </button>
                            </td>
                          </tr>

                          {/* Inline Expandable Row Details (Packaging, CBM, Gross Weight, Remaining Qty & Notes) */}
                          {isExpanded && (
                            <tr className="bg-[#F8FAFD]">
                              <td colSpan={12} className="px-5 py-4 border-t border-[#EEF2F6]">
                                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
                                  <div className="space-y-1">
                                    <div className="font-semibold text-[#0F172A]">Packaging &amp; Measurements</div>
                                    <div className="font-mono-tabular text-[#334155]">
                                      Cartons: <b>{m.cartons}</b> ({l.units_per_carton} {l.unit}/ctn)
                                    </div>
                                    <div className="font-mono-tabular text-[#334155]">
                                      Volume: <b>{m.cbmText} CBM</b> ({l.carton_cbm || '0'}/ctn)
                                    </div>
                                    <div className="font-mono-tabular text-[#334155]">
                                      Weight: <b>{m.grossKgText} kg GW</b> · {m.netKgText} kg NW
                                    </div>
                                  </div>

                                  <div className="space-y-1">
                                    <div className="font-semibold text-[#0F172A]">Quantity &amp; Shipments</div>
                                    <div className="font-mono-tabular text-[#334155]">
                                      Ordered: <b>{b.orderedQty}</b> · Ready: <b className="text-[#15803D]">{b.readyQty}</b>
                                    </div>
                                    <div className="font-mono-tabular text-[#334155]">
                                      Allocated: <b className="text-[#1660F6]">{b.allocatedQty}</b> · Awaiting:{' '}
                                      <b>{b.remainingReadyQty}</b>
                                    </div>
                                    <div className="font-mono-tabular text-[#334155]">
                                      In Production: <b>{b.remainingInProductionQty}</b> · Received:{' '}
                                      <b>{b.receivedQty}</b>
                                    </div>
                                    {lineAllocs.length > 0 && (
                                      <div className="pt-1 flex flex-wrap gap-1.5">
                                        {lineAllocs.map((a) => {
                                          const shp = recordById?.get(a.shipment_id);
                                          return (
                                            <button
                                              key={a.id}
                                              type="button"
                                              disabled={!onOpenShipment}
                                              onClick={() => onOpenShipment && onOpenShipment(a.shipment_id)}
                                              className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-mono-tabular font-semibold text-[#1660F6] hover:bg-[#DBEAFE] disabled:opacity-75 cursor-pointer"
                                            >
                                              {shp?.reference || a.shipment_id}: {a.allocated_qty} {l.unit}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>

                                  <div className="space-y-1.5">
                                    <div className="font-semibold text-[#0F172A]">Confirmations</div>
                                    <div className="flex flex-col gap-1.5">
                                      <button
                                        type="button"
                                        disabled={isStaff || !canConfirm || lock.productionLocked}
                                        onClick={() =>
                                          onConfirmLines(po.id, [l.id], 'supplier', !l.supplier_confirmed)
                                        }
                                        className={`inline-flex items-center gap-1.5 text-left text-xs font-semibold ${
                                          l.supplier_confirmed ? 'text-[#15803D]' : 'text-[#A16207]'
                                        } disabled:opacity-75 cursor-pointer`}
                                      >
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                        Supplier: {l.supplier_confirmed ? 'Confirmed' : 'Pending'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={!isStaff || !canConfirm || lock.productionLocked}
                                        onClick={() =>
                                          onConfirmLines(po.id, [l.id], 'importer', !l.importer_confirmed)
                                        }
                                        className={`inline-flex items-center gap-1.5 text-left text-xs font-semibold ${
                                          l.importer_confirmed ? 'text-[#15803D]' : 'text-[#A16207]'
                                        } disabled:opacity-75 cursor-pointer`}
                                      >
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                        Importer: {l.importer_confirmed ? 'Confirmed' : 'Pending'}
                                      </button>
                                    </div>
                                    {lock.reason && (
                                      <div className="inline-flex items-center gap-1 text-[11px] text-[#64748B]">
                                        <Lock className="h-3 w-3" /> {lock.reason}
                                      </div>
                                    )}
                                  </div>

                                  <div className="space-y-1.5">
                                    <div className="font-semibold text-[#0F172A]">Supplier Notes</div>
                                    {canEditLineProd ? (
                                      <input
                                        value={l.supplier_notes || ''}
                                        onChange={(e) =>
                                          applyProductionUpdate(
                                            lines.map((item) =>
                                              item.id === l.id
                                                ? { ...item, supplier_notes: e.target.value }
                                                : item,
                                            ),
                                            `Updated supplier notes on ${l.internal_sku}`,
                                            false,
                                          )
                                        }
                                        placeholder="Production or packing note..."
                                        className="w-full rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                                      />
                                    ) : (
                                      <p className="text-[#475569]">{l.supplier_notes || 'No supplier notes.'}</p>
                                    )}
                                    {l.remarks && (
                                      <div className="text-[11px] text-[#64748B]">
                                        <span className="font-semibold">Importer remarks:</span> {l.remarks}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}

                    {pageLines.length === 0 && (
                      <tr>
                        <td colSpan={12} className="px-5 py-10">
                          <EmptyState
                            title="No matching line items"
                            description="Try clearing the search term or status filter to view all lines in this Purchase Order."
                          />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Footer for 100+ Lines */}
              {pageCount > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#475569]">
                  <span className="font-mono-tabular">
                    Showing {safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} of{' '}
                    {filtered.length} lines
                  </span>
                  <div className="flex items-center gap-2">
                    <SFButton
                      size="sm"
                      variant="secondary"
                      disabled={safePage === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                    >
                      Previous
                    </SFButton>
                    <span className="font-mono-tabular font-medium text-[#0F172A]">
                      Page {safePage + 1} / {pageCount}
                    </span>
                    <SFButton
                      size="sm"
                      variant="secondary"
                      disabled={safePage >= pageCount - 1}
                      onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                    >
                      Next
                    </SFButton>
                  </div>
                </div>
              )}
            </SurfaceCard>

            {/* Bottom 2-Column Compact Summary Strip: Order Details + Linked Customs Documents */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
              <SurfaceCard className="p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[15px] font-bold text-[#0F172A]">Order Details</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('details')}
                      className="text-xs font-semibold text-[#1660F6] hover:underline cursor-pointer"
                    >
                      Edit details
                    </button>
                  </div>
                  <dl className="divide-y divide-[#F1F5F9] text-[13px]">
                    <div className="grid grid-cols-3 gap-3 py-2">
                      <dt className="text-[#64748B]">Invoice No</dt>
                      <dd className="col-span-2 font-mono-tabular font-semibold text-[#0F172A]">
                        {invoiceMeta.invoice_no}
                      </dd>
                    </div>
                    <div className="grid grid-cols-3 gap-3 py-2">
                      <dt className="text-[#64748B]">Incoterms</dt>
                      <dd className="col-span-2 font-semibold text-[#0F172A]">{invoiceMeta.incoterms}</dd>
                    </div>
                    <div className="grid grid-cols-3 gap-3 py-2">
                      <dt className="text-[#64748B]">POL (Port of Loading)</dt>
                      <dd className="col-span-2 font-semibold text-[#0F172A]">{invoiceMeta.pol}</dd>
                    </div>
                    <div className="grid grid-cols-3 gap-3 py-2">
                      <dt className="text-[#64748B]">POD (Port of Discharge)</dt>
                      <dd className="col-span-2 font-semibold text-[#0F172A]">{invoiceMeta.pod}</dd>
                    </div>
                    <div className="grid grid-cols-3 gap-3 py-2">
                      <dt className="text-[#64748B]">Payment Terms</dt>
                      <dd className="col-span-2 font-medium text-[#334155]">{invoiceMeta.payment_terms}</dd>
                    </div>
                  </dl>
                </div>
              </SurfaceCard>

              <SurfaceCard className="p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[15px] font-bold text-[#0F172A]">Linked Customs Documents</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('documents')}
                      className="text-xs font-semibold text-[#1660F6] hover:underline cursor-pointer"
                    >
                      View all ({linkedCustomDocs.length})
                    </button>
                  </div>

                  {linkedCustomDocs.length > 0 ? (
                    <div className="space-y-2.5">
                      {linkedCustomDocs.slice(0, 3).map((doc) => {
                        const sourceRec = recordById?.get(doc.record_id);
                        return (
                          <div
                            key={doc.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] px-3.5 py-3 text-xs"
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <FileText className="h-4 w-4 text-[#1660F6] shrink-0 mt-0.5" />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-[#0F172A]">{doc.doc_category}</span>
                                  <StatusBadge status={doc.review_status} />
                                </div>
                                <div className="truncate text-[#334155] mt-0.5 font-medium">{doc.doc_title}</div>
                                <div className="font-mono-tabular text-[11px] text-[#64748B] truncate">
                                  {doc.filename}
                                  {sourceRec && sourceRec.id !== po.id ? ` · via ${sourceRec.reference}` : ''}
                                </div>
                              </div>
                            </div>

                            {onOpenCustomDoc && (
                              <SFButton
                                size="sm"
                                variant="secondary"
                                onClick={() => onOpenCustomDoc(doc.id, po.id)}
                              >
                                <Eye className="h-3.5 w-3.5" /> Open
                              </SFButton>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-5 text-center text-xs text-[#64748B]">
                      No customs documents linked to {po.reference} or its shipments yet.
                    </div>
                  )}
                </div>

                {onViewAllCustomDocs && (
                  <div className="pt-1 flex justify-end">
                    <SFButton size="sm" variant="outlineBlue" onClick={() => onViewAllCustomDocs(po.id)}>
                      <span>Open in Customs Docs</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </SFButton>
                  </div>
                )}
              </SurfaceCard>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 2: PRODUCTION & READINESS                                   */}
        {/* =============================================================== */}
        {activeTab === 'production' && (
          <div className="space-y-5">
            {/* Live Readiness & Confirmation Metrics */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-4">
                <div className="text-xs font-medium text-[#64748B]">In Production</div>
                <div className="mt-1.5 text-xl font-bold font-mono-tabular text-[#A16207]">
                  {pipelineTotals.totalInProduction.toLocaleString()}
                </div>
                <div className="text-[11px] text-[#64748B] mt-0.5">Remaining units not yet ready</div>
              </div>

              <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-4">
                <div className="text-xs font-medium text-[#64748B]">Received</div>
                <div className="mt-1.5 text-xl font-bold font-mono-tabular text-[#15803D]">
                  {pipelineTotals.totalReceived.toLocaleString()}
                </div>
                <div className="text-[11px] text-[#64748B] mt-0.5">
                  of {summary.totalQty.toLocaleString()} ordered units
                </div>
              </div>

              <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-4">
                <div className="text-xs font-medium text-[#64748B]">Supplier Confirmed</div>
                <div className="mt-1.5 text-xl font-bold font-mono-tabular text-[#0F172A]">
                  {summary.supplierConfirmedCount} / {lines.length}
                </div>
                <div className="text-[11px] text-[#64748B] mt-0.5">Lines confirmed by supplier</div>
              </div>

              <div className="rounded-2xl border border-[#E2E8F0] bg-white px-5 py-4">
                <div className="text-xs font-medium text-[#64748B]">Importer Confirmed</div>
                <div className="mt-1.5 text-xl font-bold font-mono-tabular text-[#0F172A]">
                  {summary.importerConfirmedCount} / {lines.length}
                </div>
                <div className="text-[11px] text-[#64748B] mt-0.5">Lines confirmed by importer</div>
              </div>
            </div>

            <SurfaceCard className="p-5 space-y-5">
              {renderNextActionBanner()}

              {/* Grouped Production & Readiness Actions */}
              {canEditProduction && (
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Factory className="h-4 w-4 text-[#1660F6]" />
                      <h2 className="text-sm font-bold text-[#0F172A]">
                        Production &amp; Readiness Actions (
                        {selectedEditableLineIds.length > 0
                          ? `${selectedEditableLineIds.length} selected`
                          : `All ${pipelineTotals.editableLineCount} open lines`}
                        )
                      </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <label className="inline-flex items-center gap-1.5 text-[#475569] font-medium">
                        Est. Completion:
                        <input
                          type="date"
                          disabled={pipelineTotals.editableLineCount === 0}
                          value={bulkEstDate}
                          onChange={(e) => setBulkEstDate(e.target.value)}
                          className="rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1.5 text-xs font-mono-tabular disabled:opacity-50"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-[#475569] font-medium">
                        Progress %:
                        <input
                          type="number"
                          min="0"
                          max="100"
                          disabled={pipelineTotals.editableLineCount === 0}
                          value={bulkProgress}
                          onChange={(e) => setBulkProgress(e.target.value)}
                          className="w-16 rounded-lg border border-[#D5DFEC] bg-white px-2 py-1.5 text-xs font-mono-tabular text-right disabled:opacity-50"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <SFButton
                      size="sm"
                      variant="secondary"
                      disabled={pipelineTotals.editableLineCount === 0}
                      onClick={() => handleBulkProductionAction('po_confirmed')}
                    >
                      Confirm PO Receipt
                    </SFButton>
                    <SFButton
                      size="sm"
                      variant="secondary"
                      disabled={pipelineTotals.editableLineCount === 0}
                      onClick={() => handleBulkProductionAction('in_production')}
                    >
                      <Factory className="h-3.5 w-3.5 text-[#A16207]" />
                      Mark In Production
                    </SFButton>
                    <SFButton
                      size="sm"
                      variant="secondary"
                      disabled={pipelineTotals.editableLineCount === 0}
                      onClick={() => handleBulkProductionAction('production_completed')}
                    >
                      Mark Production Completed
                    </SFButton>
                    <SFButton
                      size="sm"
                      variant="success"
                      disabled={pipelineTotals.editableLineCount === 0}
                      onClick={() => handleBulkProductionAction('ready_to_ship')}
                    >
                      <PackageCheck className="h-3.5 w-3.5" />
                      Confirm Ready Quantity
                    </SFButton>
                    <SFButton
                      size="sm"
                      variant="primary"
                      disabled={pipelineTotals.totalRemainingReady <= 0}
                      onClick={() => handleBulkProductionAction('move_to_shipments')}
                    >
                      <Truck className="h-3.5 w-3.5" />
                      Move Ready Items to Shipments
                    </SFButton>
                    {canConsolidateFreight && onOpenConsolidateFreight && (
                      <SFButton
                        size="sm"
                        variant="outlineBlue"
                        disabled={pipelineTotals.totalRemainingReady <= 0}
                        title={
                          pipelineTotals.totalRemainingReady <= 0
                            ? 'Confirm Ready Quantity on at least one line before adding to a booked shipment'
                            : 'Add ready-to-ship SKU quantities to an existing Booked sea container or air freight shipment'
                        }
                        onClick={handleOpenAddToBookedShipment}
                      >
                        <Ship className="h-3.5 w-3.5" />
                        <Plane className="h-3.5 w-3.5" />
                        Add to Booked Shipment ({pipelineTotals.readyLineCount})
                      </SFButton>
                    )}
                  </div>

                  {prodNotice && <SFBanner tone="info">{prodNotice}</SFBanner>}

                  {supplierLocked && (
                    <p className="text-[11px] text-[#64748B]">
                      Approved unit prices and ordered quantities are locked. Update production progress, enter partial
                      or full Ready Qty per SKU, and move ready units to Shipments while remaining units stay in
                      production.
                    </p>
                  )}
                </div>
              )}

              {/* Per-Line Readiness, Progress & Confirmation Table */}
              <div className="sf-table-scroll max-h-[540px] overflow-y-auto rounded-xl border border-[#E2E8F0]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[#F6F8FC] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="px-3 py-3 w-9">
                        <input
                          type="checkbox"
                          aria-label="Select all lines in Production & Readiness"
                          checked={lines.length > 0 && lines.every((l) => selectedIds.has(l.id))}
                          onChange={(e) =>
                            setSelectedIds(e.target.checked ? new Set(lines.map((l) => l.id)) : new Set())
                          }
                        />
                      </th>
                      <th className="px-3 py-3">SKU &amp; Product</th>
                      <th className="px-3 py-3 whitespace-nowrap">Status</th>
                      <th className="px-3 py-3 whitespace-nowrap">Est. Completion</th>
                      <th className="px-3 py-3 text-right whitespace-nowrap">Progress %</th>
                      <th className="px-3 py-3 text-right whitespace-nowrap">Ordered</th>
                      <th className="px-3 py-3 text-right whitespace-nowrap">Ready Qty</th>
                      <th className="px-3 py-3 text-right whitespace-nowrap">Alloc / Recv</th>
                      <th className="px-3 py-3">Supplier Notes</th>
                      <th className="px-3 py-3 whitespace-nowrap">Confirmations</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] bg-white">
                    {lines.map((l) => {
                      const b = lineBreakdownById.get(l.id) || getPOLineQuantityBreakdown(l, allocations);
                      const effStatus = derivePOLineStatus(l, allocations);
                      const lock = lineLockById.get(l.id) || isPOLineLockedForEdit(po, l, allocations);
                      const canEditLineProd = canEditProduction && !lock.productionLocked;
                      const readyLocked = !canEditLineProd || (b.orderedQty > 0 && b.allocatedQty >= b.orderedQty);

                      return (
                        <tr key={l.id} className="hover:bg-[#F8FAFD]">
                          <td className="px-3 py-2.5">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(l.id)}
                              onChange={() => toggleLine(l.id)}
                            />
                          </td>
                          <td className="px-3 py-2.5 min-w-[180px]">
                            <div className="font-mono-tabular font-semibold text-[#0F172A]">{l.internal_sku}</div>
                            <div className="text-[11px] text-[#475569] truncate max-w-[220px]">
                              {l.name}
                              {l.supplier_sku ? ` · ${l.supplier_sku}` : ''}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {canEditLineProd ? (
                              <select
                                value={effStatus}
                                onChange={(e) => {
                                  const nextSt = e.target.value as POLineStatus;
                                  const ordered = parsePositiveQty(l.quantity);
                                  const nextReady =
                                    nextSt === 'Ready to Ship' && parseNonNegativeQty(l.ready_qty) <= 0
                                      ? String(ordered)
                                      : l.ready_qty;
                                  applyProductionUpdate(
                                    lines.map((item) =>
                                      item.id === l.id
                                        ? {
                                            ...item,
                                            production_status: nextSt,
                                            ready_qty: nextReady,
                                            moved_to_shipments:
                                              nextSt === 'Ready to Ship' ? true : item.moved_to_shipments,
                                          }
                                        : item,
                                    ),
                                    `Changed ${l.internal_sku} production status to ${nextSt}`,
                                    true,
                                    `${l.internal_sku}: ${effStatus} -> ${nextSt}`,
                                  );
                                }}
                                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${prodSelectClass(effStatus)}`}
                              >
                                {PO_LINE_STATUSES.map((st) => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <StatusBadge status={effStatus} />
                                <span className="inline-flex items-center gap-0.5 text-[10px] text-[#64748B]">
                                  <Lock className="h-3 w-3" /> Read-only
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {canEditLineProd ? (
                              <input
                                type="date"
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
                                className="w-32 rounded-lg border border-[#D5DFEC] px-2 py-1 text-[11px] font-mono-tabular"
                              />
                            ) : (
                              <span className="font-mono-tabular text-[#475569]">
                                {l.est_completion_date ? formatCalendarDate(l.est_completion_date) : '—'}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            {canEditLineProd ? (
                              <input
                                type="number"
                                min="0"
                                max="100"
                                value={l.production_progress ?? (b.readyQty >= b.orderedQty ? 100 : 0)}
                                onChange={(e) => {
                                  const nextProg = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                  applyProductionUpdate(
                                    lines.map((item) =>
                                      item.id === l.id ? { ...item, production_progress: nextProg } : item,
                                    ),
                                    `Updated production progress on ${l.internal_sku} to ${nextProg}%`,
                                    false,
                                  );
                                }}
                                className="w-14 rounded-lg border border-[#D5DFEC] px-1.5 py-1 text-right font-mono-tabular text-[11px]"
                              />
                            ) : (
                              <span className="font-mono-tabular text-[#475569]">
                                {l.production_progress ?? (b.readyQty >= b.orderedQty ? 100 : 0)}%
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                            {b.orderedQty.toLocaleString()} {l.unit}
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            {!readyLocked ? (
                              <input
                                type="number"
                                min={b.allocatedQty}
                                max={b.orderedQty}
                                step="any"
                                value={l.ready_qty !== undefined ? l.ready_qty : String(b.readyQty)}
                                onChange={(e) => handleReadyQtyChange(l, e.target.value)}
                                className="w-16 rounded-lg border border-[#D5DFEC] px-2 py-1 text-right font-mono-tabular text-[11px]"
                              />
                            ) : (
                              <span className="font-mono-tabular font-semibold text-[#15803D]">
                                {b.readyQty.toLocaleString()}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap">
                            <span className="font-semibold text-[#1660F6]">{b.allocatedQty.toLocaleString()}</span>
                            <span className="text-[#94A3B8]"> / </span>
                            <span className="text-[#15803D]">{b.receivedQty.toLocaleString()}</span>
                          </td>
                          <td className="px-3 py-2.5 min-w-[150px]">
                            {canEditLineProd ? (
                              <input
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
                                className="w-full rounded-lg border border-[#D5DFEC] px-2 py-1 text-[11px]"
                              />
                            ) : (
                              <span className="text-[#475569]">{l.supplier_notes || '—'}</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-[11px]">
                            <div className="flex flex-col gap-0.5">
                              <button
                                type="button"
                                disabled={isStaff || !canConfirm || lock.productionLocked}
                                onClick={() => onConfirmLines(po.id, [l.id], 'supplier', !l.supplier_confirmed)}
                                className={`text-left font-semibold ${
                                  l.supplier_confirmed ? 'text-[#15803D]' : 'text-[#A16207]'
                                } disabled:opacity-75 cursor-pointer`}
                              >
                                Sup: {l.supplier_confirmed ? 'OK' : 'Pending'}
                              </button>
                              <button
                                type="button"
                                disabled={!isStaff || !canConfirm || lock.productionLocked}
                                onClick={() => onConfirmLines(po.id, [l.id], 'importer', !l.importer_confirmed)}
                                className={`text-left font-semibold ${
                                  l.importer_confirmed ? 'text-[#15803D]' : 'text-[#A16207]'
                                } disabled:opacity-75 cursor-pointer`}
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

              {/* Linked Shipments Section */}
              {linkedShipments.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-[#EEF2F6]">
                  <h3 className="text-sm font-bold text-[#0F172A]">
                    Linked Shipments ({linkedShipments.length})
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {linkedShipments.map((shp) => (
                      <div
                        key={shp.shipmentId}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] px-4 py-3 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-tabular font-bold text-[#0F172A]">{shp.reference}</span>
                            <StatusBadge status={shp.status} />
                            <span className="text-[#64748B]">{shp.freightMode}</span>
                          </div>
                          <div className="font-mono-tabular text-[#475569]">
                            {shp.allocatedUnits.toLocaleString()} units · {shp.cartons} ctns · {shp.cbm.toFixed(4)} CBM
                            ({shp.lineCount} {shp.lineCount === 1 ? 'SKU' : 'SKUs'})
                          </div>
                        </div>
                        {onOpenShipment && (
                          <SFButton
                            size="sm"
                            variant="outlineBlue"
                            onClick={() => onOpenShipment(shp.shipmentId)}
                          >
                            <span>View Shipment</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </SFButton>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </SurfaceCard>
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 3: ORDER DETAILS (COMMERCIAL TERMS + MESSAGES & AUDIT LOG)  */}
        {/* =============================================================== */}
        {activeTab === 'details' && (
          <div className="space-y-5">
            <SurfaceCard className="p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EEF2F6] pb-3">
                <div>
                  <h2 className="text-[15px] font-bold text-[#0F172A]">Commercial &amp; Shipping Terms</h2>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Used on generated Commercial Invoice PDF and Packing List PDF documents for {po.reference}.
                  </p>
                </div>
                <span className="font-mono-tabular text-xs text-[#64748B]">
                  Created {formatDateTimeInTimezone(po.created_at, viewerTimezone)}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                <label className="block font-medium text-[#475569]">
                  Invoice Number
                  <input
                    value={invoiceMeta.invoice_no}
                    onChange={(e) => setInvoiceMeta({ ...invoiceMeta, invoice_no: e.target.value })}
                    className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3 py-2 font-mono-tabular text-[13px] text-[#0F172A]"
                  />
                </label>

                <label className="block font-medium text-[#475569]">
                  Invoice Date
                  <input
                    type="date"
                    value={invoiceMeta.invoice_date}
                    onChange={(e) => setInvoiceMeta({ ...invoiceMeta, invoice_date: e.target.value })}
                    className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3 py-2 font-mono-tabular text-[13px] text-[#0F172A]"
                  />
                </label>

                <label className="block font-medium text-[#475569]">
                  Incoterms
                  <input
                    value={invoiceMeta.incoterms}
                    onChange={(e) => setInvoiceMeta({ ...invoiceMeta, incoterms: e.target.value })}
                    className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3 py-2 text-[13px] text-[#0F172A]"
                  />
                </label>

                <label className="block font-medium text-[#475569]">
                  Port of Loading (POL)
                  <input
                    value={invoiceMeta.pol}
                    onChange={(e) => setInvoiceMeta({ ...invoiceMeta, pol: e.target.value })}
                    className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3 py-2 text-[13px] text-[#0F172A]"
                  />
                </label>

                <label className="block font-medium text-[#475569]">
                  Port of Discharge (POD)
                  <input
                    value={invoiceMeta.pod}
                    onChange={(e) => setInvoiceMeta({ ...invoiceMeta, pod: e.target.value })}
                    className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3 py-2 text-[13px] text-[#0F172A]"
                  />
                </label>

                <label className="block font-medium text-[#475569]">
                  Consignee
                  <input
                    value={invoiceMeta.consignee}
                    onChange={(e) => setInvoiceMeta({ ...invoiceMeta, consignee: e.target.value })}
                    className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3 py-2 text-[13px] text-[#0F172A]"
                  />
                </label>

                <label className="block font-medium text-[#475569] md:col-span-2 lg:col-span-3">
                  Full Payment Terms
                  <input
                    value={invoiceMeta.payment_terms}
                    onChange={(e) => setInvoiceMeta({ ...invoiceMeta, payment_terms: e.target.value })}
                    className="mt-1.5 w-full rounded-xl border border-[#D5DFEC] bg-white px-3 py-2 text-[13px] text-[#0F172A]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-[#EEF2F6] text-xs">
                <div>
                  <div className="text-[#64748B]">PO Reference</div>
                  <div className="mt-1 font-mono-tabular font-semibold text-[#0F172A]">{po.reference}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Supplier</div>
                  <div className="mt-1 font-semibold text-[#0F172A]">{supplier?.name || '—'}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Currency</div>
                  <div className="mt-1 font-mono-tabular font-semibold text-[#0F172A]">{po.currency}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Last Updated</div>
                  <div className="mt-1 font-mono-tabular text-[#334155]">
                    {formatDateTimeInTimezone(po.updated_at, viewerTimezone)}
                  </div>
                </div>
              </div>
            </SurfaceCard>

            {/* Messages & Automatic Activity History */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
              <SurfaceCard className="p-5 flex flex-col justify-between space-y-3">
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <MessageSquare className="h-4 w-4 text-[#1660F6]" />
                    <h3 className="text-sm font-bold text-[#0F172A]">Messages ({messages.length})</h3>
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-2 rounded-xl border border-[#E2E8F0] p-3 bg-[#F8FAFC]">
                    {messages.map((m) => (
                      <div key={m.id} className="rounded-xl bg-white border border-[#E2E8F0] p-3 text-xs">
                        <div className="font-semibold text-[#0F172A]">
                          {m.author_name} ·{' '}
                          <span className="font-normal font-mono-tabular text-[#64748B]">
                            {formatDateTimeInTimezone(m.created_at, viewerTimezone)}
                          </span>
                        </div>
                        <p className="mt-1 text-[#334155]">{m.body}</p>
                      </div>
                    ))}
                    {messages.length === 0 && (
                      <p className="text-xs text-[#64748B] py-4 text-center">No messages on this PO yet.</p>
                    )}
                  </div>
                </div>

                {canChat && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!msgText.trim()) return;
                      onSendMessage(po.id, msgText.trim());
                      setMsgText('');
                    }}
                    className="flex gap-2 pt-1"
                  >
                    <input
                      value={msgText}
                      onChange={(e) => setMsgText(e.target.value)}
                      placeholder="Write message to supplier/team..."
                      className="flex-1 rounded-xl border border-[#D5DFEC] bg-white px-3 py-2 text-xs text-[#0F172A]"
                    />
                    <SFButton type="submit" size="sm" variant="primary" disabled={!msgText.trim()}>
                      Send
                    </SFButton>
                  </form>
                )}
              </SurfaceCard>

              <SurfaceCard className="p-5 space-y-3">
                <h3 className="text-sm font-bold text-[#0F172A]">
                  Automatic Activity History ({poActivity.length})
                </h3>
                <div className="max-h-72 overflow-y-auto space-y-2 rounded-xl border border-[#E2E8F0] p-3 bg-[#F8FAFC] text-xs">
                  {poActivity.map((a) => (
                    <div key={a.id} className="rounded-xl bg-white border border-[#E2E8F0] p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#64748B]">
                        <span className="font-semibold text-[#0F172A]">
                          {a.actor_name} · {a.actor_role}
                          {a.actor_country ? ` (${a.actor_country})` : ''}
                        </span>
                        <span className="font-mono-tabular">
                          {formatDateTimeInTimezone(a.happened_at, viewerTimezone)}
                        </span>
                      </div>
                      {a.actor_local_datetime && (
                        <div className="text-[10px] font-mono-tabular text-[#64748B] mt-0.5">
                          Actor Country Time: {a.actor_local_datetime}
                        </div>
                      )}
                      <div className="mt-1 text-[#334155]">{a.summary}</div>
                    </div>
                  ))}
                  {poActivity.length === 0 && (
                    <p className="text-xs text-[#64748B] py-4 text-center">No activity recorded yet.</p>
                  )}
                </div>
              </SurfaceCard>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* TAB 4: DOCUMENTS (DIRECT PO + LINKED SHIPMENT FILES)            */}
        {/* =============================================================== */}
        {activeTab === 'documents' && (
          <SurfaceCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F6] pb-3.5">
              <div>
                <h2 className="text-[15px] font-bold text-[#0F172A]">
                  PO &amp; Shipment Documents ({linkedCustomDocs.length})
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Files uploaded directly to {po.reference} and documents linked through its shipments.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onViewAllCustomDocs && (
                  <SFButton size="sm" variant="outlineBlue" onClick={() => onViewAllCustomDocs(po.id)}>
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>Open in Customs Docs</span>
                    <ExternalLink className="h-3 w-3" />
                  </SFButton>
                )}
              </div>
            </div>

            {docDownloadError && <SFBanner tone="error">{docDownloadError}</SFBanner>}

            {linkedCustomDocs.length > 0 ? (
              <div className="sf-table-scroll rounded-xl border border-[#E2E8F0]">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="bg-[#F6F8FC] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="px-4 py-3">Document</th>
                      <th className="px-4 py-3">Source</th>
                      <th className="px-4 py-3">Uploaded</th>
                      <th className="px-4 py-3">Approval Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] bg-white">
                    {linkedCustomDocs.map((doc) => {
                      const sourceRec = recordById?.get(doc.record_id);
                      const isFromShipment = Boolean(sourceRec && sourceRec.id !== po.id);
                      return (
                        <tr key={doc.id} className="hover:bg-[#F8FAFD]">
                          <td className="px-4 py-3 min-w-[240px]">
                            <div className="flex items-start gap-2.5">
                              <FileText className="h-4 w-4 text-[#1660F6] shrink-0 mt-0.5" />
                              <div className="min-w-0">
                                <div className="font-semibold text-[#0F172A]">{doc.doc_category}</div>
                                <div className="text-xs text-[#334155] truncate max-w-[320px]">{doc.doc_title}</div>
                                <div className="font-mono-tabular text-[11px] text-[#64748B] truncate max-w-[320px]">
                                  {doc.filename}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-xs">
                            {isFromShipment && sourceRec ? (
                              onOpenShipment ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenShipment(sourceRec.id)}
                                  className="inline-flex items-center gap-1 font-mono-tabular font-semibold text-[#1660F6] hover:underline cursor-pointer"
                                >
                                  via {sourceRec.reference}
                                  <ExternalLink className="h-3 w-3" />
                                </button>
                              ) : (
                                <span className="font-mono-tabular font-medium text-[#334155]">
                                  via {sourceRec.reference}
                                </span>
                              )
                            ) : (
                              <span className="font-mono-tabular text-[#475569]">Direct ({po.reference})</span>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-xs text-[#475569]">
                            <div className="font-medium text-[#0F172A]">{doc.uploaded_by}</div>
                            <div className="font-mono-tabular text-[11px] text-[#64748B]">
                              {formatDateTimeInTimezone(doc.uploaded_at, viewerTimezone)}
                            </div>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <StatusBadge status={doc.review_status} />
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {onOpenCustomDoc && (
                                <SFButton
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => onOpenCustomDoc(doc.id, po.id)}
                                >
                                  <Eye className="h-3.5 w-3.5" /> Open
                                </SFButton>
                              )}
                              <SFButton
                                size="sm"
                                variant="secondary"
                                onClick={() => void handleDownloadDocument(doc)}
                              >
                                <Download className="h-3.5 w-3.5" /> Download
                              </SFButton>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                icon={<FolderOpen className="h-6 w-6" />}
                title="No linked customs documents yet"
                description={`Upload or review documents for ${po.reference} and its shipments in Customs Docs.`}
                action={
                  onViewAllCustomDocs ? (
                    <SFButton size="sm" variant="outlineBlue" onClick={() => onViewAllCustomDocs(po.id)}>
                      Open in Customs Docs
                    </SFButton>
                  ) : undefined
                }
              />
            )}

            {/* Quick Generated PO Exports Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-xs">
              <div className="font-medium text-[#334155]">
                Generate live commercial exports for <span className="font-mono-tabular font-semibold">{po.reference}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SFButton size="sm" variant="secondary" onClick={() => handleExportCSV('all')}>
                  <FileSpreadsheet className="h-3.5 w-3.5" /> CSV (All)
                </SFButton>
                <SFButton size="sm" variant="secondary" onClick={handleExportCommercialInvoice}>
                  <FileText className="h-3.5 w-3.5" /> Commercial Invoice PDF
                </SFButton>
                <SFButton size="sm" variant="secondary" onClick={handleExportPackingList}>
                  <FileText className="h-3.5 w-3.5" /> Packing List PDF
                </SFButton>
              </div>
            </div>
          </SurfaceCard>
        )}
      </div>
    </div>
  );
};
