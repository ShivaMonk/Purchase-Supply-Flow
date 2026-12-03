import type { POLine, SFRecord } from './types';

/**
 * Returns true when a Purchase Order has at least one line and BOTH the
 * importer and supplier have confirmed every line.
 */
export function areAllPOLinesConfirmedByBoth(lines?: POLine[] | null): boolean {
  return (
    Array.isArray(lines) &&
    lines.length > 0 &&
    lines.every((line) => Boolean(line.importer_confirmed && line.supplier_confirmed))
  );
}

/**
 * Returns true only when the PO status is currently Draft.
 * Later statuses (Confirmed, In Production, In Transit, Completed, Received, Cancelled, etc.)
 * must always be preserved.
 */
export function isDraftPOStatus(status?: string | null): boolean {
  return (status || '').trim().toLowerCase() === 'draft';
}

/**
 * Resolves the PO status after line updates or confirmations:
 * - Promotes Draft -> Confirmed once both importer and supplier confirm every line.
 * - Preserves all later statuses (Confirmed, In Production, In Transit, Completed, etc.).
 */
export function resolvePOStatusOnLineChange(currentStatus: string, lines?: POLine[] | null): string {
  if (isDraftPOStatus(currentStatus) && areAllPOLinesConfirmedByBoth(lines)) {
    return 'Confirmed';
  }
  return currentStatus;
}

/**
 * Identifies existing Draft POs (e.g. PO-2026-287) whose lines are already
 * confirmed by both importer and supplier and should be saved as Confirmed.
 */
export function shouldAutoConfirmDraftPO(
  record: Pick<SFRecord, 'kind' | 'status' | 'po_lines'>,
): boolean {
  if (record.kind !== 'PO') return false;
  return isDraftPOStatus(record.status) && areAllPOLinesConfirmedByBoth(record.po_lines);
}
