import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ClipboardCheck,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Info,
  MapPin,
  PackagePlus,
  Plane,
  ShieldAlert,
  ShieldCheck,
  Ship,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { calculateFreightConsolidationSummary, calculateLineMetrics } from '../lib/calculations';
import { buildDraftBillOfLadingXlsx, triggerBytesDownload } from '../lib/excelBL';
import {
  exportShipmentCommercialInvoiceCSV,
  exportShipmentCommercialInvoicePDF,
  exportShipmentPackingCSV,
  exportShipmentPackingListPDF,
} from '../lib/exports';
import {
  getAirFreightTrackingUrl,
  getMarineTrafficContainerUrl,
  getMarineTrafficEmbedUrl,
  getMarineTrafficVesselUrl,
} from '../lib/marineTraffic';
import {
  CONTAINER_WORKFLOW_STATUSES,
  calculateContainerUtilisation,
  groupShipmentAllocationsForInvoices,
  isShipmentInDraftPlanning,
  isShipmentLockedForEdits,
  parseNonNegativeQty,
  parsePositiveQty,
} from '../lib/procurementWorkflow';
import { formatDateTimeInTimezone, NZ_TIMEZONE } from '../lib/timezone';
import type {
  ContainerRecord,
  CustomDocument,
  FreightMode,
  POLine,
  SFRecord,
  ShipmentAllocation,
  Supplier,
} from '../lib/types';

export interface ReceivingLineDraft {
  allocationId: string;
  poId: string;
  poLineId: string;
  receivedQty: number;
  damagedQty: number;
  missingQty: number;
  wrongItemQty: number;
  notes: string;
}

interface ShipmentModalProps {
  shipment: SFRecord;
  supplier: Supplier | undefined;
  suppliers?: Supplier[];
  supplierPOs: SFRecord[];
  allDraftShipments?: SFRecord[];
  allocations: ShipmentAllocation[];
  linkedCustomDocs?: CustomDocument[];
  recordById?: Map<string, SFRecord>;
  isStaff: boolean;
  canShip: boolean;
  canConfirm: boolean;
  viewerTimezone?: string;
  onClose: () => void;
  onOpenCustomDoc?: (docId: string, recordId: string) => void;
  onViewAllCustomDocs?: (recordId: string) => void;
  onAddAllocation: (alloc: Omit<ShipmentAllocation, 'id' | 'created_at' | 'created_by'>) => void;
  onDeleteAllocation?: (allocationId: string) => void;
  onTransferAllocation?: (allocationId: string, targetShipmentId: string) => Promise<void> | void;
  onAddContainer: (container: Omit<ContainerRecord, 'id'>) => void;
  onUpdateShipmentMeta?: (
    shipmentId: string,
    patch: {
      freight_mode: FreightMode;
      vessel: string;
      voyage?: string;
      vessel_imo?: string;
      vessel_mmsi?: string;
      shipping_line?: string;
      booking_ref?: string;
      bill_of_lading?: string;
      seal_no?: string;
      tracking_link?: string;
      carrier_name: string;
      tracking_number: string;
      flight_number: string;
      pol: string;
      pod: string;
      final_destination?: string;
      etd?: string;
      eta: string;
      atd?: string;
      status: string;
    },
  ) => void;
  onConfirmContainerDetails?: (shipmentId: string, party: 'importer' | 'supplier', confirmed: boolean) => Promise<void> | void;
  onTogglePackingVerified?: (shipmentId: string, verified: boolean) => Promise<void> | void;
  onGenerateDraftBL?: (shipment: SFRecord) => Promise<void> | void;
  onConfirmGoodsReceived?: (shipmentId: string, lines: ReceivingLineDraft[]) => Promise<void> | void;
  onRaiseClaimFromReceiving?: (payload: {
    poId: string;
    supplierId: string;
    sku: string;
    productName: string;
    damagedQty: number;
    missingQty: number;
    wrongQty: number;
    shipmentRef: string;
  }) => void;
}

export const ShipmentModal: React.FC<ShipmentModalProps> = ({
  shipment,
  supplier,
  suppliers = [],
  supplierPOs,
  allDraftShipments = [],
  allocations,
  linkedCustomDocs = [],
  recordById,
  isStaff,
  canShip,
  canConfirm,
  viewerTimezone = NZ_TIMEZONE,
  onClose,
  onOpenCustomDoc,
  onViewAllCustomDocs,
  onAddAllocation,
  onDeleteAllocation,
  onTransferAllocation,
  onAddContainer,
  onUpdateShipmentMeta,
  onConfirmContainerDetails,
  onTogglePackingVerified,
  onGenerateDraftBL,
  onConfirmGoodsReceived,
  onRaiseClaimFromReceiving,
}) => {
  const [freightModeInput, setFreightModeInput] = useState<FreightMode>(shipment.freight_mode || 'Container');
  const [vesselInput, setVesselInput] = useState(shipment.vessel || '');
  const [voyageInput, setVoyageInput] = useState(shipment.voyage || '');
  const [vesselImoInput, setVesselImoInput] = useState(shipment.vessel_imo || '');
  const [vesselMmsiInput, setVesselMmsiInput] = useState(shipment.vessel_mmsi || '');
  const [shippingLineInput, setShippingLineInput] = useState(shipment.shipping_line || '');
  const [bookingRefInput, setBookingRefInput] = useState(shipment.booking_ref || '');
  const [blNoInput, setBlNoInput] = useState(shipment.bill_of_lading || shipment.draft_bl_number || '');
  const [sealNoInput, setSealNoInput] = useState(shipment.seal_no || shipment.containers?.[0]?.seal_no || '');
  const [trackingLinkInput, setTrackingLinkInput] = useState(shipment.tracking_link || '');
  const [carrierInput, setCarrierInput] = useState(shipment.carrier_name || '');
  const [trackingInput, setTrackingInput] = useState(shipment.tracking_number || '');
  const [flightInput, setFlightInput] = useState(shipment.flight_number || '');
  const [polInput, setPolInput] = useState(shipment.pol || '');
  const [podInput, setPodInput] = useState(shipment.pod || '');
  const [finalDestInput, setFinalDestInput] = useState(shipment.final_destination || '');
  const [etdInput, setEtdInput] = useState(shipment.etd || '');
  const [etaInput, setEtaInput] = useState(shipment.eta || '');
  const [atdInput, setAtdInput] = useState(shipment.atd || '');
  const [statusInput, setStatusInput] = useState(shipment.status || 'Draft');
  const [showMarineMap, setShowMarineMap] = useState(false);
  const [downloadingBL, setDownloadingBL] = useState(false);
  const [receivingSaving, setReceivingSaving] = useState(false);
  const [confirmBlockMsg, setConfirmBlockMsg] = useState('');

  const isAirFreight = freightModeInput === 'Air Freight';
  const lockedForEdits = isShipmentLockedForEdits(shipment);

  const containers = shipment.containers || [];
  const allPOLines = useMemo(() => supplierPOs.flatMap((po) => po.po_lines || []), [supplierPOs]);
  const lineById = useMemo(() => new Map<string, POLine>(allPOLines.map((l) => [l.id, l])), [allPOLines]);
  const poById = useMemo(() => new Map(supplierPOs.map((p) => [p.id, p])), [supplierPOs]);
  const supplierById = useMemo(() => {
    const map = new Map(suppliers.map((s) => [s.id, s]));
    if (supplier) map.set(supplier.id, supplier);
    return map;
  }, [suppliers, supplier]);
  const containerById = useMemo(() => new Map(containers.map((c) => [c.id, c])), [containers]);

  const allocatedTotalByLine = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of allocations) {
      map.set(a.po_line_id, (map.get(a.po_line_id) || 0) + Number(a.allocated_qty || 0));
    }
    return map;
  }, [allocations]);

  const shipmentAllocations = useMemo(
    () => allocations.filter((a) => a.shipment_id === shipment.id),
    [allocations, shipment.id],
  );

  const utilisation = useMemo(
    () => calculateContainerUtilisation(shipment, shipmentAllocations, poById, lineById),
    [shipment, shipmentAllocations, poById, lineById],
  );

  const invoiceGroups = useMemo(
    () => groupShipmentAllocationsForInvoices(shipmentAllocations, poById, lineById, suppliers),
    [shipmentAllocations, poById, lineById, suppliers],
  );

  const otherDraftContainers = useMemo(
    () => allDraftShipments.filter((s) => s.id !== shipment.id && isShipmentInDraftPlanning(s)),
    [allDraftShipments, shipment.id],
  );

  // Per-allocation receiving inputs for Goods Receiving & Inspection
  const [receivingMap, setReceivingMap] = useState<
    Record<string, { received: string; damaged: string; missing: string; wrong: string; notes: string }>
  >(() => {
    const init: Record<string, { received: string; damaged: string; missing: string; wrong: string; notes: string }> = {};
    for (const a of shipmentAllocations) {
      init[a.id] = {
        received: a.received_qty ?? a.allocated_qty,
        damaged: a.damaged_qty ?? '0',
        missing: a.missing_qty ?? '0',
        wrong: a.wrong_item_qty ?? '0',
        notes: a.receiving_notes ?? '',
      };
    }
    return init;
  });

  const cargoSummary = useMemo(
    () =>
      calculateFreightConsolidationSummary(
        shipmentAllocations.map((a) => {
          const l = lineById.get(a.po_line_id);
          return {
            quantity: a.allocated_qty,
            units_per_carton: l?.units_per_carton || 1,
            cartons_override: a.cartons,
            carton_cbm: l?.carton_cbm || '0',
            carton_gross_kg: l?.carton_gross_kg || '0',
            carton_net_kg: l?.carton_net_kg || '0',
          };
        }),
      ),
    [shipmentAllocations, lineById],
  );

  const [selectedContainerId, setSelectedContainerId] = useState(containers[0]?.id || '');
  const [selectedLineId, setSelectedLineId] = useState(allPOLines[0]?.id || '');
  const [allocQty, setAllocQty] = useState('60');
  const [allocError, setAllocError] = useState('');
  const [newContainerNo, setNewContainerNo] = useState('');
  const [newContainerSize, setNewContainerSize] = useState('40HC (High Cube)');

  const selectedLine = lineById.get(selectedLineId);
  const remainingForSelected = selectedLine
    ? Math.max(0, Number(selectedLine.quantity) - (allocatedTotalByLine.get(selectedLine.id) || 0))
    : 0;

  const bothConfirmed = Boolean(shipment.importer_confirmed && shipment.supplier_confirmed);

  const handleTriggerConfirm = (party: 'importer' | 'supplier', nextVal: boolean) => {
    setConfirmBlockMsg('');
    if (nextVal && utilisation.isOverloaded) {
      setConfirmBlockMsg(
        `Cannot confirm overloaded container (${utilisation.usedCbm.toFixed(2)}/${utilisation.maxCbm} CBM, ${utilisation.usedKg.toFixed(0)}/${utilisation.maxKg} kg). Reduce quantities or transfer items to another draft container first.`,
      );
      return;
    }
    if (nextVal && shipmentAllocations.length === 0) {
      setConfirmBlockMsg('Cannot confirm an empty container. Allocate at least one ready-to-ship SKU line first.');
      return;
    }
    if (onConfirmContainerDetails) {
      void onConfirmContainerDetails(shipment.id, party, nextVal);
    }
  };

  const buildShipmentExportRows = (allocs: ShipmentAllocation[]) =>
    allocs.map((a) => {
      const l = lineById.get(a.po_line_id);
      const po = poById.get(a.po_id);
      const qty = parsePositiveQty(a.allocated_qty);
      const price = parseNonNegativeQty(l?.unit_price);
      return {
        po_reference: po?.reference || a.po_id,
        internal_sku: l?.internal_sku || '',
        supplier_sku: l?.supplier_sku || '',
        name: l?.name || '',
        hs_code: l?.hs_code || '',
        country_of_origin: l?.country_of_origin || '',
        allocated_qty: qty,
        unit: l?.unit || 'pcs',
        unit_price: price,
        line_total: qty * price,
        cartons: a.cartons,
        cbm: Number(a.cbm || 0),
        gross_kg: Number(a.gross_kg || 0),
        net_kg: Number(a.net_kg || 0),
        container_no: a.container_id ? containerById.get(a.container_id)?.container_no : undefined,
      };
    });

  const handleAllocateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAllocError('');
    if (!selectedLine || (!isAirFreight && !selectedContainerId)) {
      setAllocError(isAirFreight ? 'Select a PO product line.' : 'Select a container and PO product line.');
      return;
    }
    const qty = Number(allocQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setAllocError('Quantity must be greater than zero.');
      return;
    }
    if (qty > remainingForSelected) {
      setAllocError(`Over-allocation blocked: only ${remainingForSelected} ${selectedLine.unit} remaining on ${selectedLine.internal_sku}.`);
      return;
    }
    const m = calculateLineMetrics({
      quantity: qty,
      unit_price: selectedLine.unit_price,
      units_per_carton: selectedLine.units_per_carton,
      carton_cbm: selectedLine.carton_cbm,
      carton_gross_kg: selectedLine.carton_gross_kg,
      carton_net_kg: selectedLine.carton_net_kg,
    });
    onAddAllocation({
      shipment_id: shipment.id,
      freight_mode: freightModeInput,
      container_id: isAirFreight ? null : selectedContainerId,
      po_id: selectedLine.po_id,
      po_line_id: selectedLine.id,
      allocated_qty: String(qty),
      cartons: m.cartons,
      cbm: m.cbmText,
      gross_kg: m.grossKgText,
      net_kg: m.netKgText,
    });
  };

  const handleDownloadDraftBL = async () => {
    setDownloadingBL(true);
    try {
      const result = await buildDraftBillOfLadingXlsx({
        shipment,
        supplier,
        containers,
        allocations: shipmentAllocations,
        poLines: allPOLines,
        purchaseOrders: supplierPOs,
      });
      triggerBytesDownload(
        result.filename,
        result.bytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      if (onGenerateDraftBL) await onGenerateDraftBL(shipment);
    } finally {
      setDownloadingBL(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
      <div className="max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
              <span className="inline-flex items-center gap-1 rounded bg-[#F1F5F9] px-2 py-0.5 font-semibold text-[#0F172A]">
                {isAirFreight ? <Plane className="h-3.5 w-3.5 text-[#1D5CF0]" /> : <Ship className="h-3.5 w-3.5 text-[#1D5CF0]" />}
                {freightModeInput}
              </span>
              <span className="font-mono-tabular font-semibold text-[#0F172A]">{shipment.reference}</span>
              <span aria-hidden="true">·</span>
              <span>{supplier?.name || 'Supplier'}</span>
              <span aria-hidden="true">·</span>
              {isAirFreight ? (
                <span>
                  {shipment.carrier_name || 'Carrier TBD'}
                  {shipment.tracking_number ? ` · Tracking: ${shipment.tracking_number}` : ''}
                </span>
              ) : (
                <span>{shipment.vessel || 'Vessel TBD'}</span>
              )}
              <span aria-hidden="true">·</span>
              <span>
                {shipment.pol || 'Origin'} → {shipment.pod || 'Destination'}
              </span>
              {shipment.eta && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">ETA {shipment.eta}</span>
                </>
              )}
            </div>
            <h2 className="mt-1 text-xl font-bold text-[#0F172A]">{shipment.title}</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const containerNoMap = new Map(containers.map((c) => [c.id, c.container_no]));
                exportShipmentPackingCSV(shipment.reference, shipmentAllocations, allPOLines, poById, containerNoMap);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
            >
              <Download className="h-3.5 w-3.5" /> Export Allocation CSV
            </button>
            <button
              type="button"
              onClick={() => {
                const supplierLabel = Array.from(
                  new Set(
                    shipmentAllocations.map(
                      (a) => supplierById.get(poById.get(a.po_id)?.supplier_id || shipment.supplier_id)?.name || 'Supplier',
                    ),
                  ),
                ).join(' / ') || supplier?.name || 'Supplier';
                exportShipmentPackingListPDF({
                  shipment,
                  supplierLabel,
                  lines: buildShipmentExportRows(shipmentAllocations),
                  saveFile: true,
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5" /> Packing List PDF
            </button>
            {bothConfirmed && (
              <button
                type="button"
                disabled={downloadingBL}
                onClick={handleDownloadDraftBL}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                {downloadingBL ? 'Building Excel B/L...' : 'Download Draft Excel B/L (.xlsx)'}
              </button>
            )}
            {onViewAllCustomDocs && (
              <button
                type="button"
                onClick={() => onViewAllCustomDocs(shipment.id)}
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

        {/* Automatic Freight Cargo Summary (Units, Cartons, Weight, CBM) */}
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs">
          <div>
            <div className="text-[#64748B]">Freight Mode</div>
            <div className="mt-0.5 font-bold text-[#0F172A]">{freightModeInput}</div>
          </div>
          <div>
            <div className="text-[#64748B]">Total Units</div>
            <div className="mt-0.5 font-bold font-mono-tabular text-[#0F172A]">
              {cargoSummary.totalUnits.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Total Cartons</div>
            <div className="mt-0.5 font-bold font-mono-tabular text-[#0F172A]">
              {cargoSummary.totalCartons.toLocaleString()} ctns
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Gross / Net Weight</div>
            <div className="mt-0.5 font-bold font-mono-tabular text-[#0F172A]">
              {cargoSummary.grossKgText} / {cargoSummary.netKgText} kg
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Total Volume</div>
            <div className="mt-0.5 font-bold font-mono-tabular text-[#0F172A]">{cargoSummary.cbmText} CBM</div>
          </div>
          <div>
            <div className="text-[#64748B]">{isAirFreight ? 'Air Chargeable Wt' : 'Tracking / Vessel'}</div>
            <div className="mt-0.5 font-bold font-mono-tabular text-[#1D5CF0]">
              {isAirFreight ? `${cargoSummary.chargeableKgText} kg` : shipment.vessel || 'Sea Freight'}
            </div>
          </div>
        </div>

        {/* Live Container Capacity & Overload Guard */}
        <div
          className={`rounded-xl border p-4 space-y-2.5 text-xs ${
            utilisation.isOverloaded ? 'border-red-300 bg-red-50/70' : 'border-[#E2E8F0] bg-[#F8FAFC]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#0F172A]">
              Container Capacity Utilisation ({utilisation.containerType})
            </span>
            <span className="font-mono-tabular text-[#475569]">
              Cargo Value:{' '}
              <b>
                {Object.entries(utilisation.cargoValueByCurrency)
                  .map(([cur, val]) => `${cur} ${val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
                  .join(' + ') || '—'}
              </b>
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1">
              <div className="flex justify-between font-mono-tabular">
                <span>Volume: <b>{utilisation.usedCbm.toFixed(3)}</b> / {utilisation.maxCbm} CBM</span>
                <span className={utilisation.isOverVolume ? 'font-bold text-red-700' : 'font-semibold text-[#1D5CF0]'}>
                  {utilisation.volumePct}% ({utilisation.remainingCbm.toFixed(2)} CBM remaining)
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className={`h-full ${utilisation.isOverVolume ? 'bg-red-600' : 'bg-[#1D5CF0]'}`}
                  style={{ width: `${Math.min(100, utilisation.volumePct)}%` }}
                />
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between font-mono-tabular">
                <span>Weight: <b>{utilisation.usedKg.toFixed(1)}</b> / {utilisation.maxKg.toLocaleString()} kg</span>
                <span className={utilisation.isOverWeight ? 'font-bold text-red-700' : 'font-semibold text-emerald-700'}>
                  {utilisation.weightPct}% ({utilisation.remainingKg.toFixed(0)} kg remaining)
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className={`h-full ${utilisation.isOverWeight ? 'bg-red-600' : 'bg-emerald-600'}`}
                  style={{ width: `${Math.min(100, utilisation.weightPct)}%` }}
                />
              </div>
            </div>
          </div>
          {utilisation.isOverloaded && (
            <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-white px-3 py-2 text-red-700 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>Container is overloaded. Confirmation is blocked until items are reduced or transferred to another draft container.</span>
            </div>
          )}
          <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
            <Info className="h-3.5 w-3.5 shrink-0" />
            <span>Volume utilisation is an estimate from carton measurements and not a verified physical loading plan.</span>
          </div>
        </div>

        {/* Both-Party Container Confirmation & Auto Commercial Invoices / Packing List / Draft B/L */}
        <div
          className={`rounded-xl border p-4 space-y-3 ${
            bothConfirmed ? 'border-emerald-300 bg-emerald-50/60' : 'border-[#E2E8F0] bg-[#F8FAFC]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className={`h-4 w-4 ${bothConfirmed ? 'text-emerald-700' : 'text-[#1D5CF0]'}`} />
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Both-Party Container Confirmation · Commercial Invoice, Packing List &amp; Draft B/L
                </h3>
                <p className="text-xs text-[#475569]">
                  Modifying items after confirmation resets confirmations and notifies the other party. Once confirmed by both parties, quantities lock and Commercial Invoices (split by supplier &amp; currency), Packing List, and Draft Excel B/L generate automatically.
                </p>
              </div>
            </div>
            {bothConfirmed && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white">
                <CheckCircle2 className="h-3.5 w-3.5" /> Container Confirmed · Docs Ready
              </span>
            )}
          </div>

          {confirmBlockMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {confirmBlockMsg}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2.5">
              <div>
                <div className="font-semibold text-[#0F172A]">Importer Confirmation (Global Waves Limited)</div>
                <div className="text-[#64748B] mt-0.5">
                  {shipment.importer_confirmed
                    ? `Confirmed by ${shipment.importer_confirmed_by || 'Importer'} · ${
                        shipment.importer_confirmed_at ? formatDateTimeInTimezone(shipment.importer_confirmed_at, viewerTimezone) : ''
                      }`
                    : 'Awaiting importer confirmation of container contents'}
                </div>
              </div>
              {isStaff && (canShip || canConfirm) && onConfirmContainerDetails && (
                <button
                  type="button"
                  onClick={() => handleTriggerConfirm('importer', !shipment.importer_confirmed)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    shipment.importer_confirmed
                      ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      : 'bg-[#1D5CF0] text-white hover:bg-[#174CD0]'
                  }`}
                >
                  {shipment.importer_confirmed ? 'Confirmed (Undo)' : 'Confirm Importer Side'}
                </button>
              )}
            </div>

            <div className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2.5">
              <div>
                <div className="font-semibold text-[#0F172A]">Supplier Confirmation ({supplier?.name || 'Supplier'})</div>
                <div className="text-[#64748B] mt-0.5">
                  {shipment.supplier_confirmed
                    ? `Confirmed by ${shipment.supplier_confirmed_by || 'Supplier'} · ${
                        shipment.supplier_confirmed_at ? formatDateTimeInTimezone(shipment.supplier_confirmed_at, viewerTimezone) : ''
                      }`
                    : 'Awaiting supplier confirmation & packing verification'}
                </div>
              </div>
              {!isStaff && onConfirmContainerDetails && (
                <div className="flex items-center gap-1.5">
                  {onTogglePackingVerified && (
                    <button
                      type="button"
                      onClick={() => void onTogglePackingVerified(shipment.id, !shipment.packing_verified_by_supplier)}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                        shipment.packing_verified_by_supplier
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-[#CBD5E1] bg-white text-[#334155]'
                      }`}
                    >
                      {shipment.packing_verified_by_supplier ? 'Packing Verified' : 'Verify Packing'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleTriggerConfirm('supplier', !shipment.supplier_confirmed)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      shipment.supplier_confirmed
                        ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : 'bg-[#1D5CF0] text-white hover:bg-[#174CD0]'
                    }`}
                  >
                    {shipment.supplier_confirmed ? 'Confirmed (Undo)' : 'Confirm Supplier Side'}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Commercial Invoice(s) split by supplier & currency + Draft B/L */}
          {invoiceGroups.length > 0 && (
            <div className="rounded-lg border border-[#E2E8F0] bg-white p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#0F172A]">
                  Shipment Commercial Invoice(s) — Generated from Actual Allocated Quantities ({invoiceGroups.length} invoice group{invoiceGroups.length > 1 ? 's' : ''})
                </span>
                {bothConfirmed && (
                  <button
                    type="button"
                    disabled={downloadingBL}
                    onClick={handleDownloadDraftBL}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" /> Download Draft Excel B/L (.xlsx)
                  </button>
                )}
              </div>
              <div className="space-y-1.5">
                {invoiceGroups.map((grp, idx) => {
                  const grpSup = supplierById.get(grp.supplierId);
                  const invNo = `CI-${shipment.reference}${invoiceGroups.length > 1 ? `-${idx + 1}` : ''}`;
                  const today = new Date().toISOString().slice(0, 10);
                  return (
                    <div
                      key={grp.key}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2"
                    >
                      <div>
                        <span className="font-mono-tabular font-semibold text-[#0F172A]">{invNo}</span>
                        <span className="mx-1.5 text-[#94A3B8]">·</span>
                        <span className="font-medium text-[#334155]">{grpSup?.name || grp.supplierId}</span>
                        <span className="mx-1.5 text-[#94A3B8]">·</span>
                        <span className="font-mono-tabular font-semibold text-[#1D5CF0]">
                          {grp.currency} {grp.totalValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                        <span className="ml-2 font-mono-tabular text-[#64748B]">
                          ({grp.allocations.length} SKU lines · {grp.totalCartons} ctns · {grp.totalCbm.toFixed(3)} CBM)
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            exportShipmentCommercialInvoicePDF({
                              invoiceNo: invNo,
                              invoiceDate: today,
                              shipment,
                              supplier: grpSup,
                              currency: grp.currency,
                              lines: buildShipmentExportRows(grp.allocations),
                              saveFile: true,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded border border-[#1D5CF0] bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-semibold text-[#1D5CF0] hover:bg-blue-100 cursor-pointer"
                        >
                          <FileText className="h-3 w-3" /> Invoice PDF
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            exportShipmentCommercialInvoiceCSV({
                              invoiceNo: invNo,
                              invoiceDate: today,
                              shipment,
                              supplierName: grpSup?.name || grp.supplierId,
                              currency: grp.currency,
                              lines: buildShipmentExportRows(grp.allocations),
                            })
                          }
                          className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-[11px] font-medium text-[#334155] hover:bg-[#F1F5F9] cursor-pointer"
                        >
                          <Download className="h-3 w-3" /> CSV
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Air Freight Tracking Summary OR MarineTraffic Live Container/Vessel Tracking */}
        {isAirFreight ? (
          <div className="rounded-xl border border-[#BFDBFE] bg-blue-50/50 p-4 space-y-3 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <div className="text-[#64748B]">Air Carrier Name</div>
                <div className="mt-0.5 font-bold text-[#0F172A]">{carrierInput || 'Not assigned'}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Air Tracking Number / AWB</div>
                <div className="mt-0.5 font-bold font-mono-tabular text-[#1D5CF0]">{trackingInput || 'Pending AWB'}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Flight / Service</div>
                <div className="mt-0.5 font-bold font-mono-tabular text-[#0F172A]">{flightInput || '—'}</div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[#64748B]">Airport Route &amp; ETA</div>
                  <div className="mt-0.5 font-bold font-mono-tabular text-[#0F172A]">
                    {polInput || 'Origin'} → {podInput || 'Dest'} ({etaInput || 'TBD'})
                  </div>
                </div>
                {(trackingInput || flightInput) && (
                  <a
                    href={getAirFreightTrackingUrl({
                      carrierName: carrierInput,
                      trackingNumber: trackingInput,
                      flightNumber: flightInput,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#93C5FD] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1D5CF0] hover:bg-[#EFF6FF] whitespace-nowrap"
                  >
                    Live Air Track <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-[#BFDBFE] bg-blue-50/40 p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-[#1D5CF0]" />
                <div>
                  <div className="font-semibold text-[#0F172A]">
                    MarineTraffic Live Container &amp; Vessel AIS Tracking
                  </div>
                  <div className="text-[#475569]">
                    Vessel: <b>{vesselInput || 'TBD'}</b>
                    {vesselImoInput ? ` · IMO ${vesselImoInput}` : ''}
                    {vesselMmsiInput ? ` · MMSI ${vesselMmsiInput}` : ''}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={getMarineTrafficVesselUrl({
                    vessel: vesselInput,
                    imo: vesselImoInput,
                    mmsi: vesselMmsiInput,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] whitespace-nowrap"
                >
                  Open Vessel on MarineTraffic <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setShowMarineMap((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
                >
                  {showMarineMap ? 'Hide Live AIS Map' : 'Show Live MarineTraffic Map'}
                </button>
              </div>
            </div>

            {containers.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[#475569] font-medium">Track Container on MarineTraffic:</span>
                {containers.map((c) => (
                  <a
                    key={c.id}
                    href={getMarineTrafficContainerUrl(c.container_no)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 font-mono-tabular font-semibold text-[#1D5CF0] hover:border-[#1D5CF0] hover:bg-[#EFF6FF]"
                  >
                    {c.container_no} <ExternalLink className="h-3 w-3" />
                  </a>
                ))}
              </div>
            )}

            {showMarineMap && (
              <div className="space-y-2">
                <div className="overflow-hidden rounded-lg border border-[#CBD5E1] bg-white">
                  <iframe
                    title={`MarineTraffic Live AIS — ${vesselInput || shipment.reference}`}
                    src={getMarineTrafficEmbedUrl({ mmsi: vesselMmsiInput, imo: vesselImoInput })}
                    className="h-80 w-full border-0"
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                </div>
                <p className="text-[11px] text-[#64748B]">
                  Live AIS map stream via MarineTraffic. If your browser blocks third-party embeds, use the direct MarineTraffic tracking links above.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Vessel / Air Freight Carrier Tracking, B/L, Seal, ETD/ETA & 14-Stage Status Form */}
        {onUpdateShipmentMeta && canShip && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onUpdateShipmentMeta(shipment.id, {
                freight_mode: freightModeInput,
                vessel: vesselInput,
                voyage: voyageInput,
                vessel_imo: vesselImoInput,
                vessel_mmsi: vesselMmsiInput,
                shipping_line: shippingLineInput,
                booking_ref: bookingRefInput,
                bill_of_lading: blNoInput,
                seal_no: sealNoInput,
                tracking_link: trackingLinkInput,
                carrier_name: carrierInput,
                tracking_number: trackingInput,
                flight_number: flightInput,
                pol: polInput,
                pod: podInput,
                final_destination: finalDestInput,
                etd: etdInput,
                eta: etaInput,
                atd: atdInput,
                status: statusInput,
              });
            }}
            className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs"
          >
            <label className="block font-medium text-[#334155]">
              Freight Mode
              <select
                value={freightModeInput}
                onChange={(e) => setFreightModeInput(e.target.value as FreightMode)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="Container">Sea Container</option>
                <option value="Air Freight">Air Freight</option>
              </select>
            </label>

            {isAirFreight ? (
              <>
                <label className="block font-medium text-[#334155]">
                  Air Carrier Name
                  <input
                    value={carrierInput}
                    onChange={(e) => setCarrierInput(e.target.value)}
                    placeholder="Air New Zealand Cargo"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  AWB / Tracking No
                  <input
                    value={trackingInput}
                    onChange={(e) => setTrackingInput(e.target.value)}
                    placeholder="AWB-086-77492011"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Flight Number
                  <input
                    value={flightInput}
                    onChange={(e) => setFlightInput(e.target.value)}
                    placeholder="NZ1088"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                  />
                </label>
              </>
            ) : (
              <>
                <label className="block font-medium text-[#334155]">
                  Shipping Line
                  <input
                    value={shippingLineInput}
                    onChange={(e) => setShippingLineInput(e.target.value)}
                    placeholder="Maersk / MSC / COSCO"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Vessel Name
                  <input
                    value={vesselInput}
                    onChange={(e) => setVesselInput(e.target.value)}
                    placeholder="Maersk Sealand"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Voyage / Booking Ref
                  <input
                    value={voyageInput}
                    onChange={(e) => setVoyageInput(e.target.value)}
                    placeholder="V.412S"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                  />
                </label>
              </>
            )}

            <label className="block font-medium text-[#334155]">
              B/L Number
              <input
                value={blNoInput}
                onChange={(e) => setBlNoInput(e.target.value)}
                placeholder="MAEU90221844"
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </label>
            <label className="block font-medium text-[#334155]">
              Seal Number
              <input
                value={sealNoInput}
                onChange={(e) => setSealNoInput(e.target.value)}
                placeholder="SL-88412"
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </label>
            <label className="block font-medium text-[#334155]">
              Vessel IMO / MMSI
              <div className="mt-1 flex gap-1">
                <input
                  value={vesselImoInput}
                  onChange={(e) => setVesselImoInput(e.target.value)}
                  placeholder="IMO"
                  className="w-1/2 rounded-lg border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs font-mono-tabular"
                />
                <input
                  value={vesselMmsiInput}
                  onChange={(e) => setVesselMmsiInput(e.target.value)}
                  placeholder="MMSI"
                  className="w-1/2 rounded-lg border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs font-mono-tabular"
                />
              </div>
            </label>
            <label className="block font-medium text-[#334155]">
              Tracking URL
              <input
                value={trackingLinkInput}
                onChange={(e) => setTrackingLinkInput(e.target.value)}
                placeholder="https://..."
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
              />
            </label>

            <label className="block font-medium text-[#334155]">
              Origin (POL)
              <input
                value={polInput}
                onChange={(e) => setPolInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block font-medium text-[#334155]">
              Destination (POD)
              <input
                value={podInput}
                onChange={(e) => setPodInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block font-medium text-[#334155]">
              ETD / ATD
              <div className="mt-1 flex gap-1">
                <input
                  type="date"
                  value={etdInput}
                  onChange={(e) => setEtdInput(e.target.value)}
                  title="ETD"
                  className="w-1/2 rounded-lg border border-[#CBD5E1] bg-white px-1.5 py-1.5 text-[11px] font-mono-tabular"
                />
                <input
                  type="date"
                  value={atdInput}
                  onChange={(e) => setAtdInput(e.target.value)}
                  title="ATD (Actual Departure)"
                  className="w-1/2 rounded-lg border border-[#CBD5E1] bg-white px-1.5 py-1.5 text-[11px] font-mono-tabular"
                />
              </div>
            </label>
            <label className="block font-medium text-[#334155]">
              ETA
              <input
                type="date"
                value={etaInput}
                onChange={(e) => setEtaInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
              />
            </label>

            <label className="block font-medium text-[#334155] md:col-span-2">
              Workflow Status (14 Stages)
              <select
                value={statusInput}
                onChange={(e) => setStatusInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold"
              >
                {Array.from(new Set([...CONTAINER_WORKFLOW_STATUSES, statusInput])).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <div className="md:col-span-2 flex flex-wrap gap-2 justify-end">
              {statusInput !== 'In Transit' && (
                <button
                  type="button"
                  onClick={() => {
                    const depDate = atdInput || new Date().toISOString().slice(0, 10);
                    setStatusInput('In Transit');
                    setAtdInput(depDate);
                    onUpdateShipmentMeta(shipment.id, {
                      freight_mode: freightModeInput,
                      vessel: vesselInput,
                      voyage: voyageInput,
                      vessel_imo: vesselImoInput,
                      vessel_mmsi: vesselMmsiInput,
                      shipping_line: shippingLineInput,
                      booking_ref: bookingRefInput,
                      bill_of_lading: blNoInput,
                      seal_no: sealNoInput,
                      tracking_link: trackingLinkInput,
                      carrier_name: carrierInput,
                      tracking_number: trackingInput,
                      flight_number: flightInput,
                      pol: polInput,
                      pod: podInput,
                      final_destination: finalDestInput,
                      etd: etdInput,
                      eta: etaInput,
                      atd: depDate,
                      status: 'In Transit',
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                >
                  <Truck className="h-3.5 w-3.5" /> Mark In Transit
                </button>
              )}
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                Save Tracking &amp; Status
              </button>
            </div>
          </form>
        )}

        {/* Container Capacity & Utilization Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {containers.map((c) => {
            const cAllocs = shipmentAllocations.filter((a) => a.container_id === c.id);
            const usedCbm = cAllocs.reduce((s, a) => s + Number(a.cbm), 0);
            const usedKg = cAllocs.reduce((s, a) => s + Number(a.gross_kg), 0);
            const totalCtns = cAllocs.reduce((s, a) => s + a.cartons, 0);
            const pctCbm = Math.min(100, Math.round((usedCbm / c.max_cbm) * 100));
            return (
              <div key={c.id} className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-tabular font-bold text-[#0F172A]">{c.container_no}</span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[#475569]">{c.size}</span>
                    <a
                      href={getMarineTrafficContainerUrl(c.container_no)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1D5CF0] hover:bg-[#EFF6FF]"
                    >
                      MarineTraffic <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
                <div className="text-xs text-[#475569] font-mono-tabular">
                  {totalCtns} ctns · {usedCbm.toFixed(4)} / {c.max_cbm} CBM ({pctCbm}%) · {usedKg.toFixed(2)} / {c.max_kg} kg
                  {c.seal_no ? ` · Seal ${c.seal_no}` : ''}
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div className="h-full bg-[#1D5CF0]" style={{ width: `${pctCbm}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        {isStaff && canShip && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <form
              onSubmit={handleAllocateSubmit}
              className={`${isAirFreight ? 'lg:col-span-3' : 'lg:col-span-2'} rounded-xl border border-[#E2E8F0] p-4 space-y-3`}
            >
              <h3 className="text-sm font-semibold text-[#0F172A]">
                {isAirFreight ? 'Allocate Partial PO Quantity to Air Freight' : 'Allocate Partial PO Quantity to Container'}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {!isAirFreight && (
                  <label className="block text-xs font-medium text-[#334155]">
                    Container
                    <select
                      value={selectedContainerId}
                      onChange={(e) => setSelectedContainerId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-2 text-xs font-mono-tabular"
                    >
                      {containers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.container_no} ({c.size})
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="block text-xs font-medium text-[#334155]">
                  PO Product Line
                  <select
                    value={selectedLineId}
                    onChange={(e) => setSelectedLineId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-2 text-xs"
                  >
                    {allPOLines.slice(0, 60).map((l) => {
                      const rem = Math.max(0, Number(l.quantity) - (allocatedTotalByLine.get(l.id) || 0));
                      const poRef = poById.get(l.po_id)?.reference || '';
                      return (
                        <option key={l.id} value={l.id}>
                          {poRef} · {l.internal_sku} (Rem: {rem} {l.unit})
                        </option>
                      );
                    })}
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Allocate Qty (Max {remainingForSelected})
                  <input
                    type="number"
                    min="0.0001"
                    step="any"
                    value={allocQty}
                    onChange={(e) => setAllocQty(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-2 text-xs font-mono-tabular"
                  />
                </label>
              </div>
              {allocError && <p className="text-xs font-medium text-red-600">{allocError}</p>}
              <button
                type="submit"
                className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0]"
              >
                {isAirFreight ? 'Allocate to Air Freight' : 'Allocate to Container'}
              </button>
            </form>

            {!isAirFreight && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newContainerNo.trim()) return;
                  onAddContainer({
                    shipment_id: shipment.id,
                    container_no: newContainerNo.trim().toUpperCase(),
                    size: newContainerSize,
                    max_cbm: newContainerSize.startsWith('40') ? 67.5 : 33.2,
                    max_kg: newContainerSize.startsWith('40') ? 26500 : 21700,
                  });
                  setNewContainerNo('');
                }}
                className="rounded-xl border border-[#E2E8F0] p-4 space-y-3"
              >
              <h3 className="text-sm font-semibold text-[#0F172A]">Add Container</h3>
              <label className="block text-xs font-medium text-[#334155]">
                Container No
                <input
                  required
                  value={newContainerNo}
                  onChange={(e) => setNewContainerNo(e.target.value)}
                  placeholder="MSKU9012345"
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-2 text-xs font-mono-tabular"
                />
              </label>
              <label className="block text-xs font-medium text-[#334155]">
                Size / Type
                <select
                  value={newContainerSize}
                  onChange={(e) => setNewContainerSize(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-2 text-xs"
                >
                  <option>40HC (High Cube)</option>
                  <option>40GP (Standard)</option>
                  <option>20GP (Standard)</option>
                </select>
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
              >
                <PackagePlus className="h-3.5 w-3.5" /> Add Container
              </button>
            </form>
            )}
          </div>
        )}

        {/* Allocated Lines Table */}
        <div className="overflow-x-auto rounded-xl border border-[#E2E8F0]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
              <tr>
                <th className="px-3 py-2.5">{isAirFreight ? 'Air Waybill / Mode' : 'Container'}</th>
                <th className="px-3 py-2.5">PO Ref</th>
                <th className="px-3 py-2.5">Internal SKU</th>
                <th className="px-3 py-2.5">Supplier SKU</th>
                <th className="px-3 py-2.5">Product</th>
                <th className="px-3 py-2.5 text-right">Allocated Qty</th>
                <th className="px-3 py-2.5 text-right">Cartons</th>
                <th className="px-3 py-2.5 text-right">CBM</th>
                <th className="px-3 py-2.5 text-right">Gross kg</th>
                <th className="px-3 py-2.5 text-right">Net kg</th>
                {onDeleteAllocation && <th className="px-3 py-2.5 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {shipmentAllocations.map((a) => {
                const l = lineById.get(a.po_line_id);
                const po = poById.get(a.po_id);
                const cnt = a.container_id ? containerById.get(a.container_id) : undefined;
                return (
                  <tr key={a.id} className="hover:bg-[#F8FAFC]">
                    <td className="px-3 py-2 font-mono-tabular font-semibold">
                      {cnt?.container_no || (a.freight_mode === 'Air Freight' || isAirFreight ? trackingInput || 'Air Freight' : a.container_id || '—')}
                    </td>
                    <td className="px-3 py-2 font-mono-tabular">{po?.reference || a.po_id}</td>
                    <td className="px-3 py-2 font-mono-tabular font-semibold">{l?.internal_sku || '—'}</td>
                    <td className="px-3 py-2 font-mono-tabular text-[#475569]">{l?.supplier_sku || '—'}</td>
                    <td className="px-3 py-2">{l?.name || '—'}</td>
                    <td className="px-3 py-2 text-right font-mono-tabular">
                      {a.allocated_qty} {l?.unit || ''}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-tabular">{a.cartons}</td>
                    <td className="px-3 py-2 text-right font-mono-tabular">{a.cbm}</td>
                    <td className="px-3 py-2 text-right font-mono-tabular">{a.gross_kg}</td>
                    <td className="px-3 py-2 text-right font-mono-tabular">{a.net_kg}</td>
                    {(onDeleteAllocation || onTransferAllocation) && (
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {onTransferAllocation && !lockedForEdits && otherDraftContainers.length > 0 && (
                            <select
                              defaultValue=""
                              onChange={(e) => {
                                const targetId = e.target.value;
                                if (!targetId) return;
                                void onTransferAllocation(a.id, targetId);
                                e.target.value = '';
                              }}
                              title="Transfer this SKU allocation to another draft container"
                              className="rounded border border-[#CBD5E1] bg-white px-1.5 py-1 text-[11px] font-medium text-[#334155]"
                            >
                              <option value="">Move to...</option>
                              {otherDraftContainers.map((dc) => (
                                <option key={dc.id} value={dc.id}>
                                  {dc.reference}
                                </option>
                              ))}
                            </select>
                          )}
                          {onDeleteAllocation && !lockedForEdits && (
                            <button
                              type="button"
                              onClick={() => onDeleteAllocation(a.id)}
                              className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 cursor-pointer"
                              title="Remove allocation to release units back to Ready to Ship"
                            >
                              <Trash2 className="h-3 w-3" /> Remove
                            </button>
                          )}
                          {lockedForEdits && (
                            <span className="text-[10px] font-medium text-[#64748B]">Locked ({shipment.status})</span>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              {shipmentAllocations.length === 0 && (
                <tr>
                  <td colSpan={onDeleteAllocation || onTransferAllocation ? 11 : 10} className="px-4 py-8 text-center text-[#64748B]">
                    No partial allocations recorded on this shipment yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Goods Receiving & Discrepancy Inspection (Importer Portal) */}
        {isStaff && shipmentAllocations.length > 0 && onConfirmGoodsReceived && (
          <div className="rounded-xl border border-[#BFDBFE] bg-blue-50/30 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-[#1D5CF0]" />
                <div>
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    Goods Receiving &amp; Inspection ({shipment.status === 'Delivered' ? 'Delivered' : 'Confirm Arrival Quantities'})
                  </h3>
                  <p className="text-xs text-[#475569]">
                    Confirm received, damaged, missing, or wrong quantities per SKU. Purchase Orders automatically transition to Completed only when all ordered quantities are received or resolved.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={receivingSaving}
                onClick={async () => {
                  setReceivingSaving(true);
                  try {
                    const payload: ReceivingLineDraft[] = shipmentAllocations.map((a) => {
                      const entry = receivingMap[a.id];
                      return {
                        allocationId: a.id,
                        poId: a.po_id,
                        poLineId: a.po_line_id,
                        receivedQty: parseNonNegativeQty(entry?.received ?? a.allocated_qty),
                        damagedQty: parseNonNegativeQty(entry?.damaged ?? '0'),
                        missingQty: parseNonNegativeQty(entry?.missing ?? '0'),
                        wrongItemQty: parseNonNegativeQty(entry?.wrong ?? '0'),
                        notes: entry?.notes || '',
                      };
                    });
                    await onConfirmGoodsReceived(shipment.id, payload);
                  } finally {
                    setReceivingSaving(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {receivingSaving ? 'Saving Receiving...' : 'Confirm Goods Received & Mark Delivered'}
              </button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] bg-white">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-2.5 py-2">PO / SKU</th>
                    <th className="px-2.5 py-2">Product</th>
                    <th className="px-2.5 py-2 text-right">Shipped</th>
                    <th className="px-2.5 py-2 text-right">Received</th>
                    <th className="px-2.5 py-2 text-right">Damaged</th>
                    <th className="px-2.5 py-2 text-right">Missing</th>
                    <th className="px-2.5 py-2 text-right">Wrong</th>
                    <th className="px-2.5 py-2">Inspection Notes</th>
                    {onRaiseClaimFromReceiving && <th className="px-2.5 py-2 text-right">Claim</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {shipmentAllocations.map((a) => {
                    const l = lineById.get(a.po_line_id);
                    const po = poById.get(a.po_id);
                    const row = receivingMap[a.id] || {
                      received: a.received_qty ?? a.allocated_qty,
                      damaged: a.damaged_qty ?? '0',
                      missing: a.missing_qty ?? '0',
                      wrong: a.wrong_item_qty ?? '0',
                      notes: a.receiving_notes ?? '',
                    };
                    const hasIssue =
                      parseNonNegativeQty(row.damaged) > 0 ||
                      parseNonNegativeQty(row.missing) > 0 ||
                      parseNonNegativeQty(row.wrong) > 0;
                    const updateRow = (patch: Partial<typeof row>) =>
                      setReceivingMap((prev) => ({ ...prev, [a.id]: { ...row, ...patch } }));
                    return (
                      <tr key={a.id}>
                        <td className="px-2.5 py-2 font-mono-tabular whitespace-nowrap">
                          <div className="font-semibold text-[#0F172A]">{l?.internal_sku || '—'}</div>
                          <div className="text-[11px] text-[#64748B]">{po?.reference || a.po_id}</div>
                        </td>
                        <td className="px-2.5 py-2">{l?.name || '—'}</td>
                        <td className="px-2.5 py-2 text-right font-mono-tabular font-semibold">{a.allocated_qty}</td>
                        <td className="px-2.5 py-2 text-right">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={row.received}
                            onChange={(e) => updateRow({ received: e.target.value })}
                            className="w-16 rounded border border-[#CBD5E1] px-1.5 py-1 text-right font-mono-tabular"
                          />
                        </td>
                        <td className="px-2.5 py-2 text-right">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={row.damaged}
                            onChange={(e) => updateRow({ damaged: e.target.value })}
                            className="w-14 rounded border border-[#CBD5E1] px-1.5 py-1 text-right font-mono-tabular"
                          />
                        </td>
                        <td className="px-2.5 py-2 text-right">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={row.missing}
                            onChange={(e) => updateRow({ missing: e.target.value })}
                            className="w-14 rounded border border-[#CBD5E1] px-1.5 py-1 text-right font-mono-tabular"
                          />
                        </td>
                        <td className="px-2.5 py-2 text-right">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={row.wrong}
                            onChange={(e) => updateRow({ wrong: e.target.value })}
                            className="w-14 rounded border border-[#CBD5E1] px-1.5 py-1 text-right font-mono-tabular"
                          />
                        </td>
                        <td className="px-2.5 py-2">
                          <input
                            value={row.notes}
                            onChange={(e) => updateRow({ notes: e.target.value })}
                            placeholder="Condition / discrepancy notes..."
                            className="w-full min-w-[130px] rounded border border-[#CBD5E1] px-2 py-1 text-[11px]"
                          />
                        </td>
                        {onRaiseClaimFromReceiving && (
                          <td className="px-2.5 py-2 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                onRaiseClaimFromReceiving({
                                  poId: a.po_id,
                                  supplierId: po?.supplier_id || shipment.supplier_id,
                                  sku: l?.internal_sku || '',
                                  productName: l?.name || '',
                                  damagedQty: parseNonNegativeQty(row.damaged),
                                  missingQty: parseNonNegativeQty(row.missing),
                                  wrongQty: parseNonNegativeQty(row.wrong),
                                  shipmentRef: shipment.reference,
                                })
                              }
                              className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                                hasIssue
                                  ? 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100'
                                  : 'border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                              }`}
                            >
                              <ShieldAlert className="h-3 w-3" /> Raise Claim
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Linked Custom Documents (Shipment & Allocated POs) */}
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderOpen className="h-4 w-4 text-[#1D5CF0]" />
              <h3 className="text-sm font-semibold text-[#0F172A]">
                Linked Custom Documents ({linkedCustomDocs.length})
              </h3>
              <span className="text-[11px] text-[#64748B]">
                Includes docs uploaded to {shipment.reference} and its allocated Purchase Orders
              </span>
            </div>
            {onViewAllCustomDocs && (
              <button
                type="button"
                onClick={() => onViewAllCustomDocs(shipment.id)}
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
                        {sourceRec && sourceRec.id !== shipment.id ? ` · via ${sourceRec.reference}` : ''}
                      </div>
                    </div>
                    {onOpenCustomDoc && (
                      <button
                        type="button"
                        onClick={() => onOpenCustomDoc(doc.id, shipment.id)}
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
              No custom documents uploaded for {shipment.reference} yet.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
