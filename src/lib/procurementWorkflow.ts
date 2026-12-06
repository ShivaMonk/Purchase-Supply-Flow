import { calculateLineMetrics, formatPlainScaled } from './calculations';
import type {
  ContainerType,
  ContainerWorkflowStatus,
  CurrencyCode,
  POLine,
  POLineStatus,
  RFQLine,
  SFRecord,
  ShipmentAllocation,
  Supplier,
} from './types';

// =============================================================================
// CANONICAL STATUS CONSTANTS & CONTAINER CAPACITY SPECIFICATIONS
// =============================================================================

export const PO_LINE_STATUSES: readonly POLineStatus[] = [
  'PO Confirmed',
  'Awaiting Production',
  'In Production',
  'Production Completed',
  'Ready to Ship',
  'Partially Allocated',
  'Fully Allocated',
  'Partially Shipped',
  'Fully Shipped',
  'Delivered',
  'Completed',
  'Cancelled',
] as const;

export const CONTAINER_TYPES: readonly ContainerType[] = [
  '20ft GP',
  '40ft GP',
  '40ft HQ',
  '45ft HQ',
  'LCL',
  'Air Freight',
  'Custom Shipment',
] as const;

export const CONTAINER_WORKFLOW_STATUSES: readonly ContainerWorkflowStatus[] = [
  'Draft',
  'Booked',
  'Awaiting Supplier Confirmation',
  'Awaiting Importer Confirmation',
  'Confirmed',
  'Booking Confirmed',
  'Loading',
  'Loaded',
  'Ready for Dispatch',
  'In Transit',
  'Customs Clearance',
  'Arrived',
  'Delivered',
  'Completed',
  'Cancelled',
] as const;

export interface ContainerCapacitySpec {
  type: ContainerType;
  label: string;
  defaultMaxCbm: number;
  defaultMaxKg: number;
  maxCbm: number;
  maxKg: number;
  freightMode: 'Container' | 'Air Freight';
}

export const CONTAINER_CAPACITY_SPECS: Record<ContainerType, ContainerCapacitySpec> = {
  '20ft GP': {
    type: '20ft GP',
    label: '20ft GP (Standard)',
    defaultMaxCbm: 33.2,
    defaultMaxKg: 28200,
    maxCbm: 33.2,
    maxKg: 28200,
    freightMode: 'Container',
  },
  '40ft GP': {
    type: '40ft GP',
    label: '40ft GP (Standard)',
    defaultMaxCbm: 67.7,
    defaultMaxKg: 26700,
    maxCbm: 67.7,
    maxKg: 26700,
    freightMode: 'Container',
  },
  '40ft HQ': {
    type: '40ft HQ',
    label: '40ft HQ (High Cube)',
    defaultMaxCbm: 76.4,
    defaultMaxKg: 26500,
    maxCbm: 76.4,
    maxKg: 26500,
    freightMode: 'Container',
  },
  '45ft HQ': {
    type: '45ft HQ',
    label: '45ft HQ (High Cube)',
    defaultMaxCbm: 86.0,
    defaultMaxKg: 25600,
    maxCbm: 86.0,
    maxKg: 25600,
    freightMode: 'Container',
  },
  LCL: {
    type: 'LCL',
    label: 'LCL (Less than Container Load)',
    defaultMaxCbm: 15.0,
    defaultMaxKg: 10000,
    maxCbm: 15.0,
    maxKg: 10000,
    freightMode: 'Container',
  },
  'Air Freight': {
    type: 'Air Freight',
    label: 'Air Freight',
    defaultMaxCbm: 20.0,
    defaultMaxKg: 5000,
    maxCbm: 20.0,
    maxKg: 5000,
    freightMode: 'Air Freight',
  },
  'Custom Shipment': {
    type: 'Custom Shipment',
    label: 'Custom Shipment',
    defaultMaxCbm: 50.0,
    defaultMaxKg: 20000,
    maxCbm: 50.0,
    maxKg: 20000,
    freightMode: 'Container',
  },
};

export function inferContainerType(sizeOrType?: string | null, freightMode?: string | null): ContainerType {
  const s = (sizeOrType || '').toLowerCase();
  if (freightMode === 'Air Freight' || s.includes('air')) return 'Air Freight';
  if (s.includes('45')) return '45ft HQ';
  if (s.includes('40hc') || s.includes('40ft hq') || s.includes('high cube')) return '40ft HQ';
  if (s.includes('40')) return '40ft GP';
  if (s.includes('20')) return '20ft GP';
  if (s.includes('lcl')) return 'LCL';
  if (s.includes('custom')) return 'Custom Shipment';
  return '40ft HQ';
}

export function getShipmentCapacityLimits(shipment: SFRecord): { maxCbm: number; maxKg: number; containerType: ContainerType } {
  const firstContainer = shipment.containers?.[0];
  const containerType =
    shipment.container_type ||
    firstContainer?.container_type ||
    inferContainerType(firstContainer?.size, shipment.freight_mode);
  const spec = CONTAINER_CAPACITY_SPECS[containerType] || CONTAINER_CAPACITY_SPECS['40ft HQ'];

  // If multiple sea containers exist on the shipment, sum their capacities
  if (shipment.containers && shipment.containers.length > 0 && shipment.freight_mode !== 'Air Freight') {
    const sumCbm = shipment.containers.reduce((sum, c) => sum + (Number(c.max_cbm) || spec.defaultMaxCbm), 0);
    const sumKg = shipment.containers.reduce((sum, c) => sum + (Number(c.max_kg) || spec.defaultMaxKg), 0);
    return {
      maxCbm: Number(shipment.max_cbm) > 0 ? Number(shipment.max_cbm) : sumCbm,
      maxKg: Number(shipment.max_kg) > 0 ? Number(shipment.max_kg) : sumKg,
      containerType,
    };
  }

  return {
    maxCbm: Number(shipment.max_cbm) > 0 ? Number(shipment.max_cbm) : spec.defaultMaxCbm,
    maxKg: Number(shipment.max_kg) > 0 ? Number(shipment.max_kg) : spec.defaultMaxKg,
    containerType,
  };
}

// =============================================================================
// NUMERIC & QUANTITY HELPERS
// =============================================================================

export function parsePositiveQty(raw: unknown): number {
  const cleaned = String(raw ?? '').replace(/,/g, '').trim();
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function parseNonNegativeQty(raw: unknown): number {
  const cleaned = String(raw ?? '').replace(/,/g, '').trim();
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

// =============================================================================
// RFQ QUOTE ELIGIBILITY & CONSOLIDATION RULES
// =============================================================================

/**
 * Unquoted products (missing/zero/non-numeric supplier unit price) MUST NOT be approved
 * or transferred to a Purchase Order.
 */
export function isRfqLineQuoted(line: Pick<RFQLine, 'price'>): boolean {
  return parsePositiveQty(line.price) > 0;
}

/**
 * Only open Draft POs (same supplier, currency, and not yet confirmed/in production)
 * may receive newly consolidated RFQ lines without an explicit amendment or new PO.
 */
export function isPoOpenForRfqConsolidation(po: SFRecord, supplierId: string, currency: CurrencyCode): boolean {
  if (po.kind !== 'PO') return false;
  if (po.supplier_id !== supplierId) return false;
  if (po.currency !== currency) return false;
  const st = (po.status || '').trim().toLowerCase();
  return st === 'draft';
}

// =============================================================================
// SHIPMENT STATUS CLASSIFICATION & 7-TAB MAPPING
// =============================================================================

export type ShipmentsWorkflowTab =
  | 'ready'
  | 'planning'
  | 'confirmed'
  | 'in_transit'
  | 'customs'
  | 'delivered'
  | 'history'
  | 'quotes';

export function isShipmentInDraftPlanning(statusOrRecord?: string | SFRecord | null): boolean {
  const status = typeof statusOrRecord === 'string' ? statusOrRecord : statusOrRecord?.status;
  const s = (status || '').trim().toLowerCase();
  return (
    s === '' ||
    s === 'draft' ||
    s === 'booked' ||
    s === 'container planning' ||
    s === 'awaiting supplier confirmation' ||
    s === 'awaiting importer confirmation'
  );
}

export function isShipmentConfirmedStage(status?: string | null): boolean {
  const s = (status || '').trim().toLowerCase();
  return (
    s === 'confirmed' ||
    s === 'container confirmed' ||
    s === 'booking confirmed' ||
    s === 'loading' ||
    s === 'loaded' ||
    s === 'ready for dispatch'
  );
}

export function isShipmentInTransitStage(status?: string | null): boolean {
  const s = (status || '').trim().toLowerCase();
  return s === 'in transit' || s === 'departed' || s === 'shipped';
}

export function isShipmentCustomsStage(status?: string | null): boolean {
  const s = (status || '').trim().toLowerCase();
  return s === 'customs clearance' || s === 'arrived' || s === 'customs hold';
}

export function isShipmentDeliveredStage(status?: string | null): boolean {
  const s = (status || '').trim().toLowerCase();
  return s === 'delivered' || s === 'received';
}

export function isShipmentHistoryStage(status?: string | null): boolean {
  const s = (status || '').trim().toLowerCase();
  return s === 'completed' || s === 'closed' || s === 'cancelled';
}

export function isShipmentLockedForEdits(shipment: SFRecord): boolean {
  if (shipment.importer_confirmed && shipment.supplier_confirmed) return true;
  return (
    isShipmentConfirmedStage(shipment.status) ||
    isShipmentInTransitStage(shipment.status) ||
    isShipmentCustomsStage(shipment.status) ||
    isShipmentDeliveredStage(shipment.status) ||
    isShipmentHistoryStage(shipment.status)
  );
}

export function isShipmentEligibleForAllocation(shipment?: SFRecord | null): boolean {
  if (!shipment || shipment.kind !== 'Shipment') return false;
  if (isShipmentInTransitStage(shipment.status)) return false;
  if (isShipmentCustomsStage(shipment.status)) return false;
  if (isShipmentDeliveredStage(shipment.status)) return false;
  if (isShipmentHistoryStage(shipment.status)) return false;
  if (shipment.importer_confirmed && shipment.supplier_confirmed) return false;
  return true;
}

export function getShipmentWorkflowTab(shipment: SFRecord): Exclude<ShipmentsWorkflowTab, 'ready' | 'quotes'> {
  if (isShipmentHistoryStage(shipment.status)) return 'history';
  if (isShipmentDeliveredStage(shipment.status)) return 'delivered';
  if (isShipmentCustomsStage(shipment.status)) return 'customs';
  if (isShipmentInTransitStage(shipment.status)) return 'in_transit';
  if (isShipmentConfirmedStage(shipment.status) || (shipment.importer_confirmed && shipment.supplier_confirmed)) {
    return 'confirmed';
  }
  return 'planning';
}

// =============================================================================
// SKU-LEVEL PO LINE QUANTITY BREAKDOWN & AUTOMATIC STATUS DERIVATION
// =============================================================================

export interface POLineQuantityBreakdown {
  ordered: number;
  ready: number;
  allocated: number;
  shipped: number;
  delivered: number;
  received: number;
  damaged: number;
  missing: number;
  wrongItem: number;
  availableToConsolidate: number;
  inProductionRemaining: number;
  movedToShipments: boolean;
  effectiveStatus: POLineStatus;
  // Ergonomic aliases used by PO / Ready-to-Ship UI modals
  orderedQty: number;
  readyQty: number;
  allocatedQty: number;
  receivedQty: number;
  remainingReadyQty: number;
  remainingInProductionQty: number;
}

/**
 * Computes authoritative SKU-level quantities for a single PO line across all live shipments
 * and allocations. Enforces:
 * - Products explicitly in production (ready_qty = 0) cannot be allocated.
 * - Only ready-to-ship quantities moved to Shipments (or legacy pre-workflow PO lines
 *   without explicit production tracking) are available for container consolidation.
 * - Partial shipments are tracked precisely:
 *   ordered = 100, ready = 80, allocated = 60 -> availableToConsolidate = 20, inProductionRemaining = 20.
 */
export function getPOLineQuantityBreakdown(
  line: POLine,
  allocations: ShipmentAllocation[],
  shipmentById: Map<string, SFRecord> = new Map(),
): POLineQuantityBreakdown {
  const ordered = parsePositiveQty(line.quantity);
  const lineAllocs = allocations.filter((a) => {
    if (a.po_line_id !== line.id) return false;
    const shp = shipmentById.get(a.shipment_id);
    if (shp && (shp.status || '').toLowerCase() === 'cancelled') return false;
    return true;
  });

  let allocated = 0;
  let shipped = 0;
  let delivered = 0;
  let allocReceived = 0;
  let allocDamaged = 0;
  let allocMissing = 0;
  let allocWrong = 0;
  const seenAllocIds = new Set<string>();

  for (const a of lineAllocs) {
    seenAllocIds.add(a.id);
    const qty = parsePositiveQty(a.allocated_qty);
    allocated += qty;
    const shp = shipmentById.get(a.shipment_id);
    const st = shp?.status || '';
    if (
      isShipmentInTransitStage(st) ||
      isShipmentCustomsStage(st) ||
      isShipmentDeliveredStage(st) ||
      (shp && (st || '').toLowerCase() === 'completed')
    ) {
      shipped += qty;
    }
    if (isShipmentDeliveredStage(st) || (shp && (st || '').toLowerCase() === 'completed')) {
      delivered += qty;
    }
    allocReceived += parseNonNegativeQty(a.received_qty);
    allocDamaged += parseNonNegativeQty(a.damaged_qty);
    allocMissing += parseNonNegativeQty(a.missing_qty);
    allocWrong += parseNonNegativeQty(a.wrong_item_qty);
  }

  // Reconcile transactional PO-line ledger (catches concurrent allocations committed on the PO
  // before the client's allocations subscription snapshot arrives)
  if (line.allocated_by_id && typeof line.allocated_by_id === 'object') {
    for (const [allocId, rawQty] of Object.entries(line.allocated_by_id)) {
      if (seenAllocIds.has(allocId)) continue;
      const qty = parsePositiveQty(rawQty);
      if (qty > 0) allocated += qty;
    }
  }

  const received = Math.max(parseNonNegativeQty(line.received_qty), allocReceived);
  const damaged = Math.max(parseNonNegativeQty(line.damaged_qty), allocDamaged);
  const missing = Math.max(parseNonNegativeQty(line.missing_qty), allocMissing);
  const wrongItem = Math.max(parseNonNegativeQty(line.wrong_item_qty), allocWrong);

  const hasExplicitProductionState =
    line.production_status !== undefined ||
    line.ready_qty !== undefined ||
    line.moved_to_shipments !== undefined;

  let ready = 0;
  let movedToShipments = false;

  if (hasExplicitProductionState) {
    const explicitReady = parseNonNegativeQty(line.ready_qty);
    if (line.production_status === 'Ready to Ship' || line.moved_to_shipments) {
      ready = explicitReady > 0 ? Math.min(ordered, explicitReady) : Math.max(allocated, ordered);
      movedToShipments = Boolean(line.moved_to_shipments || line.production_status === 'Ready to Ship');
    } else if (
      line.production_status === 'Production Completed' ||
      line.production_status === 'Partially Allocated' ||
      line.production_status === 'Fully Allocated' ||
      line.production_status === 'Partially Shipped' ||
      line.production_status === 'Fully Shipped' ||
      line.production_status === 'Delivered' ||
      line.production_status === 'Completed'
    ) {
      ready = explicitReady > 0 ? Math.min(ordered, explicitReady) : Math.max(allocated, ordered);
      movedToShipments = Boolean(line.moved_to_shipments || allocated > 0);
    } else {
      // PO Confirmed / Awaiting Production / In Production / Cancelled
      ready = Math.min(ordered, Math.max(explicitReady, allocated));
      movedToShipments = Boolean(line.moved_to_shipments && ready > allocated);
    }
  } else {
    // Legacy PO lines created before SKU-level production tracking stay backward-compatible
    ready = ordered;
    movedToShipments = Boolean(line.importer_confirmed && line.supplier_confirmed);
  }

  const availableToConsolidate =
    line.production_status === 'Cancelled' || !movedToShipments
      ? 0
      : Math.max(0, ready - allocated);
  const inProductionRemaining =
    line.production_status === 'Cancelled' ? 0 : Math.max(0, ordered - ready);

  const effectiveStatus = derivePOLineStatus(line, {
    ordered,
    ready,
    allocated,
    shipped,
    delivered,
    received,
    damaged,
    missing,
    wrongItem,
  });

  return {
    ordered,
    ready,
    allocated,
    shipped,
    delivered,
    received,
    damaged,
    missing,
    wrongItem,
    availableToConsolidate,
    inProductionRemaining,
    movedToShipments,
    effectiveStatus,
    orderedQty: ordered,
    readyQty: ready,
    allocatedQty: allocated,
    receivedQty: received,
    remainingReadyQty: availableToConsolidate,
    remainingInProductionQty: inProductionRemaining,
  };
}

export function derivePOLineStatus(
  line: POLine,
  countsOrAllocations:
    | {
        ordered: number;
        ready: number;
        allocated: number;
        shipped: number;
        delivered: number;
        received: number;
        damaged: number;
        missing: number;
        wrongItem?: number;
      }
    | ShipmentAllocation[],
  shipmentById: Map<string, SFRecord> = new Map(),
): POLineStatus {
  if (Array.isArray(countsOrAllocations)) {
    return getPOLineQuantityBreakdown(line, countsOrAllocations, shipmentById).effectiveStatus;
  }
  const counts = countsOrAllocations;
  if (line.production_status === 'Cancelled') return 'Cancelled';
  const { ordered, ready, allocated, shipped, delivered, received, damaged, missing } = counts;
  const wrongItem = counts.wrongItem ?? 0;
  const accounted = received + damaged + missing;

  if (ordered > 0 && accounted >= ordered && received > 0) {
    return damaged > 0 || missing > 0 || wrongItem > 0 ? 'Delivered' : 'Completed';
  }
  if (ordered > 0 && delivered >= ordered) {
    return 'Delivered';
  }
  if (ordered > 0 && shipped >= ordered) {
    return 'Fully Shipped';
  }
  if (shipped > 0 && shipped < ordered) {
    return 'Partially Shipped';
  }
  if (ordered > 0 && allocated >= ordered) {
    return 'Fully Allocated';
  }
  if (allocated > 0 && allocated < ordered) {
    return 'Partially Allocated';
  }
  if (line.production_status === 'Ready to Ship' || (line.moved_to_shipments && ready > 0)) {
    return 'Ready to Ship';
  }
  if (line.production_status === 'Production Completed') {
    return 'Production Completed';
  }
  if (line.production_status === 'In Production') {
    return 'In Production';
  }
  if (line.production_status === 'Awaiting Production') {
    return 'Awaiting Production';
  }
  if (line.importer_confirmed && line.supplier_confirmed) {
    return 'PO Confirmed';
  }
  return line.production_status || 'Awaiting Production';
}

/**
 * Automatically derives the Purchase Order header status from its individual SKU lines.
 * Example: 60 of 100 lines ready and 40 still in production => "Partially Ready".
 * A PO is only marked "Completed" when ALL ordered line quantities are received or formally resolved.
 * Never alters payment status.
 */
export function derivePOHeaderStatus(
  po: SFRecord,
  allocations: ShipmentAllocation[],
  shipmentById: Map<string, SFRecord>,
): { status: string; progress: number } {
  const lines = po.po_lines || [];
  if (lines.length === 0) {
    return { status: po.status, progress: po.progress };
  }
  if ((po.status || '').toLowerCase() === 'cancelled') {
    return { status: 'Cancelled', progress: 0 };
  }

  const activeLines = lines.filter((l) => l.production_status !== 'Cancelled');
  if (activeLines.length === 0) {
    return { status: 'Cancelled', progress: 0 };
  }

  const breakdowns = activeLines.map((l) => getPOLineQuantityBreakdown(l, allocations, shipmentById));
  const allConfirmedByBoth = activeLines.every((l) => l.importer_confirmed && l.supplier_confirmed);

  const totalOrdered = breakdowns.reduce((s, b) => s + b.ordered, 0);
  const totalReady = breakdowns.reduce((s, b) => s + b.ready, 0);
  const totalAllocated = breakdowns.reduce((s, b) => s + b.allocated, 0);
  const totalShipped = breakdowns.reduce((s, b) => s + b.shipped, 0);
  const totalDelivered = breakdowns.reduce((s, b) => s + b.delivered, 0);
  const totalReceived = breakdowns.reduce((s, b) => s + b.received, 0);

  const allCompleted = breakdowns.every((b) => b.effectiveStatus === 'Completed');
  if (allCompleted && totalOrdered > 0) {
    return { status: 'Completed', progress: 100 };
  }

  const allDelivered = breakdowns.every(
    (b) => b.effectiveStatus === 'Delivered' || b.effectiveStatus === 'Completed',
  );
  if (allDelivered && totalDelivered > 0) {
    return { status: 'Delivered', progress: 92 };
  }

  const allShipped = breakdowns.every((b) =>
    ['Fully Shipped', 'Delivered', 'Completed'].includes(b.effectiveStatus),
  );
  if (allShipped && totalShipped > 0) {
    return { status: 'In Transit', progress: 80 };
  }

  if (totalShipped > 0) {
    return { status: 'Partially Shipped', progress: 72 };
  }

  const readyOrAllocatedCount = breakdowns.filter((b) =>
    ['Ready to Ship', 'Partially Allocated', 'Fully Allocated'].includes(b.effectiveStatus) ||
    (b.movedToShipments && b.ready > 0),
  ).length;
  const inProdOrPendingCount = breakdowns.filter(
    (b) =>
      ['In Production', 'Awaiting Production', 'PO Confirmed', 'Production Completed'].includes(
        b.effectiveStatus,
      ) || b.inProductionRemaining > 0,
  ).length;

  const hasExplicitAnyReady = activeLines.some(
    (l) =>
      l.production_status === 'Ready to Ship' ||
      l.production_status === 'Production Completed' ||
      l.production_status === 'In Production' ||
      l.moved_to_shipments === true ||
      parsePositiveQty(l.ready_qty) > 0,
  );

  if (hasExplicitAnyReady) {
    if (readyOrAllocatedCount === activeLines.length && totalReady >= totalOrdered && totalOrdered > 0) {
      if (totalAllocated >= totalOrdered) {
        return { status: 'Fully Allocated', progress: 65 };
      }
      return { status: 'Ready to Ship', progress: 60 };
    }
    if (readyOrAllocatedCount > 0 && (inProdOrPendingCount > 0 || totalReady < totalOrdered)) {
      return { status: 'Partially Ready', progress: 50 };
    }
    if (activeLines.some((l) => l.production_status === 'In Production')) {
      return { status: 'In Production', progress: 40 };
    }
    if (activeLines.every((l) => l.production_status === 'Production Completed')) {
      return { status: 'Production Completed', progress: 55 };
    }
  }

  // Preserve manual/confirmed PO statuses cleanly
  if ((po.status || '').toLowerCase() === 'draft' && allConfirmedByBoth) {
    return { status: 'Confirmed', progress: 25 };
  }
  return { status: po.status, progress: po.progress };
}

// =============================================================================
// READY TO SHIP / AWAITING CONSOLIDATION POOL
// =============================================================================

export interface ReadyToShipItem {
  key: string;
  po: SFRecord;
  line: POLine;
  supplierName: string;
  orderedQty: number;
  readyQty: number;
  allocatedQty: number;
  availableQty: number;
  remainingReadyQty: number;
  inProductionQty: number;
  productionStatus: POLineStatus;
  unitPrice: string;
  currency: CurrencyCode;
  availableValueCents: bigint;
  availableValueText: string;
  availableCartons: number;
  availableCbm: string;
  availableGrossKg: string;
  availableNetKg: string;
  readyDate: string;
}

export function getReadyToShipItems(
  purchaseOrders: SFRecord[],
  allocations: ShipmentAllocation[],
  shipments: SFRecord[] = [],
  suppliers: Supplier[] = [],
  options?: {
    supplierId?: string | null;
    poId?: string | null;
    search?: string;
    includeLegacyConfirmed?: boolean;
  },
): ReadyToShipItem[] {
  const shipmentById = new Map(shipments.filter((s) => s.kind === 'Shipment').map((s) => [s.id, s]));
  const supplierMap = new Map(suppliers.map((s) => [s.id, s.name]));
  const q = (options?.search || '').trim().toLowerCase();
  const out: ReadyToShipItem[] = [];

  for (const po of purchaseOrders) {
    if (po.kind !== 'PO') continue;
    if ((po.status || '').toLowerCase() === 'cancelled') continue;
    if (options?.supplierId && po.supplier_id !== options.supplierId) continue;
    if (options?.poId && po.id !== options.poId) continue;

    for (const line of po.po_lines || []) {
      const bd = getPOLineQuantityBreakdown(line, allocations, shipmentById);
      if (bd.availableToConsolidate <= 0) continue;

      if (q) {
        const hay = [
          line.internal_sku,
          line.supplier_sku,
          line.name,
          po.reference,
          po.title,
          supplierMap.get(po.supplier_id) || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const m = calculateLineMetrics({
        quantity: bd.availableToConsolidate,
        unit_price: line.unit_price,
        units_per_carton: line.units_per_carton || 1,
        carton_cbm: line.carton_cbm || '0',
        carton_gross_kg: line.carton_gross_kg || '0',
        carton_net_kg: line.carton_net_kg || '0',
      });

      out.push({
        key: `${po.id}::${line.id}`,
        po,
        line,
        supplierName: supplierMap.get(po.supplier_id) || 'Supplier',
        orderedQty: bd.ordered,
        readyQty: bd.ready,
        allocatedQty: bd.allocated,
        availableQty: bd.availableToConsolidate,
        remainingReadyQty: bd.availableToConsolidate,
        inProductionQty: bd.inProductionRemaining,
        productionStatus: bd.effectiveStatus,
        unitPrice: line.unit_price,
        currency: po.currency,
        availableValueCents: m.lineTotalCents,
        availableValueText: formatPlainScaled(m.lineTotalCents, 2),
        availableCartons: m.cartons,
        availableCbm: m.cbmText,
        availableGrossKg: m.grossKgText,
        availableNetKg: m.netKgText,
        readyDate: line.ready_date || po.updated_at?.slice(0, 10) || '',
      });
    }
  }

  return out;
}

// =============================================================================
// CONTAINER CAPACITY, UTILISATION & OVERLOAD PROTECTION
// =============================================================================

export interface ContainerUtilisationSummary {
  containerType: ContainerType;
  maxCbm: number;
  maxKg: number;
  totalLines: number;
  skuCount: number;
  totalUnits: number;
  totalCartons: number;
  totalCbm: number;
  usedCbm: number;
  totalGrossKg: number;
  usedKg: number;
  totalNetKg: number;
  cargoValueByCurrency: Partial<Record<CurrencyCode, number>>;
  remainingCbm: number;
  remainingKg: number;
  cbmUtilizationPct: number;
  volumePct: number;
  weightUtilizationPct: number;
  weightPct: number;
  isOverVolume: boolean;
  isOverWeight: boolean;
  isOverloaded: boolean;
}

export function calculateContainerUtilisation(
  shipment: SFRecord,
  shipmentAllocations: ShipmentAllocation[],
  poById: Map<string, SFRecord>,
  lineById: Map<string, POLine>,
  pendingAdditions?: Array<{
    po_id: string;
    po_line_id: string;
    quantity: number;
    cartons: number;
    cbm: number;
    grossKg: number;
    netKg: number;
  }>,
): ContainerUtilisationSummary {
  const { maxCbm, maxKg, containerType } = getShipmentCapacityLimits(shipment);

  let totalUnits = 0;
  let totalCartons = 0;
  let totalCbm = 0;
  let totalGrossKg = 0;
  let totalNetKg = 0;
  const cargoValueByCurrency: Partial<Record<CurrencyCode, number>> = {};

  for (const a of shipmentAllocations) {
    const qty = parsePositiveQty(a.allocated_qty);
    totalUnits += qty;
    totalCartons += Number(a.cartons || 0);
    totalCbm += parseNonNegativeQty(a.cbm);
    totalGrossKg += parseNonNegativeQty(a.gross_kg);
    totalNetKg += parseNonNegativeQty(a.net_kg);

    const po = poById.get(a.po_id);
    const line = lineById.get(a.po_line_id);
    if (po && line) {
      const val = qty * parseNonNegativeQty(line.unit_price);
      cargoValueByCurrency[po.currency] = Number(
        ((cargoValueByCurrency[po.currency] || 0) + val).toFixed(2),
      );
    }
  }

  for (const add of pendingAdditions || []) {
    totalUnits += add.quantity;
    totalCartons += add.cartons;
    totalCbm += add.cbm;
    totalGrossKg += add.grossKg;
    totalNetKg += add.netKg;

    const po = poById.get(add.po_id);
    const line = lineById.get(add.po_line_id);
    if (po && line) {
      const val = add.quantity * parseNonNegativeQty(line.unit_price);
      cargoValueByCurrency[po.currency] = Number(
        ((cargoValueByCurrency[po.currency] || 0) + val).toFixed(2),
      );
    }
  }

  const cbmUtilizationPct = maxCbm > 0 ? Number(((totalCbm / maxCbm) * 100).toFixed(1)) : 0;
  const weightUtilizationPct = maxKg > 0 ? Number(((totalGrossKg / maxKg) * 100).toFixed(1)) : 0;
  const isOverVolume = maxCbm > 0 && totalCbm > maxCbm + 0.0001;
  const isOverWeight = maxKg > 0 && totalGrossKg > maxKg + 0.01;

  const totalLinesCount = shipmentAllocations.length + (pendingAdditions?.length || 0);
  const roundedCbm = Number(totalCbm.toFixed(4));
  const roundedGrossKg = Number(totalGrossKg.toFixed(2));
  return {
    containerType,
    maxCbm,
    maxKg,
    totalLines: totalLinesCount,
    skuCount: totalLinesCount,
    totalUnits,
    totalCartons,
    totalCbm: roundedCbm,
    usedCbm: roundedCbm,
    totalGrossKg: roundedGrossKg,
    usedKg: roundedGrossKg,
    totalNetKg: Number(totalNetKg.toFixed(2)),
    cargoValueByCurrency,
    remainingCbm: Number((maxCbm - totalCbm).toFixed(4)),
    remainingKg: Number((maxKg - totalGrossKg).toFixed(2)),
    cbmUtilizationPct,
    volumePct: cbmUtilizationPct,
    weightUtilizationPct,
    weightPct: weightUtilizationPct,
    isOverVolume,
    isOverWeight,
    isOverloaded: isOverVolume || isOverWeight,
  };
}

// =============================================================================
// INVOICE GROUPING FOR MULTI-SUPPLIER / MULTI-CURRENCY CONTAINERS
// =============================================================================

export interface ShipmentInvoiceGroup {
  key: string;
  supplierId: string;
  supplier: Supplier | undefined;
  currency: CurrencyCode;
  poRefs: string[];
  allocations: ShipmentAllocation[];
  lines: Array<{
    allocation: ShipmentAllocation;
    po: SFRecord;
    line: POLine;
    lineTotal: number;
  }>;
  totalQty: number;
  totalAmount: number;
  totalValue: number;
  totalCartons: number;
  totalCbm: number;
  totalGrossKg: number;
  totalNetKg: number;
}

/**
 * Splits a container's allocated lines into separate Commercial Invoice groups
 * by (supplier_id, currency) so incompatible commercial records are NEVER merged.
 */
export function groupShipmentAllocationsForInvoices(
  shipmentAllocations: ShipmentAllocation[],
  poById: Map<string, SFRecord>,
  lineById: Map<string, POLine>,
  suppliers: Supplier[] = [],
): ShipmentInvoiceGroup[] {
  const supplierById = new Map(suppliers.map((s) => [s.id, s]));
  const groups = new Map<string, ShipmentInvoiceGroup>();

  for (const alloc of shipmentAllocations) {
    const po = poById.get(alloc.po_id);
    const line = lineById.get(alloc.po_line_id);
    if (!po || !line) continue;

    const supId = po.supplier_id;
    const currency = po.currency;
    const key = `${supId}::${currency}`;

    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        supplierId: supId,
        supplier: supplierById.get(supId),
        currency,
        poRefs: [],
        allocations: [],
        lines: [],
        totalQty: 0,
        totalAmount: 0,
        totalValue: 0,
        totalCartons: 0,
        totalCbm: 0,
        totalGrossKg: 0,
        totalNetKg: 0,
      };
      groups.set(key, group);
    }

    if (!group.poRefs.includes(po.reference)) {
      group.poRefs.push(po.reference);
    }
    const qty = parsePositiveQty(alloc.allocated_qty);
    const lineTotal = Number((qty * parseNonNegativeQty(line.unit_price)).toFixed(2));
    group.allocations.push(alloc);
    group.lines.push({ allocation: alloc, po, line, lineTotal });
    group.totalQty += qty;
    group.totalAmount = Number((group.totalAmount + lineTotal).toFixed(2));
    group.totalValue = group.totalAmount;
    group.totalCartons += Number(alloc.cartons || 0);
    group.totalCbm = Number((group.totalCbm + parseNonNegativeQty(alloc.cbm)).toFixed(4));
    group.totalGrossKg = Number((group.totalGrossKg + parseNonNegativeQty(alloc.gross_kg)).toFixed(2));
    group.totalNetKg = Number((group.totalNetKg + parseNonNegativeQty(alloc.net_kg)).toFixed(2));
  }

  return [...groups.values()];
}

// =============================================================================
// LIVE DASHBOARD PIPELINE METRICS (100% DERIVED FROM DATABASE RECORDS)
// =============================================================================

export interface ProcurementDashboardMetrics {
  // Importer & shared RFQ metrics
  openRfqs: number;
  awaitingQuotations: number;
  quotationsReceived: number;
  quotationsAwaitingApproval: number;
  approvedProducts: number;
  // PO & SKU-level Production metrics
  openPos: number;
  newPosForSupplier: number;
  productsInProduction: number;
  productsReadyToShip: number;
  productsAwaitingConsolidation: number;
  // Container & Shipment metrics
  containersInPlanning: number;
  containersAwaitingConfirmation: number;
  confirmedContainers: number;
  containersReadyForDispatch: number;
  containersInTransit: number;
  customsPending: number;
  deliveredShipments: number;
  // Financial & Claims
  outstandingPaymentsCount: number;
  openClaimsCount: number;
}

export function computeProcurementDashboardMetrics(params: {
  records: SFRecord[];
  allocations: ShipmentAllocation[];
  customDocs: Array<{ review_status: string }>;
  paymentInstallments: Array<{
    payment_record_id: string;
    amount: string;
    reversed?: boolean;
    allocations?: Array<{ payment_record_id: string; amount: string }>;
  }>;
}): ProcurementDashboardMetrics {
  const { records, allocations, customDocs, paymentInstallments } = params;
  const rfqs = records.filter((r) => r.kind === 'RFQ');
  const pos = records.filter((r) => r.kind === 'PO');
  const shipments = records.filter((r) => r.kind === 'Shipment');
  const payments = records.filter((r) => r.kind === 'Payment');
  const claims = records.filter((r) => r.kind === 'Claim');
  const shipmentById = new Map(shipments.map((s) => [s.id, s]));

  const openRfqList = rfqs.filter((r) => !['Closed', 'Cancelled', 'Converted'].includes(r.status));
  const awaitingQuotations = openRfqList.filter(
    (r) =>
      r.status === 'Open' ||
      r.status === 'Awaiting Quotation' ||
      (r.rfq_lines || []).some((l) => !isRfqLineQuoted(l) && l.approval_status !== 'Rejected'),
  ).length;
  const quotationsReceived = openRfqList.filter(
    (r) =>
      r.status === 'Quoted' ||
      r.status === 'Quotation Submitted' ||
      r.status === 'Awaiting Approval' ||
      (r.rfq_lines || []).some((l) => isRfqLineQuoted(l) && l.approval_status === 'Pending'),
  ).length;
  const approvedProducts = rfqs.reduce(
    (sum, r) => sum + (r.rfq_lines || []).filter((l) => l.approval_status === 'Approved').length,
    0,
  );

  const openPoList = pos.filter((p) => !['Completed', 'Cancelled'].includes(p.status));
  const newPosForSupplier = openPoList.filter(
    (p) => (p.po_lines || []).some((l) => !l.supplier_confirmed) || p.status === 'Draft',
  ).length;

  let productsInProduction = 0;
  let productsReadyToShip = 0;
  let productsAwaitingConsolidation = 0;

  for (const po of openPoList) {
    for (const line of po.po_lines || []) {
      const bd = getPOLineQuantityBreakdown(line, allocations, shipmentById);
      if (
        bd.effectiveStatus === 'In Production' ||
        (bd.inProductionRemaining > 0 && line.production_status === 'In Production')
      ) {
        productsInProduction += 1;
      }
      if (
        bd.effectiveStatus === 'Ready to Ship' ||
        bd.effectiveStatus === 'Partially Allocated' ||
        (bd.movedToShipments && bd.ready > 0 && bd.availableToConsolidate > 0)
      ) {
        productsReadyToShip += 1;
      }
      if (bd.availableToConsolidate > 0) {
        productsAwaitingConsolidation += 1;
      }
    }
  }

  const containersInPlanning = shipments.filter((s) => getShipmentWorkflowTab(s) === 'planning').length;
  const containersAwaitingConfirmation = shipments.filter(
    (s) =>
      getShipmentWorkflowTab(s) === 'planning' &&
      (!s.importer_confirmed || !s.supplier_confirmed),
  ).length;
  const confirmedContainers = shipments.filter((s) => getShipmentWorkflowTab(s) === 'confirmed').length;
  const containersReadyForDispatch = shipments.filter(
    (s) =>
      getShipmentWorkflowTab(s) === 'confirmed' &&
      Boolean(s.importer_confirmed && s.supplier_confirmed),
  ).length;
  const containersInTransit = shipments.filter((s) => getShipmentWorkflowTab(s) === 'in_transit').length;
  const customsPending =
    shipments.filter((s) => getShipmentWorkflowTab(s) === 'customs').length +
    customDocs.filter((d) =>
      ['Uploaded', 'Under Review', 'Corrections Requested'].includes(d.review_status),
    ).length;
  const deliveredShipments = shipments.filter((s) => getShipmentWorkflowTab(s) === 'delivered').length;

  let outstandingPaymentsCount = 0;
  for (const pay of payments) {
    const total = parseNonNegativeQty(pay.amount);
    let paid = 0;
    for (const inst of paymentInstallments) {
      if (inst.reversed === true) continue;
      if (Array.isArray(inst.allocations) && inst.allocations.length > 0) {
        for (const a of inst.allocations) {
          if (a.payment_record_id === pay.id) paid += parseNonNegativeQty(a.amount);
        }
      } else if (inst.payment_record_id === pay.id) {
        paid += parseNonNegativeQty(inst.amount);
      }
    }
    if (total - paid > 0.01) outstandingPaymentsCount += 1;
  }

  const openClaimsCount = claims.filter((c) => !['Closed', 'Resolved'].includes(c.status)).length;

  return {
    openRfqs: openRfqList.length,
    awaitingQuotations,
    quotationsReceived,
    quotationsAwaitingApproval: quotationsReceived,
    approvedProducts,
    openPos: openPoList.length,
    newPosForSupplier,
    productsInProduction,
    productsReadyToShip,
    productsAwaitingConsolidation,
    containersInPlanning,
    containersAwaitingConfirmation,
    confirmedContainers,
    containersReadyForDispatch,
    containersInTransit,
    customsPending,
    deliveredShipments,
    outstandingPaymentsCount,
    openClaimsCount,
  };
}

export interface ReceivingLineInput {
  allocationId: string;
  poId: string;
  poLineId: string;
  receivedQty: number;
  damagedQty: number;
  missingQty: number;
  wrongItemQty: number;
  notes: string;
}

export interface ComputedReceivingPoUpdate {
  poId: string;
  poRef: string;
  nextLines: NonNullable<SFRecord['po_lines']>;
  status: string;
  progress: number;
}

/**
 * Pure, idempotent computation for Goods Receiving across one or more shipments linked to affected POs.
 * Replaces each receiving allocation's counts (never increments), so retrying the same confirmation never double-counts.
 */
export function computeShipmentReceivingUpdates(params: {
  shipmentId: string;
  supplierId?: string;
  receiverName: string;
  receivingLines: ReceivingLineInput[];
  affectedPOs: SFRecord[];
  allAllocations: ShipmentAllocation[];
  allShipments?: SFRecord[];
  now: string;
  sanitizeImage?: (img: NonNullable<POLine['product_image']>) => NonNullable<POLine['product_image']>;
}): {
  dedupedReceivingLines: ReceivingLineInput[];
  updatedAllAllocations: ShipmentAllocation[];
  poUpdates: ComputedReceivingPoUpdate[];
  completedPoRefs: string[];
  updatedPoRefs: string[];
} {
  const {
    shipmentId,
    supplierId,
    receiverName,
    receivingLines,
    affectedPOs,
    allAllocations,
    allShipments = [],
    now,
    sanitizeImage,
  } = params;

  const safeReceiver = (receiverName || 'Importer').trim().slice(0, 120) || 'Importer';
  const receivingByAllocId = new Map<string, ReceivingLineInput>();
  for (const r of receivingLines) {
    if (!r.allocationId) continue;
    receivingByAllocId.set(r.allocationId, r);
  }
  const dedupedReceivingLines = Array.from(receivingByAllocId.values());

  // Deduplicate allocations by ID so stale duplicates can never double-count PO totals
  const uniqueAllocById = new Map<string, ShipmentAllocation>();
  for (const a of allAllocations) {
    uniqueAllocById.set(a.id, a);
  }
  const updatedAllAllocations: ShipmentAllocation[] = Array.from(uniqueAllocById.values()).map((a) => {
    const rec = receivingByAllocId.get(a.id);
    if (!rec) return a;
    return {
      ...a,
      received_qty: String(parseNonNegativeQty(rec.receivedQty)),
      damaged_qty: String(parseNonNegativeQty(rec.damagedQty)),
      missing_qty: String(parseNonNegativeQty(rec.missingQty)),
      wrong_item_qty: String(parseNonNegativeQty(rec.wrongItemQty)),
      receiving_notes: (rec.notes || '').slice(0, 600),
      received_by: safeReceiver,
      received_at: now,
    };
  });

  // Include ALL known shipments so multi-shipment POs evaluate prior delivered shipments accurately
  const deliveredShipmentMap = new Map<string, SFRecord>();
  for (const s of allShipments) {
    if (s.kind === 'Shipment') {
      deliveredShipmentMap.set(s.id, s);
    }
  }
  const existingTargetShipment = deliveredShipmentMap.get(shipmentId);
  deliveredShipmentMap.set(shipmentId, {
    ...(existingTargetShipment || {
      id: shipmentId,
      kind: 'Shipment' as const,
      reference: shipmentId,
      title: shipmentId,
      supplier_id: supplierId || '',
      currency: 'USD' as const,
      amount: '0',
      created_at: now,
    }),
    status: 'Delivered',
    progress: 100,
    delivered_at: now,
    delivered_by: safeReceiver,
    updated_at: now,
  });

  const completedPoRefs: string[] = [];
  const updatedPoRefs: string[] = [];
  const poUpdates: ComputedReceivingPoUpdate[] = [];

  for (const po of affectedPOs) {
    const nextLines = (po.po_lines || []).map((line) => {
      const lineAllocs = updatedAllAllocations.filter((a) => a.po_line_id === line.id);
      const totalReceived = lineAllocs.reduce((sum, a) => sum + parseNonNegativeQty(a.received_qty), 0);
      const totalDamaged = lineAllocs.reduce((sum, a) => sum + parseNonNegativeQty(a.damaged_qty), 0);
      const totalMissing = lineAllocs.reduce((sum, a) => sum + parseNonNegativeQty(a.missing_qty), 0);
      const totalWrong = lineAllocs.reduce((sum, a) => sum + parseNonNegativeQty(a.wrong_item_qty), 0);
      const touched = dedupedReceivingLines.some((r) => r.poLineId === line.id);
      if (!touched) return line;

      const updatedLine: POLine = {
        ...line,
        received_qty: String(totalReceived),
        damaged_qty: String(totalDamaged),
        missing_qty: String(totalMissing),
        wrong_item_qty: String(totalWrong),
        received_at: now,
        received_by: safeReceiver,
        product_image: line.product_image
          ? sanitizeImage
            ? sanitizeImage(line.product_image)
            : line.product_image
          : null,
      };
      const breakdown = getPOLineQuantityBreakdown(updatedLine, updatedAllAllocations, deliveredShipmentMap);
      return {
        ...updatedLine,
        production_status: breakdown.effectiveStatus,
      };
    });

    const derived = derivePOHeaderStatus(
      { ...po, po_lines: nextLines },
      updatedAllAllocations,
      deliveredShipmentMap,
    );
    if (derived.status === 'Completed') {
      completedPoRefs.push(po.reference);
    } else {
      updatedPoRefs.push(po.reference);
    }

    poUpdates.push({
      poId: po.id,
      poRef: po.reference,
      nextLines,
      status: derived.status,
      progress: derived.progress,
    });
  }

  return {
    dedupedReceivingLines,
    updatedAllAllocations,
    poUpdates,
    completedPoRefs,
    updatedPoRefs,
  };
}

