import { formatPlainScaled, formatScaled, parseDecimal, roundedCents } from './calculations';
import type {
  CurrencyCode,
  PaymentAllocationItem,
  PaymentInstallment,
  PaymentOverpaymentResolution,
  SFRecord,
} from './types';

export const SUPPORTED_PAYMENT_CURRENCIES: CurrencyCode[] = ['USD', 'NZD', 'CNY'];

/**
 * Exact BigInt cent parser for currency-safe calculations.
 * Strips commas and surrounding spaces; returns 0n for blank/invalid values.
 */
export function parseAmountCents(raw: unknown): bigint {
  if (raw === null || raw === undefined) return 0n;
  const cleaned = String(raw).replace(/,/g, '').trim();
  if (!cleaned) return 0n;
  const dec = parseDecimal(cleaned);
  if (!dec) return 0n;
  return roundedCents('1', cleaned) ?? 0n;
}

export function formatCentsPlain(cents: bigint): string {
  return formatPlainScaled(cents < 0n ? 0n : cents, 2);
}

export function formatCentsDisplay(cents: bigint, currency?: CurrencyCode | string): string {
  const formatted = formatScaled(cents, 2);
  return currency ? `${currency} ${formatted}` : formatted;
}

/**
 * Canonical reference normalizer for backend duplicate detection & Firestore dedup keys.
 * Guaranteed to match Firestore isValidId ('^[a-zA-Z0-9_-]+$') and stay well under 128 chars.
 */
export function normalizePaymentKeySegment(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

export function buildPaymentTxDedupKey(supplierId: string, paymentRef: string): string {
  const sup = normalizePaymentKeySegment(supplierId).slice(0, 36);
  const ref = normalizePaymentKeySegment(paymentRef).slice(0, 64);
  return `tx_${sup}_${ref}`.slice(0, 120);
}

export function buildInvoiceDedupKey(supplierId: string, invoiceRef: string): string {
  const sup = normalizePaymentKeySegment(supplierId).slice(0, 36);
  const ref = normalizePaymentKeySegment(invoiceRef).slice(0, 64);
  return `inv_${sup}_${ref}`.slice(0, 120);
}

export function buildIdempotencyDedupKey(prefix: 'pay' | 'inv' | 'sub', rawKey: string): string {
  const clean = normalizePaymentKeySegment(rawKey).slice(0, 96);
  return `idem_${prefix}_${clean}`.slice(0, 120);
}

/**
 * Returns true if the payment transaction is active (verified and NOT reversed).
 * Legacy payment_installments without `reversed` are treated as active verified transactions.
 * Note: `supplier_confirmed` is a separate acknowledgment status and NEVER alters whether
 * a transaction is posted or how much is applied.
 */
export function isPaymentTransactionActive(inst: PaymentInstallment): boolean {
  return inst.reversed !== true;
}

/**
 * Returns the exact allocation breakdown of a payment transaction.
 * Backward compatible with legacy installments that do not have an `allocations` array:
 * legacy installments apply 100% of `amount` to `payment_record_id`.
 */
export function getEffectiveInstallmentAllocations(inst: PaymentInstallment): PaymentAllocationItem[] {
  if (Array.isArray(inst.allocations) && inst.allocations.length > 0) {
    return inst.allocations
      .map((a) => ({
        payment_record_id: String(a.payment_record_id || '').trim(),
        invoice_ref: a.invoice_ref,
        po_id: a.po_id ?? inst.po_id ?? null,
        po_ref: a.po_ref,
        amount: formatCentsPlain(parseAmountCents(a.amount)),
      }))
      .filter((a) => Boolean(a.payment_record_id) && parseAmountCents(a.amount) > 0n);
  }
  const cents = parseAmountCents(inst.amount);
  if (!inst.payment_record_id || cents <= 0n) return [];
  return [
    {
      payment_record_id: inst.payment_record_id,
      po_id: inst.po_id ?? null,
      amount: formatCentsPlain(cents),
    },
  ];
}

export interface TransactionLedgerSummary {
  installment: PaymentInstallment;
  isActive: boolean;
  receivedCents: bigint;
  appliedCents: bigint;
  unallocatedCents: bigint;
  allocations: PaymentAllocationItem[];
}

export function summarizePaymentTransaction(inst: PaymentInstallment): TransactionLedgerSummary {
  const isActive = isPaymentTransactionActive(inst);
  const receivedCents = parseAmountCents(inst.amount);
  const allocations = getEffectiveInstallmentAllocations(inst);
  let appliedCents = 0n;
  for (const a of allocations) {
    appliedCents += parseAmountCents(a.amount);
  }
  if (appliedCents > receivedCents) {
    appliedCents = receivedCents;
  }
  const unallocatedCents = receivedCents > appliedCents ? receivedCents - appliedCents : 0n;
  return {
    installment: inst,
    isActive,
    receivedCents,
    appliedCents,
    unallocatedCents,
    allocations,
  };
}

export type DerivedInvoiceDueStatus = 'Due' | 'Overdue' | 'Partially Paid' | 'Paid' | 'Overpaid';

export interface InvoicePaymentSummary {
  record: SFRecord;
  approvedTotalCents: bigint;
  verifiedAppliedCents: bigint;
  balanceDueCents: bigint; // minimum zero
  overpaidCents: bigint; // > 0 when verifiedAppliedCents > approvedTotalCents
  needsOverpaymentReconciliation: boolean;
  status: DerivedInvoiceDueStatus;
  progress: number;
  isOverdue: boolean;
  daysOverdue: number;
  activeTransactionCount: number;
  reversedTransactionCount: number;
  allocatingTransactions: Array<{
    installment: PaymentInstallment;
    allocatedCents: bigint;
    isActive: boolean;
  }>;
}

function getTodayIsoLocal(nowDate?: Date): string {
  const d = nowDate || new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function calendarDaysBetween(fromIso: string, toIso: string): number {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(fromIso || '');
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(toIso || '');
  if (!a || !b) return 0;
  const msA = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const msB = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.floor((msB - msA) / 86_400_000);
}

/**
 * Computes the exact currency-safe balance and status for every approved payable invoice
 * (SFRecord with kind === 'Payment') using ONLY verified, non-reversed payment allocations
 * explicitly applied to each invoice.
 */
export function computeInvoicePaymentSummary(
  record: SFRecord,
  installments: PaymentInstallment[],
  todayIso: string = getTodayIsoLocal(),
): InvoicePaymentSummary {
  const approvedTotalCents = parseAmountCents(record.amount);
  let verifiedAppliedCents = 0n;
  let activeTransactionCount = 0;
  let reversedTransactionCount = 0;
  const allocatingTransactions: InvoicePaymentSummary['allocatingTransactions'] = [];

  for (const inst of installments) {
    const allocs = getEffectiveInstallmentAllocations(inst);
    let allocatedToThisInvoice = 0n;
    for (const a of allocs) {
      if (a.payment_record_id === record.id) {
        allocatedToThisInvoice += parseAmountCents(a.amount);
      }
    }
    if (allocatedToThisInvoice <= 0n && inst.payment_record_id !== record.id) continue;
    if (allocatedToThisInvoice <= 0n) continue;

    const active = isPaymentTransactionActive(inst);
    allocatingTransactions.push({
      installment: inst,
      allocatedCents: allocatedToThisInvoice,
      isActive: active,
    });
    if (active) {
      verifiedAppliedCents += allocatedToThisInvoice;
      activeTransactionCount += 1;
    } else {
      reversedTransactionCount += 1;
    }
  }

  const balanceDueCents =
    verifiedAppliedCents >= approvedTotalCents ? 0n : approvedTotalCents - verifiedAppliedCents;
  const overpaidCents =
    verifiedAppliedCents > approvedTotalCents ? verifiedAppliedCents - approvedTotalCents : 0n;
  const needsOverpaymentReconciliation = overpaidCents > 0n && !record.overpayment_reconciled;

  const dueDate = String(record.due || '').slice(0, 10);
  const daysPastDue = dueDate ? calendarDaysBetween(dueDate, todayIso) : 0;
  const isOverdue = balanceDueCents > 0n && Boolean(dueDate) && daysPastDue > 0;

  let status: DerivedInvoiceDueStatus;
  if (overpaidCents > 0n) {
    status = 'Overpaid';
  } else if (approvedTotalCents > 0n && balanceDueCents === 0n) {
    status = 'Paid';
  } else if (verifiedAppliedCents > 0n && balanceDueCents > 0n) {
    status = 'Partially Paid';
  } else if (isOverdue) {
    status = 'Overdue';
  } else {
    status = 'Due';
  }

  const progress =
    approvedTotalCents > 0n
      ? Number(
          verifiedAppliedCents >= approvedTotalCents
            ? 100n
            : (verifiedAppliedCents * 100n) / approvedTotalCents,
        )
      : verifiedAppliedCents > 0n
      ? 100
      : 0;

  return {
    record,
    approvedTotalCents,
    verifiedAppliedCents,
    balanceDueCents,
    overpaidCents,
    needsOverpaymentReconciliation,
    status,
    progress,
    isOverdue,
    daysOverdue: isOverdue ? daysPastDue : 0,
    activeTransactionCount,
    reversedTransactionCount,
    allocatingTransactions,
  };
}

/**
 * Computes record-level status and progress string from an invoice's OCC allocation map
 * inside Firestore transactions.
 */
export function computeRecordStatusFromAllocMap(params: {
  approvedAmount: string;
  allocationsByTx: Record<string, string>;
  dueDate?: string;
  todayIso?: string;
}): {
  approvedCents: bigint;
  appliedCents: bigint;
  balanceCents: bigint;
  overpaidCents: bigint;
  status: DerivedInvoiceDueStatus;
  progress: number;
} {
  const approvedCents = parseAmountCents(params.approvedAmount);
  let appliedCents = 0n;
  for (const rawAmt of Object.values(params.allocationsByTx || {})) {
    const c = parseAmountCents(rawAmt);
    if (c > 0n) appliedCents += c;
  }
  const balanceCents = appliedCents >= approvedCents ? 0n : approvedCents - appliedCents;
  const overpaidCents = appliedCents > approvedCents ? appliedCents - approvedCents : 0n;
  const todayIso = params.todayIso || getTodayIsoLocal();
  const due = String(params.dueDate || '').slice(0, 10);
  const isOverdue = balanceCents > 0n && Boolean(due) && calendarDaysBetween(due, todayIso) > 0;

  let status: DerivedInvoiceDueStatus;
  if (overpaidCents > 0n) {
    status = 'Overpaid';
  } else if (approvedCents > 0n && balanceCents === 0n) {
    status = 'Paid';
  } else if (appliedCents > 0n && balanceCents > 0n) {
    status = 'Partially Paid';
  } else if (isOverdue) {
    status = 'Overdue';
  } else {
    status = 'Due';
  }

  const progress =
    approvedCents > 0n
      ? Number(appliedCents >= approvedCents ? 100n : (appliedCents * 100n) / approvedCents)
      : appliedCents > 0n
      ? 100
      : 0;

  return { approvedCents, appliedCents, balanceCents, overpaidCents, status, progress };
}

export interface CurrencyDueTotals {
  currency: CurrencyCode;
  invoiceCount: number;
  overdueCount: number;
  partialCount: number;
  overpaidCount: number;
  approvedTotalCents: bigint;
  verifiedAppliedCents: bigint;
  balanceDueCents: bigint;
}

/**
 * Aggregates Payment Due totals strictly separated by currency (never mixes currencies).
 */
export function computeDueTotalsByCurrency(summaries: InvoicePaymentSummary[]): CurrencyDueTotals[] {
  const map = new Map<CurrencyCode, CurrencyDueTotals>();
  for (const s of summaries) {
    const cur = s.record.currency;
    let bucket = map.get(cur);
    if (!bucket) {
      bucket = {
        currency: cur,
        invoiceCount: 0,
        overdueCount: 0,
        partialCount: 0,
        overpaidCount: 0,
        approvedTotalCents: 0n,
        verifiedAppliedCents: 0n,
        balanceDueCents: 0n,
      };
      map.set(cur, bucket);
    }
    bucket.invoiceCount += 1;
    if (s.isOverdue) bucket.overdueCount += 1;
    if (s.status === 'Partially Paid') bucket.partialCount += 1;
    if (s.needsOverpaymentReconciliation) bucket.overpaidCount += 1;
    bucket.approvedTotalCents += s.approvedTotalCents;
    bucket.verifiedAppliedCents += s.verifiedAppliedCents;
    bucket.balanceDueCents += s.balanceDueCents;
  }
  return Array.from(map.values()).sort(
    (a, b) => SUPPORTED_PAYMENT_CURRENCIES.indexOf(a.currency) - SUPPORTED_PAYMENT_CURRENCIES.indexOf(b.currency),
  );
}

export interface CurrencyPaidTotals {
  currency: CurrencyCode;
  activeCount: number;
  reversedCount: number;
  unconfirmedCount: number;
  receivedTotalCents: bigint;
  appliedTotalCents: bigint;
  unallocatedTotalCents: bigint;
}

/**
 * Aggregates Payment Paid totals strictly separated by currency.
 * Counts each verified, active transaction ONCE (even when split across multiple invoices)
 * and excludes reversed transactions from active totals.
 */
export function computePaidTotalsByCurrency(installments: PaymentInstallment[]): CurrencyPaidTotals[] {
  const map = new Map<CurrencyCode, CurrencyPaidTotals>();
  for (const inst of installments) {
    const cur = inst.currency;
    let bucket = map.get(cur);
    if (!bucket) {
      bucket = {
        currency: cur,
        activeCount: 0,
        reversedCount: 0,
        unconfirmedCount: 0,
        receivedTotalCents: 0n,
        appliedTotalCents: 0n,
        unallocatedTotalCents: 0n,
      };
      map.set(cur, bucket);
    }
    const tx = summarizePaymentTransaction(inst);
    if (!tx.isActive) {
      bucket.reversedCount += 1;
      continue;
    }
    bucket.activeCount += 1;
    if (!inst.supplier_confirmed) bucket.unconfirmedCount += 1;
    bucket.receivedTotalCents += tx.receivedCents;
    bucket.appliedTotalCents += tx.appliedCents;
    bucket.unallocatedTotalCents += tx.unallocatedCents;
  }
  return Array.from(map.values()).sort(
    (a, b) => SUPPORTED_PAYMENT_CURRENCIES.indexOf(a.currency) - SUPPORTED_PAYMENT_CURRENCIES.indexOf(b.currency),
  );
}

export interface AllocationValidationInput {
  supplierId: string;
  currency: CurrencyCode;
  receivedAmount: string;
  allocations: Array<{
    payment_record_id: string;
    invoice_ref?: string;
    po_id?: string | null;
    po_ref?: string;
    amount: string;
  }>;
  overpaymentDecision?: PaymentOverpaymentResolution;
  invoiceBalancesById: Map<
    string,
    {
      supplier_id: string;
      currency: CurrencyCode;
      reference: string;
      balanceDueCents: bigint;
    }
  >;
}

export type AllocationValidationResult =
  | {
      ok: true;
      receivedCents: bigint;
      appliedCents: bigint;
      unallocatedCents: bigint;
      normalizedAllocations: PaymentAllocationItem[];
      overpaymentResolution: PaymentOverpaymentResolution;
    }
  | {
      ok: false;
      code:
        | 'INVALID_AMOUNT'
        | 'CURRENCY_MISMATCH'
        | 'SUPPLIER_MISMATCH'
        | 'INVOICE_NOT_FOUND'
        | 'EXCEEDS_INVOICE_BALANCE'
        | 'EXCEEDS_RECEIVED_AMOUNT'
        | 'OVERPAYMENT_DECISION_REQUIRED';
      error: string;
      excessCents?: bigint;
    };

/**
 * Pure validator shared between the UI and Firestore backend transaction to guarantee:
 *  - Every allocation targets an eligible same-supplier, same-currency invoice
 *  - No allocation exceeds an invoice's remaining balance
 *  - Total allocated never exceeds received payment amount
 *  - Any unallocated remainder requires an explicit `overpaymentDecision: 'unallocated_credit'`
 *    (or allocation to another eligible invoice)
 */
export function validatePaymentAllocationPlan(
  input: AllocationValidationInput,
): AllocationValidationResult {
  const receivedCents = parseAmountCents(input.receivedAmount);
  if (receivedCents <= 0n) {
    return { ok: false, code: 'INVALID_AMOUNT', error: 'Payment amount must be greater than 0.00.' };
  }

  // Merge duplicate invoice allocations if caller listed the same invoice twice
  const merged = new Map<
    string,
    {
      payment_record_id: string;
      invoice_ref?: string;
      po_id?: string | null;
      po_ref?: string;
      cents: bigint;
    }
  >();

  for (const row of input.allocations || []) {
    const id = String(row.payment_record_id || '').trim();
    const cents = parseAmountCents(row.amount);
    if (!id || cents <= 0n) continue;
    const prev = merged.get(id);
    if (prev) {
      prev.cents += cents;
    } else {
      merged.set(id, {
        payment_record_id: id,
        invoice_ref: row.invoice_ref,
        po_id: row.po_id ?? null,
        po_ref: row.po_ref,
        cents,
      });
    }
  }

  let appliedCents = 0n;
  const normalizedAllocations: PaymentAllocationItem[] = [];

  for (const item of merged.values()) {
    const inv = input.invoiceBalancesById.get(item.payment_record_id);
    if (!inv) {
      return {
        ok: false,
        code: 'INVOICE_NOT_FOUND',
        error: `Target invoice (${item.invoice_ref || item.payment_record_id}) was not found.`,
      };
    }
    if (inv.supplier_id !== input.supplierId) {
      return {
        ok: false,
        code: 'SUPPLIER_MISMATCH',
        error: `Invoice ${inv.reference} belongs to a different supplier and cannot be allocated in this payment.`,
      };
    }
    if (inv.currency !== input.currency) {
      return {
        ok: false,
        code: 'CURRENCY_MISMATCH',
        error: `Invoice ${inv.reference} is in ${inv.currency}, which does not match payment currency ${input.currency}.`,
      };
    }
    if (item.cents > inv.balanceDueCents) {
      const excessCents = item.cents - inv.balanceDueCents;
      return {
        ok: false,
        code: 'EXCEEDS_INVOICE_BALANCE',
        error: `Allocation ${formatCentsDisplay(item.cents, input.currency)} exceeds ${inv.reference} balance due of ${formatCentsDisplay(inv.balanceDueCents, input.currency)} by ${formatCentsDisplay(excessCents, input.currency)}. Allocate the excess to another eligible invoice or record it as unallocated supplier credit.`,
        excessCents,
      };
    }
    appliedCents += item.cents;
    normalizedAllocations.push({
      payment_record_id: item.payment_record_id,
      invoice_ref: item.invoice_ref || inv.reference,
      po_id: item.po_id ?? null,
      po_ref: item.po_ref,
      amount: formatCentsPlain(item.cents),
    });
  }

  if (appliedCents > receivedCents) {
    return {
      ok: false,
      code: 'EXCEEDS_RECEIVED_AMOUNT',
      error: `Total allocated (${formatCentsDisplay(appliedCents, input.currency)}) cannot exceed received payment (${formatCentsDisplay(receivedCents, input.currency)}).`,
    };
  }

  const unallocatedCents = receivedCents - appliedCents;

  if (unallocatedCents > 0n && input.overpaymentDecision !== 'unallocated_credit') {
    return {
      ok: false,
      code: 'OVERPAYMENT_DECISION_REQUIRED',
      error: `Payment exceeds allocated invoice balance by ${formatCentsDisplay(unallocatedCents, input.currency)}. Explicitly allocate the remainder to another eligible invoice or record it as unallocated supplier credit for review.`,
      excessCents: unallocatedCents,
    };
  }

  let resolution: PaymentOverpaymentResolution = 'none';
  if (unallocatedCents > 0n) {
    resolution = 'unallocated_credit';
  } else if (normalizedAllocations.length > 1) {
    resolution = 'allocated_to_invoices';
  }

  return {
    ok: true,
    receivedCents,
    appliedCents,
    unallocatedCents,
    normalizedAllocations,
    overpaymentResolution: resolution,
  };
}

/**
 * Checks whether an invoice belongs in the Payment Due tab by default.
 * Keeps Due, Overdue, Partially Paid, and unreconciled Overpaid invoices in Payment Due.
 */
export function isInvoiceOpenInPaymentDue(summary: InvoicePaymentSummary): boolean {
  return summary.balanceDueCents > 0n || summary.needsOverpaymentReconciliation;
}
