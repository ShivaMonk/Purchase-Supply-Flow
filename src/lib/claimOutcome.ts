import type {
  CatalogueProduct,
  ClaimOutcome,
  ClaimReplacementRecord,
  ClaimStatus,
  CurrencyCode,
  ReplacementStatus,
  SFRecord,
  SupplierCreditRecord,
} from './types';

export const CLAIM_WORKFLOW_STATUSES: readonly ClaimStatus[] = [
  'Open',
  'Under Review',
  'Supplier Outcome Submitted',
  'Awaiting Importer Confirmation',
  'Replacement Pending',
  'Replacement In Transit',
  'Resolved',
  'Reopened',
] as const;

export const VALID_CURRENCIES: readonly CurrencyCode[] = ['USD', 'NZD', 'CNY'] as const;

export const PENDING_SHIPMENT_LABEL = 'Pending Shipment Allocation';

export function isClosedClaimStatus(status: string): boolean {
  return status === 'Resolved' || status === 'Closed';
}

export function isShipmentInTransitStatus(status?: string): boolean {
  const s = String(status || '').trim().toLowerCase();
  return (
    s.includes('in transit') ||
    s.includes('sailing') ||
    s.includes('departed') ||
    s.includes('at port') ||
    s.includes('customs') ||
    s.includes('arrived') ||
    s.includes('delivered')
  );
}

export function isEligibleReplacementShipment(
  shipment?: SFRecord | null,
  expectedSupplierId?: string,
): boolean {
  if (!shipment || shipment.kind !== 'Shipment') return false;
  if (expectedSupplierId && shipment.supplier_id !== expectedSupplierId) return false;
  const status = String(shipment.status || '').trim();
  return !['Cancelled', 'Delivered', 'Received', 'Completed', 'Closed'].includes(status);
}

export function deterministicCreditId(claimId: string): string {
  return `cred-${claimId}`.slice(0, 128);
}

export function deterministicReplacementId(claimId: string): string {
  return `repl-${claimId}`.slice(0, 128);
}

export interface ClaimItemInfo {
  internal_sku: string;
  product_name: string;
  po_id: string | null;
  po_ref: string;
}

/**
 * Automatically resolves the original SKU, product name, and linked PO from
 * a claim record, its linked PO/Shipment, and the master product catalogue.
 */
export function extractClaimItemInfo(
  claim: SFRecord,
  products: CatalogueProduct[],
  ordersAndShipments: SFRecord[],
): ClaimItemInfo {
  let internalSku = (claim.claim_sku || '').trim();
  let productName = (claim.claim_product_name || '').trim();

  // Parse "SKU · Product Name" pattern from claim title when explicit fields are absent
  if ((!internalSku || !productName) && claim.title) {
    const dotMatch = claim.title.match(/^\s*([A-Za-z0-9][A-Za-z0-9\-_/]{1,40})\s*[·•|—-]\s*(.+)$/);
    if (dotMatch) {
      if (!internalSku) internalSku = dotMatch[1].trim();
      if (!productName) productName = dotMatch[2].trim();
    }
  }

  // Resolve linked PO (either directly linked or via linked Shipment)
  const linkedRecord = claim.sf21_purchase_order
    ? ordersAndShipments.find((r) => r.id === claim.sf21_purchase_order || r.reference === claim.sf21_purchase_order)
    : undefined;

  let poRec: SFRecord | undefined;
  if (linkedRecord?.kind === 'PO') {
    poRec = linkedRecord;
  } else if (linkedRecord?.kind === 'Shipment' && linkedRecord.sf21_purchase_order) {
    poRec = ordersAndShipments.find(
      (r) =>
        r.kind === 'PO' &&
        (r.id === linkedRecord.sf21_purchase_order || r.reference === linkedRecord.sf21_purchase_order),
    );
  }

  // Enrich SKU / product name from catalogue or PO lines
  if (internalSku) {
    const skuLower = internalSku.toLowerCase();
    const catMatch = products.find(
      (p) => p.internal_sku.toLowerCase() === skuLower || p.supplier_sku.toLowerCase() === skuLower,
    );
    if (catMatch) {
      internalSku = catMatch.internal_sku;
      if (!productName) productName = catMatch.name;
    } else if (poRec?.po_lines?.length) {
      const lineMatch = poRec.po_lines.find(
        (l) => l.internal_sku.toLowerCase() === skuLower || l.supplier_sku.toLowerCase() === skuLower,
      );
      if (lineMatch) {
        internalSku = lineMatch.internal_sku;
        if (!productName) productName = lineMatch.name;
      }
    }
  } else {
    // Try matching product name against catalogue or linked PO lines
    const titleLower = (claim.title || '').toLowerCase();
    const poLine = poRec?.po_lines?.find(
      (l) =>
        (l.internal_sku && titleLower.includes(l.internal_sku.toLowerCase())) ||
        (l.name && titleLower.includes(l.name.toLowerCase())),
    );
    if (poLine) {
      internalSku = poLine.internal_sku;
      productName = productName || poLine.name;
    } else {
      const catMatch = products.find(
        (p) =>
          (p.internal_sku && titleLower.includes(p.internal_sku.toLowerCase())) ||
          (p.name && titleLower.includes(p.name.toLowerCase())),
      );
      if (catMatch) {
        internalSku = catMatch.internal_sku;
        productName = productName || catMatch.name;
      } else if (poRec?.po_lines?.length === 1) {
        internalSku = poRec.po_lines[0].internal_sku;
        productName = productName || poRec.po_lines[0].name;
      }
    }
  }

  return {
    internal_sku: (internalSku || 'UNSPECIFIED-SKU').slice(0, 80),
    product_name: (productName || claim.title || 'Claimed Item').slice(0, 200),
    po_id: poRec?.id || null,
    po_ref: poRec?.reference || '',
  };
}

export interface ClaimOutcomeInput {
  outcome: ClaimOutcome;
  outcome_amount?: string;
  outcome_currency?: CurrencyCode;
  outcome_ref?: string;
  outcome_notes?: string;
  replacement_po_id?: string | null;
  replacement_shipment_id?: string | null;
  internal_sku?: string;
  product_name?: string;
}

export interface NormalizedClaimOutcome {
  outcome: ClaimOutcome;
  amountStr: string;
  numericAmount: number;
  currency: CurrencyCode;
  outcomeRef: string;
  outcomeNotes: string;
  replacementQty: number;
  replacementPoId: string | null;
  replacementShipmentId: string | null;
  internalSku: string;
  productName: string;
}

export function validateClaimOutcomeInput(
  input: ClaimOutcomeInput,
  fallbackCurrency: CurrencyCode,
  itemInfo: ClaimItemInfo,
): { ok: true; data: NormalizedClaimOutcome } | { ok: false; error: string } {
  const outcome = input.outcome;
  if (!['Credit Added', 'Replacement Issued', 'Declined'].includes(outcome)) {
    return { ok: false, error: 'Please select a valid outcome (Credit Added, Replacement Issued, or Declined).' };
  }

  const currency: CurrencyCode =
    input.outcome_currency && VALID_CURRENCIES.includes(input.outcome_currency)
      ? input.outcome_currency
      : VALID_CURRENCIES.includes(fallbackCurrency)
      ? fallbackCurrency
      : 'USD';

  const outcomeRef = String(input.outcome_ref || '').trim().slice(0, 120);
  const outcomeNotes = String(input.outcome_notes || '').trim().slice(0, 2000);
  const internalSku = String(input.internal_sku || itemInfo.internal_sku || 'UNSPECIFIED-SKU')
    .trim()
    .slice(0, 80);
  const productName = String(input.product_name || itemInfo.product_name || 'Claimed Item')
    .trim()
    .slice(0, 200);

  if (outcome === 'Credit Added') {
    const raw = String(input.outcome_amount || '').trim();
    const parsed = Number(raw);
    if (!raw || !Number.isFinite(parsed) || parsed <= 0) {
      return { ok: false, error: 'Enter a valid approved credit amount greater than 0.' };
    }
    const rounded = Math.round((parsed + Number.EPSILON) * 100) / 100;
    return {
      ok: true,
      data: {
        outcome,
        amountStr: rounded.toFixed(2),
        numericAmount: rounded,
        currency,
        outcomeRef,
        outcomeNotes,
        replacementQty: 0,
        replacementPoId: null,
        replacementShipmentId: null,
        internalSku,
        productName,
      },
    };
  }

  if (outcome === 'Replacement Issued') {
    const raw = String(input.outcome_amount || '').trim();
    const parsed = Number(raw);
    if (!raw || !Number.isFinite(parsed) || parsed <= 0 || !Number.isInteger(parsed)) {
      return { ok: false, error: 'Enter a whole-number replacement quantity of at least 1 unit.' };
    }
    if (parsed > 1_000_000) {
      return { ok: false, error: 'Replacement quantity cannot exceed 1,000,000 units.' };
    }
    return {
      ok: true,
      data: {
        outcome,
        amountStr: String(parsed),
        numericAmount: parsed,
        currency,
        outcomeRef,
        outcomeNotes,
        replacementQty: parsed,
        replacementPoId: input.replacement_po_id ? String(input.replacement_po_id).trim() : null,
        replacementShipmentId: input.replacement_shipment_id ? String(input.replacement_shipment_id).trim() : null,
        internalSku,
        productName,
      },
    };
  }

  // Declined
  if (outcomeNotes.length < 3) {
    return { ok: false, error: 'A clear reason for declining this claim is required (at least 3 characters).' };
  }

  return {
    ok: true,
    data: {
      outcome: 'Declined',
      amountStr: '',
      numericAmount: 0,
      currency,
      outcomeRef,
      outcomeNotes,
      replacementQty: 0,
      replacementPoId: null,
      replacementShipmentId: null,
      internalSku,
      productName,
    },
  };
}

export function resolveNextStatusAfterSupplierOutcome(
  outcome: ClaimOutcome,
  linkedShipment?: SFRecord | null,
): { claimStatus: ClaimStatus; replacementStatus?: ReplacementStatus } {
  if (outcome === 'Replacement Issued') {
    const inTransit = linkedShipment ? isShipmentInTransitStatus(linkedShipment.status) : false;
    const status: ReplacementStatus = inTransit ? 'Replacement In Transit' : 'Replacement Pending';
    return {
      claimStatus: status,
      replacementStatus: status,
    };
  }
  return {
    claimStatus: 'Awaiting Importer Confirmation',
  };
}

export function computeClaimProgress(status: string): number {
  switch (status) {
    case 'Open':
      return 15;
    case 'Under Review':
    case 'Reviewing':
      return 35;
    case 'Reopened':
      return 40;
    case 'Supplier Outcome Submitted':
    case 'Supplier Responded':
      return 65;
    case 'Awaiting Importer Confirmation':
      return 75;
    case 'Replacement Pending':
      return 70;
    case 'Replacement In Transit':
      return 85;
    case 'Resolved':
    case 'Closed':
      return 100;
    default:
      return 50;
  }
}

export interface EffectiveCreditEntry {
  id: string;
  claim_id: string;
  claim_ref: string;
  supplier_id: string;
  po_id?: string | null;
  po_ref?: string;
  internal_sku?: string;
  product_name?: string;
  currency: CurrencyCode;
  amount: number;
  credit_ref?: string;
  notes?: string;
  submitted_by: string;
  submitted_at: string;
  status: string;
  fromDedicatedCollection: boolean;
}

/**
 * Merges dedicated `supplier_credits` Firestore records with any legacy `Credit Added` claims
 * without ever duplicating an entry for the same `claim_id`, and ignores `Superseded` records.
 */
export function buildEffectiveSupplierCredits(
  supplierCredits: SupplierCreditRecord[],
  claims: SFRecord[],
  purchaseOrders: SFRecord[] = [],
): EffectiveCreditEntry[] {
  const poById = new Map(purchaseOrders.map((p) => [p.id, p]));
  const seenClaimIds = new Set<string>();
  const results: EffectiveCreditEntry[] = [];

  for (const sc of supplierCredits) {
    seenClaimIds.add(sc.claim_id);
    if (sc.status === 'Superseded') continue;
    const amt = Number(sc.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    const linkedPo = sc.po_id ? poById.get(sc.po_id) : undefined;
    results.push({
      id: sc.id,
      claim_id: sc.claim_id,
      claim_ref: sc.claim_ref,
      supplier_id: sc.supplier_id,
      po_id: sc.po_id || null,
      po_ref: sc.po_ref || linkedPo?.reference || undefined,
      internal_sku: sc.internal_sku || undefined,
      product_name: sc.product_name || undefined,
      currency: sc.currency,
      amount: Math.round((amt + Number.EPSILON) * 100) / 100,
      credit_ref: sc.credit_ref || undefined,
      notes: sc.notes || undefined,
      submitted_by: sc.submitted_by || 'Supplier',
      submitted_at: sc.submitted_at || sc.updated_at,
      status: sc.status,
      fromDedicatedCollection: true,
    });
  }

  for (const c of claims) {
    if (seenClaimIds.has(c.id)) continue;
    if (c.claim_outcome !== 'Credit Added') continue;
    const amt = Number(c.claim_outcome_amount || c.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    const linkedPo = c.sf21_purchase_order ? poById.get(c.sf21_purchase_order) : undefined;
    results.push({
      id: deterministicCreditId(c.id),
      claim_id: c.id,
      claim_ref: c.reference,
      supplier_id: c.supplier_id,
      po_id: linkedPo?.id || c.sf21_purchase_order || null,
      po_ref: linkedPo?.reference || undefined,
      internal_sku: c.claim_sku || undefined,
      product_name: c.claim_product_name || c.title,
      currency: c.claim_outcome_currency || c.currency,
      amount: Math.round((amt + Number.EPSILON) * 100) / 100,
      credit_ref: c.claim_outcome_ref || undefined,
      notes: c.claim_outcome_notes || c.claim_category || 'Claim credit approved by supplier',
      submitted_by: c.claim_outcome_by || 'Supplier',
      submitted_at: c.claim_outcome_at || c.updated_at || c.created_at,
      status: isClosedClaimStatus(c.status) ? 'Confirmed' : 'Pending Confirmation',
      fromDedicatedCollection: false,
    });
  }

  return results.sort((a, b) => (b.submitted_at || '').localeCompare(a.submitted_at || ''));
}

/**
 * Formats a Firestore or runtime error into a clear, actionable message for the Claim UI.
 */
export function formatClaimActionError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  // Attempt to unwrap JSON serialized by handleFirestoreError
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
    if (parsed && typeof parsed.error === 'string') {
      const inner = parsed.error.toLowerCase();
      if (inner.includes('permission') || inner.includes('insufficient')) {
        return `Permission denied while saving (${parsed.operationType || 'write'} on ${
          parsed.path || 'claim'
        }). Verify your account is approved, has Claims permission enabled, and the claim and shipment belong to the same supplier.`;
      }
      return `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
    }
  } catch {
    // Plain string error
  }

  if (lower.includes('permission') || lower.includes('insufficient')) {
    return 'Permission denied by Firestore security rules. Ensure your account is approved, has the Claims permission enabled, and the claim and shipment belong to the expected supplier.';
  }
  if (lower.includes('network') || lower.includes('unavailable') || lower.includes('offline')) {
    return 'Network error communicating with Firestore. Please check your connection and try submitting again.';
  }
  if (lower.includes('not-found') || lower.includes('no document to update')) {
    return 'This claim record could not be found in the database. Refresh the page and try again.';
  }
  return raw || 'Unable to save claim outcome. Please verify all fields and try again.';
}

export function getReplacementForClaim(
  claim: SFRecord,
  replacements: ClaimReplacementRecord[],
): ClaimReplacementRecord | null {
  const found = replacements.find((r) => r.claim_id === claim.id && r.status !== 'Cancelled');
  return found || null;
}
