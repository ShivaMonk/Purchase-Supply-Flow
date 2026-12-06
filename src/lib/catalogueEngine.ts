import { DEFAULT_FX_RATES_TO_NZD } from './landedCostEngine';
import type {
  ActivityEntry,
  AlertItem,
  CatalogueProduct,
  ClaimReplacementRecord,
  CurrencyCode,
  CustomDocument,
  FreightQuote,
  LandedCostSheet,
  MediaAttachment,
  MessageItem,
  PaymentInstallment,
  POLine,
  PriceHistoryEntry,
  ProductPurchaseSummary,
  RFQLine,
  SFRecord,
  ShipmentAllocation,
  ShipmentExpense,
  SkuLandedCostHistoryEntry,
  Supplier,
  SupplierCreditRecord,
  SupplierSkuMapping,
  UserProfile,
} from './types';

// =============================================================================
// CANONICAL SKU NORMALIZATION & UNIQUENESS INDEX KEYS
// =============================================================================

/**
 * Canonical internal SKU normalization:
 * - Trims leading/trailing whitespace
 * - Collapses internal whitespace to a single hyphen
 * - Uppercases consistently
 */
export function normalizeSku(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, '-')
    .toUpperCase();
}

/**
 * Safe deterministic Firestore document ID for `/sku_index/{docId}`.
 * Matches `^[a-zA-Z0-9_-]+$` and preserves uniqueness across symbols.
 */
export function skuIndexDocId(rawSku: string): string {
  const norm = normalizeSku(rawSku);
  if (!norm) return '';
  const encoded = norm.replace(/[^A-Z0-9_-]/g, (ch) => `_x${ch.charCodeAt(0).toString(16)}_`);
  return `sku_${encoded.slice(0, 110)}`;
}

export function isSameNormalizedSku(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeSku(a);
  const nb = normalizeSku(b);
  return Boolean(na && nb && na === nb);
}

/**
 * Detects RFQ/PO placeholder Internal SKUs "new" and "New SKU" (ignoring case, surrounding spaces,
 * and normalized hyphen form "NEW-SKU"). Genuine SKUs (e.g. "WA2325", "GW-MAR-1001", "NEW-100") return false.
 */
export function isNewSkuPlaceholder(raw: string | null | undefined): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  return /^new$/i.test(trimmed) || /^new\s+sku$/i.test(trimmed) || /^new-sku$/i.test(trimmed);
}

export interface RfqLineSkuResolution {
  /** True when the line's stored internal_sku is the placeholder "New SKU" */
  isPlaceholder: boolean;
  /** Trimmed Supplier SKU quoted by the supplier */
  supplierSku: string;
  /** Effective/proposed Internal SKU (Supplier SKU when placeholder & quoted; otherwise genuine internal_sku) */
  proposedInternalSku: string;
  /** True when proposedInternalSku is derived from Supplier SKU to replace a "New SKU" placeholder */
  isProposedFromSupplier: boolean;
  /** True when the line still has no valid non-placeholder Internal SKU */
  missingResolvedSku: boolean;
  /** Existing catalogue product that already owns proposedInternalSku when it is a different/unlinked product */
  conflictingCatalogueProduct: CatalogueProduct | null;
  /** Explicitly linked catalogue product (when line.product_id matches a catalogue entry) */
  linkedCatalogueProduct: CatalogueProduct | null;
}

/**
 * Resolves the proposed/effective Internal SKU for an RFQ line:
 * - If internal_sku is the placeholder "New SKU" (case/whitespace-insensitive) and the supplier
 *   provided a valid non-placeholder Supplier SKU, proposes Supplier SKU as the Internal SKU.
 * - Preserves any genuine Internal SKU entered by the importer unchanged.
 * - Detects when the proposed SKU already belongs to a different catalogue product so the importer
 *   must either link that existing product or enter a unique Internal SKU before transfer.
 */
export function resolveRfqLineInternalSku(params: {
  line: Pick<RFQLine, 'internal_sku' | 'supplier_sku' | 'product_id' | 'description'>;
  catalogue: CatalogueProduct[];
  startedAsPlaceholder?: boolean;
}): RfqLineSkuResolution {
  const { line, catalogue, startedAsPlaceholder = false } = params;
  const trimmedInternal = String(line.internal_sku || '').trim();
  const trimmedSupplier = String(line.supplier_sku || '').trim();
  const isPlaceholder = isNewSkuPlaceholder(trimmedInternal);
  const supplierSkuValid = Boolean(trimmedSupplier && !isNewSkuPlaceholder(trimmedSupplier));

  const isProposedFromSupplier = isPlaceholder && supplierSkuValid;
  const proposedInternalSku = isPlaceholder
    ? supplierSkuValid
      ? trimmedSupplier
      : ''
    : trimmedInternal;
  const missingResolvedSku = !proposedInternalSku || isNewSkuPlaceholder(proposedInternalSku);

  const linkedCatalogueProduct = line.product_id
    ? catalogue.find((p) => p.id === line.product_id) || null
    : null;

  const matchedBySku = !missingResolvedSku
    ? findProductByNormalizedSku(catalogue, proposedInternalSku) || null
    : null;

  let conflictingCatalogueProduct: CatalogueProduct | null = null;
  if (matchedBySku) {
    const isLinkedToMatched = Boolean(line.product_id && line.product_id === matchedBySku.id);
    if (!isLinkedToMatched) {
      if (isProposedFromSupplier || startedAsPlaceholder || Boolean(line.product_id)) {
        conflictingCatalogueProduct = matchedBySku;
      }
    }
  }

  return {
    isPlaceholder,
    supplierSku: trimmedSupplier,
    proposedInternalSku,
    isProposedFromSupplier,
    missingResolvedSku,
    conflictingCatalogueProduct,
    linkedCatalogueProduct,
  };
}

export type RfqLineApprovalOverride = Partial<
  Pick<
    RFQLine,
    | 'internal_sku'
    | 'product_id'
    | 'description'
    | 'supplier_sku'
    | 'unit'
    | 'units_per_carton'
    | 'carton_cbm'
    | 'carton_gross_kg'
    | 'carton_net_kg'
    | 'carton_dimensions'
    | 'hs_code'
    | 'country_of_origin'
    | 'specifications'
  >
>;

export type ApplyRfqLineSkuResult =
  | {
      ok: true;
      line: RFQLine;
      resolution: RfqLineSkuResolution;
    }
  | {
      ok: false;
      error: string;
      resolution: RfqLineSkuResolution;
    };

/**
 * Validates and applies the resolved Internal SKU onto an RFQ line during Importer approval
 * (both immediate PO transfer and hold-for-consolidation / multi-RFQ consolidation).
 * Never allows the placeholder "New SKU" or a conflicting unlinked catalogue SKU to pass.
 */
export function applyResolvedRfqLineSkuForApproval(
  line: RFQLine,
  catalogue: CatalogueProduct[],
  override?: RfqLineApprovalOverride,
  startedAsPlaceholder?: boolean,
): ApplyRfqLineSkuResult {
  const originallyPlaceholder = startedAsPlaceholder ?? isNewSkuPlaceholder(line.internal_sku);
  const merged: RFQLine = override
    ? {
        ...line,
        ...override,
        internal_sku:
          override.internal_sku !== undefined ? override.internal_sku.trim() : line.internal_sku,
        supplier_sku:
          override.supplier_sku !== undefined
            ? override.supplier_sku.trim()
            : (line.supplier_sku || '').trim(),
      }
    : {
        ...line,
        internal_sku: (line.internal_sku || '').trim(),
        supplier_sku: (line.supplier_sku || '').trim(),
      };

  const resolution = resolveRfqLineInternalSku({
    line: merged,
    catalogue,
    startedAsPlaceholder: originallyPlaceholder,
  });

  if (resolution.missingResolvedSku) {
    return {
      ok: false,
      resolution,
      error: `Line "${merged.description || merged.id}" still has placeholder Internal SKU ("${merged.internal_sku || 'New SKU'}"). Wait for a valid Supplier SKU or enter a unique Internal SKU before approval or PO transfer.`,
    };
  }

  if (resolution.conflictingCatalogueProduct) {
    const conflict = resolution.conflictingCatalogueProduct;
    return {
      ok: false,
      resolution,
      error: `Proposed Internal SKU "${resolution.proposedInternalSku}" already belongs to catalogue product ${conflict.internal_sku} (${conflict.name}). Link that existing catalogue product or enter a unique Internal SKU before transfer.`,
    };
  }

  return {
    ok: true,
    resolution,
    line: {
      ...merged,
      internal_sku: resolution.proposedInternalSku,
    },
  };
}

// =============================================================================
// EXISTING PO PLACEHOLDER SKU REPAIR & CONFLICT ANALYSIS
// =============================================================================

function normalizeProductNameForMatch(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Determines whether an existing catalogue product owning `proposedSku` represents
 * the SAME product as the PO line being repaired (safe to reconcile without creating
 * a duplicate), vs a DIFFERENT product (must ask the importer to resolve).
 */
export function isSameCatalogueProductForPoLine(
  product: CatalogueProduct,
  po: Pick<SFRecord, 'id' | 'reference' | 'supplier_id'>,
  line: Pick<POLine, 'id' | 'product_id' | 'name' | 'supplier_sku'>,
  proposedSku: string,
): boolean {
  if (line.product_id && line.product_id === product.id) return true;
  if (product.purchase_summary?.last_po_ref && product.purchase_summary.last_po_ref === po.reference) {
    return true;
  }

  const prodName = normalizeProductNameForMatch(product.name);
  const lineName = normalizeProductNameForMatch(line.name);
  const sameName = Boolean(prodName && lineName && prodName === lineName);

  const sameSupplierSku =
    (product.supplier_id === po.supplier_id && isSameNormalizedSku(product.supplier_sku, proposedSku)) ||
    (product.supplier_sku_mappings || []).some(
      (m) => m.supplier_id === po.supplier_id && isSameNormalizedSku(m.supplier_sku, proposedSku),
    );

  if (sameName && (sameSupplierSku || isSameNormalizedSku(product.internal_sku, proposedSku))) {
    return true;
  }
  return false;
}

export interface PoPlaceholderLineAnalysis {
  poId: string;
  poRef: string;
  line: POLine;
  isPlaceholder: boolean;
  proposedSku: string;
  normalizedProposedSku: string;
  existingTargetProduct: CatalogueProduct | null;
  placeholderCatalogueProduct: CatalogueProduct | null;
  status:
    | 'not_placeholder'
    | 'missing_sku'
    | 'ready_free'
    | 'ready_same_product'
    | 'conflict_different_product';
  reason: string;
}

/**
 * Checks a PO line for a placeholder Internal SKU ("new" / "New SKU") and validates
 * against the Master Product Catalogue before allowing automatic or manual repair.
 */
export function analyzePoPlaceholderLineSku(params: {
  po: Pick<SFRecord, 'id' | 'reference' | 'supplier_id'>;
  line: POLine;
  catalogue: CatalogueProduct[];
  overrideSku?: string;
  explicitLinkProductId?: string | null;
}): PoPlaceholderLineAnalysis {
  const { po, line, catalogue, overrideSku, explicitLinkProductId } = params;
  const isPlaceholder = isNewSkuPlaceholder(line.internal_sku);

  const placeholderByLink = line.product_id
    ? catalogue.find((p) => p.id === line.product_id && isNewSkuPlaceholder(p.internal_sku)) || null
    : null;
  const placeholderBySku = isPlaceholder
    ? catalogue.find(
        (p) =>
          isNewSkuPlaceholder(p.internal_sku) &&
          normalizeSku(p.normalized_sku || p.internal_sku) === normalizeSku(line.internal_sku),
      ) || null
    : null;
  const placeholderCatalogueProduct = placeholderByLink || placeholderBySku;

  if (!isPlaceholder && overrideSku === undefined) {
    return {
      poId: po.id,
      poRef: po.reference,
      line,
      isPlaceholder: false,
      proposedSku: String(line.internal_sku || '').trim(),
      normalizedProposedSku: normalizeSku(line.internal_sku),
      existingTargetProduct: findProductByNormalizedSku(catalogue, line.internal_sku) || null,
      placeholderCatalogueProduct,
      status: 'not_placeholder',
      reason: 'Line already has a genuine Internal SKU.',
    };
  }

  const candidateRaw =
    overrideSku !== undefined ? String(overrideSku || '').trim() : String(line.supplier_sku || '').trim();
  const candidateValid = Boolean(candidateRaw && !isNewSkuPlaceholder(candidateRaw));
  const normalizedProposedSku = candidateValid ? normalizeSku(candidateRaw) : '';

  if (!candidateValid || !normalizedProposedSku) {
    return {
      poId: po.id,
      poRef: po.reference,
      line,
      isPlaceholder,
      proposedSku: '',
      normalizedProposedSku: '',
      existingTargetProduct: null,
      placeholderCatalogueProduct,
      status: 'missing_sku',
      reason: `Line "${line.name}" has placeholder Internal SKU "${line.internal_sku}" and no valid Supplier SKU. Enter a unique Internal SKU to reconcile.`,
    };
  }

  const existingTargetProduct = findProductByNormalizedSku(catalogue, normalizedProposedSku) || null;
  if (!existingTargetProduct) {
    return {
      poId: po.id,
      poRef: po.reference,
      line,
      isPlaceholder,
      proposedSku: candidateRaw,
      normalizedProposedSku,
      existingTargetProduct: null,
      placeholderCatalogueProduct,
      status: 'ready_free',
      reason: `SKU "${normalizedProposedSku}" is free in the Product Catalogue and ready to repair and reconcile.`,
    };
  }

  const explicitlyLinked = Boolean(explicitLinkProductId && explicitLinkProductId === existingTargetProduct.id);
  const sameProduct =
    explicitlyLinked || isSameCatalogueProductForPoLine(existingTargetProduct, po, line, normalizedProposedSku);

  if (sameProduct) {
    return {
      poId: po.id,
      poRef: po.reference,
      line,
      isPlaceholder,
      proposedSku: candidateRaw,
      normalizedProposedSku,
      existingTargetProduct,
      placeholderCatalogueProduct,
      status: 'ready_same_product',
      reason: `SKU "${normalizedProposedSku}" already belongs to the same product (${existingTargetProduct.name}) and can be reconciled without duplication.`,
    };
  }

  return {
    poId: po.id,
    poRef: po.reference,
    line,
    isPlaceholder,
    proposedSku: candidateRaw,
    normalizedProposedSku,
    existingTargetProduct,
    placeholderCatalogueProduct,
    status: 'conflict_different_product',
    reason: `SKU "${normalizedProposedSku}" already belongs to a different catalogue product: ${existingTargetProduct.internal_sku} (${existingTargetProduct.name}). Link that existing product or enter a unique Internal SKU.`,
  };
}

// =============================================================================
// GLOBAL SEARCH MATCHING (RESPECTING EXISTING IMPORTER / SUPPLIER ACCESS)
// =============================================================================

export interface GlobalSearchMatch {
  id: string;
  entityType: 'record' | 'product' | 'supplier';
  entityId: string;
  recordKind?: SFRecord['kind'];
  label: string;
  sub: string;
  matchedSku?: string;
}

/**
 * Checks whether a visible record matches a global/table search query across header fields
 * AND Internal SKU / Supplier SKU / description on visible RFQ and PO lines.
 */
export function matchRecordSearch(
  record: SFRecord,
  rawQuery: string,
  supplierDisplayName: string,
): { matched: boolean; matchedSku?: string } {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return { matched: false };

  const headerFields = [
    record.reference,
    record.title,
    record.status,
    supplierDisplayName,
    record.vessel,
    record.vessel_imo,
    record.vessel_mmsi,
    record.carrier_name,
    record.tracking_number,
    record.flight_number,
    record.pol,
    record.pod,
    record.eta,
    record.claim_sku,
    record.claim_product_name,
    ...(record.containers || []).map((c) => `${c.container_no} ${c.size}`),
  ];

  // Check RFQ / PO line SKUs first so we can highlight matched SKU in search subtitles
  if (record.kind === 'RFQ' && Array.isArray(record.rfq_lines)) {
    for (const line of record.rfq_lines) {
      if (String(line.internal_sku || '').toLowerCase().includes(q)) {
        return { matched: true, matchedSku: line.internal_sku };
      }
      if (String(line.supplier_sku || '').toLowerCase().includes(q)) {
        return { matched: true, matchedSku: line.supplier_sku };
      }
      if (String(line.description || '').toLowerCase().includes(q)) {
        return { matched: true, matchedSku: line.internal_sku || line.supplier_sku || undefined };
      }
    }
  }

  if (record.kind === 'PO' && Array.isArray(record.po_lines)) {
    for (const line of record.po_lines) {
      if (String(line.internal_sku || '').toLowerCase().includes(q)) {
        return { matched: true, matchedSku: line.internal_sku };
      }
      if (String(line.supplier_sku || '').toLowerCase().includes(q)) {
        return { matched: true, matchedSku: line.supplier_sku };
      }
      if (String(line.name || '').toLowerCase().includes(q)) {
        return { matched: true, matchedSku: line.internal_sku || line.supplier_sku || undefined };
      }
    }
  }

  if (headerFields.some((v) => String(v || '').toLowerCase().includes(q))) {
    return { matched: true };
  }

  return { matched: false };
}

/**
 * Checks whether a visible catalogue product matches a search query across Internal SKU,
 * primary Supplier SKU, product name, and accessible `supplier_sku_mappings`.
 * Strictly enforces tenant isolation: suppliers can ONLY match mappings belonging to their own supplier_id.
 */
export function matchProductSearch(
  product: CatalogueProduct,
  rawQuery: string,
  options: { isStaff: boolean; viewerSupplierId?: string | null },
): { matched: boolean; matchedSupplierSku?: string } {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return { matched: false };

  const visibleMappings = (product.supplier_sku_mappings || []).filter((m) =>
    options.isStaff ? true : Boolean(options.viewerSupplierId && m.supplier_id === options.viewerSupplierId),
  );

  for (const m of visibleMappings) {
    if (String(m.supplier_sku || '').toLowerCase().includes(q)) {
      return { matched: true, matchedSupplierSku: m.supplier_sku };
    }
  }

  if (
    [product.internal_sku, product.normalized_sku, product.supplier_sku, product.name].some((v) =>
      String(v || '').toLowerCase().includes(q),
    )
  ) {
    const supMatch = String(product.supplier_sku || '').toLowerCase().includes(q)
      ? product.supplier_sku
      : undefined;
    return { matched: true, matchedSupplierSku: supMatch };
  }

  if (options.isStaff) {
    for (const m of visibleMappings) {
      if (String(m.supplier_name || '').toLowerCase().includes(q)) {
        return { matched: true, matchedSupplierSku: m.supplier_sku };
      }
    }
  }

  return { matched: false };
}

/**
 * Builds unified global search results over already access-filtered visible records, products,
 * and suppliers, matching RFQ/PO line Internal & Supplier SKUs and catalogue supplier SKU mappings.
 */
export function buildGlobalSearchMatches(params: {
  query: string;
  visibleRecords: SFRecord[];
  visibleProducts: CatalogueProduct[];
  visibleSuppliers: Supplier[];
  supplierName: (supplierId: string) => string;
  isStaff: boolean;
  viewerSupplierId?: string | null;
}): GlobalSearchMatch[] {
  const { query, visibleRecords, visibleProducts, visibleSuppliers, supplierName, isStaff, viewerSupplierId } =
    params;
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const recordMatches: GlobalSearchMatch[] = [];
  for (const r of visibleRecords) {
    const res = matchRecordSearch(r, q, supplierName(r.supplier_id));
    if (!res.matched) continue;
    recordMatches.push({
      id: `rec-${r.id}`,
      entityType: 'record',
      entityId: r.id,
      recordKind: r.kind,
      label: r.reference,
      sub: res.matchedSku ? `${r.kind} · ${r.title} · SKU: ${res.matchedSku}` : `${r.kind} · ${r.title}`,
      matchedSku: res.matchedSku,
    });
    if (recordMatches.length >= 8) break;
  }

  const productMatches: GlobalSearchMatch[] = [];
  for (const p of visibleProducts) {
    const res = matchProductSearch(p, q, { isStaff, viewerSupplierId });
    if (!res.matched) continue;
    const supSuffix =
      res.matchedSupplierSku && !isSameNormalizedSku(res.matchedSupplierSku, p.internal_sku)
        ? ` · Sup SKU: ${res.matchedSupplierSku}`
        : '';
    productMatches.push({
      id: `prod-${p.id}`,
      entityType: 'product',
      entityId: p.id,
      label: p.internal_sku,
      sub: `Product · ${p.name}${supSuffix}`,
      matchedSku: res.matchedSupplierSku || p.internal_sku,
    });
    if (productMatches.length >= 6) break;
  }

  const supplierMatches: GlobalSearchMatch[] = [];
  for (const s of visibleSuppliers) {
    if ([s.name, s.country, s.email].some((v) => String(v || '').toLowerCase().includes(q))) {
      supplierMatches.push({
        id: `sup-${s.id}`,
        entityType: 'supplier',
        entityId: s.id,
        label: s.name,
        sub: `Supplier · ${s.country}`,
      });
      if (supplierMatches.length >= 3) break;
    }
  }

  return [...recordMatches, ...productMatches, ...supplierMatches];
}

// =============================================================================
// DUPLICATE PREVENTION & SUPPLIER SKU CONFLICT DETECTION
// =============================================================================

export function findProductByNormalizedSku(
  catalogue: CatalogueProduct[],
  internalSku: string,
  excludeProductId?: string,
): CatalogueProduct | undefined {
  const norm = normalizeSku(internalSku);
  if (!norm) return undefined;
  return catalogue.find((p) => {
    if (excludeProductId && p.id === excludeProductId) return false;
    return normalizeSku(p.normalized_sku || p.internal_sku) === norm;
  });
}

export interface SupplierSkuConflict {
  conflictingProduct: CatalogueProduct;
  supplierId: string;
  supplierSku: string;
}

/**
 * Detects whether a supplier SKU is already assigned to a DIFFERENT master product
 * for the same supplier (prevents accidental SKU collisions without merging by name).
 */
export function findSupplierSkuConflict(
  catalogue: CatalogueProduct[],
  supplierId: string | null | undefined,
  supplierSku: string | null | undefined,
  currentInternalSku?: string,
  excludeProductId?: string,
): SupplierSkuConflict | null {
  const normSupSku = normalizeSku(supplierSku);
  if (!supplierId || !normSupSku) return null;
  const normCurrentInternal = normalizeSku(currentInternalSku);

  for (const prod of catalogue) {
    if (excludeProductId && prod.id === excludeProductId) continue;
    if (normCurrentInternal && normalizeSku(prod.internal_sku) === normCurrentInternal) continue;

    // Check legacy primary supplier_sku
    if (prod.supplier_id === supplierId && normalizeSku(prod.supplier_sku) === normSupSku) {
      return { conflictingProduct: prod, supplierId, supplierSku: supplierSku!.trim() };
    }

    // Check multi-supplier mappings
    const mappings = prod.supplier_sku_mappings || [];
    const hit = mappings.find(
      (m) => m.supplier_id === supplierId && normalizeSku(m.supplier_sku) === normSupSku,
    );
    if (hit) {
      return { conflictingProduct: prod, supplierId, supplierSku: supplierSku!.trim() };
    }
  }
  return null;
}

// =============================================================================
// MULTI-SUPPLIER SKU MAPPING HELPERS
// =============================================================================

/**
 * Returns all known supplier SKU mappings for a product, seamlessly including
 * legacy primary `supplier_id` + `supplier_sku` when `supplier_sku_mappings` is empty.
 */
export function getProductSupplierMappings(
  product: CatalogueProduct,
  suppliers: Supplier[],
): SupplierSkuMapping[] {
  const existing = Array.isArray(product.supplier_sku_mappings) ? [...product.supplier_sku_mappings] : [];
  if (product.supplier_id && product.supplier_sku) {
    const hasPrimary = existing.some(
      (m) =>
        m.supplier_id === product.supplier_id &&
        normalizeSku(m.supplier_sku) === normalizeSku(product.supplier_sku),
    );
    if (!hasPrimary) {
      const supName = suppliers.find((s) => s.id === product.supplier_id)?.name || product.supplier_id;
      existing.unshift({
        supplier_id: product.supplier_id,
        supplier_name: supName,
        supplier_sku: product.supplier_sku,
        introduced_at: product.created_at || product.updated_at || new Date().toISOString(),
        active: true,
        last_unit_price: product.last_unit_price,
        currency: product.default_currency,
        source_ref: product.last_price_source || 'Catalogue',
      });
    }
  }
  return existing;
}

export function getProductSupplierIds(product: CatalogueProduct): string[] {
  const set = new Set<string>();
  if (product.supplier_id) set.add(product.supplier_id);
  for (const id of product.supplier_ids || []) {
    if (id) set.add(id);
  }
  for (const m of product.supplier_sku_mappings || []) {
    if (m.supplier_id) set.add(m.supplier_id);
  }
  return [...set];
}

export function resolveSupplierSkuForProduct(
  product: CatalogueProduct,
  supplierId: string | null | undefined,
): string {
  if (!supplierId) return product.supplier_sku || '';
  const mappings = product.supplier_sku_mappings || [];
  const activeMatch = mappings.find((m) => m.supplier_id === supplierId && m.active);
  if (activeMatch) return activeMatch.supplier_sku;
  const anyMatch = mappings.find((m) => m.supplier_id === supplierId);
  if (anyMatch) return anyMatch.supplier_sku;
  if (product.supplier_id === supplierId && product.supplier_sku) return product.supplier_sku;
  return '';
}

/**
 * Adds or updates a supplier SKU mapping for an existing master product while:
 * - Retaining full historical supplier SKUs for that supplier (older SKUs become active: false)
 * - Recording supplier company & introduction date
 * - Flagging `specs_mismatch_pending` if incoming product name/specs differ materially
 */
export function upsertSupplierSkuMapping(params: {
  existingMappings: SupplierSkuMapping[];
  supplierId: string;
  supplierName: string;
  supplierSku: string;
  unitPrice?: string;
  currency?: CurrencyCode;
  sourceRef?: string;
  confirmedBy?: string;
  existingProductName?: string;
  incomingProductName?: string;
  existingSpecs?: string;
  incomingSpecs?: string;
  nowIso?: string;
}): { mappings: SupplierSkuMapping[]; isNewMapping: boolean; specsMismatch: boolean } {
  const nowIso = params.nowIso || new Date().toISOString();
  const trimmedSupSku = (params.supplierSku || '').trim();
  const normSupSku = normalizeSku(trimmedSupSku);
  const next = params.existingMappings.map((m) => ({ ...m }));

  const normExistingName = (params.existingProductName || '').trim().toLowerCase();
  const normIncomingName = (params.incomingProductName || '').trim().toLowerCase();
  const normExistingSpecs = (params.existingSpecs || '').trim().toLowerCase();
  const normIncomingSpecs = (params.incomingSpecs || '').trim().toLowerCase();

  const specsMismatch = Boolean(
    (normExistingName && normIncomingName && normExistingName !== normIncomingName) ||
      (normExistingSpecs && normIncomingSpecs && normExistingSpecs !== normIncomingSpecs),
  );

  if (!trimmedSupSku) {
    return { mappings: next, isNewMapping: false, specsMismatch };
  }

  const existingIdx = next.findIndex(
    (m) => m.supplier_id === params.supplierId && normalizeSku(m.supplier_sku) === normSupSku,
  );

  // Demote other active SKUs for this same supplier so historical SKUs stay preserved
  for (let i = 0; i < next.length; i++) {
    if (next[i].supplier_id === params.supplierId && i !== existingIdx) {
      next[i].active = false;
    }
  }

  if (existingIdx >= 0) {
    const nextPending = specsMismatch || next[existingIdx].specs_mismatch_pending || false;
    next[existingIdx] = {
      ...next[existingIdx],
      supplier_name: params.supplierName || next[existingIdx].supplier_name,
      active: true,
      last_unit_price: params.unitPrice ?? next[existingIdx].last_unit_price,
      currency: params.currency ?? next[existingIdx].currency,
      source_ref: params.sourceRef ?? next[existingIdx].source_ref,
      confirmed_by: params.confirmedBy ?? next[existingIdx].confirmed_by,
      specs_mismatch_pending: nextPending,
      ...(specsMismatch
        ? {
            identity_confirmed: false,
            identity_confirmed_by: undefined,
            identity_confirmed_at: undefined,
          }
        : {}),
    };
    return { mappings: next, isNewMapping: false, specsMismatch };
  }

  next.push({
    supplier_id: params.supplierId,
    supplier_name: params.supplierName || params.supplierId,
    supplier_sku: trimmedSupSku,
    introduced_at: nowIso,
    active: true,
    last_unit_price: params.unitPrice,
    currency: params.currency,
    source_ref: params.sourceRef,
    confirmed_by: params.confirmedBy,
    specs_note: params.incomingSpecs || undefined,
    specs_mismatch_pending: specsMismatch,
  });

  return { mappings: next, isNewMapping: true, specsMismatch };
}

/**
 * Confirms product identity on one exact Supplier SKU History entry without mutating
 * any other mapping's `active` status (so historical SKUs stay historical and active SKUs stay active).
 */
export function confirmSupplierSkuMappingIdentity(params: {
  existingMappings: SupplierSkuMapping[];
  supplierId: string;
  supplierSku: string;
  sourceRef?: string | null;
  introducedAt?: string | null;
  actorName: string;
  confirmedAtIso?: string;
}): {
  mappings: SupplierSkuMapping[];
  matchedIndex: number;
  confirmedMapping: SupplierSkuMapping;
} {
  const confirmedAt = (params.confirmedAtIso || new Date().toISOString()).trim().slice(0, 64);
  const safeActor = String(params.actorName || 'Importer').trim().slice(0, 120) || 'Importer';
  const targetNormSku = normalizeSku(params.supplierSku);
  const targetSourceRef = String(params.sourceRef || '').trim();
  const targetIntro = String(params.introducedAt || '').trim();

  const next = params.existingMappings.map((m) => ({ ...m }));

  // Match in order of strictness:
  // 1) supplier_id + supplier_sku + source_ref + introduced_at
  // 2) supplier_id + supplier_sku + source_ref
  // 3) supplier_id + supplier_sku + introduced_at
  // 4) supplier_id + supplier_sku (preferring an entry with specs_mismatch_pending === true)
  const sameSupplierAndSku = (m: SupplierSkuMapping) =>
    m.supplier_id === params.supplierId && normalizeSku(m.supplier_sku) === targetNormSku;

  let matchedIndex = -1;
  if (targetSourceRef && targetIntro) {
    matchedIndex = next.findIndex(
      (m) =>
        sameSupplierAndSku(m) &&
        String(m.source_ref || '').trim() === targetSourceRef &&
        String(m.introduced_at || '').trim() === targetIntro,
    );
  }
  if (matchedIndex < 0 && targetSourceRef) {
    matchedIndex = next.findIndex(
      (m) => sameSupplierAndSku(m) && String(m.source_ref || '').trim() === targetSourceRef,
    );
  }
  if (matchedIndex < 0 && targetIntro) {
    matchedIndex = next.findIndex(
      (m) => sameSupplierAndSku(m) && String(m.introduced_at || '').trim() === targetIntro,
    );
  }
  if (matchedIndex < 0) {
    matchedIndex = next.findIndex((m) => sameSupplierAndSku(m) && Boolean(m.specs_mismatch_pending));
  }
  if (matchedIndex < 0) {
    matchedIndex = next.findIndex((m) => sameSupplierAndSku(m));
  }

  if (matchedIndex < 0) {
    throw new Error(
      `Supplier SKU history entry ${params.supplierSku}${targetSourceRef ? ` (${targetSourceRef})` : ''} was not found on this product.`,
    );
  }

  const confirmedMapping: SupplierSkuMapping = {
    ...next[matchedIndex],
    specs_mismatch_pending: false,
    identity_confirmed: true,
    identity_confirmed_by: safeActor,
    identity_confirmed_at: confirmedAt,
  };
  next[matchedIndex] = confirmedMapping;

  return { mappings: next, matchedIndex, confirmedMapping };
}

// =============================================================================
// PRODUCT PURCHASE HISTORY ANALYTICS (CONFIRMED POS ONLY)
// =============================================================================

export interface ConfirmedPurchaseEvent {
  po_id: string;
  po_ref: string;
  rfq_ref?: string;
  po_line_id: string;
  internal_sku: string;
  supplier_sku: string;
  supplier_id: string;
  supplier_name: string;
  currency: CurrencyCode;
  unit_price: number;
  quantity: number;
  purchased_at: string;
  container_refs: string[];
}

export interface ComputedProductMetrics {
  summary: ProductPurchaseSummary;
  events: ConfirmedPurchaseEvent[];
  priceDiffPct: number | null;
  latestLandedCostNzd: number | null;
  previousLandedCostNzd: number | null;
  landedCostDiffPct: number | null;
}

const CONFIRMED_PO_STATUSES = new Set([
  'Confirmed',
  'PO Confirmed',
  'In Production',
  'Ready to Ship',
  'In Transit',
  'Customs Clearance',
  'Received',
  'Delivered',
  'Completed',
]);

export function isConfirmedPurchaseOrder(po: SFRecord): boolean {
  if (po.kind !== 'PO') return false;
  if (CONFIRMED_PO_STATUSES.has(po.status)) return true;
  const lines = po.po_lines || [];
  return lines.length > 0 && lines.every((l) => l.importer_confirmed && l.supplier_confirmed);
}

function toNzdEquivalent(amount: number, currency: CurrencyCode): number {
  const rate = DEFAULT_FX_RATES_TO_NZD[currency] || 1;
  return amount * rate;
}

export function computeProductPurchaseHistoryMetrics(params: {
  product: CatalogueProduct;
  records: SFRecord[];
  allocations: ShipmentAllocation[];
  suppliers: Supplier[];
  priceHistory?: PriceHistoryEntry[];
  skuLandedCostHistory?: SkuLandedCostHistoryEntry[];
  includeLandedCost: boolean;
}): ComputedProductMetrics {
  const { product, records, allocations, suppliers, priceHistory = [], skuLandedCostHistory = [], includeLandedCost } =
    params;
  const normSku = normalizeSku(product.normalized_sku || product.internal_sku);
  const supplierById = new Map(suppliers.map((s) => [s.id, s]));
  const shipmentById = new Map(records.filter((r) => r.kind === 'Shipment').map((r) => [r.id, r]));

  const events: ConfirmedPurchaseEvent[] = [];
  const seenKeys = new Set<string>();

  // 1. Derive directly from live Confirmed Purchase Orders
  for (const po of records) {
    if (!isConfirmedPurchaseOrder(po)) continue;
    for (const line of po.po_lines || []) {
      const lineMatch =
        (line.product_id && line.product_id === product.id) ||
        normalizeSku(line.internal_sku) === normSku;
      if (!lineMatch) continue;

      const unitPrice = Number(line.unit_price);
      const qty = Number(line.quantity);
      if (!Number.isFinite(unitPrice) || unitPrice <= 0 || !Number.isFinite(qty) || qty <= 0) continue;

      const lineAllocs = allocations.filter((a) => a.po_id === po.id && a.po_line_id === line.id);
      const containerRefs = Array.from(
        new Set(
          lineAllocs
            .map((a) => {
              const shp = shipmentById.get(a.shipment_id);
              const cont = (shp?.containers || []).find((c) => c.id === a.container_id);
              return cont?.container_no || shp?.reference || '';
            })
            .filter(Boolean),
        ),
      );

      const purchasedAt =
        line.importer_confirmed_at ||
        line.supplier_confirmed_at ||
        po.catalogue_synced_at ||
        po.updated_at ||
        po.created_at;

      const key = `${po.id}::${line.id}`;
      seenKeys.add(key);

      events.push({
        po_id: po.id,
        po_ref: po.reference,
        rfq_ref: line.source_rfq_ref || undefined,
        po_line_id: line.id,
        internal_sku: normalizeSku(line.internal_sku),
        supplier_sku: line.supplier_sku || '',
        supplier_id: po.supplier_id,
        supplier_name: supplierById.get(po.supplier_id)?.name || po.supplier_id,
        currency: po.currency,
        unit_price: unitPrice,
        quantity: qty,
        purchased_at: purchasedAt,
        container_refs: containerRefs,
      });
    }
  }

  // 2. Include immutable confirmed PO entries from `price_history` if the original PO was archived/removed
  for (const ph of priceHistory) {
    if (ph.source_type !== 'PO') continue;
    if (ph.confirmed_po === false) continue;
    const match =
      (ph.product_id && ph.product_id === product.id) || normalizeSku(ph.internal_sku) === normSku;
    if (!match) continue;
    if (ph.po_id && events.some((e) => e.po_id === ph.po_id && e.po_ref === ph.source_ref)) continue;

    const unitPrice = Number(ph.unit_price);
    const qty = Number(ph.quantity || 0);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) continue;

    const key = `ph::${ph.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    events.push({
      po_id: ph.po_id || ph.id,
      po_ref: ph.source_ref,
      rfq_ref: ph.rfq_ref,
      po_line_id: ph.id,
      internal_sku: normSku,
      supplier_sku: ph.supplier_sku || '',
      supplier_id: ph.supplier_id || product.supplier_id || '',
      supplier_name:
        ph.supplier_name ||
        (ph.supplier_id ? supplierById.get(ph.supplier_id)?.name || ph.supplier_id : 'Supplier'),
      currency: ph.currency,
      unit_price: unitPrice,
      quantity: Number.isFinite(qty) && qty > 0 ? qty : 0,
      purchased_at: ph.recorded_at,
      container_refs: ph.container_ref ? [ph.container_ref] : [],
    });
  }

  // Chronological ascending order (oldest first -> latest last)
  events.sort((a, b) => new Date(a.purchased_at).getTime() - new Date(b.purchased_at).getTime());

  // Landed cost history (STRICTLY IMPORTER-ONLY)
  let latestLandedCostNzd: number | null = null;
  let previousLandedCostNzd: number | null = null;
  let landedCostDiffPct: number | null = null;

  if (includeLandedCost) {
    const skuLc = skuLandedCostHistory
      .filter((h) => normalizeSku(h.internal_sku) === normSku)
      .sort((a, b) => new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime());
    if (skuLc.length > 0) {
      latestLandedCostNzd = Number(skuLc[0].final_landed_unit_cost_nzd || 0);
    }
    if (skuLc.length > 1) {
      previousLandedCostNzd = Number(skuLc[1].final_landed_unit_cost_nzd || 0);
    } else if (skuLc.length === 1 && skuLc[0].previous_landed_unit_cost_nzd != null) {
      previousLandedCostNzd = Number(skuLc[0].previous_landed_unit_cost_nzd);
    }
    if (latestLandedCostNzd !== null && previousLandedCostNzd !== null && previousLandedCostNzd > 0) {
      landedCostDiffPct = ((latestLandedCostNzd - previousLandedCostNzd) / previousLandedCostNzd) * 100;
    }
  }

  if (events.length === 0) {
    const fallbackSummary = product.purchase_summary || {};
    return {
      summary: {
        ...fallbackSummary,
        purchase_currency: fallbackSummary.purchase_currency || product.default_currency,
        total_purchased_qty: fallbackSummary.total_purchased_qty || 0,
        confirmed_po_count: fallbackSummary.confirmed_po_count || 0,
        container_history: fallbackSummary.container_history || [],
      },
      events: [],
      priceDiffPct: null,
      latestLandedCostNzd,
      previousLandedCostNzd,
      landedCostDiffPct,
    };
  }

  const first = events[0];
  const latest = events[events.length - 1];
  const previous = events.length > 1 ? events[events.length - 2] : null;
  const distinctCurrencies = Array.from(new Set(events.map((e) => e.currency)));
  const isMultiCurrency = distinctCurrencies.length > 1;
  const targetCurrency: CurrencyCode = latest.currency;
  const targetRateToNzd = DEFAULT_FX_RATES_TO_NZD[targetCurrency] || 1;

  // Normalize prices into targetCurrency ONLY when multiple currencies appear in history
  const toTargetCurrency = (price: number, cur: CurrencyCode): number => {
    if (!isMultiCurrency || cur === targetCurrency) return price;
    return toNzdEquivalent(price, cur) / targetRateToNzd;
  };

  let lowestPrice = Infinity;
  let sumPrices = 0;
  let weightedNum = 0;
  let totalQty = 0;
  const allContainers = new Set<string>();

  for (const ev of events) {
    const comparablePrice = toTargetCurrency(ev.unit_price, ev.currency);
    if (comparablePrice < lowestPrice) lowestPrice = comparablePrice;
    sumPrices += comparablePrice;
    if (ev.quantity > 0) {
      weightedNum += comparablePrice * ev.quantity;
      totalQty += ev.quantity;
    }
    ev.container_refs.forEach((c) => allContainers.add(c));
  }

  const avgPrice = sumPrices / events.length;
  const weightedAvg = totalQty > 0 ? weightedNum / totalQty : avgPrice;

  let priceDiffPct: number | null = null;
  if (previous) {
    const prevComparable = toTargetCurrency(previous.unit_price, previous.currency);
    if (prevComparable > 0) {
      priceDiffPct = ((latest.unit_price - prevComparable) / prevComparable) * 100;
    }
  }

  const summary: ProductPurchaseSummary = {
    first_purchase_date: first.purchased_at,
    latest_purchase_date: latest.purchased_at,
    first_purchase_price: first.unit_price.toFixed(2),
    latest_purchase_price: latest.unit_price.toFixed(2),
    previous_purchase_price: previous ? previous.unit_price.toFixed(2) : undefined,
    lowest_purchase_price: Number.isFinite(lowestPrice) ? lowestPrice.toFixed(2) : undefined,
    average_purchase_price: avgPrice.toFixed(2),
    weighted_average_purchase_price: weightedAvg.toFixed(2),
    purchase_currency: targetCurrency,
    fx_basis_note: isMultiCurrency
      ? `Multi-currency (${distinctCurrencies.join(', ')}) compared via NZD basis (USD=${DEFAULT_FX_RATES_TO_NZD.USD}, CNY=${DEFAULT_FX_RATES_TO_NZD.CNY})`
      : undefined,
    total_purchased_qty: totalQty,
    confirmed_po_count: new Set(events.map((e) => e.po_id)).size,
    last_supplier_id: latest.supplier_id,
    last_supplier_name: latest.supplier_name,
    last_supplier_sku: latest.supplier_sku,
    last_po_ref: latest.po_ref,
    last_rfq_ref: latest.rfq_ref,
    container_history: [...allContainers],
  };

  return {
    summary,
    events,
    priceDiffPct,
    latestLandedCostNzd,
    previousLandedCostNzd,
    landedCostDiffPct,
  };
}

// =============================================================================
// FUTURE RFQ AUTOMATIC PRODUCT SUGGESTIONS
// =============================================================================

export interface RfqAutoPopulateSuggestion {
  product_id: string;
  internal_sku: string;
  supplier_sku: string;
  description: string;
  specifications: string;
  unit: string;
  previous_unit_price: string;
  previous_currency: CurrencyCode;
  previous_price_ref: string;
  last_supplier_name: string;
  units_per_carton: number;
  carton_dimensions: string;
  carton_cbm: string;
  carton_gross_kg: string;
  carton_net_kg: string;
  lead_time: string;
  moq: string;
  hs_code: string;
  country_of_origin: string;
  product_image: MediaAttachment | null;
  /** Strictly visible to importer staff ONLY — always null for suppliers */
  latest_landed_cost_nzd: number | null;
  latest_landed_cost_ref: string | null;
}

export function buildRfqAutoPopulateFromProduct(params: {
  product: CatalogueProduct;
  selectedSupplierId: string;
  suppliers: Supplier[];
  skuLandedCostHistory: SkuLandedCostHistoryEntry[];
  isStaff: boolean;
}): RfqAutoPopulateSuggestion {
  const { product, selectedSupplierId, suppliers, skuLandedCostHistory, isStaff } = params;
  const resolvedSupSku = resolveSupplierSkuForProduct(product, selectedSupplierId);
  const lastSupId = product.purchase_summary?.last_supplier_id || product.supplier_id;
  const lastSupName =
    product.purchase_summary?.last_supplier_name ||
    suppliers.find((s) => s.id === lastSupId)?.name ||
    'Unassigned';

  let latestLandedCostNzd: number | null = null;
  let latestLandedCostRef: string | null = null;
  if (isStaff) {
    const normSku = normalizeSku(product.normalized_sku || product.internal_sku);
    const lcMatches = skuLandedCostHistory
      .filter((h) => normalizeSku(h.internal_sku) === normSku)
      .sort((a, b) => new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime());
    if (lcMatches.length > 0) {
      latestLandedCostNzd = Number(lcMatches[0].final_landed_unit_cost_nzd || 0);
      latestLandedCostRef = lcMatches[0].shipment_ref || null;
    }
  }

  return {
    product_id: product.id,
    internal_sku: product.internal_sku,
    supplier_sku: resolvedSupSku,
    description: product.name,
    specifications: product.specifications || product.description || '',
    unit: product.unit || 'pcs',
    previous_unit_price: product.purchase_summary?.latest_purchase_price || product.last_unit_price || '',
    previous_currency: product.purchase_summary?.purchase_currency || product.default_currency || 'USD',
    previous_price_ref:
      product.purchase_summary?.last_po_ref || product.last_price_source || 'Master Catalogue',
    last_supplier_name: lastSupName,
    units_per_carton: product.units_per_carton || 1,
    carton_dimensions: product.carton_dimensions || '',
    carton_cbm: product.carton_cbm || '0.0000',
    carton_gross_kg: product.carton_gross_kg || '0.00',
    carton_net_kg: product.carton_net_kg || '0.00',
    lead_time: product.last_lead_time || '',
    moq: product.moq || '',
    hs_code: product.hs_code || '',
    country_of_origin: product.country_of_origin || '',
    product_image: product.photo || null,
    latest_landed_cost_nzd: latestLandedCostNzd,
    latest_landed_cost_ref: latestLandedCostRef,
  };
}

// =============================================================================
// DEMO / TEST DATA IDENTIFICATION, BACKUP & 10-PRODUCT RETENTION PLAN
// =============================================================================

export const KNOWN_DEMO_IDS = {
  records: new Set([
    'rec-rfq-1',
    'rec-rfq-2',
    'rec-rfq-3',
    'rec-po-1',
    'rec-po-110',
    'rec-shp-1',
    'rec-shp-2',
    'rec-pay-1',
    'rec-clm-1',
  ]),
  allocations: new Set(['alloc-1', 'alloc-2', 'alloc-3']),
  custom_docs: new Set(['doc-1']),
  payment_installments: new Set(['payi-1']),
  alerts: new Set(['al-1', 'al-2', 'al-3']),
  messages: new Set(['msg-1', 'msg-2', 'msg-3']),
  activity: new Set(['act-1', 'act-2', 'act-3', 'act-4']),
  price_history: new Set(['ph-1', 'ph-2', 'ph-3', 'ph-4', 'ph-5']),
  products: new Set(['prod-1', 'prod-2', 'prod-3', 'prod-4', 'prod-5', 'prod-6']),
};

export interface CleanupCandidate {
  id: string;
  collection:
    | 'records'
    | 'allocations'
    | 'custom_docs'
    | 'payment_installments'
    | 'alerts'
    | 'messages'
    | 'activity'
    | 'freight_quotes'
    | 'supplier_credits'
    | 'claim_replacements'
    | 'landed_cost_sheets'
    | 'shipment_expenses'
    | 'sku_landed_cost_history'
    | 'price_history';
  moduleLabel: string;
  reference: string;
  title: string;
  reason: string;
  classification: 'verified_demo' | 'operational_test';
  createdAt?: string;
}

export interface WorkspaceCleanupAudit {
  verifiedDemoCandidates: CleanupCandidate[];
  operationalRecordCandidates: CleanupCandidate[];
  preservedSecurityAuditCount: number;
  preservedUsersCount: number;
  preservedSuppliersCount: number;
  activeProducts: CatalogueProduct[];
  archivedProducts: CatalogueProduct[];
  excessProductsCount: number;
  recommendedRetainIds: string[];
  recommendedArchiveIds: string[];
  byModuleCounts: Record<string, { demo: number; operational: number }>;
}

const SECURITY_AUDIT_ACTIONS = [
  'APPROVED',
  'DECLINED',
  'REJECTED',
  'USER_',
  'ROLE_',
  'ADMIN_',
  'ACCESS_',
  'PASSWORD',
  'BACKUP',
  'TEST_DATA',
  'CLEANUP',
  'SECURITY',
];

export function isProtectedSecurityAuditEntry(entry: ActivityEntry): boolean {
  if (entry.entity_type === 'Team' || entry.entity_type === 'Settings') return true;
  const act = (entry.action || '').toUpperCase();
  return SECURITY_AUDIT_ACTIONS.some((token) => act.includes(token));
}

export function classifyWorkspaceDataForCleanup(params: {
  records: SFRecord[];
  allocations: ShipmentAllocation[];
  customDocs: CustomDocument[];
  paymentInstallments: PaymentInstallment[];
  alerts: AlertItem[];
  messages: MessageItem[];
  activity: ActivityEntry[];
  freightQuotes: FreightQuote[];
  supplierCredits: SupplierCreditRecord[];
  claimReplacements: ClaimReplacementRecord[];
  landedCostSheets: LandedCostSheet[];
  shipmentExpenses: ShipmentExpense[];
  skuLandedCostHistory: SkuLandedCostHistoryEntry[];
  priceHistory: PriceHistoryEntry[];
  catalogue: CatalogueProduct[];
  users: UserProfile[];
  suppliers: Supplier[];
  targetActiveProductLimit?: number;
}): WorkspaceCleanupAudit {
  const limit = params.targetActiveProductLimit ?? 10;
  const verifiedDemo: CleanupCandidate[] = [];
  const operational: CleanupCandidate[] = [];
  const demoRecordIds = new Set<string>(KNOWN_DEMO_IDS.records);

  const byModuleCounts: Record<string, { demo: number; operational: number }> = {};
  const addCandidate = (c: CleanupCandidate) => {
    if (!byModuleCounts[c.moduleLabel]) byModuleCounts[c.moduleLabel] = { demo: 0, operational: 0 };
    if (c.classification === 'verified_demo') {
      verifiedDemo.push(c);
      byModuleCounts[c.moduleLabel].demo += 1;
    } else {
      operational.push(c);
      byModuleCounts[c.moduleLabel].operational += 1;
    }
  };

  // 1. Core records (RFQs, POs, Shipments, Payments, Claims)
  for (const r of params.records) {
    const isSeedDemo =
      KNOWN_DEMO_IDS.records.has(r.id) ||
      Boolean(r.is_test_record) ||
      /110-Line Master Marine Bulk Order|Test|Demo|Sample/i.test(r.title || '') ||
      /DEMO|SAMPLE/i.test(r.reference || '');
    if (isSeedDemo) demoRecordIds.add(r.id);

    const moduleLabel =
      r.kind === 'RFQ'
        ? 'RFQs'
        : r.kind === 'PO'
        ? 'Purchase Orders'
        : r.kind === 'Shipment'
        ? 'Shipments & Containers'
        : r.kind === 'Payment'
        ? 'Payments'
        : r.kind === 'Claim'
        ? 'Claims'
        : 'Other Records';

    addCandidate({
      id: r.id,
      collection: 'records',
      moduleLabel,
      reference: r.reference,
      title: r.title,
      reason: KNOWN_DEMO_IDS.records.has(r.id)
        ? 'Verified seeded demonstration record'
        : r.is_test_record
        ? 'Tagged as test record'
        : isSeedDemo
        ? 'Matches demonstration/sample naming pattern'
        : 'Existing operational transaction (select only if resetting test transactions)',
      classification: isSeedDemo ? 'verified_demo' : 'operational_test',
      createdAt: r.created_at,
    });
  }

  // 2. Shipment allocations
  for (const a of params.allocations) {
    const isDemo =
      KNOWN_DEMO_IDS.allocations.has(a.id) ||
      demoRecordIds.has(a.shipment_id) ||
      demoRecordIds.has(a.po_id);
    addCandidate({
      id: a.id,
      collection: 'allocations',
      moduleLabel: 'Container Allocations',
      reference: a.shipment_id,
      title: `Allocation ${a.allocated_qty} units (PO ${a.po_id})`,
      reason: isDemo ? 'Linked to verified demonstration shipment/PO' : 'Operational container allocation',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: a.created_at,
    });
  }

  // 3. Customs & Shipping Documents
  for (const d of params.customDocs) {
    const isDemo = KNOWN_DEMO_IDS.custom_docs.has(d.id) || demoRecordIds.has(d.record_id);
    addCandidate({
      id: d.id,
      collection: 'custom_docs',
      moduleLabel: 'Customs & Documents',
      reference: d.doc_category,
      title: d.doc_title || d.filename,
      reason: isDemo ? 'Verified demonstration customs document' : 'Operational uploaded document',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: d.uploaded_at,
    });
  }

  // 4. Payment Installments
  for (const p of params.paymentInstallments) {
    const isDemo =
      KNOWN_DEMO_IDS.payment_installments.has(p.id) ||
      demoRecordIds.has(p.payment_record_id) ||
      (p.po_id ? demoRecordIds.has(p.po_id) : false);
    addCandidate({
      id: p.id,
      collection: 'payment_installments',
      moduleLabel: 'Payments',
      reference: p.payment_ref,
      title: `${p.currency} ${p.amount} (${p.method})`,
      reason: isDemo ? 'Verified demonstration payment installment' : 'Operational payment installment',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: p.recorded_at,
    });
  }

  // 5. Supplier Credits
  for (const c of params.supplierCredits) {
    const isDemo = demoRecordIds.has(c.claim_id) || (c.po_id ? demoRecordIds.has(c.po_id) : false);
    addCandidate({
      id: c.id,
      collection: 'supplier_credits',
      moduleLabel: 'Supplier Credits',
      reference: c.credit_ref || c.claim_ref,
      title: `${c.currency} ${c.amount} (${c.status})`,
      reason: isDemo ? 'Linked to demonstration claim' : 'Operational supplier credit',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: c.submitted_at,
    });
  }

  // 6. Claim Replacements
  for (const rep of params.claimReplacements) {
    const isDemo = demoRecordIds.has(rep.claim_id);
    addCandidate({
      id: rep.id,
      collection: 'claim_replacements',
      moduleLabel: 'Claims',
      reference: rep.claim_ref,
      title: `Replacement ${rep.quantity} × ${rep.internal_sku} (${rep.status})`,
      reason: isDemo ? 'Linked to demonstration claim' : 'Operational claim replacement',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: rep.submitted_at,
    });
  }

  // 7. Freight Quotes
  for (const fq of params.freightQuotes) {
    const isDemo = Boolean(fq.linked_po_id && demoRecordIds.has(fq.linked_po_id));
    addCandidate({
      id: fq.id,
      collection: 'freight_quotes',
      moduleLabel: 'Shipments & Containers',
      reference: fq.quote_ref,
      title: `${fq.carrier_name} (${fq.currency} ${fq.quoted_price})`,
      reason: isDemo ? 'Linked to demonstration PO' : 'Operational freight quote',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: fq.quoted_at,
    });
  }

  // 8. Landed Cost Sheets, Shipment Expenses, SKU Landed Cost History
  for (const lc of params.landedCostSheets) {
    const isDemo = demoRecordIds.has(lc.shipment_id);
    addCandidate({
      id: lc.id,
      collection: 'landed_cost_sheets',
      moduleLabel: 'Landed Cost',
      reference: lc.shipment_ref,
      title: `Landed Cost Sheet (${lc.status})`,
      reason: isDemo ? 'Linked to demonstration shipment' : 'Operational landed cost sheet',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: lc.updated_at,
    });
  }
  for (const exp of params.shipmentExpenses) {
    const isDemo = demoRecordIds.has(exp.shipment_id);
    addCandidate({
      id: exp.id,
      collection: 'shipment_expenses',
      moduleLabel: 'Landed Cost',
      reference: exp.invoice_ref || exp.category,
      title: `${exp.category} — NZD ${exp.nzd_amount}`,
      reason: isDemo ? 'Linked to demonstration shipment' : 'Operational shipment expense',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: exp.created_at,
    });
  }
  for (const hist of params.skuLandedCostHistory) {
    const isDemo = demoRecordIds.has(hist.shipment_id);
    addCandidate({
      id: hist.id,
      collection: 'sku_landed_cost_history',
      moduleLabel: 'Landed Cost',
      reference: `${hist.internal_sku} · ${hist.shipment_ref}`,
      title: `Final NZD ${hist.final_landed_unit_cost_nzd}/unit`,
      reason: isDemo ? 'Linked to demonstration shipment' : 'Operational SKU landed cost history',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: hist.recorded_at,
    });
  }

  // 9. Alerts & Messages
  for (const al of params.alerts) {
    const isDemo = KNOWN_DEMO_IDS.alerts.has(al.id) || (al.record_id ? demoRecordIds.has(al.record_id) : false);
    addCandidate({
      id: al.id,
      collection: 'alerts',
      moduleLabel: 'Messages & Alerts',
      reference: al.record_id || 'Alert',
      title: (al.body || 'Notification').slice(0, 80),
      reason: isDemo ? 'Verified demonstration alert' : 'Operational alert notification',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: al.created_at,
    });
  }
  for (const msg of params.messages) {
    const isDemo = KNOWN_DEMO_IDS.messages.has(msg.id) || demoRecordIds.has(msg.record_id);
    addCandidate({
      id: msg.id,
      collection: 'messages',
      moduleLabel: 'Messages & Alerts',
      reference: msg.record_id,
      title: `${msg.author_name}: ${(msg.body || '').slice(0, 60)}`,
      reason: isDemo ? 'Verified demonstration message' : 'Operational message',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: msg.created_at,
    });
  }

  // 10. Demonstration Activity Logs (NEVER include Team/Settings/Security audit entries)
  let preservedSecurityAuditCount = 0;
  for (const act of params.activity) {
    if (isProtectedSecurityAuditEntry(act)) {
      preservedSecurityAuditCount += 1;
      continue;
    }
    const isDemo = KNOWN_DEMO_IDS.activity.has(act.id) || demoRecordIds.has(act.entity_id);
    addCandidate({
      id: act.id,
      collection: 'activity',
      moduleLabel: 'Demonstration Activity Logs',
      reference: act.entity_ref,
      title: `${act.action}: ${act.summary.slice(0, 65)}`,
      reason: isDemo ? 'Verified demonstration activity log' : 'Operational transaction log',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: act.happened_at,
    });
  }

  // 11. Demo Price History (only demo seeded entries or entries tied to demo POs/RFQs)
  for (const ph of params.priceHistory) {
    const isDemo =
      KNOWN_DEMO_IDS.price_history.has(ph.id) ||
      Boolean(ph.po_id && demoRecordIds.has(ph.po_id));
    if (!isDemo && ph.source_type === 'Catalogue') continue; // keep manual catalogue history unless demo
    addCandidate({
      id: ph.id,
      collection: 'price_history',
      moduleLabel: 'Price History (Transactions)',
      reference: `${ph.internal_sku} · ${ph.source_ref}`,
      title: `${ph.currency} ${ph.unit_price} (${ph.source_type})`,
      reason: isDemo ? 'Verified demonstration price history' : 'Transaction price history entry',
      classification: isDemo ? 'verified_demo' : 'operational_test',
      createdAt: ph.recorded_at,
    });
  }

  // 12. Product Catalogue 10-Product Retention Plan (Archive excess, never delete)
  const activeProducts = params.catalogue.filter((p) => p.status === 'Active');
  const archivedProducts = params.catalogue.filter((p) => p.status !== 'Active');

  // Prefer genuine non-demo products first, then most recently updated
  const rankedActive = [...activeProducts].sort((a, b) => {
    const aDemo = KNOWN_DEMO_IDS.products.has(a.id) ? 1 : 0;
    const bDemo = KNOWN_DEMO_IDS.products.has(b.id) ? 1 : 0;
    if (aDemo !== bDemo) return aDemo - bDemo;
    return new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime();
  });

  const recommendedRetainIds = rankedActive.slice(0, limit).map((p) => p.id);
  const recommendedArchiveIds = rankedActive.slice(limit).map((p) => p.id);

  return {
    verifiedDemoCandidates: verifiedDemo,
    operationalRecordCandidates: operational,
    preservedSecurityAuditCount,
    preservedUsersCount: params.users.length,
    preservedSuppliersCount: params.suppliers.length,
    activeProducts,
    archivedProducts,
    excessProductsCount: Math.max(0, activeProducts.length - limit),
    recommendedRetainIds,
    recommendedArchiveIds,
    byModuleCounts,
  };
}

export function buildWorkspaceBackupPayload(params: {
  exportedBy: string;
  records: SFRecord[];
  allocations: ShipmentAllocation[];
  customDocs: CustomDocument[];
  paymentInstallments: PaymentInstallment[];
  alerts: AlertItem[];
  messages: MessageItem[];
  activity: ActivityEntry[];
  freightQuotes: FreightQuote[];
  supplierCredits: SupplierCreditRecord[];
  claimReplacements: ClaimReplacementRecord[];
  landedCostSheets: LandedCostSheet[];
  shipmentExpenses: ShipmentExpense[];
  skuLandedCostHistory: SkuLandedCostHistoryEntry[];
  priceHistory: PriceHistoryEntry[];
  catalogue: CatalogueProduct[];
  suppliers: Supplier[];
}): string {
  return JSON.stringify(
    {
      schema_version: 'SupplyFlow-Global-Waves-Backup',
      exported_at: new Date().toISOString(),
      exported_by: params.exportedBy,
      note: 'Full operational & catalogue backup exported prior to test data cleanup. User accounts and credentials are preserved separately in Firebase Auth / profiles.',
      counts: {
        records: params.records.length,
        allocations: params.allocations.length,
        custom_docs: params.customDocs.length,
        payment_installments: params.paymentInstallments.length,
        alerts: params.alerts.length,
        messages: params.messages.length,
        activity: params.activity.length,
        freight_quotes: params.freightQuotes.length,
        supplier_credits: params.supplierCredits.length,
        claim_replacements: params.claimReplacements.length,
        landed_cost_sheets: params.landedCostSheets.length,
        shipment_expenses: params.shipmentExpenses.length,
        sku_landed_cost_history: params.skuLandedCostHistory.length,
        price_history: params.priceHistory.length,
        products: params.catalogue.length,
        suppliers: params.suppliers.length,
      },
      data: {
        records: params.records,
        allocations: params.allocations,
        custom_docs: params.customDocs,
        payment_installments: params.paymentInstallments,
        alerts: params.alerts,
        messages: params.messages,
        activity: params.activity,
        freight_quotes: params.freightQuotes,
        supplier_credits: params.supplierCredits,
        claim_replacements: params.claimReplacements,
        landed_cost_sheets: params.landedCostSheets,
        shipment_expenses: params.shipmentExpenses,
        sku_landed_cost_history: params.skuLandedCostHistory,
        price_history: params.priceHistory,
        products: params.catalogue,
        suppliers: params.suppliers,
      },
    },
    null,
    2,
  );
}
