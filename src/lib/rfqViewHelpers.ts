import { moneyText, summarizeRFQLines } from './calculations';
import { matchRecordSearch } from './catalogueEngine';
import { isRfqLineQuoted } from './procurementWorkflow';
import { isRfqLineHeldForConsolidation, isRfqLineTransferred } from './rfqConsolidation';
import type { RFQLine, SFRecord } from './types';

export type RFQListFilterStatus =
  | 'All'
  | 'Awaiting Quotation'
  | 'Awaiting Approval'
  | 'Ready to Consolidate'
  | 'Converted'
  | 'Draft';

export interface LinkedPoSummary {
  id: string;
  reference: string;
}

export interface RfqWorkflowFlags {
  totalLines: number;
  approvedLines: number;
  rejectedLines: number;
  transferredLines: number;
  heldLines: number;
  negotiateLines: number;
  unquotedLines: number;
  awaitingApprovalLines: number;
  isDraft: boolean;
  isClosedOrCancelled: boolean;
  isConverted: boolean;
  needsSupplierQuote: boolean;
  needsImporterApproval: boolean;
  readyToConsolidate: boolean;
  displayStatus: string;
}

export interface RfqListMetrics {
  awaitingQuotationCount: number;
  awaitingApprovalLineCount: number;
  awaitingApprovalRfqCount: number;
  readyToConsolidateLineCount: number;
  readyToConsolidateRfqCount: number;
}

export interface RfqRowNextAction {
  label: 'Submit Quote' | 'Review Quote' | 'View PO' | 'Open';
  kind: 'quote' | 'review' | 'view_po' | 'open';
  variant: 'primary' | 'outlineBlue' | 'secondary';
  targetPoId?: string;
}

export interface RfqLineStatusBadgeInfo {
  label: string;
  shortLabel: string;
  tone: 'blue' | 'emerald' | 'amber' | 'rose' | 'slate';
}

/**
 * Returns all visible Purchase Orders linked to an RFQ via either PO lines (`source_rfq_id` /
 * `source_rfq_line_id`) or RFQ line `consolidated_po_id`.
 */
export function getRfqLinkedPOs(rfq: SFRecord | null | undefined, visibleRecords: SFRecord[]): LinkedPoSummary[] {
  if (!rfq || rfq.kind !== 'RFQ') return [];
  const rfqLineIds = new Set((rfq.rfq_lines || []).map((l) => l.id));
  const consolidatedPoIds = new Set(
    (rfq.rfq_lines || []).map((l) => l.consolidated_po_id).filter((id): id is string => Boolean(id)),
  );

  const seen = new Set<string>();
  const linked: LinkedPoSummary[] = [];

  for (const rec of visibleRecords) {
    if (rec.kind !== 'PO') continue;
    const matchesByConsolidatedId = consolidatedPoIds.has(rec.id);
    const matchesByPoLine = (rec.po_lines || []).some(
      (pl) =>
        pl.source_rfq_id === rfq.id ||
        (Boolean(pl.source_rfq_line_id) && rfqLineIds.has(pl.source_rfq_line_id!)),
    );
    if ((matchesByConsolidatedId || matchesByPoLine) && !seen.has(rec.id)) {
      seen.add(rec.id);
      linked.push({ id: rec.id, reference: rec.reference });
    }
  }

  return linked;
}

/**
 * Classifies an RFQ's live workflow state from its lines and PO transfer status.
 */
export function classifyRfqWorkflowFlags(
  rfq: SFRecord,
  transferredLineIds?: ReadonlySet<string>,
): RfqWorkflowFlags {
  const lines = rfq.rfq_lines || [];
  const totalLines = lines.length;
  const approvedLines = lines.filter((l) => l.approval_status === 'Approved').length;
  const rejectedLines = lines.filter((l) => l.approval_status === 'Rejected').length;
  const transferredLines = lines.filter((l) => isRfqLineTransferred(l, transferredLineIds)).length;
  const heldLines = lines.filter((l) => isRfqLineHeldForConsolidation(l, transferredLineIds)).length;
  const negotiateLines = lines.filter(
    (l) => l.approval_status === 'Negotiate' && !isRfqLineTransferred(l, transferredLineIds),
  ).length;
  const unquotedLines = lines.filter(
    (l) => !isRfqLineQuoted(l) && l.approval_status !== 'Rejected' && !isRfqLineTransferred(l, transferredLineIds),
  ).length;
  const awaitingApprovalLines = lines.filter(
    (l) =>
      isRfqLineQuoted(l) &&
      l.approval_status !== 'Approved' &&
      l.approval_status !== 'Rejected' &&
      !isRfqLineTransferred(l, transferredLineIds),
  ).length;

  const isDraft = rfq.status === 'Draft';
  const isClosedOrCancelled = rfq.status === 'Closed' || rfq.status === 'Cancelled';
  const isConverted =
    rfq.status === 'Converted' ||
    (approvedLines > 0 &&
      transferredLines === approvedLines &&
      awaitingApprovalLines === 0 &&
      unquotedLines === 0 &&
      negotiateLines === 0);

  const needsSupplierQuote =
    !isDraft &&
    !isClosedOrCancelled &&
    !isConverted &&
    (rfq.status === 'Awaiting Quotation' ||
      rfq.status === 'Open' ||
      unquotedLines > 0 ||
      negotiateLines > 0);

  const needsImporterApproval =
    !isDraft && !isClosedOrCancelled && !isConverted && awaitingApprovalLines > 0;

  const readyToConsolidate = !isClosedOrCancelled && heldLines > 0;

  let displayStatus = rfq.status || 'Open';
  if (isDraft) {
    displayStatus = 'Draft';
  } else if (isClosedOrCancelled) {
    displayStatus = rfq.status;
  } else if (isConverted) {
    displayStatus = 'Converted';
  } else if (heldLines > 0 && awaitingApprovalLines === 0 && unquotedLines === 0 && negotiateLines === 0) {
    displayStatus = 'Approved';
  } else if (awaitingApprovalLines > 0) {
    displayStatus = 'Awaiting Approval';
  } else if (needsSupplierQuote) {
    displayStatus = 'Awaiting Quotation';
  }

  return {
    totalLines,
    approvedLines,
    rejectedLines,
    transferredLines,
    heldLines,
    negotiateLines,
    unquotedLines,
    awaitingApprovalLines,
    isDraft,
    isClosedOrCancelled,
    isConverted,
    needsSupplierQuote,
    needsImporterApproval,
    readyToConsolidate,
    displayStatus,
  };
}

/**
 * Computes summary-card metrics strictly from the caller's accessible RFQs.
 */
export function computeRfqListMetrics(
  accessibleRfqs: SFRecord[],
  transferredLineIds?: ReadonlySet<string>,
): RfqListMetrics {
  let awaitingQuotationCount = 0;
  let awaitingApprovalLineCount = 0;
  let awaitingApprovalRfqCount = 0;
  let readyToConsolidateLineCount = 0;
  let readyToConsolidateRfqCount = 0;

  for (const rfq of accessibleRfqs) {
    if (rfq.kind !== 'RFQ') continue;
    const flags = classifyRfqWorkflowFlags(rfq, transferredLineIds);
    if (flags.needsSupplierQuote) awaitingQuotationCount += 1;
    if (flags.needsImporterApproval) {
      awaitingApprovalRfqCount += 1;
      awaitingApprovalLineCount += flags.awaitingApprovalLines;
    }
    if (flags.readyToConsolidate) {
      readyToConsolidateRfqCount += 1;
      readyToConsolidateLineCount += flags.heldLines;
    }
  }

  return {
    awaitingQuotationCount,
    awaitingApprovalLineCount,
    awaitingApprovalRfqCount,
    readyToConsolidateLineCount,
    readyToConsolidateRfqCount,
  };
}

/**
 * Formats an RFQ's quoted total with its currency, returning "-" when no lines are quoted yet.
 */
export function getRfqQuotedTotalDisplay(rfq: SFRecord): { hasQuote: boolean; text: string } {
  const lines = rfq.rfq_lines || [];
  const hasQuotedLine = lines.some((l) => isRfqLineQuoted(l));
  if (!hasQuotedLine) {
    return { hasQuote: false, text: '-' };
  }
  const summary = summarizeRFQLines(lines);
  if (summary.quoteCents <= 0n) {
    return { hasQuote: false, text: '-' };
  }
  return {
    hasQuote: true,
    text: moneyText(summary.quoteCents, rfq.currency),
  };
}

/**
 * Determines the clearest next action button for an RFQ row based on user role, permissions,
 * quotation/approval state, and linked Purchase Orders.
 */
export function getRfqRowNextAction(
  rfq: SFRecord,
  options: {
    isStaff: boolean;
    canQuote: boolean;
    canApprove: boolean;
    transferredLineIds?: ReadonlySet<string>;
    linkedPos?: LinkedPoSummary[];
  },
): RfqRowNextAction {
  const flags = classifyRfqWorkflowFlags(rfq, options.transferredLineIds);
  const linkedPos = options.linkedPos || [];

  if (!options.isStaff) {
    if (options.canQuote && flags.needsSupplierQuote) {
      return { label: 'Submit Quote', kind: 'quote', variant: 'primary' };
    }
    if (flags.isConverted && linkedPos.length > 0) {
      return {
        label: 'View PO',
        kind: 'view_po',
        variant: 'outlineBlue',
        targetPoId: linkedPos[0].id,
      };
    }
    return { label: 'Open', kind: 'open', variant: 'secondary' };
  }

  if (options.canApprove && flags.needsImporterApproval) {
    return { label: 'Review Quote', kind: 'review', variant: 'primary' };
  }
  if (flags.isConverted && linkedPos.length > 0) {
    return {
      label: 'View PO',
      kind: 'view_po',
      variant: 'outlineBlue',
      targetPoId: linkedPos[0].id,
    };
  }
  return { label: 'Open', kind: 'open', variant: 'secondary' };
}

/**
 * Filters RFQs by company scope (for suppliers), status filter, and search term (reference,
 * title, SKU, or supplier), then sorts supplier lists with awaiting-quote RFQs prioritised first.
 */
export function filterAndSortRfqs(
  rfqs: SFRecord[],
  options: {
    search: string;
    statusFilter: RFQListFilterStatus;
    isStaff: boolean;
    activeSupplierId?: string | null;
    supplierNameById: (supplierId: string) => string;
    transferredLineIds?: ReadonlySet<string>;
  },
): SFRecord[] {
  const q = options.search.trim();
  const filtered = rfqs.filter((rfq) => {
    if (rfq.kind !== 'RFQ') return false;
    if (!options.isStaff && options.activeSupplierId && rfq.supplier_id !== options.activeSupplierId) {
      return false;
    }

    const flags = classifyRfqWorkflowFlags(rfq, options.transferredLineIds);
    if (options.statusFilter === 'Awaiting Quotation' && !flags.needsSupplierQuote) return false;
    if (options.statusFilter === 'Awaiting Approval' && !flags.needsImporterApproval) return false;
    if (options.statusFilter === 'Ready to Consolidate' && !flags.readyToConsolidate) return false;
    if (options.statusFilter === 'Converted' && !flags.isConverted) return false;
    if (options.statusFilter === 'Draft' && !flags.isDraft) return false;

    if (q) {
      const supName = options.supplierNameById(rfq.supplier_id);
      if (!matchRecordSearch(rfq, q, supName).matched) return false;
    }
    return true;
  });

  const toTimestamp = (rec: SFRecord) => {
    const raw = rec.updated_at || rec.created_at || '';
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : 0;
  };

  const toDueTimestamp = (due?: string) => {
    if (!due) return Number.MAX_SAFE_INTEGER;
    const ms = Date.parse(due);
    return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
  };

  return [...filtered].sort((a, b) => {
    if (!options.isStaff) {
      const fa = classifyRfqWorkflowFlags(a, options.transferredLineIds);
      const fb = classifyRfqWorkflowFlags(b, options.transferredLineIds);
      const rank = (f: RfqWorkflowFlags) => {
        if (f.needsSupplierQuote) return 0;
        if (f.needsImporterApproval) return 1;
        if (f.readyToConsolidate) return 2;
        if (f.isConverted) return 3;
        return 4;
      };
      const ra = rank(fa);
      const rb = rank(fb);
      if (ra !== rb) return ra - rb;
      if (ra === 0) {
        const dueDiff = toDueTimestamp(a.due) - toDueTimestamp(b.due);
        if (dueDiff !== 0) return dueDiff;
      }
    }
    return toTimestamp(b) - toTimestamp(a);
  });
}

/**
 * Formats an individual RFQ line's status for the Line Items table and Line Detail header.
 */
export function getRfqLineStatusInfo(
  line: RFQLine,
  transferredPoRef?: string,
): RfqLineStatusBadgeInfo {
  if (transferredPoRef || line.consolidated_po_id) {
    const poLabel = transferredPoRef && transferredPoRef !== 'PO' ? `Moved to ${transferredPoRef}` : 'Moved to PO';
    return {
      label: poLabel,
      shortLabel: 'Moved to PO',
      tone: 'emerald',
    };
  }
  if (line.approval_status === 'Approved') {
    return {
      label: 'Held for Consolidation',
      shortLabel: 'Held',
      tone: 'blue',
    };
  }
  if (line.approval_status === 'Negotiate') {
    return {
      label: 'Negotiating',
      shortLabel: 'Negotiating',
      tone: 'amber',
    };
  }
  if (line.approval_status === 'Rejected') {
    return {
      label: 'Rejected',
      shortLabel: 'Rejected',
      tone: 'rose',
    };
  }
  if (isRfqLineQuoted(line)) {
    return {
      label: 'Quoted',
      shortLabel: 'Quoted',
      tone: 'blue',
    };
  }
  return {
    label: 'Awaiting Quote',
    shortLabel: 'Awaiting Quote',
    tone: 'amber',
  };
}
