import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  MapPin,
  PackagePlus,
  Plane,
  ShieldCheck,
  Ship,
  Trash2,
  X,
} from 'lucide-react';
import { calculateFreightConsolidationSummary, calculateLineMetrics } from '../lib/calculations';
import { buildDraftBillOfLadingXlsx, triggerBytesDownload } from '../lib/excelBL';
import { exportPackingListPDF, exportShipmentPackingCSV } from '../lib/exports';
import {
  getAirFreightTrackingUrl,
  getMarineTrafficContainerUrl,
  getMarineTrafficEmbedUrl,
  getMarineTrafficVesselUrl,
} from '../lib/marineTraffic';
import { formatDateTimeInTimezone, NZ_TIMEZONE } from '../lib/timezone';
import type { ContainerRecord, CustomDocument, FreightMode, SFRecord, ShipmentAllocation, Supplier } from '../lib/types';

interface ShipmentModalProps {
  shipment: SFRecord;
  supplier: Supplier | undefined;
  supplierPOs: SFRecord[];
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
  onAddContainer: (container: Omit<ContainerRecord, 'id'>) => void;
  onUpdateShipmentMeta?: (
    shipmentId: string,
    patch: {
      freight_mode: FreightMode;
      vessel: string;
      vessel_imo?: string;
      vessel_mmsi?: string;
      carrier_name: string;
      tracking_number: string;
      flight_number: string;
      pol: string;
      pod: string;
      eta: string;
      status: string;
    },
  ) => void;
  onConfirmContainerDetails?: (shipmentId: string, party: 'importer' | 'supplier', confirmed: boolean) => Promise<void> | void;
  onGenerateDraftBL?: (shipment: SFRecord) => Promise<void> | void;
}

export const ShipmentModal: React.FC<ShipmentModalProps> = ({
  shipment,
  supplier,
  supplierPOs,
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
  onAddContainer,
  onUpdateShipmentMeta,
  onConfirmContainerDetails,
  onGenerateDraftBL,
}) => {
  const [freightModeInput, setFreightModeInput] = useState<FreightMode>(shipment.freight_mode || 'Container');
  const [vesselInput, setVesselInput] = useState(shipment.vessel || '');
  const [vesselImoInput, setVesselImoInput] = useState(shipment.vessel_imo || '');
  const [vesselMmsiInput, setVesselMmsiInput] = useState(shipment.vessel_mmsi || '');
  const [carrierInput, setCarrierInput] = useState(shipment.carrier_name || '');
  const [trackingInput, setTrackingInput] = useState(shipment.tracking_number || '');
  const [flightInput, setFlightInput] = useState(shipment.flight_number || '');
  const [polInput, setPolInput] = useState(shipment.pol || '');
  const [podInput, setPodInput] = useState(shipment.pod || '');
  const [etaInput, setEtaInput] = useState(shipment.eta || '');
  const [statusInput, setStatusInput] = useState(shipment.status || 'Booked');
  const [showMarineMap, setShowMarineMap] = useState(false);
  const [downloadingBL, setDownloadingBL] = useState(false);

  const isAirFreight = freightModeInput === 'Air Freight';

  const containers = shipment.containers || [];
  const allPOLines = useMemo(() => supplierPOs.flatMap((po) => po.po_lines || []), [supplierPOs]);
  const lineById = useMemo(() => new Map(allPOLines.map((l) => [l.id, l])), [allPOLines]);
  const poById = useMemo(() => new Map(supplierPOs.map((p) => [p.id, p])), [supplierPOs]);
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
                const packed = shipmentAllocations.map((a) => {
                  const l = lineById.get(a.po_line_id);
                  return {
                    container_no: a.container_id ? containerById.get(a.container_id)?.container_no || 'Air Freight' : 'Air Freight',
                    internal_sku: l?.internal_sku || '',
                    supplier_sku: l?.supplier_sku || '',
                    name: l?.name || '',
                    quantity: a.allocated_qty,
                    unit: l?.unit || 'pcs',
                    units_per_carton: l?.units_per_carton || 1,
                    cartons: a.cartons,
                    cbm: a.cbm,
                    gross_kg: a.gross_kg,
                    net_kg: a.net_kg,
                  };
                });
                exportPackingListPDF(shipment.reference, packed, supplier, {
                  invoice_no: `PL-${shipment.reference}`,
                  invoice_date: new Date().toISOString().slice(0, 10),
                  incoterms: 'FOB',
                  payment_terms: '',
                  pol: shipment.pol || '',
                  pod: shipment.pod || '',
                  consignee: 'Global Waves Limited',
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3 py-2 text-xs font-semibold text-white hover:bg-[#174CD0]"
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

        {/* Both-Party Container Confirmation & Draft Excel B/L Card */}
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
                  Both-Party Container Confirmation & Draft Bill of Lading (Excel)
                </h3>
                <p className="text-xs text-[#475569]">
                  Once container details, vessel, ETA, and cargo allocations are confirmed by both parties, Draft Excel B/L (.xlsx) is automatically generated in Custom Docs.
                </p>
              </div>
            </div>
            {bothConfirmed && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white">
                <CheckCircle2 className="h-3.5 w-3.5" /> Both Parties Confirmed · Draft B/L Ready
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2.5">
              <div>
                <div className="font-semibold text-[#0F172A]">Importer Confirmation (Global Waves Limited)</div>
                <div className="text-[#64748B] mt-0.5">
                  {shipment.importer_confirmed
                    ? `Confirmed by ${shipment.importer_confirmed_by || 'Importer'} · ${
                        shipment.importer_confirmed_at ? formatDateTimeInTimezone(shipment.importer_confirmed_at, viewerTimezone) : ''
                      }`
                    : 'Awaiting importer confirmation of container & allocation details'}
                </div>
              </div>
              {isStaff && (canShip || canConfirm) && onConfirmContainerDetails && (
                <button
                  type="button"
                  onClick={() => onConfirmContainerDetails(shipment.id, 'importer', !shipment.importer_confirmed)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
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
                    : 'Awaiting supplier confirmation of container, seal & packing details'}
                </div>
              </div>
              {!isStaff && onConfirmContainerDetails && (
                <button
                  type="button"
                  onClick={() => onConfirmContainerDetails(shipment.id, 'supplier', !shipment.supplier_confirmed)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                    shipment.supplier_confirmed
                      ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      : 'bg-[#1D5CF0] text-white hover:bg-[#174CD0]'
                  }`}
                >
                  {shipment.supplier_confirmed ? 'Confirmed (Undo)' : 'Confirm Supplier Side'}
                </button>
              )}
            </div>
          </div>

          {bothConfirmed && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3.5 py-2.5 text-xs">
              <div className="font-mono-tabular text-[#0F172A]">
                <span className="font-semibold text-emerald-800">
                  {shipment.draft_bl_number || `DRAFT-BL-${shipment.reference}`}
                </span>
                {shipment.draft_bl_generated_at && (
                  <span className="ml-2 text-[#64748B]">
                    Generated {formatDateTimeInTimezone(shipment.draft_bl_generated_at, viewerTimezone)} · Available in Custom Docs tab
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={downloadingBL}
                onClick={handleDownloadDraftBL}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" /> Download Draft Excel B/L (.xlsx)
              </button>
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

        {/* Vessel / Air Freight Carrier Tracking & ETA Form */}
        {onUpdateShipmentMeta && canShip && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onUpdateShipmentMeta(shipment.id, {
                freight_mode: freightModeInput,
                vessel: vesselInput,
                vessel_imo: vesselImoInput,
                vessel_mmsi: vesselMmsiInput,
                carrier_name: carrierInput,
                tracking_number: trackingInput,
                flight_number: flightInput,
                pol: polInput,
                pod: podInput,
                eta: etaInput,
                status: statusInput,
              });
            }}
            className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs"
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
                    placeholder="Air New Zealand Cargo / DHL"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Tracking Number / AWB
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
                  Vessel Name &amp; Voyage
                  <input
                    value={vesselInput}
                    onChange={(e) => setVesselInput(e.target.value)}
                    placeholder="Maersk Sealand V.412S"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Vessel IMO (MarineTraffic)
                  <input
                    value={vesselImoInput}
                    onChange={(e) => setVesselImoInput(e.target.value)}
                    placeholder="9632179"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Vessel MMSI (Live AIS Map)
                  <input
                    value={vesselMmsiInput}
                    onChange={(e) => setVesselMmsiInput(e.target.value)}
                    placeholder="219022481"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                  />
                </label>
              </>
            )}

            <label className="block font-medium text-[#334155]">
              Origin (POL / Airport)
              <input
                value={polInput}
                onChange={(e) => setPolInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block font-medium text-[#334155]">
              Destination (POD / Airport)
              <input
                value={podInput}
                onChange={(e) => setPodInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
              />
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
            <div className="flex gap-2 items-end">
              <label className="flex-1 block font-medium text-[#334155]">
                Status
                <select
                  value={statusInput}
                  onChange={(e) => setStatusInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                >
                  {['Planned', 'Booked', 'In Transit', 'Arrived', 'Received'].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
              >
                Save Tracking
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
                    {onDeleteAllocation && (
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => onDeleteAllocation(a.id)}
                          className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 cursor-pointer"
                          title="Remove allocation to release units back to PO for consolidation"
                        >
                          <Trash2 className="h-3 w-3" /> Remove
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
              {shipmentAllocations.length === 0 && (
                <tr>
                  <td colSpan={onDeleteAllocation ? 11 : 10} className="px-4 py-8 text-center text-[#64748B]">
                    No partial allocations recorded on this shipment yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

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
