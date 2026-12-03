import type { CurrencyCode, POLine, RFQLine, SFRecord } from './types';

export type RFQApprovalTransferMode = 'immediate' | 'hold';

export interface HeldConsolidationCandidate {
  rfq: SFRecord;
  line: RFQLine;
}

export interface HeldConsolidationGroup {
  supplier_id: string;
  currency: CurrencyCode;
  lineCount: number;
  rfqCount: number;
  rfqRefs: string[];
}

/**
 * Collects every RFQ line ID that has already been transferred to a Purchase Order,
 * checking both `consolidated_po_id` on RFQ lines and `source_rfq_line_id` across all POs
 * so a line can never be transferred twice even if a prior sync partially completed.
 */
export function getTransferredRfqLineIds(records: SFRecord[]): Set<string> {
  const transferred = new Set<string>();
  for (const rec of records) {
    if (rec.kind === 'PO') {
      for (const poLine of rec.po_lines || []) {
        if (poLine.source_rfq_line_id) {
          transferred.add(poLine.source_rfq_line_id);
        }
      }
    } else if (rec.kind === 'RFQ') {
      for (const rfqLine of rec.rfq_lines || []) {
        if (rfqLine.consolidated_po_id) {
          transferred.add(rfqLine.id);
        }
      }
    }
  }
  return transferred;
}

/**
 * Maps each transferred RFQ line ID to the destination PO reference (e.g. "PO-2026-142").
 */
export function getTransferredPoRefByRfqLineId(records: SFRecord[]): Map<string, string> {
  const poRefById = new Map<string, string>();
  const refByLineId = new Map<string, string>();

  for (const rec of records) {
    if (rec.kind === 'PO') {
      poRefById.set(rec.id, rec.reference);
      for (const poLine of rec.po_lines || []) {
        if (poLine.source_rfq_line_id) {
          refByLineId.set(poLine.source_rfq_line_id, rec.reference);
        }
      }
    }
  }

  for (const rec of records) {
    if (rec.kind === 'RFQ') {
      for (const rfqLine of rec.rfq_lines || []) {
        if (rfqLine.consolidated_po_id && !refByLineId.has(rfqLine.id)) {
          refByLineId.set(
            rfqLine.id,
            poRefById.get(rfqLine.consolidated_po_id) || rfqLine.consolidated_po_id,
          );
        }
      }
    }
  }

  return refByLineId;
}

export function isRfqLineTransferred(
  line: RFQLine,
  transferredLineIds?: ReadonlySet<string>,
): boolean {
  return Boolean(line.consolidated_po_id) || Boolean(transferredLineIds?.has(line.id));
}

export function isRfqLineHeldForConsolidation(
  line: RFQLine,
  transferredLineIds?: ReadonlySet<string>,
): boolean {
  return line.approval_status === 'Approved' && !isRfqLineTransferred(line, transferredLineIds);
}

/**
 * Returns all RFQ lines approved and held for consolidation (not yet transferred to any PO),
 * strictly filtered by supplier and currency when provided.
 */
export function getHeldConsolidationLines(
  rfqs: SFRecord[],
  options?: {
    supplierId?: string;
    currency?: CurrencyCode;
    transferredLineIds?: ReadonlySet<string>;
  },
): HeldConsolidationCandidate[] {
  const items: HeldConsolidationCandidate[] = [];
  for (const rfq of rfqs) {
    if (rfq.kind !== 'RFQ') continue;
    if (['Closed', 'Cancelled'].includes(rfq.status)) continue;
    if (options?.supplierId && rfq.supplier_id !== options.supplierId) continue;
    if (options?.currency && rfq.currency !== options.currency) continue;

    for (const line of rfq.rfq_lines || []) {
      if (isRfqLineHeldForConsolidation(line, options?.transferredLineIds)) {
        items.push({ rfq, line });
      }
    }
  }
  return items;
}

/**
 * Groups all held-for-consolidation RFQ lines by (supplier_id, currency).
 */
export function getHeldConsolidationGroups(
  rfqs: SFRecord[],
  transferredLineIds?: ReadonlySet<string>,
): HeldConsolidationGroup[] {
  const buckets = new Map<
    string,
    {
      supplier_id: string;
      currency: CurrencyCode;
      lineCount: number;
      rfqRefs: Set<string>;
    }
  >();

  const candidates = getHeldConsolidationLines(rfqs, { transferredLineIds });
  for (const { rfq } of candidates) {
    const key = `${rfq.supplier_id}::${rfq.currency}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        supplier_id: rfq.supplier_id,
        currency: rfq.currency,
        lineCount: 0,
        rfqRefs: new Set<string>(),
      };
      buckets.set(key, bucket);
    }
    bucket.lineCount += 1;
    bucket.rfqRefs.add(rfq.reference);
  }

  return [...buckets.values()]
    .map((b) => ({
      supplier_id: b.supplier_id,
      currency: b.currency,
      lineCount: b.lineCount,
      rfqCount: b.rfqRefs.size,
      rfqRefs: [...b.rfqRefs],
    }))
    .sort((a, b) => b.lineCount - a.lineCount);
}

/**
 * Computes the next RFQ status & progress after line approval/transfer updates.
 * - Marks the RFQ 'Converted' ONLY once no Pending/Negotiate lines remain AND every Approved line has been transferred to a PO.
 * - Marks the RFQ 'Approved' when all non-rejected lines are approved but at least one Approved line is still held for consolidation.
 */
export function computeNextRfqStatusAndProgress(
  currentStatus: string,
  lines: RFQLine[],
  transferredLineIds?: ReadonlySet<string>,
): { status: string; progress: number } {
  const approvedLines = lines.filter((l) => l.approval_status === 'Approved');
  const hasPendingOrNegotiate = lines.some(
    (l) => l.approval_status === 'Pending' || l.approval_status === 'Negotiate',
  );
  const progress = lines.length > 0 ? Math.round((approvedLines.length / lines.length) * 100) : 100;

  if (approvedLines.length > 0 && !hasPendingOrNegotiate) {
    const allApprovedTransferred = approvedLines.every((l) =>
      isRfqLineTransferred(l, transferredLineIds),
    );
    return {
      status: allApprovedTransferred ? 'Converted' : 'Approved',
      progress,
    };
  }

  return {
    status: currentStatus === 'Converted' ? 'Open' : currentStatus,
    progress,
  };
}

/**
 * Filters proposed consolidated PO lines against live records + in-flight transfers,
 * enforcing:
 * 1. Same supplier and same currency as the target PO.
 * 2. Source RFQ line is Approved and NOT already transferred to any PO.
 * 3. No duplicate source_rfq_line_id within the same submission.
 */
export function selectTransferableConsolidatedLines(
  records: SFRecord[],
  payload: {
    supplier_id: string;
    currency: CurrencyCode;
    lines: Omit<POLine, 'po_id'>[];
  },
  inFlightLineIds?: ReadonlySet<string>,
): { eligibleLines: Omit<POLine, 'po_id'>[]; skippedCount: number } {
  const transferredIds = getTransferredRfqLineIds(records);
  const rfqLineLookup = new Map<string, { rfq: SFRecord; line: RFQLine }>();

  for (const rec of records) {
    if (rec.kind !== 'RFQ') continue;
    for (const line of rec.rfq_lines || []) {
      rfqLineLookup.set(line.id, { rfq: rec, line });
    }
  }

  const seenSourceIds = new Set<string>();
  const eligibleLines: Omit<POLine, 'po_id'>[] = [];
  let skippedCount = 0;

  for (const candidate of payload.lines) {
    const sourceLineId = candidate.source_rfq_line_id;
    if (!sourceLineId || seenSourceIds.has(sourceLineId)) {
      skippedCount += 1;
      continue;
    }
    if (transferredIds.has(sourceLineId) || inFlightLineIds?.has(sourceLineId)) {
      skippedCount += 1;
      continue;
    }

    const match = rfqLineLookup.get(sourceLineId);
    if (!match) {
      skippedCount += 1;
      continue;
    }

    const { rfq, line } = match;
    if (
      rfq.supplier_id !== payload.supplier_id ||
      rfq.currency !== payload.currency ||
      ['Closed', 'Cancelled'].includes(rfq.status) ||
      !isRfqLineHeldForConsolidation(line, transferredIds)
    ) {
      skippedCount += 1;
      continue;
    }

    seenSourceIds.add(sourceLineId);
    eligibleLines.push({
      ...candidate,
      line_no: eligibleLines.length + 1,
      source_rfq_id: rfq.id,
      source_rfq_ref: rfq.reference,
      source_rfq_line_id: line.id,
    });
  }

  return { eligibleLines, skippedCount };
}
