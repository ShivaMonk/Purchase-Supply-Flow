import { getPOLineQuantityBreakdown, isShipmentInDraftPlanning } from './procurementWorkflow';
import { getTodayCalendarDate } from './timezone';
import type {
  ClaimReplacementRecord,
  CustomDocument,
  PaymentInstallment,
  PermissionKey,
  SFRecord,
  ShipmentAllocation,
  Supplier,
} from './types';
import {
  computeInvoicePaymentSummary,
  formatCentsPlain,
  isPaymentTransactionActive,
} from './paymentEngine';

export type RemainingTaskTarget =
  | { type: 'rfq'; record: SFRecord }
  | { type: 'po'; recordId: string }
  | { type: 'shipment'; recordId: string; tab?: 'planning' | 'in_transit' | 'delivered' }
  | { type: 'custom_doc'; docId?: string; recordId?: string }
  | { type: 'payment'; recordId: string }
  | { type: 'claim'; recordId: string };

export interface RemainingTaskItem {
  id: string;
  action: string;
  recordRef: string;
  detail: string;
  supplierName: string;
  dueDate: string | null; // YYYY-MM-DD calendar date if available
  isOverdue: boolean;
  isBlocking: boolean;
  /** 0 = Overdue, 1 = Blocking next workflow step, 2 = Other pending */
  priorityTier: 0 | 1 | 2;
  category: 'rfq' | 'po' | 'shipment' | 'customs' | 'payment' | 'claim';
  target: RemainingTaskTarget;
}

export interface BuildRemainingTasksParams {
  isStaff: boolean;
  isImporterAdmin: boolean;
  permissions: PermissionKey[];
  activeSupplierId?: string | null;
  records: SFRecord[];
  allocations: ShipmentAllocation[];
  customDocs: CustomDocument[];
  paymentInstallments: PaymentInstallment[];
  claimReplacements?: ClaimReplacementRecord[];
  suppliers: Supplier[];
  viewerTimezone?: string;
  now?: Date;
}

const CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

function extractCalendarDate(raw?: string | null): string | null {
  if (!raw) return null;
  const m = CALENDAR_DATE_RE.exec(String(raw).trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function isPastOrClosed(status?: string): boolean {
  const s = String(status || '').toLowerCase();
  return (
    s === 'closed' ||
    s === 'resolved' ||
    s === 'cancelled' ||
    s === 'completed' ||
    s === 'paid' ||
    s === 'paid in full'
  );
}

/**
 * Generates live Remaining Tasks strictly from pending workflow records, filtered by
 * portal role, company isolation (suppliers see ONLY their own supplier_id), and user permissions.
 *
 * Sorting contract:
 *  1. Overdue tasks first (dueDate < today local calendar date)
 *  2. Tasks blocking the next workflow step
 *  3. Other tasks by due date (earliest first, then tasks without a due date)
 */
export function buildRemainingTasks(params: BuildRemainingTasksParams): RemainingTaskItem[] {
  const {
    isStaff,
    isImporterAdmin,
    permissions,
    activeSupplierId,
    records,
    allocations,
    customDocs,
    paymentInstallments,
    suppliers,
    viewerTimezone,
    now = new Date(),
  } = params;

  const permSet = new Set<PermissionKey>(permissions);
  const hasPerm = (key: PermissionKey): boolean => {
    if (isStaff && isImporterAdmin) return true;
    return permSet.has(key);
  };

  // Enforce supplier company isolation strictly at the task engine boundary
  const scopedRecords = isStaff
    ? records
    : activeSupplierId
    ? records.filter((r) => r.supplier_id === activeSupplierId)
    : [];
  const scopedCustomDocs = isStaff
    ? customDocs
    : activeSupplierId
    ? customDocs.filter((d) => d.supplier_id === activeSupplierId)
    : [];
  const scopedInstallments = isStaff
    ? paymentInstallments
    : activeSupplierId
    ? paymentInstallments.filter((i) => i.supplier_id === activeSupplierId)
    : [];

  const supplierNameById = new Map(suppliers.map((s) => [s.id, s.name]));
  const supplierName = (id?: string | null) =>
    (id && supplierNameById.get(id)) || (isStaff ? 'Supplier' : '');

  const todayYmd = getTodayCalendarDate(viewerTimezone, now);

  const shipmentById = new Map<string, SFRecord>();
  const recordById = new Map<string, SFRecord>();
  for (const r of scopedRecords) {
    recordById.set(r.id, r);
    if (r.kind === 'Shipment') shipmentById.set(r.id, r);
  }

  const tasks: RemainingTaskItem[] = [];

  const pushTask = (input: {
    id: string;
    action: string;
    recordRef: string;
    detail: string;
    supplierId?: string | null;
    dueDate?: string | null;
    isBlocking: boolean;
    category: RemainingTaskItem['category'];
    target: RemainingTaskTarget;
  }) => {
    const dueYmd = extractCalendarDate(input.dueDate);
    const isOverdue = Boolean(dueYmd && dueYmd < todayYmd);
    const priorityTier: 0 | 1 | 2 = isOverdue ? 0 : input.isBlocking ? 1 : 2;
    tasks.push({
      id: input.id,
      action: input.action,
      recordRef: input.recordRef,
      detail: input.detail,
      supplierName: supplierName(input.supplierId),
      dueDate: dueYmd,
      isOverdue,
      isBlocking: input.isBlocking,
      priorityTier,
      category: input.category,
      target: input.target,
    });
  };

  const rfqs = scopedRecords.filter((r) => r.kind === 'RFQ');
  const pos = scopedRecords.filter((r) => r.kind === 'PO');
  const shipments = scopedRecords.filter((r) => r.kind === 'Shipment');
  const payments = scopedRecords.filter((r) => r.kind === 'Payment');
  const claims = scopedRecords.filter((r) => r.kind === 'Claim');

  // ===========================================================================
  // 1. RFQs
  // ===========================================================================
  for (const rfq of rfqs) {
    if (isPastOrClosed(rfq.status)) continue;
    const lines = rfq.rfq_lines || [];
    const pendingLines = lines.filter((l) => l.approval_status !== 'Approved' && l.approval_status !== 'Rejected');
    if (pendingLines.length === 0 && lines.length > 0) continue;

    if (isStaff) {
      if (!hasPerm('approve') && !hasPerm('orders')) continue;
      const quotedPending = pendingLines.filter((l) => Number(l.price || 0) > 0);
      if (quotedPending.length > 0 && hasPerm('approve')) {
        pushTask({
          id: `task-rfq-approve-${rfq.id}`,
          action: `Review supplier quote & approve ${quotedPending.length} RFQ line${quotedPending.length === 1 ? '' : 's'}`,
          recordRef: rfq.reference,
          detail: `${rfq.title} · ${quotedPending.length} quoted line${quotedPending.length === 1 ? '' : 's'} ready for approval`,
          supplierId: rfq.supplier_id,
          dueDate: rfq.due,
          isBlocking: true,
          category: 'rfq',
          target: { type: 'rfq', record: rfq },
        });
      } else if (rfq.status === 'Draft' && hasPerm('orders')) {
        pushTask({
          id: `task-rfq-send-${rfq.id}`,
          action: 'Finalize & send draft RFQ to supplier',
          recordRef: rfq.reference,
          detail: rfq.title,
          supplierId: rfq.supplier_id,
          dueDate: rfq.due,
          isBlocking: true,
          category: 'rfq',
          target: { type: 'rfq', record: rfq },
        });
      }
    } else {
      if (!hasPerm('quote')) continue;
      const unquotedOrNegotiating = pendingLines.filter(
        (l) => !Number(l.price || 0) || l.approval_status === 'Negotiate',
      );
      const needsSupplierQuote =
        unquotedOrNegotiating.length > 0 ||
        rfq.status === 'Awaiting Quote' ||
        rfq.status === 'Sent to Supplier' ||
        rfq.status === 'Negotiating';
      if (needsSupplierQuote) {
        const count = unquotedOrNegotiating.length || pendingLines.length || 1;
        pushTask({
          id: `task-rfq-quote-${rfq.id}`,
          action: `Submit quote for ${count} RFQ line${count === 1 ? '' : 's'}`,
          recordRef: rfq.reference,
          detail: `${rfq.title} · Status: ${rfq.status}`,
          supplierId: rfq.supplier_id,
          dueDate: rfq.due,
          isBlocking: true,
          category: 'rfq',
          target: { type: 'rfq', record: rfq },
        });
      }
    }
  }

  // ===========================================================================
  // 2. PURCHASE ORDERS (Confirmation, Production Readiness, Ready Allocation)
  // ===========================================================================
  for (const po of pos) {
    if (isPastOrClosed(po.status)) continue;
    const lines = po.po_lines || [];
    if (lines.length === 0) continue;

    // 2a. PO Line Confirmation
    if (isStaff && hasPerm('confirm')) {
      const unconfirmedImporter = lines.filter((l) => !l.importer_confirmed);
      if (unconfirmedImporter.length > 0) {
        pushTask({
          id: `task-po-confirm-imp-${po.id}`,
          action: `Confirm ${unconfirmedImporter.length} PO line${unconfirmedImporter.length === 1 ? '' : 's'}`,
          recordRef: po.reference,
          detail: `${po.title} · Importer confirmation required`,
          supplierId: po.supplier_id,
          dueDate: po.due || po.eta,
          isBlocking: true,
          category: 'po',
          target: { type: 'po', recordId: po.id },
        });
      }
    } else if (!isStaff && hasPerm('confirm')) {
      const unconfirmedSupplier = lines.filter((l) => !l.supplier_confirmed);
      if (unconfirmedSupplier.length > 0) {
        pushTask({
          id: `task-po-confirm-sup-${po.id}`,
          action: `Confirm ${unconfirmedSupplier.length} PO line${unconfirmedSupplier.length === 1 ? '' : 's'}`,
          recordRef: po.reference,
          detail: `${po.title} · Supplier confirmation required before production`,
          supplierId: po.supplier_id,
          dueDate: po.due || po.eta,
          isBlocking: true,
          category: 'po',
          target: { type: 'po', recordId: po.id },
        });
      }
    }

    // 2b. Ready-to-Ship Goods Waiting for Shipment Allocation
    let totalReadyAvailable = 0;
    let readyLineCount = 0;
    let inProdLineCount = 0;
    for (const line of lines) {
      const br = getPOLineQuantityBreakdown(line, allocations, shipmentById);
      if (br.availableToConsolidate > 0) {
        totalReadyAvailable += br.availableToConsolidate;
        readyLineCount += 1;
      }
      if (
        line.supplier_confirmed &&
        br.inProductionRemaining > 0 &&
        br.shipped + br.delivered < br.ordered
      ) {
        inProdLineCount += 1;
      }
    }

    if (readyLineCount > 0) {
      const canAlloc = isStaff ? hasPerm('shipping') || hasPerm('orders') : hasPerm('shipping');
      if (canAlloc) {
        pushTask({
          id: `task-po-allocate-${po.id}`,
          action: `Allocate ${totalReadyAvailable.toLocaleString()} ready unit${totalReadyAvailable === 1 ? '' : 's'} to shipment`,
          recordRef: po.reference,
          detail: `${readyLineCount} SKU line${readyLineCount === 1 ? '' : 's'} ready to ship`,
          supplierId: po.supplier_id,
          dueDate: po.eta || po.due,
          isBlocking: true,
          category: 'po',
          target: { type: 'po', recordId: po.id },
        });
      }
    }

    // 2c. Supplier Production / Shipping Readiness Updates
    if (!isStaff && hasPerm('production') && inProdLineCount > 0) {
      pushTask({
        id: `task-po-production-${po.id}`,
        action: `Update production / shipping readiness (${inProdLineCount} line${inProdLineCount === 1 ? '' : 's'})`,
        recordRef: po.reference,
        detail: `${po.title} · Mark finished units Ready to Ship when complete`,
        supplierId: po.supplier_id,
        dueDate: po.eta || po.due,
        isBlocking: false,
        category: 'po',
        target: { type: 'po', recordId: po.id },
      });
    }
  }

  // ===========================================================================
  // 3. SHIPMENTS (Container Confirmation, Goods Receiving, Missing Customs Docs)
  // ===========================================================================
  for (const shp of shipments) {
    if (isPastOrClosed(shp.status)) continue;
    const shpAllocs = allocations.filter((a) => a.shipment_id === shp.id);
    const shpDocs = scopedCustomDocs.filter((d) => d.record_id === shp.id);
    const inPlanning = isShipmentInDraftPlanning(shp);

    // 3a. Container Confirmation (Blocks booking / Draft B/L / Dispatch)
    if (inPlanning && shpAllocs.length > 0) {
      if (isStaff && (hasPerm('shipping') || hasPerm('confirm') || hasPerm('orders')) && !shp.importer_confirmed) {
        pushTask({
          id: `task-shp-confirm-imp-${shp.id}`,
          action: 'Confirm container plan & cargo allocation',
          recordRef: shp.reference,
          detail: `${shp.title} · ${shpAllocs.length} allocated SKU line${shpAllocs.length === 1 ? '' : 's'}`,
          supplierId: shp.supplier_id,
          dueDate: shp.etd || shp.eta,
          isBlocking: true,
          category: 'shipment',
          target: { type: 'shipment', recordId: shp.id, tab: 'planning' },
        });
      } else if (!isStaff && hasPerm('shipping') && !shp.supplier_confirmed) {
        pushTask({
          id: `task-shp-confirm-sup-${shp.id}`,
          action: 'Confirm container packing & dispatch plan',
          recordRef: shp.reference,
          detail: `${shp.title} · ${shpAllocs.length} allocated SKU line${shpAllocs.length === 1 ? '' : 's'}`,
          supplierId: shp.supplier_id,
          dueDate: shp.etd || shp.eta,
          isBlocking: true,
          category: 'shipment',
          target: { type: 'shipment', recordId: shp.id, tab: 'planning' },
        });
      }
    }

    // 3b. Importer Goods Receiving (Arrived / Delivered / Customs Clearance with unreceived cargo)
    const statusLower = String(shp.status || '').toLowerCase();
    const isArrivalStage =
      statusLower === 'arrived' ||
      statusLower === 'customs clearance' ||
      statusLower === 'delivered';
    if (isStaff && (hasPerm('shipping') || hasPerm('orders') || hasPerm('confirm')) && isArrivalStage && shpAllocs.length > 0) {
      const unreceivedLines = shpAllocs.filter((a) => !a.received_at && Number(a.received_qty || 0) <= 0);
      if (unreceivedLines.length > 0) {
        pushTask({
          id: `task-shp-receive-${shp.id}`,
          action: `Record goods received (${unreceivedLines.length} line${unreceivedLines.length === 1 ? '' : 's'})`,
          recordRef: shp.reference,
          detail: `${shp.title} · Status: ${shp.status}`,
          supplierId: shp.supplier_id,
          dueDate: shp.eta,
          isBlocking: true,
          category: 'shipment',
          target: { type: 'shipment', recordId: shp.id, tab: statusLower === 'delivered' ? 'delivered' : 'in_transit' },
        });
      }
    }

    // 3c. Supplier Missing Customs Docs on Confirmed / In Transit Shipment
    if (
      !isStaff &&
      hasPerm('customs') &&
      !inPlanning &&
      shpDocs.filter((d) => !d.auto_generated).length === 0
    ) {
      pushTask({
        id: `task-shp-docs-missing-${shp.id}`,
        action: 'Upload commercial invoice, packing list & customs docs',
        recordRef: shp.reference,
        detail: `${shp.title} · No customs documents uploaded yet`,
        supplierId: shp.supplier_id,
        dueDate: shp.etd || shp.eta,
        isBlocking: true,
        category: 'customs',
        target: { type: 'custom_doc', recordId: shp.id },
      });
    }
  }

  // ===========================================================================
  // 4. CUSTOMS DOCUMENTS (Importer Review / Supplier Fix & Re-upload)
  // ===========================================================================
  for (const docItem of scopedCustomDocs) {
    const linked = recordById.get(docItem.record_id);
    const ref = linked?.reference || docItem.record_id;

    if (isStaff && (hasPerm('customs') || hasPerm('shipping'))) {
      if (docItem.review_status === 'Uploaded' || docItem.review_status === 'Under Review') {
        pushTask({
          id: `task-doc-review-${docItem.id}`,
          action: `Review ${docItem.doc_category}`,
          recordRef: ref,
          detail: `${docItem.doc_title} (${docItem.filename})`,
          supplierId: docItem.supplier_id,
          dueDate: linked?.eta || linked?.due,
          isBlocking: true,
          category: 'customs',
          target: { type: 'custom_doc', docId: docItem.id, recordId: docItem.record_id },
        });
      }
    } else if (!isStaff && hasPerm('customs')) {
      if (docItem.review_status === 'Corrections Requested') {
        pushTask({
          id: `task-doc-fix-${docItem.id}`,
          action: `Fix & re-upload ${docItem.doc_category}`,
          recordRef: ref,
          detail: docItem.review_notes || `${docItem.doc_title} requires correction`,
          supplierId: docItem.supplier_id,
          dueDate: linked?.eta || linked?.due,
          isBlocking: true,
          category: 'customs',
          target: { type: 'custom_doc', docId: docItem.id, recordId: docItem.record_id },
        });
      }
    }
  }

  // ===========================================================================
  // 5. PAYMENTS (Importer Follow-Up / Supplier Payment Acknowledgement)
  // ===========================================================================
  if (isStaff && hasPerm('payment_write')) {
    for (const pay of payments) {
      if (isPastOrClosed(pay.status)) continue;
      const summary = computeInvoicePaymentSummary(pay, scopedInstallments);
      if (summary.balanceDueCents > 0n || String(pay.status).toLowerCase() !== 'paid') {
        pushTask({
          id: `task-pay-followup-${pay.id}`,
          action:
            summary.balanceDueCents > 0n
              ? `Follow up on payment (${pay.currency} ${formatCentsPlain(summary.balanceDueCents)} remaining)`
              : 'Complete payment status',
          recordRef: pay.reference,
          detail: `${pay.title} · Status: ${summary.status}`,
          supplierId: pay.supplier_id,
          dueDate: pay.due,
          isBlocking: false,
          category: 'payment',
          target: { type: 'payment', recordId: pay.id },
        });
      }
    }
  } else if (!isStaff && hasPerm('payment_confirm')) {
    for (const inst of scopedInstallments) {
      if (!isPaymentTransactionActive(inst) || inst.supplier_confirmed) continue;
      const payRec = recordById.get(inst.payment_record_id);
      pushTask({
        id: `task-pay-ack-${inst.id}`,
        action: `Acknowledge payment receipt (${inst.currency} ${inst.amount})`,
        recordRef: payRec?.reference || inst.payment_ref,
        detail: `Ref ${inst.payment_ref} · Paid on ${inst.paid_on}`,
        supplierId: inst.supplier_id,
        dueDate: inst.paid_on,
        isBlocking: false,
        category: 'payment',
        target: { type: 'payment', recordId: inst.payment_record_id },
      });
    }
  }

  // ===========================================================================
  // 6. CLAIMS (Importer Follow-Up & Confirmation / Supplier Response & Outcome)
  // ===========================================================================
  if (hasPerm('claims')) {
    for (const clm of claims) {
      if (isPastOrClosed(clm.status)) continue;
      if (isStaff) {
        if (clm.claim_outcome && !clm.claim_importer_confirmed_at) {
          pushTask({
            id: `task-clm-confirm-${clm.id}`,
            action: `Confirm supplier claim outcome (${clm.claim_outcome})`,
            recordRef: clm.reference,
            detail: `${clm.title} · Submitted by ${clm.claim_outcome_by || 'Supplier'}`,
            supplierId: clm.supplier_id,
            dueDate: clm.due,
            isBlocking: true,
            category: 'claim',
            target: { type: 'claim', recordId: clm.id },
          });
        } else {
          pushTask({
            id: `task-clm-followup-${clm.id}`,
            action: `Follow up on open claim (${clm.priority || 'Normal'})`,
            recordRef: clm.reference,
            detail: `${clm.title} · ${clm.claim_outcome ? `Outcome: ${clm.claim_outcome}` : 'Awaiting supplier outcome'}`,
            supplierId: clm.supplier_id,
            dueDate: clm.due,
            isBlocking: clm.priority === 'Critical' || clm.priority === 'High',
            category: 'claim',
            target: { type: 'claim', recordId: clm.id },
          });
        }
      } else {
        if (!clm.claim_outcome || clm.status === 'Disputed' || clm.status === 'Reopened') {
          pushTask({
            id: `task-clm-respond-${clm.id}`,
            action: clm.claim_outcome ? 'Respond to disputed claim & update outcome' : 'Respond & submit final outcome for claim',
            recordRef: clm.reference,
            detail: `${clm.title} · Priority: ${clm.priority || 'Medium'}`,
            supplierId: clm.supplier_id,
            dueDate: clm.due,
            isBlocking: true,
            category: 'claim',
            target: { type: 'claim', recordId: clm.id },
          });
        }
      }
    }
  }

  // ===========================================================================
  // SORT: 1) Overdue first, 2) Blocking next workflow step, 3) Other by due date
  // ===========================================================================
  tasks.sort((a, b) => {
    if (a.priorityTier !== b.priorityTier) return a.priorityTier - b.priorityTier;
    if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }
    if (a.dueDate && !b.dueDate) return -1;
    if (!a.dueDate && b.dueDate) return 1;
    return a.recordRef.localeCompare(b.recordRef);
  });

  return tasks;
}
