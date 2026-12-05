import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Info, PackageCheck, Plane, Ship, Trash2, X } from 'lucide-react';
import { calculateFreightConsolidationSummary, calculateLineMetrics } from '../lib/calculations';
import {
  CONTAINER_CAPACITY_SPECS,
  CONTAINER_TYPES,
  calculateContainerUtilisation,
  getReadyToShipItems,
  isShipmentEligibleForAllocation,
  parsePositiveQty,
} from '../lib/procurementWorkflow';
import type {
  ContainerType,
  CurrencyCode,
  FreightMode,
  FreightQuote,
  POLine,
  SFRecord,
  ShipmentAllocation,
  Supplier,
} from '../lib/types';

export interface FreightConsolidationPayload {
  freight_mode: FreightMode;
  supplier_id: string;
  multi_supplier_ids?: string[];
  target_mode: 'existing' | 'new';
  existing_shipment_id?: string;
  existing_container_id?: string;
  source_quote_id?: string;
  booking_id?: string;
  submission_key?: string;
  new_shipment?: {
    reference: string;
    title: string;
    container_type: ContainerType;
    shipping_method: string;
    freight_forwarder?: string;
    shipping_line?: string;
    vessel?: string;
    voyage?: string;
    booking_ref?: string;
    container_no?: string;
    container_size?: string;
    seal_no?: string;
    pol: string;
    pod: string;
    final_destination?: string;
    etd?: string;
    eta: string;
    atd?: string;
    freight_quote_ref?: string;
    freight_cost?: string;
    currency?: CurrencyCode;
    notes?: string;
    max_cbm?: number;
    max_kg?: number;
    carrier_name?: string;
    tracking_number?: string;
    flight_number?: string;
  };
  items: Array<{
    po_id: string;
    po_line_id: string;
    supplier_id: string;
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
  initialQtyByLineId?: Record<string, string>;
  initialShipment?: SFRecord | null;
  initialTargetMode?: 'existing' | 'new';
  lockMode?: 'existing' | 'new';
  prefillFromQuote?: FreightQuote | null;
  onClose: () => void;
  onSwitchToCreateBooking?: () => void;
  onSubmitConsolidation: (payload: FreightConsolidationPayload) => Promise<void> | void;
  onRemoveAllocation?: (allocationId: string) => void;
}

function makeDeterministicKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
  initialQtyByLineId,
  initialShipment = null,
  initialTargetMode,
  lockMode,
  prefillFromQuote = null,
  onClose,
  onSwitchToCreateBooking,
  onSubmitConsolidation,
  onRemoveAllocation,
}) => {
  const effectiveInitialMode: 'existing' | 'new' =
    lockMode ||
    initialTargetMode ||
    (initialShipment ? 'existing' : prefillFromQuote ? 'new' : initialPO ? 'existing' : 'existing');

  const [targetMode, setTargetMode] = useState<'existing' | 'new'>(effectiveInitialMode);
  const isBookingOnlyMode = targetMode === 'new';

  const linkedQuotePO = useMemo(
    () =>
      prefillFromQuote?.linked_po_id
        ? purchaseOrders.find((p) => p.id === prefillFromQuote.linked_po_id) || null
        : null,
    [prefillFromQuote, purchaseOrders],
  );

  const effectiveInitialPO = initialPO || linkedQuotePO;

  const defaultSupplierId =
    lockedSupplierId ||
    initialShipment?.supplier_id ||
    prefillFromQuote?.supplier_id ||
    effectiveInitialPO?.supplier_id ||
    (isBookingOnlyMode ? suppliers[0]?.id || '' : purchaseOrders[0]?.supplier_id || suppliers[0]?.id || '');

  const [supplierFilter, setSupplierFilter] = useState(defaultSupplierId);
  const [onlyInitialPO, setOnlyInitialPO] = useState(Boolean(effectiveInitialPO));
  const [containerType, setContainerType] = useState<ContainerType>(() => {
    if (initialShipment?.container_type) return initialShipment.container_type;
    if (initialShipment?.freight_mode === 'Air Freight' || prefillFromQuote?.freight_mode === 'Air Freight') {
      return 'Air Freight';
    }
    const sz = prefillFromQuote?.container_size || '';
    if (sz.includes('20')) return '20ft GP';
    if (sz.includes('45')) return '45ft HQ';
    if (sz.includes('40GP')) return '40ft GP';
    if (sz.includes('LCL')) return 'LCL';
    return '40ft HQ';
  });

  const freightMode: FreightMode = containerType === 'Air Freight' ? 'Air Freight' : 'Container';
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Deterministic IDs kept stable across retries so a failed write can be safely retried without duplicates
  const [bookingId] = useState(() => makeDeterministicKey('rec-shp'));
  const [submissionKey, setSubmissionKey] = useState(() => makeDeterministicKey('sub'));

  const defaultLimits = CONTAINER_CAPACITY_SPECS[containerType];
  const [maxCbmInput, setMaxCbmInput] = useState(String(defaultLimits.maxCbm));
  const [maxKgInput, setMaxKgInput] = useState(String(defaultLimits.maxKg));

  const handleContainerTypeChange = (nextType: ContainerType) => {
    setContainerType(nextType);
    const spec = CONTAINER_CAPACITY_SPECS[nextType];
    setMaxCbmInput(String(spec.maxCbm));
    setMaxKgInput(String(spec.maxKg));
    setNewShippingMethod(
      nextType === 'Air Freight'
        ? 'Air Freight'
        : nextType === 'LCL'
        ? 'Sea Freight (LCL)'
        : 'Sea Freight (FCL)',
    );
    setNewRef((prev) =>
      nextType === 'Air Freight'
        ? prev.endsWith('-AIR')
          ? prev
          : `${prev}-AIR`
        : prev.replace(/-AIR$/, ''),
    );
  };

  const shipmentById = useMemo(
    () => new Map(shipments.filter((s) => s.kind === 'Shipment').map((s) => [s.id, s])),
    [shipments],
  );
  const supplierNameById = useMemo(() => new Map(suppliers.map((s) => [s.id, s.name])), [suppliers]);

  const activeAllocations = useMemo(
    () => allocations.filter((a) => (shipmentById.size === 0 ? true : shipmentById.has(a.shipment_id))),
    [allocations, shipmentById],
  );

  // Ready-to-ship candidates only (items still in production cannot be allocated)
  const allReadyItems = useMemo(() => {
    const activeSupplier = lockedSupplierId || supplierFilter;
    const scopedPOs =
      !activeSupplier || activeSupplier === 'ALL'
        ? purchaseOrders
        : purchaseOrders.filter((po) => po.supplier_id === activeSupplier);
    return getReadyToShipItems(scopedPOs, activeAllocations);
  }, [purchaseOrders, activeAllocations, supplierFilter, lockedSupplierId]);

  const candidateRows = useMemo(() => {
    if (!onlyInitialPO || !effectiveInitialPO) return allReadyItems;
    return allReadyItems.filter((row) => row.po.id === effectiveInitialPO.id);
  }, [allReadyItems, onlyInitialPO, effectiveInitialPO]);

  const [pickedIds, setPickedIds] = useState<Set<string>>(() => {
    if (isBookingOnlyMode) return new Set();
    if (initialLineIds.length > 0) return new Set(initialLineIds);
    return new Set(candidateRows.slice(0, 25).map((c) => c.line.id));
  });

  const [qtyMap, setQtyMap] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = { ...(initialQtyByLineId || {}) };
    for (const row of allReadyItems) {
      if (!init[row.line.id]) init[row.line.id] = String(row.remainingReadyQty);
    }
    return init;
  });

  // Eligible existing Booked sea container or air freight shipments for the same supplier
  const matchingShipments = useMemo(() => {
    const activeSupplier = lockedSupplierId || (supplierFilter !== 'ALL' ? supplierFilter : '');
    return shipments.filter((s) => {
      if (s.kind !== 'Shipment') return false;
      if (!isShipmentEligibleForAllocation(s) && s.id !== initialShipment?.id) return false;
      if (activeSupplier) {
        const ownsBooking =
          s.supplier_id === activeSupplier ||
          (isStaff && (s.multi_supplier_ids || []).includes(activeSupplier));
        if (!ownsBooking) return false;
      }
      return true;
    });
  }, [shipments, isStaff, lockedSupplierId, supplierFilter, initialShipment?.id]);

  const [existingShipmentId, setExistingShipmentId] = useState<string>(
    initialShipment?.id || matchingShipments[0]?.id || '',
  );
  const [existingContainerId, setExistingContainerId] = useState<string>(
    initialShipment?.containers?.[0]?.id || matchingShipments[0]?.containers?.[0]?.id || '',
  );

  // Keep selected booking synced when supplier filter changes
  useEffect(() => {
    if (targetMode !== 'existing') return;
    const stillValid = matchingShipments.some((s) => s.id === existingShipmentId);
    if (!stillValid) {
      const first = matchingShipments[0];
      setExistingShipmentId(first?.id || '');
      setExistingContainerId(first?.containers?.[0]?.id || '');
    }
  }, [matchingShipments, existingShipmentId, targetMode]);

  // Booking Creation fields
  const [newRef, setNewRef] = useState(
    `SHP-2026-${Math.floor(100 + Math.random() * 890)}${containerType === 'Air Freight' ? '-AIR' : ''}`,
  );
  const [newTitle, setNewTitle] = useState(
    prefillFromQuote
      ? `${prefillFromQuote.freight_mode === 'Air Freight' ? 'Air Freight' : prefillFromQuote.container_size || containerType} — ${prefillFromQuote.quote_ref}`
      : containerType === 'Air Freight'
      ? 'Air Freight Booking'
      : 'Sea Container Booking',
  );
  const [newContainerNo, setNewContainerNo] = useState(`MSKU${Math.floor(1000000 + Math.random() * 8999999)}`);
  const [newSealNo, setNewSealNo] = useState('');
  const [newShippingMethod, setNewShippingMethod] = useState(
    containerType === 'Air Freight' ? 'Air Freight' : containerType === 'LCL' ? 'Sea Freight (LCL)' : 'Sea Freight (FCL)',
  );
  const [newForwarder, setNewForwarder] = useState('');
  const [newShippingLine, setNewShippingLine] = useState(prefillFromQuote?.carrier_name || 'Maersk Line');
  const [newVessel, setNewVessel] = useState(prefillFromQuote?.carrier_name || '');
  const [newVoyage, setNewVoyage] = useState('');
  const [newBookingRef, setNewBookingRef] = useState(prefillFromQuote?.quote_ref || '');
  const [newPol, setNewPol] = useState(prefillFromQuote?.pol || effectiveInitialPO?.pol || 'Yantian, CN');
  const [newPod, setNewPod] = useState(prefillFromQuote?.pod || effectiveInitialPO?.pod || 'Auckland, NZ');
  const [newFinalDest, setNewFinalDest] = useState('Global Waves Warehouse, Auckland, NZ');
  const [newEtd, setNewEtd] = useState('');
  const [newEta, setNewEta] = useState(
    prefillFromQuote?.eta ||
      new Date(Date.now() + (containerType === 'Air Freight' ? 7 : 28) * 86400000).toISOString().slice(0, 10),
  );
  const [newAtd] = useState('');
  const [newFreightCost, setNewFreightCost] = useState(prefillFromQuote?.quoted_price || '');
  const [newCurrency, setNewCurrency] = useState<CurrencyCode>(prefillFromQuote?.currency || 'USD');
  const [newNotes, setNewNotes] = useState('');
  const [newCarrierName, setNewCarrierName] = useState(prefillFromQuote?.carrier_name || 'Air New Zealand Cargo');
  const [newTrackingNo, setNewTrackingNo] = useState(`AWB-086-${Math.floor(10000000 + Math.random() * 89999999)}`);
  const [newFlightNo, setNewFlightNo] = useState('NZ1088');

  const selectedEntries = useMemo(() => {
    if (isBookingOnlyMode) return [];
    return candidateRows
      .filter((r) => pickedIds.has(r.line.id))
      .map((r) => {
        const qStr = qtyMap[r.line.id] ?? String(r.remainingReadyQty);
        return { ...r, moveQty: qStr };
      });
  }, [isBookingOnlyMode, candidateRows, pickedIds, qtyMap]);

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
  const existingIsAir = selectedExistingShipment?.freight_mode === 'Air Freight';

  // Live capacity & utilisation calculation for the target booked shipment
  const projectedUtilisation = useMemo(() => {
    const poById = new Map(purchaseOrders.map((p) => [p.id, p]));
    const poLineById = new Map<string, POLine>();
    for (const po of purchaseOrders) {
      for (const l of po.po_lines || []) poLineById.set(l.id, l);
    }
    const existingForTarget =
      targetMode === 'existing' && selectedExistingShipment
        ? activeAllocations.filter((a) => a.shipment_id === selectedExistingShipment.id)
        : [];
    const proposedAllocs: ShipmentAllocation[] = selectedEntries.map((e) => {
      const m = calculateLineMetrics({
        quantity: e.moveQty,
        unit_price: e.line.unit_price,
        units_per_carton: e.line.units_per_carton || 1,
        carton_cbm: e.line.carton_cbm || '0',
        carton_gross_kg: e.line.carton_gross_kg || '0',
        carton_net_kg: e.line.carton_net_kg || '0',
      });
      return {
        id: `preview-${e.line.id}`,
        shipment_id: selectedExistingShipment?.id || 'preview',
        po_id: e.po.id,
        po_line_id: e.line.id,
        allocated_qty: e.moveQty,
        cartons: m.cartons,
        cbm: m.cbmText,
        gross_kg: m.grossKgText,
        net_kg: m.netKgText,
        created_by: 'preview',
        created_at: '',
      };
    });

    const targetShipStub: SFRecord =
      targetMode === 'existing' && selectedExistingShipment
        ? selectedExistingShipment
        : {
            id: 'preview',
            kind: 'Shipment',
            reference: newRef,
            title: newTitle,
            supplier_id: supplierFilter,
            status: 'Booked',
            currency: newCurrency,
            progress: 25,
            amount: '0',
            created_at: '',
            updated_at: '',
            freight_mode: freightMode,
            container_type: containerType,
            max_cbm: Number(maxCbmInput) || defaultLimits.maxCbm,
            max_kg: Number(maxKgInput) || defaultLimits.maxKg,
          };

    return calculateContainerUtilisation(
      targetShipStub,
      [...existingForTarget, ...proposedAllocs],
      poById,
      poLineById,
    );
  }, [
    targetMode,
    selectedExistingShipment,
    activeAllocations,
    selectedEntries,
    purchaseOrders,
    newRef,
    newTitle,
    supplierFilter,
    newCurrency,
    freightMode,
    containerType,
    maxCbmInput,
    maxKgInput,
    defaultLimits,
  ]);

  // Reset the deterministic submission key whenever the user edits selections, quantities, or target shipment
  const markSelectionsEdited = () => {
    setSubmissionKey(makeDeterministicKey('sub'));
    setErrorMsg('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg('');

    if (targetMode === 'existing') {
      if (!existingShipmentId || !selectedExistingShipment) {
        setErrorMsg('Select an existing Booked sea container or air freight shipment first.');
        return;
      }
      if (selectedEntries.length === 0) {
        setErrorMsg('Select at least one Ready to Ship PO line to allocate.');
        return;
      }

      const itemsPayload: FreightConsolidationPayload['items'] = [];
      for (const entry of selectedEntries) {
        if (
          selectedExistingShipment.supplier_id &&
          entry.po.supplier_id !== selectedExistingShipment.supplier_id &&
          !(isStaff && (selectedExistingShipment.multi_supplier_ids || []).includes(entry.po.supplier_id))
        ) {
          setErrorMsg(
            `Supplier mismatch: ${entry.po.reference} belongs to ${
              supplierNameById.get(entry.po.supplier_id) || 'another supplier'
            }, but booking ${selectedExistingShipment.reference} belongs to ${
              supplierNameById.get(selectedExistingShipment.supplier_id) || 'a different supplier'
            }. Choose a booking for the same supplier.`,
          );
          return;
        }
        const qtyNum = parsePositiveQty(entry.moveQty);
        if (qtyNum <= 0) {
          setErrorMsg(`Allocation quantity for ${entry.line.internal_sku} must be greater than zero.`);
          return;
        }
        if (qtyNum > entry.remainingReadyQty + 1e-6) {
          setErrorMsg(
            `Over-allocation blocked on ${entry.line.internal_sku}: requested ${qtyNum}, but only ${entry.remainingReadyQty} ${entry.line.unit} available to allocate.`,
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
          supplier_id: entry.po.supplier_id,
          quantity: String(qtyNum),
          cartons: m.cartons,
          cbm: m.cbmText,
          gross_kg: m.grossKgText,
          net_kg: m.netKgText,
        });
      }

      const involvedSupplierIds = Array.from(
        new Set([
          selectedExistingShipment.supplier_id,
          ...itemsPayload.map((i) => i.supplier_id),
        ]),
      ).filter(Boolean);

      const payloadToSubmit: FreightConsolidationPayload = {
        freight_mode: selectedExistingShipment.freight_mode || 'Container',
        supplier_id: lockedSupplierId || selectedExistingShipment.supplier_id,
        multi_supplier_ids: involvedSupplierIds,
        target_mode: 'existing',
        existing_shipment_id: existingShipmentId,
        existing_container_id: existingIsAir
          ? undefined
          : existingContainerId || selectedExistingShipment.containers?.[0]?.id,
        submission_key: submissionKey,
        items: itemsPayload,
      };

      setSubmitting(true);
      try {
        await onSubmitConsolidation(payloadToSubmit);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Step failed (Save Allocations): Unable to allocate items to the booked shipment. Your selections and quantities remain open.',
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Create Booking mode (standalone booked Sea Container or Air Freight shipment)
    const bookingSupplierId =
      lockedSupplierId ||
      (supplierFilter && supplierFilter !== 'ALL' ? supplierFilter : suppliers[0]?.id || '');

    if (!bookingSupplierId) {
      setErrorMsg('Select a supplier for this shipment booking.');
      return;
    }
    if (!newRef.trim() || !newTitle.trim()) {
      setErrorMsg('Booking Reference and Shipment Title are required.');
      return;
    }

    const payloadToSubmit: FreightConsolidationPayload = {
      freight_mode: freightMode,
      supplier_id: bookingSupplierId,
      multi_supplier_ids: [bookingSupplierId],
      target_mode: 'new',
      booking_id: bookingId,
      submission_key: submissionKey,
      source_quote_id: prefillFromQuote?.id,
      new_shipment: {
        reference: newRef.trim().toUpperCase(),
        title: newTitle.trim(),
        container_type: containerType,
        shipping_method: newShippingMethod,
        freight_forwarder: newForwarder.trim() || undefined,
        shipping_line: newShippingLine.trim() || undefined,
        vessel: newVessel.trim() || undefined,
        voyage: newVoyage.trim() || undefined,
        booking_ref: newBookingRef.trim() || undefined,
        container_no: freightMode === 'Container' ? newContainerNo.trim().toUpperCase() : undefined,
        container_size: CONTAINER_CAPACITY_SPECS[containerType].label,
        seal_no: newSealNo.trim() || undefined,
        pol: newPol.trim(),
        pod: newPod.trim(),
        final_destination: newFinalDest.trim() || undefined,
        etd: newEtd || undefined,
        eta: newEta,
        atd: newAtd || undefined,
        freight_quote_ref: prefillFromQuote?.quote_ref || undefined,
        freight_cost: newFreightCost.trim() || undefined,
        currency: newCurrency,
        notes: newNotes.trim() || undefined,
        max_cbm: Number(maxCbmInput) || defaultLimits.maxCbm,
        max_kg: Number(maxKgInput) || defaultLimits.maxKg,
        carrier_name: freightMode === 'Air Freight' ? newCarrierName.trim() : newShippingLine.trim(),
        tracking_number: freightMode === 'Air Freight' ? newTrackingNo.trim().toUpperCase() : undefined,
        flight_number: freightMode === 'Air Freight' ? newFlightNo.trim().toUpperCase() : undefined,
      },
      items: [],
    };

    setSubmitting(true);
    try {
      await onSubmitConsolidation(payloadToSubmit);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Step failed (Create Booking): Unable to create the shipment booking. Your form remains open.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
      <div className="max-h-[94vh] w-full max-w-6xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
          <div>
            <h2 className="text-xl font-bold text-[#0F172A]">
              {targetMode === 'new' ? 'Create Booking (Sea Container / Air Freight)' : 'Add to Booked Shipment'}
            </h2>
            <p className="text-xs text-[#475569] mt-0.5">
              {targetMode === 'new'
                ? 'Book a sea container or air freight shipment first. Ready-to-ship PO lines can be allocated to this booking afterwards.'
                : 'Select one or more Ready to Ship PO lines, choose an existing Booked sea container or air freight shipment for the same supplier, and enter the quantity to allocate.'}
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

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Supplier Scope & Mode Switch (only shown if mode is not locked) */}
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
            {!lockMode && !isStaff && (
              <div className="flex rounded-lg border border-[#CBD5E1] bg-white p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setTargetMode('existing');
                    setErrorMsg('');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 cursor-pointer ${
                    targetMode === 'existing' ? 'bg-[#1D5CF0] text-white' : 'text-[#475569]'
                  }`}
                >
                  <PackageCheck className="h-3.5 w-3.5" /> Add to Booked Shipment ({matchingShipments.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTargetMode('new');
                    setErrorMsg('');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 cursor-pointer ${
                    targetMode === 'new' ? 'bg-slate-900 text-white' : 'text-[#475569]'
                  }`}
                >
                  <Ship className="h-3.5 w-3.5" /> Create Booking
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <label className="block text-xs font-medium text-[#334155]">
                Supplier
                <select
                  disabled={Boolean(lockedSupplierId) || Boolean(initialShipment)}
                  value={supplierFilter}
                  onChange={(e) => {
                    setSupplierFilter(e.target.value);
                    setOnlyInitialPO(false);
                    markSelectionsEdited();
                  }}
                  className="ml-2 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs disabled:bg-[#F8FAFC]"
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.country})
                    </option>
                  ))}
                </select>
              </label>

              {targetMode === 'existing' && effectiveInitialPO && (
                <label className="flex items-center gap-1.5 text-xs font-medium text-[#334155] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyInitialPO}
                    onChange={(e) => {
                      setOnlyInitialPO(e.target.checked);
                      markSelectionsEdited();
                    }}
                  />
                  <span>Only {effectiveInitialPO.reference}</span>
                </label>
              )}
            </div>
          </div>

          {/* Existing Booked Shipment Selector OR Create Booking Form */}
          {targetMode === 'existing' ? (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs space-y-3">
              {matchingShipments.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-amber-900">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                    <div>
                      <div className="font-semibold">
                        No open Booked shipment found for {supplierNameById.get(supplierFilter) || 'this supplier'}.
                      </div>
                      <div className="text-[11px] text-amber-800 mt-0.5">
                        {isStaff
                          ? 'Ask the supplier to create a Sea Container or Air Freight booking in the Supplier Portal first, then return here to allocate ready PO items.'
                          : 'Create a Sea Container or Air Freight booking under Shipments first, then return here to allocate ready PO items.'}
                      </div>
                    </div>
                  </div>
                  {onSwitchToCreateBooking && (
                    <button
                      type="button"
                      onClick={onSwitchToCreateBooking}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                    >
                      <Ship className="h-3.5 w-3.5" /> Go to Create Booking
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label className="block font-medium text-[#334155]">
                    Booked Shipment (Sea Container / Air Freight) *
                    <select
                      value={existingShipmentId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setExistingShipmentId(nextId);
                        const ship = matchingShipments.find((s) => s.id === nextId);
                        setExistingContainerId(ship?.containers?.[0]?.id || '');
                        markSelectionsEdited();
                      }}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#0F172A]"
                    >
                      {matchingShipments.map((s) => {
                        const modeLabel =
                          s.freight_mode === 'Air Freight'
                            ? 'Air Freight'
                            : `Sea Container · ${s.container_type || s.containers?.[0]?.size || '40ft HQ'}`;
                        return (
                          <option key={s.id} value={s.id}>
                            {s.reference} · {modeLabel} — {s.title} [{s.status}]
                          </option>
                        );
                      })}
                    </select>
                  </label>
                  {!existingIsAir && existingContainers.length > 0 && (
                    <label className="block font-medium text-[#334155]">
                      Target Sea Container *
                      <select
                        value={existingContainerId}
                        onChange={(e) => {
                          setExistingContainerId(e.target.value);
                          markSelectionsEdited();
                        }}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                      >
                        {existingContainers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.container_no} ({c.size})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {existingIsAir && selectedExistingShipment && (
                    <div className="flex items-center gap-2 rounded-lg border border-[#BFDBFE] bg-white px-3 py-2 text-xs text-[#334155]">
                      <Plane className="h-4 w-4 text-[#1D5CF0] shrink-0" />
                      <div>
                        <div className="font-semibold text-[#0F172A]">
                          Air Freight · {selectedExistingShipment.carrier_name || 'Air Carrier'}
                        </div>
                        <div className="font-mono-tabular text-[11px] text-[#64748B]">
                          {selectedExistingShipment.tracking_number || 'AWB TBD'} · Status stays {selectedExistingShipment.status}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <label className="block font-medium text-[#334155]">
                  Booking Reference *
                  <input
                    required
                    value={newRef}
                    onChange={(e) => setNewRef(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Freight Mode / Container Type *
                  <select
                    value={containerType}
                    onChange={(e) => handleContainerTypeChange(e.target.value as ContainerType)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-semibold"
                  >
                    {CONTAINER_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {CONTAINER_CAPACITY_SPECS[t].label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block font-medium text-[#334155]">
                  Max Volume (CBM)
                  <input
                    type="number"
                    step="0.1"
                    min="1"
                    value={maxCbmInput}
                    onChange={(e) => setMaxCbmInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Max Payload (kg)
                  <input
                    type="number"
                    step="10"
                    min="100"
                    value={maxKgInput}
                    onChange={(e) => setMaxKgInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <label className="block font-medium text-[#334155] md:col-span-2">
                  Shipment Title *
                  <input
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5"
                  />
                </label>
                {freightMode === 'Container' ? (
                  <>
                    <label className="block font-medium text-[#334155]">
                      Container Number
                      <input
                        value={newContainerNo}
                        onChange={(e) => setNewContainerNo(e.target.value)}
                        placeholder="MSKU9012345"
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono-tabular"
                      />
                    </label>
                    <label className="block font-medium text-[#334155]">
                      Seal Number
                      <input
                        value={newSealNo}
                        onChange={(e) => setNewSealNo(e.target.value)}
                        placeholder="SL-88412"
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono-tabular"
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label className="block font-medium text-[#334155]">
                      Air Carrier *
                      <input
                        value={newCarrierName}
                        onChange={(e) => setNewCarrierName(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5"
                      />
                    </label>
                    <label className="block font-medium text-[#334155]">
                      AWB / Tracking No *
                      <input
                        value={newTrackingNo}
                        onChange={(e) => setNewTrackingNo(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono-tabular"
                      />
                    </label>
                  </>
                )}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <label className="block font-medium text-[#334155]">
                  Shipping Method
                  <input
                    value={newShippingMethod}
                    onChange={(e) => setNewShippingMethod(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Freight Forwarder
                  <input
                    value={newForwarder}
                    onChange={(e) => setNewForwarder(e.target.value)}
                    placeholder="Mainfreight / Flexport"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Shipping Line
                  <input
                    value={newShippingLine}
                    onChange={(e) => setNewShippingLine(e.target.value)}
                    placeholder="Maersk / COSCO / MSC"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Vessel / Flight
                  <input
                    value={freightMode === 'Air Freight' ? newFlightNo : newVessel}
                    onChange={(e) =>
                      freightMode === 'Air Freight' ? setNewFlightNo(e.target.value) : setNewVessel(e.target.value)
                    }
                    placeholder={freightMode === 'Air Freight' ? 'NZ1088' : 'Maersk Sealand'}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Voyage / Booking Ref
                  <input
                    value={newBookingRef || newVoyage}
                    onChange={(e) => {
                      setNewBookingRef(e.target.value);
                      setNewVoyage(e.target.value);
                    }}
                    placeholder="V.415S / BK-9921"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
                <label className="block font-medium text-[#334155]">
                  Port of Loading (POL)
                  <input
                    value={newPol}
                    onChange={(e) => setNewPol(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Port of Discharge (POD)
                  <input
                    value={newPod}
                    onChange={(e) => setNewPod(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Final Destination
                  <input
                    value={newFinalDest}
                    onChange={(e) => setNewFinalDest(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  ETD
                  <input
                    type="date"
                    value={newEtd}
                    onChange={(e) => setNewEtd(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  ETA
                  <input
                    type="date"
                    value={newEta}
                    onChange={(e) => setNewEta(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono-tabular"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Freight Cost ({newCurrency})
                  <div className="mt-1 flex gap-1">
                    <select
                      value={newCurrency}
                      onChange={(e) => setNewCurrency(e.target.value as CurrencyCode)}
                      className="rounded-lg border border-[#CBD5E1] bg-white px-1.5 py-1.5 text-[11px]"
                    >
                      <option value="USD">USD</option>
                      <option value="NZD">NZD</option>
                      <option value="CNY">CNY</option>
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={newFreightCost}
                      onChange={(e) => setNewFreightCost(e.target.value)}
                      placeholder="0.00"
                      className="w-full rounded-lg border border-[#CBD5E1] bg-white px-2 py-1.5 font-mono-tabular"
                    />
                  </div>
                </label>
              </div>
              <label className="block font-medium text-[#334155]">
                Booking Notes
                <input
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Loading priority, cut-off times, fragile cargo handling notes..."
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5"
                />
              </label>
            </div>
          )}

          {/* Capacity & Ready-to-Ship SKU Allocation Table (shown only in Add to Booked Shipment mode) */}
          {targetMode === 'existing' && (
            <>
              {selectedExistingShipment && (
                <div
                  className={`rounded-xl border p-4 space-y-3 text-xs ${
                    projectedUtilisation.isOverloaded
                      ? 'border-red-300 bg-red-50/70'
                      : 'border-[#BFDBFE] bg-blue-50/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-[#0F172A]">
                      Projected Capacity — {selectedExistingShipment.reference} ({projectedUtilisation.containerType})
                    </div>
                    <div className="font-mono-tabular text-[#334155]">
                      <b>{projectedUtilisation.skuCount}</b> SKUs · <b>{projectedUtilisation.totalUnits.toLocaleString()}</b> units ·{' '}
                      <b>{projectedUtilisation.totalCartons}</b> ctns
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <div className="flex justify-between font-mono-tabular">
                        <span className="font-medium text-[#334155]">
                          Volume: <b>{projectedUtilisation.usedCbm.toFixed(3)}</b> / {projectedUtilisation.maxCbm} CBM
                        </span>
                        <span className={projectedUtilisation.isOverVolume ? 'font-bold text-red-700' : 'font-semibold text-[#1D5CF0]'}>
                          {projectedUtilisation.volumePct}% ({projectedUtilisation.remainingCbm.toFixed(2)} CBM left)
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className={`h-full transition-all ${projectedUtilisation.isOverVolume ? 'bg-red-600' : 'bg-[#1D5CF0]'}`}
                          style={{ width: `${Math.min(100, projectedUtilisation.volumePct)}%` }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between font-mono-tabular">
                        <span className="font-medium text-[#334155]">
                          Weight: <b>{projectedUtilisation.usedKg.toFixed(1)}</b> / {projectedUtilisation.maxKg.toLocaleString()} kg
                        </span>
                        <span className={projectedUtilisation.isOverWeight ? 'font-bold text-red-700' : 'font-semibold text-emerald-700'}>
                          {projectedUtilisation.weightPct}% ({projectedUtilisation.remainingKg.toFixed(0)} kg left)
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className={`h-full transition-all ${projectedUtilisation.isOverWeight ? 'bg-red-600' : 'bg-emerald-600'}`}
                          style={{ width: `${Math.min(100, projectedUtilisation.weightPct)}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {projectedUtilisation.isOverloaded && (
                    <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-white px-3 py-2 text-red-700 font-medium">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>
                        Capacity Warning: Projected cargo exceeds maximum shipment{' '}
                        {projectedUtilisation.isOverVolume && projectedUtilisation.isOverWeight
                          ? 'volume and weight'
                          : projectedUtilisation.isOverVolume
                          ? 'volume (CBM)'
                          : 'payload weight (kg)'}
                        . Reduce allocation quantities or choose another booking.
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
                    <Info className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Adding items keeps the shipment status as <strong>Booked</strong> until it actually departs.
                    </span>
                  </div>
                </div>
              )}

              {/* Ready-to-Ship SKU Selection Table */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#0F172A]">
                    Ready-to-Ship PO Lines ({candidateRows.length}) — Partial allocations allowed
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPickedIds(new Set(candidateRows.map((c) => c.line.id)));
                        markSelectionsEdited();
                      }}
                      className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs hover:bg-[#F8FAFC] cursor-pointer"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPickedIds(new Set());
                        markSelectionsEdited();
                      }}
                      className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs hover:bg-[#F8FAFC] cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="max-h-60 overflow-y-auto rounded-xl border border-[#E2E8F0]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
                      <tr>
                        <th className="px-2.5 py-2 w-8">Pick</th>
                        <th className="px-2.5 py-2">PO Ref</th>
                        {isStaff && <th className="px-2.5 py-2">Supplier</th>}
                        <th className="px-2.5 py-2">SKU</th>
                        <th className="px-2.5 py-2">Product</th>
                        <th className="px-2.5 py-2 text-right">Ready Qty</th>
                        <th className="px-2.5 py-2 text-right">Already Allocated</th>
                        <th className="px-2.5 py-2 text-right">Available to Allocate</th>
                        <th className="px-2.5 py-2 text-right">Allocate Qty</th>
                        <th className="px-2.5 py-2 text-right">Ctns</th>
                        <th className="px-2.5 py-2 text-right">GW (kg)</th>
                        <th className="px-2.5 py-2 text-right">CBM</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {candidateRows.map((row) => {
                        const checked = pickedIds.has(row.line.id);
                        const qVal = qtyMap[row.line.id] ?? String(row.remainingReadyQty);
                        const m = calculateLineMetrics({
                          quantity: qVal,
                          unit_price: row.line.unit_price,
                          units_per_carton: row.line.units_per_carton || 1,
                          carton_cbm: row.line.carton_cbm || '0',
                          carton_gross_kg: row.line.carton_gross_kg || '0',
                          carton_net_kg: row.line.carton_net_kg || '0',
                        });
                        return (
                          <tr key={row.line.id} className="hover:bg-[#F8FAFC]">
                            <td className="px-2.5 py-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const next = new Set(pickedIds);
                                  if (e.target.checked) next.add(row.line.id);
                                  else next.delete(row.line.id);
                                  setPickedIds(next);
                                  markSelectionsEdited();
                                }}
                              />
                            </td>
                            <td className="px-2.5 py-2 font-mono-tabular font-semibold whitespace-nowrap">{row.po.reference}</td>
                            {isStaff && (
                              <td className="px-2.5 py-2 text-[#475569] whitespace-nowrap">
                                {supplierNameById.get(row.po.supplier_id) || 'Supplier'}
                              </td>
                            )}
                            <td className="px-2.5 py-2 font-mono-tabular">{row.line.internal_sku}</td>
                            <td className="px-2.5 py-2">{row.line.name}</td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular text-[#0F172A]">
                              {row.readyQty} {row.line.unit}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular text-[#475569]">
                              {row.allocatedQty} {row.line.unit}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular text-emerald-700 font-semibold">
                              {row.remainingReadyQty} {row.line.unit}
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              <input
                                type="number"
                                min="0.0001"
                                max={row.remainingReadyQty}
                                step="any"
                                value={qVal}
                                onChange={(e) => {
                                  setQtyMap((prev) => ({ ...prev, [row.line.id]: e.target.value }));
                                  if (!pickedIds.has(row.line.id)) {
                                    setPickedIds((prev) => new Set(prev).add(row.line.id));
                                  }
                                  markSelectionsEdited();
                                }}
                                className="w-20 rounded border border-[#CBD5E1] px-1.5 py-1 text-right font-mono-tabular"
                              />
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular">{m.cartons}</td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular">{m.grossKgText}</td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular">{m.cbmText}</td>
                          </tr>
                        );
                      })}
                      {candidateRows.length === 0 && (
                        <tr>
                          <td colSpan={isStaff ? 12 : 11} className="px-4 py-6 text-center text-[#64748B]">
                            No Ready-to-Ship SKU quantities remaining to allocate for this filter.
                            {onRemoveAllocation && effectiveInitialPO && (
                              <div className="mt-2 flex justify-center gap-2 flex-wrap">
                                {activeAllocations
                                  .filter((a) => a.po_id === effectiveInitialPO.id)
                                  .slice(0, 6)
                                  .map((a) => (
                                    <button
                                      key={a.id}
                                      type="button"
                                      onClick={() => onRemoveAllocation(a.id)}
                                      className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-100"
                                    >
                                      <Trash2 className="h-3 w-3" /> Release {a.allocated_qty} units from{' '}
                                      {shipmentById.get(a.shipment_id)?.reference || a.shipment_id}
                                    </button>
                                  ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {errorMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E2E8F0]">
            <div className="text-xs font-mono-tabular text-[#475569]">
              {targetMode === 'existing' ? (
                <>
                  Selected Cargo: <b>{calcSummary.lineCount}</b> lines · <b>{calcSummary.totalUnits.toLocaleString()}</b> units ·{' '}
                  <b>{calcSummary.totalCartons}</b> ctns · <b>{calcSummary.cbmText}</b> CBM · <b>{calcSummary.grossKgText}</b> kg
                </>
              ) : (
                <>
                  New Booking Mode: <b>{freightMode === 'Air Freight' ? 'Air Freight' : `Sea Container (${containerType})`}</b> · Initial Status:{' '}
                  <b className="text-[#1D5CF0]">Booked</b>
                </>
              )}
            </div>
            <div className="flex items-center gap-2">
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
                  submitting ||
                  (targetMode === 'existing' ? selectedEntries.length === 0 || !existingShipmentId : false)
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-45 cursor-pointer"
              >
                {targetMode === 'new' ? <Ship className="h-4 w-4" /> : <PackageCheck className="h-4 w-4" />}
                {submitting
                  ? 'Saving...'
                  : targetMode === 'new'
                  ? 'Create Booking'
                  : `Add to Booked Shipment (${selectedEntries.length} ${selectedEntries.length === 1 ? 'SKU' : 'SKUs'})`}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
