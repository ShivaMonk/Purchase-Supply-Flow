import React, { useMemo, useState } from 'react';
import { Info, PackageCheck, Plane, Ship, Trash2, X } from 'lucide-react';
import { calculateFreightConsolidationSummary, calculateLineMetrics } from '../lib/calculations';
import type {
  FreightMode,
  FreightQuote,
  POLine,
  SFRecord,
  ShipmentAllocation,
  Supplier,
} from '../lib/types';

function parseQty(raw: unknown): number {
  const cleaned = String(raw ?? '').replace(/,/g, '').trim();
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export interface FreightConsolidationPayload {
  freight_mode: FreightMode;
  supplier_id: string;
  target_mode: 'existing' | 'new';
  existing_shipment_id?: string;
  existing_container_id?: string;
  source_quote_id?: string;
  new_shipment?: {
    reference: string;
    title: string;
    eta: string;
    pol: string;
    pod: string;
    vessel?: string;
    container_no?: string;
    container_size?: string;
    carrier_name?: string;
    tracking_number?: string;
    flight_number?: string;
  };
  items: Array<{
    po_id: string;
    po_line_id: string;
    quantity: string;
    cartons: number;
    cbm: string;
    gross_kg: string;
    net_kg: string;
  }>;
}

interface ConsolidateFreightModalProps {
  purchaseOrders: SFRecord[];
  shipments: SFRecord[];
  suppliers: Supplier[];
  allocations: ShipmentAllocation[];
  isStaff: boolean;
  lockedSupplierId?: string | null;
  initialPO?: SFRecord | null;
  initialLineIds?: string[];
  initialShipment?: SFRecord | null;
  prefillFromQuote?: FreightQuote | null;
  onClose: () => void;
  onSubmitConsolidation: (payload: FreightConsolidationPayload) => void;
  onRemoveAllocation?: (allocationId: string) => void;
}

export const ConsolidateFreightModal: React.FC<ConsolidateFreightModalProps> = ({
  purchaseOrders,
  shipments,
  suppliers,
  allocations,
  isStaff,
  lockedSupplierId = null,
  initialPO = null,
  initialLineIds = [],
  initialShipment = null,
  prefillFromQuote = null,
  onClose,
  onSubmitConsolidation,
  onRemoveAllocation,
}) => {
  // Importer side ONLY consolidates PO items into existing containers/shipments.
  // Supplier side creates New Shipment Bookings (and may optionally allocate PO items).
  const allowCreateNew = !isStaff;

  const defaultSupplierId =
    lockedSupplierId ||
    initialShipment?.supplier_id ||
    prefillFromQuote?.supplier_id ||
    initialPO?.supplier_id ||
    purchaseOrders[0]?.supplier_id ||
    suppliers[0]?.id ||
    '';

  const linkedQuotePO = useMemo(
    () =>
      prefillFromQuote?.linked_po_id
        ? purchaseOrders.find((p) => p.id === prefillFromQuote.linked_po_id) || null
        : null,
    [prefillFromQuote, purchaseOrders],
  );

  const effectiveInitialPO = initialPO || linkedQuotePO;

  const [supplierId, setSupplierId] = useState(defaultSupplierId);
  const [onlyInitialPO, setOnlyInitialPO] = useState(Boolean(effectiveInitialPO));
  const [freightMode, setFreightMode] = useState<FreightMode>(
    initialShipment?.freight_mode || prefillFromQuote?.freight_mode || 'Container',
  );
  const [errorMsg, setErrorMsg] = useState('');

  const shipmentById = useMemo(
    () => new Map(shipments.filter((s) => s.kind === 'Shipment').map((s) => [s.id, s])),
    [shipments],
  );

  const activeAllocations = useMemo(
    () =>
      allocations.filter((a) =>
        shipmentById.size === 0 ? true : shipmentById.has(a.shipment_id),
      ),
    [allocations, shipmentById],
  );

  const allocatedByLine = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of activeAllocations) {
      map.set(a.po_line_id, (map.get(a.po_line_id) || 0) + parseQty(a.allocated_qty));
    }
    return map;
  }, [activeAllocations]);

  const allocationsByLine = useMemo(() => {
    const map = new Map<string, ShipmentAllocation[]>();
    for (const a of activeAllocations) {
      const list = map.get(a.po_line_id) || [];
      list.push(a);
      map.set(a.po_line_id, list);
    }
    return map;
  }, [activeAllocations]);

  const allSupplierCandidateRows = useMemo(() => {
    const out: Array<{ po: SFRecord; line: POLine; remaining: number }> = [];
    for (const po of purchaseOrders) {
      if (po.kind !== 'PO' || po.supplier_id !== supplierId) continue;
      for (const line of po.po_lines || []) {
        const ordered = parseQty(line.quantity);
        const rem = Math.max(0, ordered - (allocatedByLine.get(line.id) || 0));
        if (rem > 0) out.push({ po, line, remaining: rem });
      }
    }
    return out;
  }, [purchaseOrders, supplierId, allocatedByLine]);

  const candidateRows = useMemo(() => {
    if (!onlyInitialPO || !effectiveInitialPO) return allSupplierCandidateRows;
    return allSupplierCandidateRows.filter((row) => row.po.id === effectiveInitialPO.id);
  }, [allSupplierCandidateRows, onlyInitialPO, effectiveInitialPO]);

  const initialPOAllocatedLines = useMemo(() => {
    if (!effectiveInitialPO) return [];
    return (effectiveInitialPO.po_lines || []).map((line) => ({
      line,
      ordered: parseQty(line.quantity),
      allocated: allocatedByLine.get(line.id) || 0,
      lineAllocs: allocationsByLine.get(line.id) || [],
    }));
  }, [effectiveInitialPO, allocatedByLine, allocationsByLine]);

  const [pickedIds, setPickedIds] = useState<Set<string>>(() => {
    if (initialLineIds.length > 0) return new Set(initialLineIds);
    // For supplier creating a new shipment booking, start empty so booking container upfront is effortless
    if (!isStaff && !initialPO) return new Set();
    return new Set(candidateRows.slice(0, 20).map((c) => c.line.id));
  });

  const [qtyMap, setQtyMap] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const row of allSupplierCandidateRows) {
      init[row.line.id] = String(row.remaining);
    }
    return init;
  });

  const revealAllSupplierPOs = () => {
    setOnlyInitialPO(false);
    setQtyMap((prev) => {
      const next = { ...prev };
      for (const row of allSupplierCandidateRows) {
        if (!next[row.line.id]) next[row.line.id] = String(row.remaining);
      }
      return next;
    });
    setPickedIds((prev) =>
      prev.size > 0 ? prev : new Set(allSupplierCandidateRows.slice(0, 20).map((c) => c.line.id)),
    );
  };

  const matchingShipments = useMemo(
    () =>
      shipments.filter(
        (s) =>
          s.kind === 'Shipment' &&
          s.supplier_id === supplierId &&
          (s.freight_mode || 'Container') === freightMode &&
          (freightMode === 'Air Freight' || (s.containers || []).length > 0),
      ),
    [shipments, supplierId, freightMode],
  );

  const [targetMode, setTargetMode] = useState<'existing' | 'new'>(() => {
    if (!allowCreateNew) return 'existing';
    if (initialShipment) return 'existing';
    if (prefillFromQuote) return 'new';
    return 'new';
  });
  const [existingShipmentId, setExistingShipmentId] = useState<string>(
    initialShipment?.id || matchingShipments[0]?.id || '',
  );
  const [existingContainerId, setExistingContainerId] = useState<string>(
    initialShipment?.containers?.[0]?.id || matchingShipments[0]?.containers?.[0]?.id || '',
  );

  // New shipment booking fields (Supplier side)
  const initialMode = prefillFromQuote?.freight_mode || 'Container';
  const [newRef, setNewRef] = useState(
    `SHP-2026-${Math.floor(100 + Math.random() * 890)}${initialMode === 'Air Freight' ? '-AIR' : ''}`,
  );
  const [newTitle, setNewTitle] = useState(
    prefillFromQuote
      ? `${prefillFromQuote.freight_mode === 'Air Freight' ? 'Air Freight Booking' : `${prefillFromQuote.container_size || 'Container'} Booking`} — ${prefillFromQuote.quote_ref}`
      : effectiveInitialPO
      ? `Shipment Booking — ${effectiveInitialPO.reference}`
      : 'New Container / Freight Booking',
  );
  const [newEta, setNewEta] = useState(
    prefillFromQuote?.eta ||
      new Date(
        Date.now() +
          ((prefillFromQuote?.sailing_days && prefillFromQuote.sailing_days > 0
            ? prefillFromQuote.sailing_days
            : initialMode === 'Air Freight'
            ? 7
            : 28) *
            86400000),
      )
        .toISOString()
        .slice(0, 10),
  );
  const [newPol, setNewPol] = useState(prefillFromQuote?.pol || effectiveInitialPO?.pol || 'Yantian, CN');
  const [newPod, setNewPod] = useState(prefillFromQuote?.pod || effectiveInitialPO?.pod || 'Auckland, NZ');
  const [newVessel, setNewVessel] = useState(
    prefillFromQuote?.freight_mode === 'Container' && prefillFromQuote.carrier_name
      ? prefillFromQuote.carrier_name
      : 'Maersk Sealand V.415S',
  );
  const [newContainerNo, setNewContainerNo] = useState(
    `MSKU${Math.floor(1000000 + Math.random() * 8999999)}`,
  );
  const [newContainerSize, setNewContainerSize] = useState(
    prefillFromQuote?.container_size || '40HC (High Cube)',
  );
  const [newCarrierName, setNewCarrierName] = useState(
    prefillFromQuote?.freight_mode === 'Air Freight' && prefillFromQuote.carrier_name
      ? prefillFromQuote.carrier_name
      : 'Air New Zealand Cargo',
  );
  const [newTrackingNo, setNewTrackingNo] = useState(
    `AWB-086-${Math.floor(10000000 + Math.random() * 89999999)}`,
  );
  const [newFlightNo, setNewFlightNo] = useState('NZ1088');

  const handleModeSwitch = (mode: FreightMode) => {
    setFreightMode(mode);
    setErrorMsg('');
    const nextShips = shipments.filter(
      (s) =>
        s.kind === 'Shipment' &&
        s.supplier_id === supplierId &&
        (s.freight_mode || 'Container') === mode &&
        (mode === 'Air Freight' || (s.containers || []).length > 0),
    );
    if (!allowCreateNew) {
      setTargetMode('existing');
      setExistingShipmentId(nextShips[0]?.id || '');
      setExistingContainerId(nextShips[0]?.containers?.[0]?.id || '');
    } else {
      if (targetMode === 'existing') {
        if (nextShips.length > 0) {
          setExistingShipmentId(nextShips[0].id);
          setExistingContainerId(nextShips[0].containers?.[0]?.id || '');
        } else {
          setTargetMode('new');
          setExistingShipmentId('');
          setExistingContainerId('');
        }
      }
    }
    setNewRef((prev) =>
      mode === 'Air Freight'
        ? prev.endsWith('-AIR')
          ? prev
          : `${prev}-AIR`
        : prev.replace(/-AIR$/, ''),
    );
  };

  const handleSupplierChange = (nextSupId: string) => {
    if (lockedSupplierId) return;
    setSupplierId(nextSupId);
    setOnlyInitialPO(false);
    const nextRows: string[] = [];
    const nextQty: Record<string, string> = {};
    for (const po of purchaseOrders) {
      if (po.kind !== 'PO' || po.supplier_id !== nextSupId) continue;
      for (const l of po.po_lines || []) {
        const rem = Math.max(0, parseQty(l.quantity) - (allocatedByLine.get(l.id) || 0));
        if (rem > 0) {
          nextRows.push(l.id);
          nextQty[l.id] = String(rem);
        }
      }
    }
    setPickedIds(new Set(nextRows.slice(0, 20)));
    setQtyMap((prev) => ({ ...nextQty, ...prev }));
    const nextShips = shipments.filter(
      (s) =>
        s.kind === 'Shipment' &&
        s.supplier_id === nextSupId &&
        (s.freight_mode || 'Container') === freightMode &&
        (freightMode === 'Air Freight' || (s.containers || []).length > 0),
    );
    if (!allowCreateNew) {
      setTargetMode('existing');
      setExistingShipmentId(nextShips[0]?.id || '');
      setExistingContainerId(nextShips[0]?.containers?.[0]?.id || '');
    } else if (nextShips.length > 0) {
      setExistingShipmentId(nextShips[0].id);
      setExistingContainerId(nextShips[0].containers?.[0]?.id || '');
    } else {
      setTargetMode('new');
      setExistingShipmentId('');
      setExistingContainerId('');
    }
  };

  const selectedEntries = useMemo(() => {
    return candidateRows
      .filter((r) => pickedIds.has(r.line.id))
      .map((r) => {
        const qStr = qtyMap[r.line.id] ?? String(r.remaining);
        return { ...r, moveQty: qStr };
      });
  }, [candidateRows, pickedIds, qtyMap]);

  const calcSummary = useMemo(
    () =>
      calculateFreightConsolidationSummary(
        selectedEntries.map((e) => ({
          quantity: e.moveQty,
          units_per_carton: e.line.units_per_carton || 1,
          carton_cbm: e.line.carton_cbm || '0',
          carton_gross_kg: e.line.carton_gross_kg || '0',
          carton_net_kg: e.line.carton_net_kg || '0',
        })),
      ),
    [selectedEntries],
  );

  const selectedExistingShipment = matchingShipments.find((s) => s.id === existingShipmentId);
  const existingContainers = selectedExistingShipment?.containers || [];

  const effectiveTargetMode: 'existing' | 'new' = allowCreateNew ? targetMode : 'existing';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    // Importer consolidating into existing container MUST pick at least 1 PO item.
    // Supplier adding to an existing shipment MUST pick at least 1 PO item.
    // Supplier creating a NEW shipment booking can create the container/air booking with 0 or more items.
    if (effectiveTargetMode === 'existing' && selectedEntries.length === 0) {
      setErrorMsg('Select at least one PO line item to consolidate into the container or shipment.');
      return;
    }

    const itemsPayload: FreightConsolidationPayload['items'] = [];
    for (const entry of selectedEntries) {
      const qtyNum = Number(entry.moveQty);
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
        setErrorMsg(`Quantity for ${entry.line.internal_sku} must be greater than zero.`);
        return;
      }
      if (qtyNum > entry.remaining) {
        setErrorMsg(
          `Over-allocation on ${entry.line.internal_sku}: requested ${qtyNum}, but only ${entry.remaining} ${entry.line.unit} remaining.`,
        );
        return;
      }
      const m = calculateLineMetrics({
        quantity: qtyNum,
        unit_price: entry.line.unit_price,
        units_per_carton: entry.line.units_per_carton || 1,
        carton_cbm: entry.line.carton_cbm || '0',
        carton_gross_kg: entry.line.carton_gross_kg || '0',
        carton_net_kg: entry.line.carton_net_kg || '0',
      });
      itemsPayload.push({
        po_id: entry.po.id,
        po_line_id: entry.line.id,
        quantity: String(qtyNum),
        cartons: m.cartons,
        cbm: m.cbmText,
        gross_kg: m.grossKgText,
        net_kg: m.netKgText,
      });
    }

    if (effectiveTargetMode === 'existing') {
      if (!existingShipmentId) {
        setErrorMsg(
          allowCreateNew
            ? 'Select an existing shipment or switch to New Shipment Booking.'
            : 'No existing booked shipment is available for this supplier yet. Ask the supplier to create the New Shipment Booking first.',
        );
        return;
      }
      if (freightMode === 'Container' && !existingContainerId) {
        setErrorMsg('Select a sea container on the target shipment.');
        return;
      }
      onSubmitConsolidation({
        freight_mode: freightMode,
        supplier_id: supplierId,
        target_mode: 'existing',
        existing_shipment_id: existingShipmentId,
        existing_container_id: freightMode === 'Container' ? existingContainerId : undefined,
        items: itemsPayload,
      });
      return;
    }

    if (!newRef.trim() || !newTitle.trim()) {
      setErrorMsg('Enter a Shipment Reference and Title.');
      return;
    }
    if (freightMode === 'Container' && !newContainerNo.trim()) {
      setErrorMsg('Enter a Container Number for Sea Container booking.');
      return;
    }
    if (freightMode === 'Air Freight' && (!newCarrierName.trim() || !newTrackingNo.trim())) {
      setErrorMsg('Enter Carrier Name and Air Freight Tracking Number / AWB.');
      return;
    }

    onSubmitConsolidation({
      freight_mode: freightMode,
      supplier_id: supplierId,
      target_mode: 'new',
      source_quote_id: prefillFromQuote?.id,
      new_shipment: {
        reference: newRef.trim().toUpperCase(),
        title: newTitle.trim(),
        eta: newEta,
        pol: newPol.trim(),
        pod: newPod.trim(),
        vessel: freightMode === 'Container' ? newVessel.trim() : undefined,
        container_no: freightMode === 'Container' ? newContainerNo.trim().toUpperCase() : undefined,
        container_size: freightMode === 'Container' ? newContainerSize : undefined,
        carrier_name: freightMode === 'Air Freight' ? newCarrierName.trim() : undefined,
        tracking_number: freightMode === 'Air Freight' ? newTrackingNo.trim().toUpperCase() : undefined,
        flight_number: freightMode === 'Air Freight' ? newFlightNo.trim().toUpperCase() : undefined,
      },
      items: itemsPayload,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
      <div className="max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
          <div>
            <h2 className="text-xl font-bold text-[#0F172A]">
              {isStaff
                ? 'Consolidate PO Items into Booked Container / Shipment'
                : prefillFromQuote
                ? `New Shipment Booking from Accepted Quote (${prefillFromQuote.quote_ref})`
                : 'New Shipment Booking & Freight Allocation'}
            </h2>
            <p className="text-xs text-[#475569] mt-0.5">
              {isStaff
                ? 'Select PO line items and consolidate them into an existing Sea Container or Air Freight booking created by the supplier.'
                : 'Book a new Sea Container or Air Freight shipment. You can attach PO items now or create the booking first for the importer to consolidate PO items into it.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#CBD5E1] p-2 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {prefillFromQuote && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs text-emerald-900">
            <span>
              Pre-filled from Accepted Freight Quote{' '}
              <strong className="font-mono-tabular">{prefillFromQuote.quote_ref}</strong>:{' '}
              {prefillFromQuote.freight_mode === 'Container'
                ? `${prefillFromQuote.container_size || 'Container'} · `
                : 'Air Freight · '}
              <strong className="font-mono-tabular">
                {prefillFromQuote.currency} {Number(prefillFromQuote.quoted_price).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </strong>{' '}
              ({prefillFromQuote.pol} → {prefillFromQuote.pod})
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Freight Mode & Supplier Row */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <div>
              <div className="text-xs font-medium text-[#334155] mb-1">Freight Mode *</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleModeSwitch('Container')}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    freightMode === 'Container'
                      ? 'border-[#1D5CF0] bg-[#EFF6FF] text-[#1D5CF0]'
                      : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <Ship className="h-4 w-4" /> Sea Container
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch('Air Freight')}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    freightMode === 'Air Freight'
                      ? 'border-[#1D5CF0] bg-[#EFF6FF] text-[#1D5CF0]'
                      : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <Plane className="h-4 w-4" /> Air Freight
                </button>
              </div>
            </div>

            <label className="block text-xs font-medium text-[#334155]">
              Supplier
              <select
                disabled={Boolean(lockedSupplierId)}
                value={supplierId}
                onChange={(e) => handleSupplierChange(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs disabled:bg-[#F8FAFC]"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.country})
                  </option>
                ))}
              </select>
            </label>

            {effectiveInitialPO && (
              <label className="flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-medium text-[#334155] cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyInitialPO}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setOnlyInitialPO(true);
                    } else {
                      revealAllSupplierPOs();
                    }
                  }}
                />
                <span>Only show {effectiveInitialPO.reference} (uncheck to consolidate across POs)</span>
              </label>
            )}
          </div>

          {/* Target Shipment Booking / Selection Section (put first for Supplier booking, or below items for Importer) */}
          <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#0F172A]">
                {effectiveTargetMode === 'new'
                  ? freightMode === 'Container'
                    ? 'New Sea Container Booking Details'
                    : 'New Air Freight Booking & Tracking Details'
                  : freightMode === 'Container'
                  ? 'Destination Booked Sea Container'
                  : 'Destination Booked Air Freight Shipment'}
              </h3>

              {allowCreateNew ? (
                <div className="flex rounded-lg border border-[#CBD5E1] bg-white p-0.5 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setTargetMode('new')}
                    className={`rounded-md px-3 py-1 cursor-pointer ${
                      effectiveTargetMode === 'new' ? 'bg-[#1D5CF0] text-white' : 'text-[#475569]'
                    }`}
                  >
                    + New Shipment Booking
                  </button>
                  <button
                    type="button"
                    disabled={matchingShipments.length === 0}
                    onClick={() => {
                      setTargetMode('existing');
                      if (!existingShipmentId && matchingShipments[0]) {
                        setExistingShipmentId(matchingShipments[0].id);
                        setExistingContainerId(matchingShipments[0].containers?.[0]?.id || '');
                      }
                    }}
                    className={`rounded-md px-3 py-1 disabled:opacity-40 cursor-pointer ${
                      effectiveTargetMode === 'existing' ? 'bg-slate-900 text-white' : 'text-[#475569]'
                    }`}
                  >
                    Add to Existing ({matchingShipments.length})
                  </button>
                </div>
              ) : (
                <span className="text-[11px] font-medium text-[#475569]">
                  Consolidating into supplier-booked shipment ({matchingShipments.length} available)
                </span>
              )}
            </div>

            {effectiveTargetMode === 'existing' ? (
              matchingShipments.length === 0 ? (
                <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900">
                  <Info className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                  <div>
                    <strong>No open {freightMode === 'Container' ? 'Sea Container' : 'Air Freight'} booking found for this supplier.</strong>{' '}
                    New shipment bookings are created from the Supplier Portal (after you accept a freight booking quote under{' '}
                    <strong>Shipments → Freight Booking Quotes</strong>).
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <label className="block font-medium text-[#334155]">
                    Booked {freightMode} Shipment *
                    <select
                      value={existingShipmentId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setExistingShipmentId(nextId);
                        const ship = matchingShipments.find((s) => s.id === nextId);
                        setExistingContainerId(ship?.containers?.[0]?.id || '');
                      }}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                    >
                      {matchingShipments.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.reference} — {s.title}
                          {s.tracking_number ? ` (Tracking: ${s.tracking_number})` : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  {freightMode === 'Container' ? (
                    <label className="block font-medium text-[#334155]">
                      Target Container *
                      <select
                        value={existingContainerId}
                        onChange={(e) => setExistingContainerId(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                      >
                        {existingContainers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.container_no} ({c.size})
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <div className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs">
                      <div className="font-semibold text-[#0F172A]">
                        Carrier: {selectedExistingShipment?.carrier_name || 'TBD'}
                      </div>
                      <div className="font-mono-tabular text-[#475569] mt-0.5">
                        Tracking / AWB: {selectedExistingShipment?.tracking_number || 'TBD'}
                        {selectedExistingShipment?.flight_number ? ` · Flight ${selectedExistingShipment.flight_number}` : ''}
                      </div>
                    </div>
                  )}
                </div>
              )
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <label className="block font-medium text-[#334155]">
                  Shipment Reference *
                  <input
                    required
                    value={newRef}
                    onChange={(e) => setNewRef(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>
                <label className="block font-medium text-[#334155] md:col-span-2">
                  Shipment Title *
                  <input
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  />
                </label>

                {freightMode === 'Container' ? (
                  <>
                    <label className="block font-medium text-[#334155]">
                      Container Number *
                      <input
                        required
                        value={newContainerNo}
                        onChange={(e) => setNewContainerNo(e.target.value)}
                        placeholder="MSKU9012345"
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                      />
                    </label>
                    <label className="block font-medium text-[#334155]">
                      Container Size
                      <select
                        value={newContainerSize}
                        onChange={(e) => setNewContainerSize(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                      >
                        <option>40HC (High Cube)</option>
                        <option>40GP (Standard)</option>
                        <option>20GP (Standard)</option>
                        <option>45HC (High Cube)</option>
                        <option>LCL (Consolidated)</option>
                      </select>
                    </label>
                    <label className="block font-medium text-[#334155]">
                      Vessel Name &amp; Voyage
                      <input
                        value={newVessel}
                        onChange={(e) => setNewVessel(e.target.value)}
                        placeholder="Maersk Sealand V.415S"
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label className="block font-medium text-[#334155]">
                      Air Carrier Name *
                      <input
                        required
                        value={newCarrierName}
                        onChange={(e) => setNewCarrierName(e.target.value)}
                        placeholder="Air New Zealand Cargo / DHL Express Air"
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="block font-medium text-[#334155]">
                      Tracking Number / AWB *
                      <input
                        required
                        value={newTrackingNo}
                        onChange={(e) => setNewTrackingNo(e.target.value)}
                        placeholder="AWB-086-77492011"
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                      />
                    </label>
                    <label className="block font-medium text-[#334155]">
                      Flight Number
                      <input
                        value={newFlightNo}
                        onChange={(e) => setNewFlightNo(e.target.value)}
                        placeholder="NZ1088"
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                      />
                    </label>
                  </>
                )}

                <label className="block font-medium text-[#334155]">
                  Origin (POL / Airport)
                  <input
                    value={newPol}
                    onChange={(e) => setNewPol(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Destination (POD / Airport)
                  <input
                    value={newPod}
                    onChange={(e) => setNewPod(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  ETA
                  <input
                    type="date"
                    value={newEta}
                    onChange={(e) => setNewEta(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Automatic Cargo Totals Strip */}
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3 rounded-xl border border-[#BFDBFE] bg-blue-50/50 p-3.5 text-xs">
            <div>
              <div className="text-[#475569]">Selected Lines</div>
              <div className="mt-0.5 text-base font-bold font-mono-tabular text-[#0F172A]">
                {calcSummary.lineCount}
              </div>
            </div>
            <div>
              <div className="text-[#475569]">Total Units</div>
              <div className="mt-0.5 text-base font-bold font-mono-tabular text-[#0F172A]">
                {calcSummary.totalUnits.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[#475569]">Total Cartons</div>
              <div className="mt-0.5 text-base font-bold font-mono-tabular text-[#0F172A]">
                {calcSummary.totalCartons.toLocaleString()} ctns
              </div>
            </div>
            <div>
              <div className="text-[#475569]">Gross / Net Weight</div>
              <div className="mt-0.5 text-base font-bold font-mono-tabular text-[#0F172A]">
                {calcSummary.grossKgText} / {calcSummary.netKgText} kg
              </div>
            </div>
            <div>
              <div className="text-[#475569]">Total CBM</div>
              <div className="mt-0.5 text-base font-bold font-mono-tabular text-[#0F172A]">
                {calcSummary.cbmText} CBM
              </div>
            </div>
            <div>
              <div className="text-[#475569]">
                {freightMode === 'Air Freight' ? 'Air Chargeable Wt' : 'Mode Target'}
              </div>
              <div className="mt-0.5 text-base font-bold font-mono-tabular text-[#1D5CF0]">
                {freightMode === 'Air Freight' ? `${calcSummary.chargeableKgText} kg` : 'Sea Container'}
              </div>
            </div>
          </div>

          {/* PO Line Items Selection Table */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#0F172A]">
                {effectiveTargetMode === 'new'
                  ? `Optional: Attach PO Items to This Booking (${candidateRows.length} available — or leave blank for Importer consolidation)`
                  : `Select PO Items & Quantities to Consolidate (${candidateRows.length} available line(s))`}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPickedIds(new Set(candidateRows.map((c) => c.line.id)))}
                  className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs hover:bg-[#F8FAFC] cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setPickedIds(new Set())}
                  className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs hover:bg-[#F8FAFC] cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto rounded-xl border border-[#E2E8F0]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-3 py-2 w-8">Pick</th>
                    <th className="px-3 py-2">PO Ref</th>
                    <th className="px-3 py-2">SKU</th>
                    <th className="px-3 py-2">Product</th>
                    <th className="px-3 py-2 text-right">Remaining</th>
                    <th className="px-3 py-2 text-right">Move Qty</th>
                    <th className="px-3 py-2 text-right">Auto Ctns</th>
                    <th className="px-3 py-2 text-right">Auto Weight (kg)</th>
                    <th className="px-3 py-2 text-right">Auto CBM</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {candidateRows.map(({ po, line, remaining }) => {
                    const checked = pickedIds.has(line.id);
                    const qVal = qtyMap[line.id] ?? String(remaining);
                    const m = calculateLineMetrics({
                      quantity: qVal,
                      unit_price: line.unit_price,
                      units_per_carton: line.units_per_carton || 1,
                      carton_cbm: line.carton_cbm || '0',
                      carton_gross_kg: line.carton_gross_kg || '0',
                      carton_net_kg: line.carton_net_kg || '0',
                    });
                    return (
                      <tr key={line.id} className="hover:bg-[#F8FAFC]">
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = new Set(pickedIds);
                              if (e.target.checked) next.add(line.id);
                              else next.delete(line.id);
                              setPickedIds(next);
                            }}
                          />
                        </td>
                        <td className="px-3 py-2 font-mono-tabular font-semibold whitespace-nowrap">{po.reference}</td>
                        <td className="px-3 py-2 font-mono-tabular">{line.internal_sku}</td>
                        <td className="px-3 py-2">{line.name}</td>
                        <td className="px-3 py-2 text-right font-mono-tabular text-[#475569]">
                          {remaining} {line.unit}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            min="0.0001"
                            max={remaining}
                            step="any"
                            value={qVal}
                            onChange={(e) => setQtyMap((prev) => ({ ...prev, [line.id]: e.target.value }))}
                            className="w-20 rounded border border-[#CBD5E1] px-1.5 py-1 text-right font-mono-tabular"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-mono-tabular">{m.cartons}</td>
                        <td className="px-3 py-2 text-right font-mono-tabular">{m.grossKgText}</td>
                        <td className="px-3 py-2 text-right font-mono-tabular">{m.cbmText}</td>
                      </tr>
                    );
                  })}
                  {candidateRows.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-5 text-center text-[#475569]">
                        {onlyInitialPO && effectiveInitialPO ? (
                          <div className="space-y-3">
                            <div className="font-semibold text-[#0F172A]">
                              All lines on <span className="font-mono-tabular">{effectiveInitialPO.reference}</span> are already allocated to shipment(s).
                            </div>
                            {initialPOAllocatedLines.length > 0 && (
                              <div className="mx-auto max-w-3xl rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-left text-[11px] space-y-1.5">
                                {initialPOAllocatedLines.map(({ line, ordered, allocated, lineAllocs }) => (
                                  <div
                                    key={line.id}
                                    className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] last:border-b-0 pb-1.5 last:pb-0"
                                  >
                                    <div>
                                      <span className="font-mono-tabular font-semibold text-[#0F172A]">
                                        {line.internal_sku}
                                      </span>{' '}
                                      · {line.name}{' '}
                                      <span className="font-mono-tabular text-[#64748B]">
                                        ({allocated}/{ordered} {line.unit})
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {lineAllocs.map((a) => {
                                        const shp = shipmentById.get(a.shipment_id);
                                        return (
                                          <span
                                            key={a.id}
                                            className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 font-mono-tabular text-[#1D5CF0]"
                                          >
                                            {shp?.reference || a.shipment_id} ({a.allocated_qty} {line.unit})
                                            {onRemoveAllocation && (
                                              <button
                                                type="button"
                                                title="Remove this allocation to re-consolidate into another container"
                                                onClick={() => onRemoveAllocation(a.id)}
                                                className="ml-0.5 text-red-600 hover:text-red-800 cursor-pointer"
                                              >
                                                <Trash2 className="h-3 w-3" />
                                              </button>
                                            )}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                            {allSupplierCandidateRows.length > 0 && (
                              <button
                                type="button"
                                onClick={revealAllSupplierPOs}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                              >
                                Show All Unallocated POs for This Supplier ({allSupplierCandidateRows.length} line(s))
                              </button>
                            )}
                          </div>
                        ) : (
                          <span>All PO lines for this supplier are already fully allocated to shipments.</span>
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {errorMsg && <p className="text-xs font-medium text-red-600">{errorMsg}</p>}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                effectiveTargetMode === 'existing'
                  ? selectedEntries.length === 0 || !existingShipmentId
                  : false
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-45 cursor-pointer"
            >
              <PackageCheck className="h-4 w-4" />
              {effectiveTargetMode === 'new'
                ? selectedEntries.length > 0
                  ? `Create ${freightMode} Booking + ${selectedEntries.length} Item(s)`
                  : `Create New ${freightMode} Booking`
                : `Consolidate ${selectedEntries.length} Item(s) to ${freightMode}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
