import { getPOLineQuantityBreakdown, derivePOLineStatus } from './procurementWorkflow';
import type { POLine, POLineStatus, SFRecord, ShipmentAllocation } from './types';

export interface POLinkedShipmentSummary {
  shipmentId: string;
  reference: string;
  title: string;
  status: string;
  freightMode: string;
  allocatedUnits: number;
  cartons: number;
  cbm: number;
  lineCount: number;
}

export interface PONextActionState {
  kind:
    | 'completed'
    | 'all_allocated'
    | 'allocate_ready'
    | 'confirm_lines'
    | 'mark_ready'
    | 'in_production'
    | 'awaiting_supplier';
  tone: 'success' | 'info' | 'warning';
  headline: string;
  detail: string;
  primaryActionLabel?: string;
  primaryActionId?:
    | 'view_shipment'
    | 'add_to_booked_shipment'
    | 'move_ready_to_shipments'
    | 'confirm_lines'
    | 'open_production';
}

/**
 * Determines whether a PO line is locked from production/quantity/price editing
 * according to SupplyFlow workflow rules.
 * Completed, Delivered, Cancelled, or fully received lines are strictly read-only.
 */
export function isPOLineLockedForEdit(
  po: SFRecord,
  line: POLine,
  allocations: ShipmentAllocation[],
): {
  productionLocked: boolean;
  priceAndQtyLocked: boolean;
  reason: string | null;
} {
  const breakdown = getPOLineQuantityBreakdown(line, allocations);
  const effStatus: POLineStatus = derivePOLineStatus(line, allocations);

  const isCompletedOrClosed =
    po.status === 'Completed' ||
    po.status === 'Cancelled' ||
    effStatus === 'Completed' ||
    effStatus === 'Delivered' ||
    effStatus === 'Cancelled' ||
    (breakdown.orderedQty > 0 && breakdown.receivedQty >= breakdown.orderedQty);

  if (isCompletedOrClosed) {
    return {
      productionLocked: true,
      priceAndQtyLocked: true,
      reason:
        effStatus === 'Cancelled' || po.status === 'Cancelled'
          ? 'Line is cancelled and read-only.'
          : 'Completed / delivered line is read-only.',
    };
  }

  const isFullyShippedOrAllocated =
    effStatus === 'Fully Shipped' ||
    (breakdown.orderedQty > 0 && breakdown.allocatedQty >= breakdown.orderedQty);

  return {
    productionLocked: effStatus === 'Fully Shipped',
    priceAndQtyLocked: isFullyShippedOrAllocated || breakdown.allocatedQty > 0,
    reason: isFullyShippedOrAllocated
      ? 'All ordered units are allocated to shipment(s).'
      : breakdown.allocatedQty > 0
      ? 'Partial quantity already allocated to shipment(s).'
      : null,
  };
}

/**
 * Aggregates unique linked Shipment records for a PO based on its allocations.
 */
export function computePOLinkedShipments(
  poId: string,
  allocations: ShipmentAllocation[],
  recordById?: Map<string, SFRecord>,
): POLinkedShipmentSummary[] {
  const poAllocs = allocations.filter((a) => a.po_id === poId && Number(a.allocated_qty || 0) > 0);
  const map = new Map<string, POLinkedShipmentSummary & { lineIds: Set<string> }>();

  for (const a of poAllocs) {
    const shp = recordById?.get(a.shipment_id);
    const existing = map.get(a.shipment_id);
    const qty = Number(a.allocated_qty || 0) || 0;
    const cartons = Number(a.cartons || 0) || 0;
    const cbm = Number(a.cbm || 0) || 0;

    if (existing) {
      existing.allocatedUnits += qty;
      existing.cartons += cartons;
      existing.cbm += cbm;
      existing.lineIds.add(a.po_line_id);
      existing.lineCount = existing.lineIds.size;
    } else {
      map.set(a.shipment_id, {
        shipmentId: a.shipment_id,
        reference: shp?.reference || a.shipment_id,
        title: shp?.title || 'Linked Shipment',
        status: shp?.status || 'Booked',
        freightMode: shp?.freight_mode || a.freight_mode || 'Container',
        allocatedUnits: qty,
        cartons,
        cbm,
        lineCount: 1,
        lineIds: new Set([a.po_line_id]),
      });
    }
  }

  return Array.from(map.values()).map(({ lineIds: _ignored, ...rest }) => rest);
}

/**
 * Computes the next available workflow banner & action based on user role,
 * order status, confirmation counts, and eligible quantities.
 */
export function computePONextAction(params: {
  po: SFRecord;
  lines: POLine[];
  totalOrderedQty: number;
  totalReadyQty: number;
  totalAllocatedQty: number;
  totalRemainingReadyQty: number;
  totalInProductionQty: number;
  totalReceivedQty: number;
  supplierConfirmedCount: number;
  importerConfirmedCount: number;
  linkedShipmentsCount: number;
  isStaff: boolean;
  canConfirm: boolean;
  canEditProduction: boolean;
  canConsolidateFreight: boolean;
}): PONextActionState {
  const {
    po,
    lines,
    totalOrderedQty,
    totalAllocatedQty,
    totalRemainingReadyQty,
    totalInProductionQty,
    totalReceivedQty,
    supplierConfirmedCount,
    importerConfirmedCount,
    linkedShipmentsCount,
    isStaff,
    canConfirm,
    canEditProduction,
    canConsolidateFreight,
  } = params;

  const lineCount = lines.length;
  const allAllocated = totalOrderedQty > 0 && totalAllocatedQty >= totalOrderedQty;

  if (po.status === 'Completed' || (totalOrderedQty > 0 && totalReceivedQty >= totalOrderedQty)) {
    return {
      kind: 'completed',
      tone: 'success',
      headline: allAllocated
        ? `All ${totalOrderedQty.toLocaleString()} units allocated.`
        : `Order completed (${totalReceivedQty.toLocaleString()} of ${totalOrderedQty.toLocaleString()} units received).`,
      detail:
        linkedShipmentsCount > 0
          ? `${totalReceivedQty.toLocaleString()} received across ${linkedShipmentsCount} linked shipment${linkedShipmentsCount === 1 ? '' : 's'}. Completed lines are read-only.`
          : 'All ordered quantities have been received or resolved.',
      primaryActionLabel: linkedShipmentsCount > 0 ? 'View Shipment' : undefined,
      primaryActionId: linkedShipmentsCount > 0 ? 'view_shipment' : undefined,
    };
  }

  if (allAllocated) {
    return {
      kind: 'all_allocated',
      tone: 'success',
      headline: `All ${totalOrderedQty.toLocaleString()} units allocated.`,
      detail:
        linkedShipmentsCount > 0
          ? `Allocated across ${linkedShipmentsCount} linked shipment${linkedShipmentsCount === 1 ? '' : 's'}.`
          : 'All ordered units are allocated to shipment records.',
      primaryActionLabel: linkedShipmentsCount > 0 ? 'View Shipment' : undefined,
      primaryActionId: linkedShipmentsCount > 0 ? 'view_shipment' : undefined,
    };
  }

  if (totalRemainingReadyQty > 0) {
    return {
      kind: 'allocate_ready',
      tone: 'info',
      headline: `${totalRemainingReadyQty.toLocaleString()} ready unit${totalRemainingReadyQty === 1 ? '' : 's'} awaiting shipment allocation.`,
      detail:
        totalInProductionQty > 0
          ? `${totalAllocatedQty.toLocaleString()} already allocated · ${totalInProductionQty.toLocaleString()} still in production.`
          : `${totalAllocatedQty.toLocaleString()} already allocated · ready lines can be added to a booked shipment now.`,
      primaryActionLabel: canConsolidateFreight
        ? 'Add to Booked Shipment'
        : canEditProduction
        ? 'Move Ready Items to Shipments'
        : undefined,
      primaryActionId: canConsolidateFreight
        ? 'add_to_booked_shipment'
        : canEditProduction
        ? 'move_ready_to_shipments'
        : undefined,
    };
  }

  const partyPendingCount = isStaff
    ? Math.max(0, lineCount - importerConfirmedCount)
    : Math.max(0, lineCount - supplierConfirmedCount);

  if (canConfirm && partyPendingCount > 0) {
    return {
      kind: 'confirm_lines',
      tone: 'warning',
      headline: isStaff
        ? `${partyPendingCount} line${partyPendingCount === 1 ? '' : 's'} awaiting Importer confirmation.`
        : `${partyPendingCount} line${partyPendingCount === 1 ? '' : 's'} awaiting Supplier PO receipt confirmation.`,
      detail: isStaff
        ? 'Review line terms and confirm lines before production or dispatch.'
        : 'Confirm PO receipt and update production progress or ready quantities.',
      primaryActionLabel: isStaff ? 'Confirm Pending Lines' : 'Confirm PO Receipt',
      primaryActionId: 'confirm_lines',
    };
  }

  if (canEditProduction && totalInProductionQty > 0) {
    return {
      kind: 'in_production',
      tone: 'info',
      headline: `${totalInProductionQty.toLocaleString()} unit${totalInProductionQty === 1 ? '' : 's'} in production.`,
      detail:
        totalAllocatedQty > 0
          ? `${totalAllocatedQty.toLocaleString()} already allocated to shipment(s). Enter partial or full Ready Qty as goods finish.`
          : 'Update estimated completion dates, progress %, or partial/full Ready Qty in Production & Readiness.',
      primaryActionLabel: 'Update Production & Readiness',
      primaryActionId: 'open_production',
    };
  }

  return {
    kind: 'awaiting_supplier',
    tone: 'info',
    headline: `${totalInProductionQty.toLocaleString()} unit${totalInProductionQty === 1 ? '' : 's'} awaiting supplier readiness.`,
    detail: 'Track supplier confirmation, production dates, and partial shipments here.',
  };
}

/**
 * Returns an explicit label stating whether Select All applies to filtered
 * results or the entire Purchase Order.
 */
export function getPOSelectAllScopeLabel(filteredCount: number, totalCount: number): {
  isFiltered: boolean;
  buttonLabel: string;
  scopeNote: string;
} {
  const isFiltered = filteredCount !== totalCount;
  if (isFiltered) {
    return {
      isFiltered: true,
      buttonLabel: `Select All Filtered (${filteredCount})`,
      scopeNote: `Applies to ${filteredCount} filtered line${filteredCount === 1 ? '' : 's'} of ${totalCount} in order`,
    };
  }
  return {
    isFiltered: false,
    buttonLabel: `Select All Order (${totalCount})`,
    scopeNote: `Applies to entire order (${totalCount} line${totalCount === 1 ? '' : 's'})`,
  };
}
