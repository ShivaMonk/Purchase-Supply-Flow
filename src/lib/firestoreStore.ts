import {
  deleteDoc,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  confirmSupplierSkuMappingIdentity,
  isConfirmedPurchaseOrder,
  isNewSkuPlaceholder,
  isSameCatalogueProductForPoLine,
  normalizeSku,
  skuIndexDocId,
  upsertSupplierSkuMapping,
  type CleanupCandidate,
} from './catalogueEngine';
import {
  computeShipmentReceivingUpdates,
  derivePOHeaderStatus,
  derivePOLineStatus,
  getPOLineQuantityBreakdown,
  isShipmentEligibleForAllocation,
  parseNonNegativeQty,
  parsePositiveQty,
  type ReceivingLineInput,
} from './procurementWorkflow';
import {
  buildIdempotencyDedupKey,
  buildInvoiceDedupKey,
  buildPaymentTxDedupKey,
  computeRecordStatusFromAllocMap,
  formatCentsPlain,
  getEffectiveInstallmentAllocations,
  parseAmountCents,
  validatePaymentAllocationPlan,
} from './paymentEngine';
import type {
  AccessRequest,
  ActivityEntry,
  AlertItem,
  BaseRole,
  CatalogueProduct,
  ClaimReplacementRecord,
  CurrencyCode,
  CustomDocument,
  FreightQuote,
  LandedCostSheet,
  MediaAttachment,
  MessageItem,
  PaymentAllocationItem,
  PaymentInstallment,
  PaymentOverpaymentResolution,
  PaymentSubmission,
  PermissionKey,
  PriceHistoryEntry,
  SFRecord,
  ShipmentAllocation,
  ShipmentExpense,
  SkuLandedCostHistoryEntry,
  Supplier,
  SupplierCreditRecord,
  SupplierProductRecord,
  TeamRole,
  UserProfile,
} from './types';

// Deeply strip undefined properties because Firestore rejects undefined values
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      // Preserve FieldValue (serverTimestamp), Date, Timestamp, etc.
      return value;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

const MAX_INLINE_DATA_URL_CHARS = 450_000;
const MAX_UPLOAD_SIZE_BYTES = 524_288_000; // 500 MB

export function sanitizeAttachmentForFirestore(att: MediaAttachment): MediaAttachment {
  const safeUrl =
    typeof att.url === 'string' && att.url.length <= MAX_INLINE_DATA_URL_CHARS
      ? att.url
      : '';
  return stripUndefined({
    id: att.id,
    name: String(att.name || 'attachment').slice(0, 180),
    mime_type: String(att.mime_type || 'application/octet-stream').slice(0, 100),
    kind: att.kind,
    size_bytes: Math.max(0, Math.min(MAX_UPLOAD_SIZE_BYTES, Number(att.size_bytes || 0))),
    url: safeUrl,
  });
}

export function sanitizeRecordForFirestore(rec: SFRecord): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {
    id: rec.id,
    kind: rec.kind,
    reference: rec.reference.slice(0, 120),
    title: rec.title.slice(0, 240),
    supplier_id: rec.supplier_id,
    status: rec.status.slice(0, 64),
    currency: rec.currency,
    progress: Math.max(0, Math.min(100, Number(rec.progress || 0))),
    amount: String(rec.amount || '0.00').slice(0, 32),
    created_at: rec.created_at,
    updated_at: rec.updated_at,
  };
  if (rec.due !== undefined) cleaned.due = rec.due ? String(rec.due).slice(0, 40) : rec.due;
  if (rec.eta !== undefined) cleaned.eta = rec.eta ? String(rec.eta).slice(0, 40) : rec.eta;
  if (rec.details !== undefined) cleaned.details = rec.details.slice(0, 4000);
  if (rec.sf21_source !== undefined) cleaned.sf21_source = rec.sf21_source ? String(rec.sf21_source).slice(0, 80) : rec.sf21_source;
  if (rec.sf21_purchase_order !== undefined) cleaned.sf21_purchase_order = rec.sf21_purchase_order ? String(rec.sf21_purchase_order).slice(0, 128) : rec.sf21_purchase_order;
  if (rec.catalogue_synced_at !== undefined) cleaned.catalogue_synced_at = String(rec.catalogue_synced_at || '').slice(0, 64);
  if (rec.is_test_record !== undefined) cleaned.is_test_record = Boolean(rec.is_test_record);
  if (rec.freight_mode !== undefined) cleaned.freight_mode = rec.freight_mode;
  if (rec.container_type !== undefined) cleaned.container_type = rec.container_type;
  if (rec.shipping_method !== undefined) cleaned.shipping_method = String(rec.shipping_method || '').slice(0, 64);
  if (rec.freight_forwarder !== undefined) cleaned.freight_forwarder = String(rec.freight_forwarder || '').slice(0, 140);
  if (rec.shipping_line !== undefined) cleaned.shipping_line = String(rec.shipping_line || '').slice(0, 140);
  if (rec.booking_ref !== undefined) cleaned.booking_ref = String(rec.booking_ref || '').slice(0, 120);
  if (rec.bill_of_lading !== undefined) cleaned.bill_of_lading = String(rec.bill_of_lading || '').slice(0, 120);
  if (rec.seal_no !== undefined) cleaned.seal_no = String(rec.seal_no || '').slice(0, 80);
  if (rec.tracking_link !== undefined) cleaned.tracking_link = String(rec.tracking_link || '').slice(0, 500);
  if (rec.final_destination !== undefined) cleaned.final_destination = String(rec.final_destination || '').slice(0, 160);
  if (rec.etd !== undefined) cleaned.etd = rec.etd ? String(rec.etd).slice(0, 40) : rec.etd;
  if (rec.atd !== undefined) cleaned.atd = rec.atd ? String(rec.atd).slice(0, 40) : rec.atd;
  if (rec.freight_quote_ref !== undefined) cleaned.freight_quote_ref = String(rec.freight_quote_ref || '').slice(0, 120);
  if (rec.freight_cost !== undefined) cleaned.freight_cost = String(rec.freight_cost || '').slice(0, 32);
  if (rec.max_cbm !== undefined && Number.isFinite(Number(rec.max_cbm))) cleaned.max_cbm = Number(rec.max_cbm);
  if (rec.max_kg !== undefined && Number.isFinite(Number(rec.max_kg))) cleaned.max_kg = Number(rec.max_kg);
  if (rec.multi_supplier_ids !== undefined) {
    cleaned.multi_supplier_ids = rec.multi_supplier_ids.slice(0, 50).map((s) => String(s).slice(0, 80));
  }
  if (rec.packing_verified_by_supplier !== undefined) cleaned.packing_verified_by_supplier = Boolean(rec.packing_verified_by_supplier);
  if (rec.packing_verified_at !== undefined) cleaned.packing_verified_at = String(rec.packing_verified_at || '').slice(0, 64);
  if (rec.delivered_at !== undefined) cleaned.delivered_at = String(rec.delivered_at || '').slice(0, 64);
  if (rec.delivered_by !== undefined) cleaned.delivered_by = String(rec.delivered_by || '').slice(0, 120);
  if (rec.carrier_name !== undefined) cleaned.carrier_name = rec.carrier_name ? String(rec.carrier_name).slice(0, 120) : rec.carrier_name;
  if (rec.tracking_number !== undefined) cleaned.tracking_number = rec.tracking_number ? String(rec.tracking_number).slice(0, 120) : rec.tracking_number;
  if (rec.flight_number !== undefined) cleaned.flight_number = rec.flight_number ? String(rec.flight_number).slice(0, 64) : rec.flight_number;
  if (rec.incoterms !== undefined) cleaned.incoterms = rec.incoterms ? String(rec.incoterms).slice(0, 64) : rec.incoterms;
  if (rec.vessel !== undefined) cleaned.vessel = rec.vessel ? String(rec.vessel).slice(0, 120) : rec.vessel;
  if (rec.vessel_imo !== undefined) cleaned.vessel_imo = rec.vessel_imo ? String(rec.vessel_imo).slice(0, 32) : rec.vessel_imo;
  if (rec.vessel_mmsi !== undefined) cleaned.vessel_mmsi = rec.vessel_mmsi ? String(rec.vessel_mmsi).slice(0, 32) : rec.vessel_mmsi;
  if (rec.voyage !== undefined) cleaned.voyage = rec.voyage ? String(rec.voyage).slice(0, 64) : rec.voyage;
  if (rec.pol !== undefined) cleaned.pol = rec.pol ? String(rec.pol).slice(0, 120) : rec.pol;
  if (rec.pod !== undefined) cleaned.pod = rec.pod ? String(rec.pod).slice(0, 120) : rec.pod;
  if (rec.consignee !== undefined) cleaned.consignee = rec.consignee ? String(rec.consignee).slice(0, 160) : rec.consignee;
  if (rec.notify_party !== undefined) cleaned.notify_party = rec.notify_party ? String(rec.notify_party).slice(0, 200) : rec.notify_party;
  if (rec.importer_confirmed !== undefined) cleaned.importer_confirmed = rec.importer_confirmed;
  if (rec.importer_confirmed_by !== undefined) cleaned.importer_confirmed_by = rec.importer_confirmed_by ? String(rec.importer_confirmed_by).slice(0, 120) : rec.importer_confirmed_by;
  if (rec.importer_confirmed_at !== undefined) cleaned.importer_confirmed_at = rec.importer_confirmed_at ? String(rec.importer_confirmed_at).slice(0, 64) : rec.importer_confirmed_at;
  if (rec.supplier_confirmed !== undefined) cleaned.supplier_confirmed = rec.supplier_confirmed;
  if (rec.supplier_confirmed_by !== undefined) cleaned.supplier_confirmed_by = rec.supplier_confirmed_by ? String(rec.supplier_confirmed_by).slice(0, 120) : rec.supplier_confirmed_by;
  if (rec.supplier_confirmed_at !== undefined) cleaned.supplier_confirmed_at = rec.supplier_confirmed_at ? String(rec.supplier_confirmed_at).slice(0, 64) : rec.supplier_confirmed_at;
  if (rec.draft_bl_number !== undefined) cleaned.draft_bl_number = rec.draft_bl_number ? String(rec.draft_bl_number).slice(0, 120) : rec.draft_bl_number;
  if (rec.draft_bl_generated_at !== undefined) cleaned.draft_bl_generated_at = rec.draft_bl_generated_at ? String(rec.draft_bl_generated_at).slice(0, 64) : rec.draft_bl_generated_at;
  if (rec.claim_category !== undefined) cleaned.claim_category = String(rec.claim_category || '').slice(0, 80);
  if (rec.priority !== undefined) cleaned.priority = rec.priority;
  if (rec.claim_sku !== undefined) cleaned.claim_sku = String(rec.claim_sku || '').slice(0, 80);
  if (rec.claim_product_name !== undefined) cleaned.claim_product_name = String(rec.claim_product_name || '').slice(0, 200);
  if (rec.claim_attachments !== undefined) {
    cleaned.claim_attachments = rec.claim_attachments.slice(0, 20).map(sanitizeAttachmentForFirestore);
  }
  if (rec.claim_outcome !== undefined) cleaned.claim_outcome = rec.claim_outcome;
  if (rec.claim_outcome_amount !== undefined) cleaned.claim_outcome_amount = String(rec.claim_outcome_amount).slice(0, 32);
  if (rec.claim_outcome_currency !== undefined) cleaned.claim_outcome_currency = rec.claim_outcome_currency;
  if (rec.claim_outcome_ref !== undefined) cleaned.claim_outcome_ref = rec.claim_outcome_ref.slice(0, 120);
  if (rec.claim_outcome_notes !== undefined) cleaned.claim_outcome_notes = rec.claim_outcome_notes.slice(0, 2000);
  if (rec.claim_outcome_by !== undefined) cleaned.claim_outcome_by = rec.claim_outcome_by.slice(0, 120);
  if (rec.claim_outcome_by_id !== undefined) cleaned.claim_outcome_by_id = rec.claim_outcome_by_id.slice(0, 128);
  if (rec.claim_outcome_at !== undefined) cleaned.claim_outcome_at = rec.claim_outcome_at.slice(0, 64);
  if (rec.claim_replacement_po_id !== undefined) {
    cleaned.claim_replacement_po_id = rec.claim_replacement_po_id ? String(rec.claim_replacement_po_id).slice(0, 128) : null;
  }
  if (rec.claim_replacement_shipment_id !== undefined) {
    cleaned.claim_replacement_shipment_id = rec.claim_replacement_shipment_id
      ? String(rec.claim_replacement_shipment_id).slice(0, 128)
      : null;
  }
  if (rec.claim_replacement_status !== undefined) cleaned.claim_replacement_status = rec.claim_replacement_status;
  if (rec.claim_dispute_note !== undefined) cleaned.claim_dispute_note = String(rec.claim_dispute_note || '').slice(0, 2000);
  if (rec.claim_importer_confirmed_by !== undefined) {
    cleaned.claim_importer_confirmed_by = String(rec.claim_importer_confirmed_by || '').slice(0, 120);
  }
  if (rec.claim_importer_confirmed_at !== undefined) {
    cleaned.claim_importer_confirmed_at = String(rec.claim_importer_confirmed_at || '').slice(0, 64);
  }
  if (rec.invoice_date !== undefined) {
    cleaned.invoice_date = rec.invoice_date ? String(rec.invoice_date).slice(0, 40) : rec.invoice_date;
  }
  if (rec.invoice_documents !== undefined) {
    cleaned.invoice_documents = rec.invoice_documents.slice(0, 15).map(sanitizeAttachmentForFirestore);
  }
  if (rec.approved_by !== undefined) cleaned.approved_by = String(rec.approved_by || '').slice(0, 120);
  if (rec.approved_at !== undefined) cleaned.approved_at = String(rec.approved_at || '').slice(0, 64);
  if (rec.source_submission_id !== undefined) {
    cleaned.source_submission_id = String(rec.source_submission_id || '').slice(0, 128);
  }
  if (rec.verified_allocations_by_tx !== undefined) {
    const cleanAllocMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(rec.verified_allocations_by_tx).slice(0, 100)) {
      if (k && parseAmountCents(v) > 0n) {
        cleanAllocMap[String(k).slice(0, 128)] = formatCentsPlain(parseAmountCents(v));
      }
    }
    cleaned.verified_allocations_by_tx = cleanAllocMap;
  }
  if (rec.overpayment_reconciled !== undefined) {
    cleaned.overpayment_reconciled = Boolean(rec.overpayment_reconciled);
  }
  if (rec.overpayment_reconciled_by !== undefined) {
    cleaned.overpayment_reconciled_by = String(rec.overpayment_reconciled_by || '').slice(0, 120);
  }
  if (rec.overpayment_reconciled_at !== undefined) {
    cleaned.overpayment_reconciled_at = String(rec.overpayment_reconciled_at || '').slice(0, 64);
  }
  if (rec.overpayment_reconciliation_note !== undefined) {
    cleaned.overpayment_reconciliation_note = String(rec.overpayment_reconciliation_note || '').slice(0, 1000);
  }
  if (rec.overpayment_credit_id !== undefined) {
    cleaned.overpayment_credit_id = String(rec.overpayment_credit_id || '').slice(0, 128);
  }
  if (rec.rfq_lines !== undefined) {
    cleaned.rfq_lines = rec.rfq_lines.slice(0, 250).map((line) => {
      // Strip importer-confidential target price before writing to supplier-readable /records.
      // Private target prices are persisted exclusively in Importer-only /rfq_private_targets/{rfqId}.
      const { target: _privateTarget, ...supplierSafeLine } = line;
      return stripUndefined({
        ...supplierSafeLine,
        product_image: line.product_image ? sanitizeAttachmentForFirestore(line.product_image) : null,
        supporting_docs: Array.isArray(line.supporting_docs)
          ? line.supporting_docs.slice(0, 5).map(sanitizeAttachmentForFirestore)
          : undefined,
      });
    });
  }
  if (rec.po_lines !== undefined) {
    cleaned.po_lines = rec.po_lines.slice(0, 500).map((l) =>
      stripUndefined({
        ...l,
        product_image: l.product_image ? sanitizeAttachmentForFirestore(l.product_image) : null,
      }),
    );
  }
  if (rec.containers !== undefined) {
    cleaned.containers = rec.containers.slice(0, 50).map((c) => stripUndefined(c));
  }
  return stripUndefined(cleaned);
}

// =============================================================================
// PROFILES & ACCESS REQUESTS (ADMIN-APPROVED GATE)
// =============================================================================

export async function bootstrapAdminProfile(uid: string, email: string, displayName: string): Promise<void> {
  const path = `profiles/${uid}`;
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'profiles', uid), {
      id: uid,
      role: 'importer',
      name: (displayName || email.split('@')[0] || 'Importer Administrator').slice(0, 120),
      email,
      supplier_id: null,
      team_role: 'admin',
      permissions: {},
      approval_status: 'approved',
      country: 'New Zealand',
      timezone: 'Pacific/Auckland',
      updated_at: now,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function submitAccessRequest(
  uid: string,
  email: string,
  payload: {
    name: string;
    requested_side: 'importer' | 'supplier';
    company_note: string;
    country: string;
    timezone: string;
  },
  isUpdate: boolean,
): Promise<void> {
  const path = `access_requests/${uid}`;
  try {
    if (isUpdate) {
      await updateDoc(doc(db, 'access_requests', uid), {
        name: payload.name.trim().slice(0, 120),
        requested_side: payload.requested_side,
        company_note: payload.company_note.trim().slice(0, 200),
        country: payload.country.slice(0, 80),
        timezone: payload.timezone.slice(0, 80),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'access_requests', uid), {
        uid,
        email,
        name: payload.name.trim().slice(0, 120),
        requested_side: payload.requested_side,
        company_note: payload.company_note.trim().slice(0, 200),
        country: payload.country.slice(0, 80),
        timezone: payload.timezone.slice(0, 80),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function approveAccessRequestInFirestore(
  adminName: string,
  request: AccessRequest,
  assignment: {
    role: BaseRole;
    team_role: TeamRole;
    supplier_id: string | null;
    country: string;
    timezone: string;
    permissions?: Partial<Record<PermissionKey, boolean>>;
  },
  hasExistingProfile: boolean,
): Promise<void> {
  const now = new Date().toISOString();
  const batch = writeBatch(db);
  const profileRef = doc(db, 'profiles', request.uid);
  const requestRef = doc(db, 'access_requests', request.uid);

  const profileData = {
    id: request.uid,
    role: assignment.role,
    name: request.name.slice(0, 120),
    email: request.email.toLowerCase(),
    supplier_id: assignment.role === 'supplier' ? assignment.supplier_id : null,
    team_role: assignment.team_role,
    permissions: assignment.permissions || {},
    approval_status: 'approved' as const,
    country: assignment.country.slice(0, 80),
    timezone: assignment.timezone.slice(0, 80),
    updated_at: now,
    updatedAt: serverTimestamp(),
  };

  if (hasExistingProfile) {
    batch.update(profileRef, profileData);
  } else {
    batch.set(profileRef, {
      ...profileData,
      createdAt: serverTimestamp(),
    });
  }

  batch.update(requestRef, {
    status: 'approved',
    review_note: `Approved as ${assignment.role} (${assignment.team_role})`,
    reviewed_by: adminName.slice(0, 120),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `profiles/${request.uid}`);
  }
}

export async function declineAccessRequestInFirestore(
  adminName: string,
  uid: string,
  reviewNote: string,
): Promise<void> {
  const path = `access_requests/${uid}`;
  try {
    await updateDoc(doc(db, 'access_requests', uid), {
      status: 'rejected',
      review_note: (reviewNote || 'Declined by Importer Administration').slice(0, 300),
      reviewed_by: adminName.slice(0, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateProfileInFirestore(
  uid: string,
  patch: {
    role?: BaseRole;
    team_role?: TeamRole;
    supplier_id?: string | null;
    permissions?: Partial<Record<PermissionKey, boolean>>;
    approval_status?: 'approved' | 'rejected';
    country?: string;
    timezone?: string;
  },
): Promise<void> {
  const path = `profiles/${uid}`;
  try {
    await updateDoc(
      doc(db, 'profiles', uid),
      stripUndefined({
        ...patch,
        updated_at: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProfileInFirestore(uid: string): Promise<void> {
  const path = `profiles/${uid}`;
  try {
    await deleteDoc(doc(db, 'profiles', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =============================================================================
// BUSINESS COLLECTIONS CRUD
// =============================================================================

export async function createSupplierInFirestore(supplier: Supplier): Promise<void> {
  const path = `suppliers/${supplier.id}`;
  try {
    await setDoc(doc(db, 'suppliers', supplier.id), {
      id: supplier.id,
      name: supplier.name.slice(0, 160),
      country: (supplier.country || '').slice(0, 80),
      email: (supplier.email || '').slice(0, 200),
      updated_at: supplier.updated_at || new Date().toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function supplierProductDocId(supplierId: string, productId: string): string {
  const safeSup = String(supplierId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48);
  const safeProd = String(productId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 68);
  if (!safeSup || !safeProd) return '';
  return `sp_${safeSup}__${safeProd}`.slice(0, 128);
}

/**
 * Builds a strictly tenant-isolated product projection for `/supplier_products/{mappingId}`.
 * Contains ONLY this supplier's SKU, own unit price, and shared product/packaging specifications.
 * Never includes other suppliers' mappings, `supplier_ids`, cross-supplier `purchase_summary`,
 * importer target prices, landed costs, selling prices, or profit margins.
 */
export function buildSupplierProductProjection(
  product: CatalogueProduct,
  supplierId: string,
): SupplierProductRecord {
  const mapping = (product.supplier_sku_mappings || []).find((m) => m.supplier_id === supplierId);
  const isPrimarySupplier = product.supplier_id === supplierId;
  const normSku = normalizeSku(product.normalized_sku || product.internal_sku);
  const ownSupplierSku =
    mapping?.supplier_sku?.trim() || (isPrimarySupplier ? (product.supplier_sku || '').trim() : '');
  const ownUnitPrice =
    mapping?.last_unit_price && String(mapping.last_unit_price).trim()
      ? String(mapping.last_unit_price).trim()
      : isPrimarySupplier
      ? String(product.last_unit_price || '0')
      : '0';
  const rawCurrency = mapping?.currency || product.default_currency || 'USD';
  const ownCurrency: CurrencyCode = rawCurrency === 'NZD' || rawCurrency === 'CNY' ? rawCurrency : 'USD';
  const ownPriceSource = mapping?.source_ref || (isPrimarySupplier ? product.last_price_source : undefined);
  const fallbackNow = new Date().toISOString();
  const safeName = String(product.name || normSku || 'Product').trim().slice(0, 200) || normSku || 'Product';
  const safeCreatedAt = String(product.created_at || fallbackNow).trim().slice(0, 64) || fallbackNow;
  const safeUpdatedAt = String(product.updated_at || fallbackNow).trim().slice(0, 64) || fallbackNow;

  return stripUndefined({
    id: supplierProductDocId(supplierId, product.id),
    product_id: product.id,
    supplier_id: supplierId,
    internal_sku: product.internal_sku.trim().slice(0, 80),
    normalized_sku: normSku.slice(0, 80),
    supplier_sku: ownSupplierSku.slice(0, 80),
    name: safeName,
    category: product.category ? String(product.category).trim().slice(0, 80) : undefined,
    description: product.description ? String(product.description).slice(0, 1000) : undefined,
    specifications: product.specifications ? String(product.specifications).slice(0, 2000) : undefined,
    photo: product.photo ? sanitizeAttachmentForFirestore(product.photo) : product.photo === null ? null : undefined,
    unit: String(product.unit || 'pcs').trim().slice(0, 32) || 'pcs',
    default_currency: ownCurrency,
    last_unit_price: (ownUnitPrice.trim().slice(0, 32) || '0'),
    last_price_source: ownPriceSource != null ? String(ownPriceSource).slice(0, 80) : undefined,
    last_price_date: product.last_price_date != null ? String(product.last_price_date).slice(0, 40) : undefined,
    last_lead_time: product.last_lead_time != null ? String(product.last_lead_time).slice(0, 64) : undefined,
    moq: product.moq != null ? String(product.moq).slice(0, 64) : undefined,
    units_per_carton: Math.min(1000000, Math.max(1, Number(product.units_per_carton) || 1)),
    carton_dimensions: product.carton_dimensions != null ? String(product.carton_dimensions).slice(0, 120) : undefined,
    carton_cbm: String(product.carton_cbm || '0.0000').trim().slice(0, 32) || '0.0000',
    carton_gross_kg: String(product.carton_gross_kg || '0.00').trim().slice(0, 32) || '0.00',
    carton_net_kg: String(product.carton_net_kg || '0.00').trim().slice(0, 32) || '0.00',
    hs_code: product.hs_code != null ? String(product.hs_code).slice(0, 40) : undefined,
    country_of_origin: product.country_of_origin != null ? String(product.country_of_origin).slice(0, 80) : undefined,
    creation_source:
      product.creation_source === 'Manual' ||
      product.creation_source === 'CSV Import' ||
      product.creation_source === 'Confirmed PO'
        ? product.creation_source
        : 'Manual',
    status:
      product.status === 'Active' || product.status === 'Archived' || product.status === 'Inactive'
        ? product.status
        : 'Active',
    archived_at: product.archived_at ? String(product.archived_at).slice(0, 64) : undefined,
    archived_by: product.archived_by ? String(product.archived_by).slice(0, 120) : undefined,
    created_at: safeCreatedAt,
    updated_at: safeUpdatedAt,
  });
}

/**
 * Converts a tenant-isolated `/supplier_products` document into a CatalogueProduct view model
 * keyed by master `product_id` for Supplier Portal UI rendering.
 */
export function supplierProductToCatalogueView(sp: SupplierProductRecord): CatalogueProduct {
  return {
    id: sp.product_id,
    internal_sku: sp.internal_sku,
    normalized_sku: sp.normalized_sku,
    supplier_sku: sp.supplier_sku,
    name: sp.name,
    category: sp.category,
    description: sp.description,
    specifications: sp.specifications,
    photo: sp.photo ?? null,
    supplier_id: sp.supplier_id,
    supplier_ids: [sp.supplier_id],
    unit: sp.unit,
    default_currency: sp.default_currency,
    last_unit_price: sp.last_unit_price,
    last_price_source: sp.last_price_source,
    last_price_date: sp.last_price_date,
    last_lead_time: sp.last_lead_time,
    moq: sp.moq,
    units_per_carton: sp.units_per_carton,
    carton_dimensions: sp.carton_dimensions,
    carton_cbm: sp.carton_cbm,
    carton_gross_kg: sp.carton_gross_kg,
    carton_net_kg: sp.carton_net_kg,
    hs_code: sp.hs_code,
    country_of_origin: sp.country_of_origin,
    creation_source: sp.creation_source,
    status: sp.status,
    archived_at: sp.archived_at,
    archived_by: sp.archived_by,
    created_at: sp.created_at,
    updated_at: sp.updated_at,
  };
}

function collectDistinctProductSupplierIds(product: CatalogueProduct): string[] {
  const supplierIdsSet = new Set<string>();
  if (product.supplier_id) supplierIdsSet.add(product.supplier_id);
  for (const sid of product.supplier_ids || []) {
    if (sid) supplierIdsSet.add(sid);
  }
  for (const m of product.supplier_sku_mappings || []) {
    if (m.supplier_id) supplierIdsSet.add(m.supplier_id);
  }
  return [...supplierIdsSet].slice(0, 50);
}

export async function syncSupplierProductsForMasterProduct(product: CatalogueProduct): Promise<void> {
  const supplierIds = collectDistinctProductSupplierIds(product);
  if (supplierIds.length === 0) return;

  for (const sid of supplierIds) {
    const projection = buildSupplierProductProjection(product, sid);
    if (!projection.id) continue;
    const spRef = doc(db, 'supplier_products', projection.id);
    const path = `supplier_products/${projection.id}`;
    try {
      const existingSnap = await getDoc(spRef);
      if (existingSnap.exists()) {
        const existingSp = existingSnap.data() as Record<string, unknown>;
        await setDoc(spRef, {
          ...projection,
          created_at:
            typeof existingSp.created_at === 'string' && existingSp.created_at.trim()
              ? existingSp.created_at
              : projection.created_at,
          createdAt: existingSp.createdAt || serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(spRef, {
          ...projection,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }
}

export function sanitizeSupplierSkuMappingsForFirestore(
  mappings: CatalogueProduct['supplier_sku_mappings'],
  fallbackNow: string = new Date().toISOString(),
): Record<string, unknown>[] {
  if (!Array.isArray(mappings)) return [];
  return mappings.slice(0, 60).map((m) =>
    stripUndefined({
      supplier_id: String(m.supplier_id || '').slice(0, 128),
      supplier_name: String(m.supplier_name || '').slice(0, 160),
      supplier_sku: String(m.supplier_sku || '').trim().slice(0, 80),
      introduced_at: String(m.introduced_at || fallbackNow).slice(0, 64),
      active: Boolean(m.active),
      last_unit_price: m.last_unit_price ? String(m.last_unit_price).slice(0, 32) : undefined,
      currency: m.currency,
      source_ref: m.source_ref ? String(m.source_ref).slice(0, 120) : undefined,
      confirmed_by: m.confirmed_by ? String(m.confirmed_by).slice(0, 120) : undefined,
      specs_note: m.specs_note ? String(m.specs_note).slice(0, 500) : undefined,
      specs_mismatch_pending: Boolean(m.specs_mismatch_pending),
      identity_confirmed: m.identity_confirmed ? true : undefined,
      identity_confirmed_by: m.identity_confirmed_by
        ? String(m.identity_confirmed_by).trim().slice(0, 120)
        : undefined,
      identity_confirmed_at: m.identity_confirmed_at
        ? String(m.identity_confirmed_at).trim().slice(0, 64)
        : undefined,
    }),
  );
}

export function sanitizeProductForFirestore(product: CatalogueProduct): Record<string, unknown> {
  const normSku = normalizeSku(product.normalized_sku || product.internal_sku);
  const supplierIds = collectDistinctProductSupplierIds(product);
  // Confidentiality guarantee: when a master product has 2+ suppliers, set supplier_id to null
  // on /products/{productId} so NO supplier can read cross-supplier mappings or pricing.
  // Each supplier reads only their isolated projection in /supplier_products/{supplierId}__{productId}.
  const scopedMasterSupplierId = supplierIds.length === 1 ? supplierIds[0] : null;

  const fallbackNow = new Date().toISOString();
  const safeName = String(product.name || normSku || 'Product').trim().slice(0, 200) || normSku || 'Product';
  const safeCreatedAt = String(product.created_at || fallbackNow).trim().slice(0, 64) || fallbackNow;
  const safeUpdatedAt = String(product.updated_at || fallbackNow).trim().slice(0, 64) || fallbackNow;

  return stripUndefined({
    id: product.id,
    internal_sku: product.internal_sku.trim().slice(0, 80),
    normalized_sku: normSku.slice(0, 80),
    supplier_sku: (product.supplier_sku || '').trim().slice(0, 80),
    name: safeName,
    category: product.category ? product.category.trim().slice(0, 80) : undefined,
    description: product.description ? product.description.slice(0, 1000) : undefined,
    specifications: product.specifications ? product.specifications.slice(0, 2000) : undefined,
    photo: product.photo ? sanitizeAttachmentForFirestore(product.photo) : product.photo === null ? null : undefined,
    supplier_id: scopedMasterSupplierId,
    supplier_ids: supplierIds,
    supplier_sku_mappings: Array.isArray(product.supplier_sku_mappings)
      ? sanitizeSupplierSkuMappingsForFirestore(product.supplier_sku_mappings, fallbackNow)
      : undefined,
    unit: String(product.unit || 'pcs').trim().slice(0, 32) || 'pcs',
    default_currency: product.default_currency === 'NZD' || product.default_currency === 'CNY' ? product.default_currency : 'USD',
    last_unit_price: String(product.last_unit_price || '0').trim().slice(0, 32) || '0',
    last_price_source: product.last_price_source != null ? String(product.last_price_source).slice(0, 80) : undefined,
    last_price_date: product.last_price_date != null ? String(product.last_price_date).slice(0, 40) : undefined,
    last_lead_time: product.last_lead_time != null ? String(product.last_lead_time).slice(0, 64) : undefined,
    moq: product.moq != null ? String(product.moq).slice(0, 64) : undefined,
    units_per_carton: Math.min(1000000, Math.max(1, Number(product.units_per_carton) || 1)),
    carton_dimensions: product.carton_dimensions != null ? String(product.carton_dimensions).slice(0, 120) : undefined,
    carton_cbm: String(product.carton_cbm || '0.0000').trim().slice(0, 32) || '0.0000',
    carton_gross_kg: String(product.carton_gross_kg || '0.00').trim().slice(0, 32) || '0.00',
    carton_net_kg: String(product.carton_net_kg || '0.00').trim().slice(0, 32) || '0.00',
    hs_code: product.hs_code != null ? String(product.hs_code).slice(0, 40) : undefined,
    country_of_origin: product.country_of_origin != null ? String(product.country_of_origin).slice(0, 80) : undefined,
    creation_source:
      product.creation_source === 'Manual' ||
      product.creation_source === 'CSV Import' ||
      product.creation_source === 'Confirmed PO'
        ? product.creation_source
        : 'Manual',
    purchase_summary: product.purchase_summary ? stripUndefined(product.purchase_summary) : undefined,
    status:
      product.status === 'Active' || product.status === 'Archived' || product.status === 'Inactive'
        ? product.status
        : 'Active',
    archived_at: product.archived_at ? String(product.archived_at).slice(0, 64) : undefined,
    archived_by: product.archived_by ? String(product.archived_by).slice(0, 120) : undefined,
    created_at: safeCreatedAt,
    updated_at: safeUpdatedAt,
  });
}

export async function saveProductInFirestore(product: CatalogueProduct, isUpdate: boolean): Promise<void> {
  if (isNewSkuPlaceholder(product.internal_sku)) {
    throw new Error('INVALID_SKU: Internal SKU cannot be a placeholder ("new" / "New SKU"). Please enter a unique SKU.');
  }
  const path = `products/${product.id}`;
  const base = sanitizeProductForFirestore(product);
  const skuKey = skuIndexDocId(product.internal_sku);

  try {
    if (isUpdate) {
      const { id: _id, created_at: _c, ...updateFields } = base;
      await updateDoc(doc(db, 'products', product.id), {
        ...updateFields,
        updatedAt: serverTimestamp(),
      });
      if (skuKey) {
        const idxRef = doc(db, 'sku_index', skuKey);
        const idxSnap = await getDoc(idxRef);
        if (!idxSnap.exists()) {
          await setDoc(idxRef, {
            id: skuKey,
            normalized_sku: normalizeSku(product.internal_sku),
            internal_sku: product.internal_sku.trim().slice(0, 80),
            product_id: product.id,
            created_at: product.created_at,
            updated_at: product.updated_at,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
    } else {
      // Atomic uniqueness check via sku_index so duplicate normalized SKUs cannot be created
      await runTransaction(db, async (tx) => {
        if (skuKey) {
          const idxRef = doc(db, 'sku_index', skuKey);
          const idxSnap = await tx.get(idxRef);
          if (idxSnap.exists() && idxSnap.data()?.product_id !== product.id) {
            throw new Error(
              `DUPLICATE_SKU: Internal SKU "${normalizeSku(product.internal_sku)}" already exists in the Product Catalogue.`,
            );
          }
          const existingIdx = idxSnap.exists() ? (idxSnap.data() as Record<string, unknown>) : null;
          tx.set(idxRef, {
            id: skuKey,
            normalized_sku: normalizeSku(product.internal_sku),
            internal_sku: product.internal_sku.trim().slice(0, 80),
            product_id: product.id,
            created_at:
              existingIdx && typeof existingIdx.created_at === 'string' && existingIdx.created_at.trim()
                ? existingIdx.created_at
                : product.created_at,
            updated_at: product.updated_at,
            createdAt: existingIdx?.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        tx.set(doc(db, 'products', product.id), {
          ...base,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    }
    await syncSupplierProductsForMasterProduct(product);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('DUPLICATE_SKU:')) {
      throw error;
    }
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function confirmSupplierSkuIdentityInFirestore(params: {
  productId: string;
  supplierId: string;
  supplierSku: string;
  sourceRef?: string | null;
  introducedAt?: string | null;
  actorName: string;
  fallbackMappings?: CatalogueProduct['supplier_sku_mappings'];
}): Promise<{
  updatedMappings: NonNullable<CatalogueProduct['supplier_sku_mappings']>;
  confirmedMapping: NonNullable<CatalogueProduct['supplier_sku_mappings']>[number];
  updatedAt: string;
}> {
  const {
    productId,
    supplierId,
    supplierSku,
    sourceRef = null,
    introducedAt = null,
    actorName,
    fallbackMappings = [],
  } = params;

  const cleanProductId = String(productId || '').trim();
  if (!cleanProductId) {
    throw new Error('Cannot confirm identity: missing product record ID.');
  }

  const now = new Date().toISOString();
  const prodRef = doc(db, 'products', cleanProductId);
  const path = `products/${cleanProductId}`;

  try {
    return await runTransaction(db, async (tx) => {
      const prodSnap = await tx.get(prodRef);
      if (!prodSnap.exists()) {
        throw new Error(`Product record ${cleanProductId} was not found in Firestore.`);
      }
      const liveProd = prodSnap.data() as CatalogueProduct;
      const baseMappings =
        Array.isArray(liveProd.supplier_sku_mappings) && liveProd.supplier_sku_mappings.length > 0
          ? liveProd.supplier_sku_mappings
          : Array.isArray(fallbackMappings)
          ? fallbackMappings
          : [];

      const { mappings: updatedMappings, confirmedMapping } = confirmSupplierSkuMappingIdentity({
        existingMappings: baseMappings,
        supplierId,
        supplierSku,
        sourceRef,
        introducedAt,
        actorName,
        confirmedAtIso: now,
      });

      const sanitizedMappings = sanitizeSupplierSkuMappingsForFirestore(updatedMappings, now);
      tx.update(prodRef, {
        supplier_sku_mappings: sanitizedMappings,
        updated_at: now,
        updatedAt: serverTimestamp(),
      });

      return {
        updatedMappings,
        confirmedMapping,
        updatedAt: now,
      };
    });
  } catch (error) {
    if (error instanceof Error && /was not found/i.test(error.message)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function archiveOrRestoreProductInFirestore(
  productId: string,
  nextStatus: 'Active' | 'Archived',
  actorName: string,
  supplierIds: string[] = [],
): Promise<void> {
  const path = `products/${productId}`;
  const now = new Date().toISOString();
  const statusPatch = {
    status: nextStatus,
    archived_at: nextStatus === 'Archived' ? now : '',
    archived_by: nextStatus === 'Archived' ? actorName.slice(0, 120) : '',
    updated_at: now,
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(db, 'products', productId), statusPatch);
    for (const sid of Array.from(new Set(supplierIds.filter(Boolean)))) {
      const spId = supplierProductDocId(sid, productId);
      if (!spId) continue;
      const spRef = doc(db, 'supplier_products', spId);
      const spSnap = await getDoc(spRef);
      if (spSnap.exists()) {
        await updateDoc(spRef, statusPatch);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function archiveProductsBatchInFirestore(
  productIds: string[],
  nextStatus: 'Active' | 'Archived',
  actorName: string,
  supplierIdsByProductId?: Record<string, string[]>,
): Promise<number> {
  let updated = 0;
  const CONCURRENCY = 5;
  for (let i = 0; i < productIds.length; i += CONCURRENCY) {
    await Promise.all(
      productIds.slice(i, i + CONCURRENCY).map(async (pid) => {
        await archiveOrRestoreProductInFirestore(
          pid,
          nextStatus,
          actorName,
          supplierIdsByProductId?.[pid] || [],
        );
        updated += 1;
      }),
    );
  }
  return updated;
}

export async function createPriceHistoryBatch(entries: PriceHistoryEntry[]): Promise<void> {
  if (!entries.length) return;
  const CONCURRENCY = 5;
  for (let i = 0; i < entries.length; i += CONCURRENCY) {
    await Promise.all(
      entries.slice(i, i + CONCURRENCY).map(async (e) => {
        const path = `price_history/${e.id}`;
        try {
          await setDoc(
            doc(db, 'price_history', e.id),
            stripUndefined({
              id: e.id,
              product_id: e.product_id || undefined,
              internal_sku: e.internal_sku.slice(0, 80),
              supplier_sku: e.supplier_sku?.slice(0, 80),
              supplier_id: e.supplier_id || null,
              supplier_name: e.supplier_name?.slice(0, 160),
              currency: e.currency,
              unit_price: String(e.unit_price).slice(0, 32),
              quantity: e.quantity ? String(e.quantity).slice(0, 32) : undefined,
              po_id: e.po_id || undefined,
              rfq_ref: e.rfq_ref?.slice(0, 120),
              container_ref: e.container_ref?.slice(0, 120),
              confirmed_po: e.confirmed_po,
              source_type: e.source_type,
              source_ref: e.source_ref.slice(0, 120),
              recorded_at: e.recorded_at,
              createdAt: serverTimestamp(),
            }),
          );
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      }),
    );
  }
}

export async function createRecordInFirestore(record: SFRecord): Promise<void> {
  const path = `records/${record.id}`;
  try {
    await setDoc(doc(db, 'records', record.id), {
      ...sanitizeRecordForFirestore(record),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function extractRfqTargetsByLineId(
  lines: Array<{ id: string; target?: string }> | undefined,
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of lines || []) {
    const val = String(line.target || '').trim();
    if (line.id && val) {
      map[line.id] = val.slice(0, 32);
    }
  }
  return map;
}

/**
 * Persists Importer-confidential RFQ target prices in the strictly Importer-only
 * `/rfq_private_targets/{rfqId}` collection (zero supplier read access in Firestore rules).
 */
export async function saveRfqPrivateTargetsInFirestore(
  rfqId: string,
  targetsByLineId: Record<string, string>,
  actorName: string,
): Promise<void> {
  const path = `rfq_private_targets/${rfqId}`;
  const now = new Date().toISOString();
  const cleanMap: Record<string, string> = {};
  for (const [lineId, val] of Object.entries(targetsByLineId).slice(0, 250)) {
    const trimmed = String(val || '').trim();
    if (lineId && trimmed) {
      cleanMap[lineId.slice(0, 128)] = trimmed.slice(0, 32);
    }
  }
  const ref = doc(db, 'rfq_private_targets', rfqId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        targets_by_line_id: cleanMap,
        updated_by: (actorName || 'Importer Staff').slice(0, 120),
        updated_at: now,
        updatedAt: serverTimestamp(),
      });
    } else if (Object.keys(cleanMap).length > 0) {
      await setDoc(ref, {
        id: rfqId,
        rfq_id: rfqId,
        targets_by_line_id: cleanMap,
        updated_by: (actorName || 'Importer Staff').slice(0, 120),
        updated_at: now,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateRecordInFirestore(
  recordId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const path = `records/${recordId}`;
  const cleanedPatch: Record<string, unknown> = stripUndefined({ ...patch });
  if (Array.isArray(cleanedPatch.rfq_lines)) {
    cleanedPatch.rfq_lines = (cleanedPatch.rfq_lines as Array<Record<string, unknown>>)
      .slice(0, 250)
      .map((line) => {
        // Strip importer-confidential target price before persisting to supplier-readable /records
        const { target: _privateTarget, ...supplierSafeLine } = line;
        return stripUndefined({
          ...supplierSafeLine,
          product_image: line.product_image
            ? sanitizeAttachmentForFirestore(line.product_image as MediaAttachment)
            : null,
          supporting_docs: Array.isArray(line.supporting_docs)
            ? (line.supporting_docs as MediaAttachment[]).slice(0, 5).map(sanitizeAttachmentForFirestore)
            : undefined,
        });
      });
  }
  if (Array.isArray(cleanedPatch.po_lines)) {
    cleanedPatch.po_lines = (cleanedPatch.po_lines as Array<Record<string, unknown>>)
      .slice(0, 500)
      .map((line) =>
        stripUndefined({
          ...line,
          product_image: line.product_image
            ? sanitizeAttachmentForFirestore(line.product_image as MediaAttachment)
            : null,
        }),
      );
  }
  if (Array.isArray(cleanedPatch.claim_attachments)) {
    cleanedPatch.claim_attachments = (cleanedPatch.claim_attachments as MediaAttachment[])
      .slice(0, 20)
      .map(sanitizeAttachmentForFirestore);
  }
  try {
    await updateDoc(doc(db, 'records', recordId), {
      ...cleanedPatch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createAllocationInFirestore(alloc: ShipmentAllocation & { supplier_id: string }): Promise<void> {
  const path = `allocations/${alloc.id}`;
  try {
    await setDoc(
      doc(db, 'allocations', alloc.id),
      stripUndefined({
        id: alloc.id,
        shipment_id: alloc.shipment_id,
        supplier_id: alloc.supplier_id,
        freight_mode: alloc.freight_mode || 'Container',
        container_id: alloc.container_id || null,
        po_id: alloc.po_id,
        po_line_id: alloc.po_line_id,
        allocated_qty: String(alloc.allocated_qty),
        cartons: Number(alloc.cartons || 0),
        cbm: String(alloc.cbm),
        gross_kg: String(alloc.gross_kg),
        net_kg: String(alloc.net_kg),
        created_by: alloc.created_by.slice(0, 120),
        created_at: alloc.created_at,
        createdAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteAllocationInFirestore(
  allocationId: string,
  poId?: string | null,
  poLineId?: string | null,
): Promise<void> {
  const path = `allocations/${allocationId}`;
  try {
    if (poId && poLineId) {
      await runTransaction(db, async (tx) => {
        const poRef = doc(db, 'records', poId);
        const poSnap = await tx.get(poRef);
        tx.delete(doc(db, 'allocations', allocationId));
        if (poSnap.exists()) {
          const livePo = poSnap.data() as SFRecord;
          const nextLines = (livePo.po_lines || []).map((line) => {
            if (line.id !== poLineId) return line;
            const nextMap: Record<string, number> = { ...(line.allocated_by_id || {}) };
            delete nextMap[allocationId];
            return stripUndefined({
              ...line,
              allocated_by_id: nextMap,
              product_image: line.product_image ? sanitizeAttachmentForFirestore(line.product_image) : null,
            });
          });
          tx.update(poRef, {
            po_lines: nextLines,
            updated_at: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          });
        }
      });
    } else {
      await deleteDoc(doc(db, 'allocations', allocationId));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function consolidateFreightBatchInFirestore(
  newShipment: SFRecord | null,
  allocations: Array<ShipmentAllocation & { supplier_id: string }>,
): Promise<void> {
  if (newShipment) {
    try {
      await setDoc(doc(db, 'records', newShipment.id), {
        ...sanitizeRecordForFirestore(newShipment),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `records/${newShipment.id}`);
    }
  }
  // Write each allocation as its own setDoc so every document gets a dedicated
  // 1,000-expression and 10-lookup Firestore security-rule budget.
  const CONCURRENCY = 5;
  for (let i = 0; i < allocations.length; i += CONCURRENCY) {
    await Promise.all(
      allocations.slice(i, i + CONCURRENCY).map(async (alloc) => {
        const path = `allocations/${alloc.id}`;
        try {
          await setDoc(
            doc(db, 'allocations', alloc.id),
            stripUndefined({
              id: alloc.id,
              shipment_id: alloc.shipment_id,
              supplier_id: alloc.supplier_id,
              freight_mode: alloc.freight_mode || 'Container',
              container_id: alloc.container_id || null,
              po_id: alloc.po_id,
              po_line_id: alloc.po_line_id,
              allocated_qty: String(alloc.allocated_qty),
              cartons: Number(alloc.cartons || 0),
              cbm: String(alloc.cbm),
              gross_kg: String(alloc.gross_kg),
              net_kg: String(alloc.net_kg),
              created_by: alloc.created_by.slice(0, 120),
              created_at: alloc.created_at,
              createdAt: serverTimestamp(),
            }),
          );
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      }),
    );
  }
}

function extractFirestoreErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
    return (error as { code: string }).code;
  }
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.toLowerCase().includes('permission')) return 'permission-denied';
  return 'unknown';
}

/**
 * Dedicated, retry-safe shipment booking creation.
 * Runs in its own single-document Firestore write (dedicated 1,000-expression / 10-lookup rule budget)
 * and checks for an existing document with the same deterministic ID before writing so retries never
 * create duplicate bookings or draft containers.
 */
export async function createShipmentBookingInFirestore(params: {
  shipment: SFRecord;
  actorSide: 'importer' | 'supplier';
  actorSupplierId?: string | null;
  existingRecordIds?: Set<string>;
  actorDiagnostics?: {
    role?: string;
    team_role?: string;
    approval_status?: string;
    shipping_perm?: boolean | undefined;
    email_verified?: boolean;
  };
}): Promise<{ shipmentId: string; alreadyExisted: boolean }> {
  const { shipment, actorSide, actorSupplierId, existingRecordIds, actorDiagnostics } = params;
  const path = `records/${shipment.id}`;

  if (actorSide === 'supplier') {
    if (!actorSupplierId) {
      throw new Error('Step failed (Create Booking): Your supplier profile is missing a linked supplier company ID.');
    }
    if (shipment.supplier_id !== actorSupplierId) {
      throw new Error('Step failed (Create Booking): Suppliers can only book shipments for their own company.');
    }
  }

  const cleanShipment: SFRecord =
    actorSide === 'supplier' && actorSupplierId
      ? {
          ...shipment,
          supplier_id: actorSupplierId,
          multi_supplier_ids: [actorSupplierId],
          status: shipment.status === 'Draft' ? 'Draft' : 'Booked',
        }
      : shipment;

  // Idempotent guard: if this deterministic booking ID is already in live state, skip re-creating it
  if (existingRecordIds?.has(cleanShipment.id)) {
    return { shipmentId: cleanShipment.id, alreadyExisted: true };
  }

  const ref = doc(db, 'records', cleanShipment.id);
  const sanitized = sanitizeRecordForFirestore(cleanShipment);
  try {
    await setDoc(ref, {
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { shipmentId: cleanShipment.id, alreadyExisted: false };
  } catch (error) {
    const code = extractFirestoreErrorCode(error);
    const rawMsg = error instanceof Error ? error.message : String(error);
    const diagSummary = actorDiagnostics
      ? ` [role=${actorDiagnostics.role || '?'}, team=${actorDiagnostics.team_role || '?'}, approved=${actorDiagnostics.approval_status || '?'}, shipPerm=${String(actorDiagnostics.shipping_perm)}, verified=${String(actorDiagnostics.email_verified)}, sup=${cleanShipment.supplier_id}, status=${cleanShipment.status}, keys=${Object.keys(sanitized).length}]`
      : '';
    console.error('[CreateBooking] Firestore write failed:', {
      path,
      code,
      actorSide,
      actorDiagnostics,
      supplierId: cleanShipment.supplier_id,
      status: cleanShipment.status,
      freightMode: cleanShipment.freight_mode,
      containerType: cleanShipment.container_type,
      payloadKeys: Object.keys(sanitized),
    });
    if (code === 'permission-denied' || rawMsg.toLowerCase().includes('permission')) {
      throw new Error(
        `Step failed (Create Booking on ${path}) [${code}]: ${rawMsg}.${diagSummary} Verify your account has shipping permission and the booking belongs to your company.`,
      );
    }
    throw new Error(`Step failed (Create Booking on ${path}) [${code}]: ${rawMsg}${diagSummary}`);
  }
}

export interface AtomicAllocateReadyItemsParams {
  newShipment: SFRecord | null;
  targetShipmentId: string;
  allocations: Array<ShipmentAllocation & { supplier_id: string }>;
  existingAllocations: ShipmentAllocation[];
  existingRecordIds?: Set<string>;
  actorSide: 'importer' | 'supplier';
  actorSupplierId?: string | null;
  resetTargetConfirmation?: boolean;
  mergedMultiSupplierIds?: string[];
  actorDiagnostics?: {
    role?: string;
    team_role?: string;
    approval_status?: string;
    shipping_perm?: boolean | undefined;
    email_verified?: boolean;
  };
}

/**
 * Conflict-safe, retry-safe atomic Firestore allocation transaction.
 *
 * Key guarantees:
 * 1. If a new shipment is also requested, creates it FIRST via createShipmentBookingInFirestore
 *    (dedicated 1,000-expression rule budget + deterministic ID so retries never duplicate bookings).
 * 2. Allocates in per-PO atomic chunks of up to 2 lines per runTransaction so every transaction
 *    stays far below Firestore's 1,000-expression and 20-lookup rule evaluation limits.
 * 3. Reads & updates the authoritative `allocated_by_id` ledger directly on `records/{poId}` inside
 *    runTransaction so simultaneous Importer + Supplier saves serialize via Firestore OCC and can
 *    NEVER over-allocate beyond ready quantity.
 * 4. Checks `line.allocated_by_id[alloc.id]` (written atomically in the same transaction) so retrying
 *    a failed submission never allocates a line twice and never calls `tx.get` on a non-existent doc.
 * 5. Keeps a Booked shipment's status as "Booked" until the freight actually departs.
 */
export async function allocateReadyItemsTransactionInFirestore(
  params: AtomicAllocateReadyItemsParams,
): Promise<{ updatedPoIds: string[]; confirmationReset: boolean; createdCount: number; skippedDuplicateCount: number }> {
  const {
    newShipment,
    targetShipmentId,
    allocations,
    existingAllocations,
    existingRecordIds,
    actorSide,
    actorSupplierId,
    resetTargetConfirmation,
    mergedMultiSupplierIds,
    actorDiagnostics,
  } = params;

  if (actorSide === 'supplier') {
    if (!actorSupplierId) {
      throw new Error('Step failed (Permission Check): Your supplier profile is missing a linked supplier company ID.');
    }
    if (newShipment && newShipment.supplier_id !== actorSupplierId) {
      throw new Error('Step failed (Permission Check): Suppliers can only create bookings for their own company.');
    }
    for (const a of allocations) {
      if (a.supplier_id !== actorSupplierId) {
        throw new Error('Step failed (Ownership Check): Suppliers cannot allocate Purchase Order lines belonging to another company.');
      }
    }
  }

  for (const a of allocations) {
    if (parsePositiveQty(a.allocated_qty) <= 0) {
      throw new Error('Step failed (Quantity Validation): Allocation quantity must be greater than zero.');
    }
  }

  // Step 1: If creating a new shipment alongside allocations, write it first with its own rule budget
  // and deterministic ID so retries reuse it without creating duplicates.
  if (newShipment) {
    await createShipmentBookingInFirestore({
      shipment: newShipment,
      actorSide,
      actorSupplierId,
      existingRecordIds,
      actorDiagnostics,
    });
  }

  if (allocations.length === 0) {
    return { updatedPoIds: [], confirmationReset: false, createdCount: 0, skippedDuplicateCount: 0 };
  }

  // Group allocations by PO and split into small atomic chunks (max 2 allocations per transaction)
  // so every Firestore transaction stays well below the 1,000-expression and 20-lookup rule ceilings.
  const byPo = new Map<string, Array<ShipmentAllocation & { supplier_id: string }>>();
  for (const alloc of allocations) {
    const list = byPo.get(alloc.po_id) || [];
    list.push(alloc);
    byPo.set(alloc.po_id, list);
  }

  const MAX_ALLOCS_PER_TX = 2;
  const now = new Date().toISOString();
  const updatedPoIds = new Set<string>();
  let confirmationReset = false;
  let createdCount = 0;
  let skippedDuplicateCount = 0;
  const targetShipmentRef = doc(db, 'records', targetShipmentId);

  // Track already-applied allocations across chunks within this single call so multi-chunk POs see them
  const sessionAddedAllocs: ShipmentAllocation[] = [];

  for (const [poId, poAllocs] of byPo.entries()) {
    const poRef = doc(db, 'records', poId);

    for (let offset = 0; offset < poAllocs.length; offset += MAX_ALLOCS_PER_TX) {
      const chunk = poAllocs.slice(offset, offset + MAX_ALLOCS_PER_TX);
      const chunkAllocPaths = chunk.map((a) => `allocations/${a.id}`).join(', ');

      try {
        const chunkResult = await runTransaction(db, async (tx) => {
          // 1. Read live target Shipment and live PO (both already exist and satisfy supplier-scoped get rules)
          const [shipmentSnap, poSnap] = await Promise.all([
            tx.get(targetShipmentRef),
            tx.get(poRef),
          ]);

          if (!shipmentSnap.exists()) {
            throw new Error(
              `Step failed (Verify Booking): Selected shipment (records/${targetShipmentId}) was not found. Refresh and choose an active booked shipment.`,
            );
          }
          const liveShipment = shipmentSnap.data() as SFRecord;
          if (liveShipment.kind !== 'Shipment') {
            throw new Error(`Step failed (Verify Booking): Target record (records/${targetShipmentId}) is not a valid shipment.`);
          }
          if (!isShipmentEligibleForAllocation(liveShipment)) {
            throw new Error(
              `Step failed (Verify Booking): Shipment ${liveShipment.reference} (${liveShipment.status}) can no longer accept new allocations.`,
            );
          }
          if (actorSide === 'supplier' && actorSupplierId && liveShipment.supplier_id !== actorSupplierId) {
            throw new Error(
              `Step failed (Ownership Check): Shipment ${liveShipment.reference} belongs to another supplier company.`,
            );
          }

          if (!poSnap.exists()) {
            throw new Error(`Step failed (Verify Purchase Order): Purchase Order (records/${poId}) was not found.`);
          }
          const livePo = poSnap.data() as SFRecord;
          if (actorSide === 'supplier' && actorSupplierId && livePo.supplier_id !== actorSupplierId) {
            throw new Error(
              `Step failed (Ownership Check): Purchase Order ${livePo.reference} belongs to another supplier company.`,
            );
          }

          // Filter out any allocation IDs already persisted atomically on the PO line ledger (safe idempotent retry!)
          const pendingChunk: Array<ShipmentAllocation & { supplier_id: string }> = [];
          let localSkipped = 0;
          for (const candidate of chunk) {
            const matchingLine = (livePo.po_lines || []).find((l) => l.id === candidate.po_line_id);
            const alreadyRecordedOnLine = Boolean(
              matchingLine?.allocated_by_id && candidate.id in matchingLine.allocated_by_id,
            );
            const alreadyInKnown = existingAllocations.some((ex) => ex.id === candidate.id);
            if (alreadyRecordedOnLine || alreadyInKnown) {
              localSkipped += 1;
              continue;
            }
            pendingChunk.push(candidate);
          }

          if (pendingChunk.length === 0) {
            return { created: 0, skipped: localSkipped, didResetConfirm: false };
          }

          // 2. Validate ready quantities strictly against the authoritative live PO + allocations
          const shipmentMap = new Map<string, SFRecord>([[targetShipmentId, liveShipment]]);
          const knownAllocations: ShipmentAllocation[] = [...existingAllocations, ...sessionAddedAllocs];
          const requestedByLine = new Map<string, number>();
          for (const a of pendingChunk) {
            requestedByLine.set(
              a.po_line_id,
              (requestedByLine.get(a.po_line_id) || 0) + parsePositiveQty(a.allocated_qty),
            );
          }

          for (const line of livePo.po_lines || []) {
            const reqQty = requestedByLine.get(line.id) || 0;
            if (reqQty <= 0) continue;
            // getPOLineQuantityBreakdown merges `knownAllocations` + live `line.allocated_by_id`
            // (so concurrent writes committed by the other party on `records/{poId}` are ALWAYS seen!)
            const breakdown = getPOLineQuantityBreakdown(line, knownAllocations, shipmentMap);
            if (breakdown.availableToConsolidate <= 0) {
              throw new Error(
                `Item ${line.internal_sku} (${line.name}) has 0 ready-to-ship units remaining on ${livePo.reference}. Another user may have already allocated them.`,
              );
            }
            if (reqQty > breakdown.availableToConsolidate + 1e-6) {
              throw new Error(
                `Cannot allocate ${reqQty} units of ${line.internal_sku} (${livePo.reference}): only ${breakdown.availableToConsolidate} ready units remain available.`,
              );
            }
          }

          // 3. Write each new allocation document
          for (const alloc of pendingChunk) {
            const safeFreightMode =
              (alloc.freight_mode || liveShipment.freight_mode) === 'Air Freight' ? 'Air Freight' : 'Container';
            const safeCreatedBy = (alloc.created_by || 'User').trim().slice(0, 120) || 'User';
            const safeCbm = String(alloc.cbm ?? '0').trim().slice(0, 32) || '0';
            const safeGrossKg = String(alloc.gross_kg ?? '0').trim().slice(0, 32) || '0';
            const safeNetKg = String(alloc.net_kg ?? '0').trim().slice(0, 32) || '0';
            tx.set(
              doc(db, 'allocations', alloc.id),
              stripUndefined({
                id: alloc.id,
                shipment_id: alloc.shipment_id,
                supplier_id: alloc.supplier_id,
                freight_mode: safeFreightMode,
                container_id:
                  safeFreightMode === 'Air Freight'
                    ? null
                    : alloc.container_id || liveShipment.containers?.[0]?.id || null,
                po_id: alloc.po_id,
                po_line_id: alloc.po_line_id,
                allocated_qty: String(alloc.allocated_qty).slice(0, 32),
                cartons: Math.max(0, Math.min(1000000, Number(alloc.cartons || 0))),
                cbm: safeCbm,
                gross_kg: safeGrossKg,
                net_kg: safeNetKg,
                created_by: safeCreatedBy,
                created_at: (alloc.created_at || now).slice(0, 64),
                createdAt: serverTimestamp(),
              }),
            );
          }

          // 4. Atomically update PO lines (including `allocated_by_id` ledger) & PO header status
          const combinedAllocations = [...knownAllocations, ...pendingChunk];
          const nextLines = (livePo.po_lines || []).map((line) => {
            const addedForLine = pendingChunk.filter((a) => a.po_line_id === line.id);
            if (addedForLine.length === 0) return line;
            const nextAllocLedger: Record<string, number> = { ...(line.allocated_by_id || {}) };
            // Backfill any pre-existing allocations for this line so the ledger stays complete
            for (const ex of knownAllocations) {
              if (ex.po_line_id === line.id && !(ex.id in nextAllocLedger)) {
                const exQty = parsePositiveQty(ex.allocated_qty);
                if (exQty > 0) nextAllocLedger[ex.id] = exQty;
              }
            }
            for (const added of addedForLine) {
              nextAllocLedger[added.id] = parsePositiveQty(added.allocated_qty);
            }
            const lineWithLedger = {
              ...line,
              moved_to_shipments: true,
              allocated_by_id: nextAllocLedger,
            };
            const nextBreakdown = getPOLineQuantityBreakdown(lineWithLedger, combinedAllocations, shipmentMap);
            return stripUndefined({
              ...lineWithLedger,
              production_status: nextBreakdown.effectiveStatus,
              product_image: line.product_image ? sanitizeAttachmentForFirestore(line.product_image) : null,
            });
          }) as SFRecord['po_lines'];

          const derived = derivePOHeaderStatus(
            { ...livePo, po_lines: nextLines },
            combinedAllocations,
            shipmentMap,
          );
          tx.update(
            poRef,
            stripUndefined({
              po_lines: nextLines,
              status: derived.status,
              progress: derived.progress,
              updated_at: now,
              updatedAt: serverTimestamp(),
            }),
          );

          // 5. Preserve target Shipment status as Booked (only update Shipment if confirmations
          //    actually need reset or importer is adding a new supplier to multi_supplier_ids)
          const wasConfirmed = Boolean(liveShipment.importer_confirmed || liveShipment.supplier_confirmed);
          const existingMulti = Array.isArray(liveShipment.multi_supplier_ids) ? liveShipment.multi_supplier_ids : [];
          const nextMulti =
            actorSide === 'importer' && mergedMultiSupplierIds && mergedMultiSupplierIds.length > 0
              ? Array.from(new Set([...existingMulti, ...mergedMultiSupplierIds])).slice(0, 50)
              : null;
          const multiChanged = Boolean(nextMulti && nextMulti.length !== existingMulti.length);

          if (wasConfirmed || resetTargetConfirmation || multiChanged) {
            const shipPatch: Record<string, unknown> = {
              updated_at: now,
              updatedAt: serverTimestamp(),
            };
            if (multiChanged && nextMulti) {
              shipPatch.multi_supplier_ids = nextMulti;
            }
            if (wasConfirmed || resetTargetConfirmation) {
              // Preserve Booked status when adding items to a Booked shipment
              shipPatch.status =
                (liveShipment.status || '').trim().toLowerCase() === 'booked' ? 'Booked' : liveShipment.status || 'Booked';
              shipPatch.importer_confirmed = false;
              shipPatch.importer_confirmed_by = '';
              shipPatch.importer_confirmed_at = '';
              shipPatch.supplier_confirmed = false;
              shipPatch.supplier_confirmed_by = '';
              shipPatch.supplier_confirmed_at = '';
            }
            tx.update(targetShipmentRef, stripUndefined(shipPatch));
          }

          return { created: pendingChunk.length, skipped: localSkipped, didResetConfirm: wasConfirmed };
        });

        createdCount += chunkResult.created;
        skippedDuplicateCount += chunkResult.skipped;
        if (chunkResult.didResetConfirm) confirmationReset = true;
        updatedPoIds.add(poId);
        sessionAddedAllocs.push(...chunk);
      } catch (error) {
        const code = extractFirestoreErrorCode(error);
        const rawMsg = error instanceof Error ? error.message : String(error);
        if (rawMsg.startsWith('Step failed (')) {
          throw error instanceof Error ? error : new Error(rawMsg);
        }
        const diagSummary = actorDiagnostics
          ? ` [role=${actorDiagnostics.role || '?'}, team=${actorDiagnostics.team_role || '?'}, approved=${actorDiagnostics.approval_status || '?'}, shipPerm=${String(actorDiagnostics.shipping_perm)}, verified=${String(actorDiagnostics.email_verified)}, sup=${actorSupplierId || chunk[0]?.supplier_id || '?'}]`
          : '';
        console.error('[AllocateReadyItems] Transaction failed:', {
          chunkAllocPaths,
          poId,
          targetShipmentId,
          code,
          actorSide,
          actorSupplierId,
          actorDiagnostics,
        });
        if (code === 'permission-denied' || rawMsg.toLowerCase().includes('permission')) {
          throw new Error(
            `Step failed (Save Allocations ${chunkAllocPaths} & Update PO records/${poId} -> Booking records/${targetShipmentId}) [${code}]: ${rawMsg}.${diagSummary} Verify your account has shipping permission and all selected PO lines and bookings belong to your company.`,
          );
        }
        throw new Error(`Step failed (Save Allocations ${chunkAllocPaths} / records/${poId}) [${code}]: ${rawMsg}${diagSummary}`);
      }
    }
  }

  return {
    updatedPoIds: Array.from(updatedPoIds),
    confirmationReset,
    createdCount,
    skippedDuplicateCount,
  };
}

export async function transferAllocationInFirestore(params: {
  allocationId: string;
  targetShipmentId: string;
  targetContainerId: string | null;
  targetFreightMode: ShipmentAllocation['freight_mode'];
  resetSourceShipmentId?: string | null;
  resetTargetShipmentId?: string | null;
  targetMultiSupplierIds?: string[];
}): Promise<void> {
  const {
    allocationId,
    targetShipmentId,
    targetContainerId,
    targetFreightMode,
    resetSourceShipmentId,
    resetTargetShipmentId,
    targetMultiSupplierIds,
  } = params;
  const now = new Date().toISOString();
  const batch = writeBatch(db);

  batch.update(
    doc(db, 'allocations', allocationId),
    stripUndefined({
      shipment_id: targetShipmentId,
      container_id: targetContainerId,
      freight_mode: targetFreightMode || 'Container',
      updatedAt: serverTimestamp(),
    }),
  );

  if (resetSourceShipmentId) {
    batch.update(doc(db, 'records', resetSourceShipmentId), {
      status: 'Draft',
      progress: 20,
      importer_confirmed: false,
      importer_confirmed_by: '',
      importer_confirmed_at: '',
      supplier_confirmed: false,
      supplier_confirmed_by: '',
      supplier_confirmed_at: '',
      updated_at: now,
      updatedAt: serverTimestamp(),
    });
  }

  if (resetTargetShipmentId || (targetMultiSupplierIds && targetMultiSupplierIds.length > 0)) {
    const targetPatch: Record<string, unknown> = {
      updated_at: now,
      updatedAt: serverTimestamp(),
    };
    if (targetMultiSupplierIds && targetMultiSupplierIds.length > 0) {
      targetPatch.multi_supplier_ids = targetMultiSupplierIds.slice(0, 50);
    }
    if (resetTargetShipmentId) {
      targetPatch.status = 'Draft';
      targetPatch.progress = 20;
      targetPatch.importer_confirmed = false;
      targetPatch.importer_confirmed_by = '';
      targetPatch.importer_confirmed_at = '';
      targetPatch.supplier_confirmed = false;
      targetPatch.supplier_confirmed_by = '';
      targetPatch.supplier_confirmed_at = '';
    }
    batch.update(doc(db, 'records', targetShipmentId), stripUndefined(targetPatch));
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `allocations/${allocationId}`);
  }
}

export type { ReceivingLineInput };

export async function recordShipmentReceivingBatchInFirestore(params: {
  shipmentId: string;
  receiverName: string;
  receivingLines: ReceivingLineInput[];
  affectedPOs: SFRecord[];
  allAllocations: ShipmentAllocation[];
  allShipments?: SFRecord[];
  alert: AlertItem & { supplier_id: string };
  activity: ActivityEntry & { supplier_id: string };
}): Promise<{ completedPoRefs: string[]; updatedPoRefs: string[] }> {
  const { shipmentId, receiverName, receivingLines, affectedPOs, allAllocations, allShipments, alert, activity } = params;
  const now = new Date().toISOString();
  const safeReceiver = (receiverName || 'Importer').trim().slice(0, 120) || 'Importer';
  const batch = writeBatch(db);

  const computed = computeShipmentReceivingUpdates({
    shipmentId,
    supplierId: alert.supplier_id,
    receiverName: safeReceiver,
    receivingLines,
    affectedPOs,
    allAllocations,
    allShipments,
    now,
    sanitizeImage: sanitizeAttachmentForFirestore,
  });

  // 1. Update each allocation with receiving details + required updatedAt serverTimestamp
  for (const r of computed.dedupedReceivingLines) {
    batch.update(
      doc(db, 'allocations', r.allocationId),
      stripUndefined({
        received_qty: String(parseNonNegativeQty(r.receivedQty)),
        damaged_qty: String(parseNonNegativeQty(r.damagedQty)),
        missing_qty: String(parseNonNegativeQty(r.missingQty)),
        wrong_item_qty: String(parseNonNegativeQty(r.wrongItemQty)),
        receiving_notes: (r.notes || '').slice(0, 600),
        received_by: safeReceiver,
        received_at: now,
        updatedAt: serverTimestamp(),
      }),
    );
  }

  // 2. Update Shipment to Delivered (Importer-only)
  batch.update(doc(db, 'records', shipmentId), {
    status: 'Delivered',
    progress: 100,
    delivered_at: now,
    delivered_by: safeReceiver,
    updated_at: now,
    updatedAt: serverTimestamp(),
  });

  // 3. Recompute each affected PO's cumulative received/discrepancy quantities and status
  for (const poUpdate of computed.poUpdates) {
    batch.update(
      doc(db, 'records', poUpdate.poId),
      stripUndefined({
        po_lines: poUpdate.nextLines.map((l) => stripUndefined(l)),
        status: poUpdate.status,
        progress: poUpdate.progress,
        updated_at: now,
        updatedAt: serverTimestamp(),
      }),
    );
  }

  // 4. Alert + Activity
  batch.set(doc(db, 'alerts', alert.id), {
    id: alert.id,
    record_id: alert.record_id,
    supplier_id: alert.supplier_id || '',
    user_id: alert.user_id,
    body: alert.body.slice(0, 500),
    seen: Boolean(alert.seen),
    created_at: alert.created_at,
    createdAt: serverTimestamp(),
  });

  batch.set(
    doc(db, 'activity', activity.id),
    stripUndefined({
      id: activity.id,
      happened_at: activity.happened_at,
      actor_id: activity.actor_id,
      actor_name: activity.actor_name.slice(0, 120),
      actor_role: activity.actor_role.slice(0, 80),
      actor_company: activity.actor_company?.slice(0, 160),
      actor_country: activity.actor_country?.slice(0, 80),
      actor_timezone: activity.actor_timezone?.slice(0, 80),
      actor_local_datetime: activity.actor_local_datetime?.slice(0, 80),
      supplier_id: activity.supplier_id || '',
      entity_type: activity.entity_type,
      entity_id: activity.entity_id,
      entity_ref: (activity.entity_ref || '').slice(0, 160),
      action: activity.action.slice(0, 80),
      previous_status: activity.previous_status?.slice(0, 64),
      new_status: activity.new_status?.slice(0, 64),
      quantity_change: activity.quantity_change?.slice(0, 120),
      summary: activity.summary.slice(0, 1000),
      createdAt: serverTimestamp(),
    }),
  );

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `records/${shipmentId}`);
  }

  return {
    completedPoRefs: computed.completedPoRefs,
    updatedPoRefs: computed.updatedPoRefs,
  };
}

export async function createCustomDocInFirestore(entry: CustomDocument): Promise<void> {
  const path = `custom_docs/${entry.id}`;
  const safeDataUrl =
    typeof entry.data_url === 'string' && entry.data_url.length <= 580_000
      ? entry.data_url
      : undefined;
  try {
    await setDoc(
      doc(db, 'custom_docs', entry.id),
      stripUndefined({
        id: entry.id,
        record_id: entry.record_id,
        supplier_id: entry.supplier_id,
        doc_category: entry.doc_category.slice(0, 80),
        custom_category_description: entry.custom_category_description
          ? entry.custom_category_description.trim().slice(0, 160)
          : undefined,
        doc_title: entry.doc_title.slice(0, 200),
        filename: entry.filename.slice(0, 200),
        mime_type: entry.mime_type.slice(0, 120),
        size_bytes: Math.max(0, Math.min(MAX_UPLOAD_SIZE_BYTES, Number(entry.size_bytes || 0))),
        data_url: safeDataUrl,
        uploaded_by: entry.uploaded_by.slice(0, 120),
        uploaded_role: entry.uploaded_role.slice(0, 80),
        uploaded_at: entry.uploaded_at,
        review_status: entry.review_status,
        review_notes: entry.review_notes?.slice(0, 1000),
        auto_generated: entry.auto_generated,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCustomDocReviewInFirestore(
  docId: string,
  reviewStatus: CustomDocument['review_status'],
  reviewNotes: string,
): Promise<void> {
  const path = `custom_docs/${docId}`;
  try {
    await updateDoc(doc(db, 'custom_docs', docId), {
      review_status: reviewStatus,
      review_notes: reviewNotes.slice(0, 1000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reuploadCustomDocInFirestore(
  docId: string,
  patch: {
    doc_title: string;
    filename: string;
    mime_type: string;
    size_bytes: number;
    data_url?: string;
    uploaded_by: string;
    uploaded_role: string;
    uploaded_at: string;
  },
): Promise<void> {
  const path = `custom_docs/${docId}`;
  try {
    await updateDoc(
      doc(db, 'custom_docs', docId),
      stripUndefined({
        doc_title: patch.doc_title.slice(0, 200),
        filename: patch.filename.slice(0, 200),
        mime_type: patch.mime_type.slice(0, 120),
        size_bytes: Math.max(0, Math.min(MAX_UPLOAD_SIZE_BYTES, Number(patch.size_bytes || 0))),
        data_url: patch.data_url ? patch.data_url.slice(0, 600000) : '',
        uploaded_by: patch.uploaded_by.slice(0, 120),
        uploaded_role: patch.uploaded_role.slice(0, 80),
        uploaded_at: patch.uploaded_at.slice(0, 64),
        review_status: 'Uploaded',
        review_notes: '',
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCustomDocInFirestore(docId: string): Promise<void> {
  const path = `custom_docs/${docId}`;
  try {
    await deleteDoc(doc(db, 'custom_docs', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createPaymentInstallmentInFirestore(inst: PaymentInstallment): Promise<void> {
  const path = `payment_installments/${inst.id}`;
  try {
    await setDoc(
      doc(db, 'payment_installments', inst.id),
      stripUndefined({
        id: inst.id,
        payment_record_id: inst.payment_record_id,
        po_id: inst.po_id || undefined,
        supplier_id: inst.supplier_id,
        payment_ref: inst.payment_ref.slice(0, 120),
        paid_on: inst.paid_on.slice(0, 40),
        method: inst.method.slice(0, 80),
        currency: inst.currency,
        amount: String(inst.amount).slice(0, 32),
        allocations: Array.isArray(inst.allocations)
          ? inst.allocations.slice(0, 20).map((a) =>
              stripUndefined({
                payment_record_id: a.payment_record_id.slice(0, 128),
                invoice_ref: a.invoice_ref?.slice(0, 120),
                po_id: a.po_id ? a.po_id.slice(0, 128) : undefined,
                po_ref: a.po_ref?.slice(0, 120),
                amount: formatCentsPlain(parseAmountCents(a.amount)),
              }),
            )
          : undefined,
        applied_amount: inst.applied_amount ? formatCentsPlain(parseAmountCents(inst.applied_amount)) : undefined,
        unallocated_amount: inst.unallocated_amount
          ? formatCentsPlain(parseAmountCents(inst.unallocated_amount))
          : undefined,
        overpayment_resolution: inst.overpayment_resolution,
        unallocated_credit_id: inst.unallocated_credit_id?.slice(0, 128),
        notes: inst.notes?.slice(0, 1000),
        confirmation_images: (inst.confirmation_images || []).slice(0, 15).map(sanitizeAttachmentForFirestore),
        supplier_receipt_docs: Array.isArray(inst.supplier_receipt_docs)
          ? inst.supplier_receipt_docs.slice(0, 15).map(sanitizeAttachmentForFirestore)
          : undefined,
        source_submission_id: inst.source_submission_id?.slice(0, 128),
        submission_idempotency_key: inst.submission_idempotency_key?.slice(0, 128),
        recorded_by: inst.recorded_by.slice(0, 120),
        recorded_at: inst.recorded_at,
        verified_by: inst.verified_by?.slice(0, 120),
        verified_at: inst.verified_at?.slice(0, 64),
        supplier_confirmed: Boolean(inst.supplier_confirmed),
        supplier_confirmed_by: inst.supplier_confirmed_by?.slice(0, 120),
        supplier_confirmed_at: inst.supplier_confirmed_at,
        reversed: Boolean(inst.reversed),
        reversed_by: inst.reversed_by?.slice(0, 120),
        reversed_at: inst.reversed_at?.slice(0, 64),
        reversal_reason: inst.reversal_reason?.slice(0, 1000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function confirmPaymentInstallmentInFirestore(
  installmentId: string,
  confirmedBy: string,
  confirmedAt: string,
): Promise<void> {
  const path = `payment_installments/${installmentId}`;
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'payment_installments', installmentId);
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        throw new Error('Payment transaction not found.');
      }
      const live = snap.data() as PaymentInstallment;
      if (live.reversed === true) {
        throw new Error('Cannot confirm receipt on a reversed payment transaction.');
      }
      if (live.supplier_confirmed === true) {
        return; // Idempotent: already confirmed
      }
      tx.update(ref, {
        supplier_confirmed: true,
        supplier_confirmed_by: confirmedBy.slice(0, 120),
        supplier_confirmed_at: confirmedAt,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    const code = extractFirestoreErrorCode(error);
    if (code === 'permission-denied') {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
    throw error;
  }
}

function sanitizeExtractedFieldsForFirestore(
  fields?: PaymentSubmission['extracted_fields'],
): Record<string, string> | undefined {
  if (!fields) return undefined;
  const out: Record<string, string> = {};
  if (fields.reference) out.reference = String(fields.reference).slice(0, 120);
  if (fields.po_ref) out.po_ref = String(fields.po_ref).slice(0, 120);
  if (fields.currency) out.currency = String(fields.currency).slice(0, 16);
  if (fields.amount) out.amount = String(fields.amount).slice(0, 32);
  if (fields.invoice_date) out.invoice_date = String(fields.invoice_date).slice(0, 40);
  if (fields.due_date) out.due_date = String(fields.due_date).slice(0, 40);
  if (fields.payment_date) out.payment_date = String(fields.payment_date).slice(0, 40);
  if (fields.payment_method) out.payment_method = String(fields.payment_method).slice(0, 80);
  return Object.keys(out).length ? out : undefined;
}

/**
 * Creates a supplier Invoice or Payment/Receipt upload submission in `payment_submissions`
 * with an atomic `payment_dedup_keys` idempotency guard so repeated clicks never create duplicates.
 * Does NOT affect Payment Due or Payment Paid totals until approved/verified by an authorised Importer.
 */
export async function createPaymentSubmissionInFirestore(params: {
  submission: PaymentSubmission;
  idempotencyKey: string;
}): Promise<{ submissionId: string; duplicate: boolean }> {
  const { submission, idempotencyKey } = params;
  const idemKey = buildIdempotencyDedupKey('sub', idempotencyKey || submission.id);
  const subRef = doc(db, 'payment_submissions', submission.id);
  const idemRef = doc(db, 'payment_dedup_keys', idemKey);
  const now = submission.submitted_at || new Date().toISOString();

  try {
    return await runTransaction(db, async (tx) => {
      const idemSnap = await tx.get(idemRef);
      if (idemSnap.exists()) {
        const existing = idemSnap.data() as { target_id?: string };
        return { submissionId: existing.target_id || submission.id, duplicate: true };
      }

      const payload = stripUndefined({
        id: submission.id,
        supplier_id: submission.supplier_id,
        submission_type: submission.submission_type,
        status: 'Pending Review',
        po_id: submission.po_id || undefined,
        po_ref: submission.po_ref?.slice(0, 120),
        payment_record_id: submission.payment_record_id || undefined,
        invoice_ref: submission.invoice_ref?.slice(0, 120),
        target_installment_id: submission.target_installment_id || undefined,
        reference: submission.reference.trim().slice(0, 120),
        title: submission.title?.trim().slice(0, 240),
        currency: submission.currency,
        amount: formatCentsPlain(parseAmountCents(submission.amount)),
        invoice_date: submission.invoice_date?.slice(0, 40),
        due_date: submission.due_date?.slice(0, 40),
        payment_date: submission.payment_date?.slice(0, 40),
        payment_method: submission.payment_method?.slice(0, 80),
        notes: submission.notes?.slice(0, 1500),
        extraction_status: submission.extraction_status,
        extraction_summary: submission.extraction_summary?.slice(0, 500),
        extracted_fields: sanitizeExtractedFieldsForFirestore(submission.extracted_fields),
        documents: (submission.documents || []).slice(0, 15).map(sanitizeAttachmentForFirestore),
        submitted_by: submission.submitted_by.slice(0, 120),
        submitted_by_id: submission.submitted_by_id.slice(0, 128),
        submitted_at: now,
        idempotency_key: idemKey,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(subRef, payload);
      tx.set(idemRef, {
        id: idemKey,
        key_type: 'submission_idem',
        supplier_id: submission.supplier_id,
        reference: submission.reference.trim().slice(0, 120),
        target_id: submission.id,
        status: 'active',
        created_at: now,
        updated_at: now,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      return { submissionId: submission.id, duplicate: false };
    });
  } catch (error) {
    const code = extractFirestoreErrorCode(error);
    if (code === 'permission-denied') {
      handleFirestoreError(error, OperationType.CREATE, `payment_submissions/${submission.id}`);
    }
    throw error;
  }
}

/**
 * Rejects or requests changes on a pending supplier payment submission.
 */
export async function rejectPaymentSubmissionInFirestore(params: {
  submissionId: string;
  actorName: string;
  reviewNotes: string;
}): Promise<void> {
  const { submissionId, actorName, reviewNotes } = params;
  const now = new Date().toISOString();
  const path = `payment_submissions/${submissionId}`;
  try {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'payment_submissions', submissionId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Supplier upload submission not found.');
      const live = snap.data() as PaymentSubmission;
      if (live.status !== 'Pending Review') {
        throw new Error(`Submission is already ${live.status}.`);
      }
      tx.update(ref, {
        status: 'Rejected',
        reviewed_by: actorName.slice(0, 120),
        reviewed_at: now,
        review_notes: reviewNotes.trim().slice(0, 1000) || 'Rejected by importer finance review.',
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    const code = extractFirestoreErrorCode(error);
    if (code === 'permission-denied') {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
    throw error;
  }
}

/**
 * Approves a supplier Invoice submission atomically:
 *  - Verifies submission is still Pending Review (idempotent if already Approved)
 *  - Enforces backend duplicate invoice protection per supplier via payment_dedup_keys/inv_*
 *  - Creates the approved payable invoice in records/{newRecordId} (kind: 'Payment')
 *  - Marks payment_submissions/{submissionId} Approved with link to the created invoice
 */
export async function approveSupplierInvoiceSubmissionInFirestore(params: {
  submissionId: string;
  reference: string;
  title: string;
  poId?: string | null;
  currency: CurrencyCode;
  amount: string;
  invoiceDate?: string;
  dueDate?: string;
  notes?: string;
  actorName: string;
  existingInvoiceRefsForSupplier?: string[];
}): Promise<{ paymentRecordId: string; alreadyApproved: boolean }> {
  const {
    submissionId,
    reference,
    title,
    poId,
    currency,
    amount,
    invoiceDate,
    dueDate,
    notes,
    actorName,
  } = params;

  const cleanRef = reference.trim().slice(0, 120);
  if (!cleanRef) throw new Error('Invoice number / reference is required.');
  const amountCents = parseAmountCents(amount);
  if (amountCents <= 0n) throw new Error('Approved invoice total must be greater than 0.00.');

  const now = new Date().toISOString();
  const subRef = doc(db, 'payment_submissions', submissionId);

  try {
    return await runTransaction(db, async (tx) => {
      const subSnap = await tx.get(subRef);
      if (!subSnap.exists()) throw new Error('Supplier invoice submission not found.');
      const liveSub = subSnap.data() as PaymentSubmission;

      if (liveSub.status === 'Approved' && liveSub.approved_record_id) {
        return { paymentRecordId: liveSub.approved_record_id, alreadyApproved: true };
      }
      if (liveSub.status !== 'Pending Review') {
        throw new Error(`Submission cannot be approved because its status is ${liveSub.status}.`);
      }

      const invDedupKey = buildInvoiceDedupKey(liveSub.supplier_id, cleanRef);
      const invDedupRef = doc(db, 'payment_dedup_keys', invDedupKey);
      const invDedupSnap = await tx.get(invDedupRef);
      if (invDedupSnap.exists()) {
        const d = invDedupSnap.data() as { status?: string; target_id?: string };
        if (d.status !== 'reversed') {
          throw new Error(
            `Duplicate invoice number: "${cleanRef}" is already approved for this supplier (${d.target_id || 'existing invoice'}).`,
          );
        }
      }

      const newRecordId = `rec-pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const todayIso = now.slice(0, 10);
      const cleanDue = (dueDate || '').trim().slice(0, 40);
      const initialStatus = cleanDue && cleanDue < todayIso ? 'Overdue' : 'Due';

      const newRec: SFRecord = {
        id: newRecordId,
        kind: 'Payment',
        reference: cleanRef,
        title: (title || `Supplier Invoice ${cleanRef}`).trim().slice(0, 240),
        supplier_id: liveSub.supplier_id,
        status: initialStatus,
        currency,
        progress: 0,
        amount: formatCentsPlain(amountCents),
        due: cleanDue || undefined,
        details: (notes ?? liveSub.notes ?? '').trim().slice(0, 4000),
        sf21_purchase_order: poId || liveSub.po_id || null,
        invoice_date: (invoiceDate || liveSub.invoice_date || '').trim().slice(0, 40) || undefined,
        invoice_documents: (liveSub.documents || []).slice(0, 15).map(sanitizeAttachmentForFirestore),
        approved_by: actorName.slice(0, 120),
        approved_at: now,
        source_submission_id: submissionId,
        verified_allocations_by_tx: {},
        created_at: now,
        updated_at: now,
      };

      tx.set(doc(db, 'records', newRecordId), {
        ...sanitizeRecordForFirestore(newRec),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(invDedupRef, {
        id: invDedupKey,
        key_type: 'invoice_ref',
        supplier_id: liveSub.supplier_id,
        reference: cleanRef,
        target_id: newRecordId,
        status: 'active',
        created_at: now,
        updated_at: now,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(
        subRef,
        stripUndefined({
          status: 'Approved',
          reference: cleanRef,
          title: newRec.title,
          po_id: poId || liveSub.po_id || undefined,
          currency,
          amount: formatCentsPlain(amountCents),
          invoice_date: newRec.invoice_date,
          due_date: cleanDue || undefined,
          notes: (notes ?? liveSub.notes ?? '').trim().slice(0, 1500),
          reviewed_by: actorName.slice(0, 120),
          reviewed_at: now,
          approved_record_id: newRecordId,
          updatedAt: serverTimestamp(),
        }),
      );

      return { paymentRecordId: newRecordId, alreadyApproved: false };
    });
  } catch (error) {
    const code = extractFirestoreErrorCode(error);
    if (code === 'permission-denied') {
      handleFirestoreError(error, OperationType.WRITE, `payment_submissions/${submissionId}`);
    }
    throw error;
  }
}

/**
 * Attaches supplier-uploaded receipt document(s) to an already-recorded payment transaction.
 * NEVER posts a second payment or alters transaction amounts / invoice balances.
 */
export async function attachSupplierReceiptToTransactionInFirestore(params: {
  installmentId: string;
  documents: MediaAttachment[];
  actorName: string;
  submissionId?: string | null;
  reviewNotes?: string;
}): Promise<{ installmentId: string; attachedCount: number }> {
  const { installmentId, documents, actorName, submissionId, reviewNotes } = params;
  const now = new Date().toISOString();
  const instRef = doc(db, 'payment_installments', installmentId);
  const subRef = submissionId ? doc(db, 'payment_submissions', submissionId) : null;

  try {
    return await runTransaction(db, async (tx) => {
      const instSnap = await tx.get(instRef);
      if (!instSnap.exists()) {
        throw new Error('Target payment transaction not found.');
      }
      const liveInst = instSnap.data() as PaymentInstallment;
      if (liveInst.reversed === true) {
        throw new Error('Cannot attach a receipt document to a reversed payment transaction.');
      }

      let liveSub: PaymentSubmission | null = null;
      if (subRef) {
        const subSnap = await tx.get(subRef);
        if (!subSnap.exists()) throw new Error('Supplier receipt submission not found.');
        liveSub = subSnap.data() as PaymentSubmission;
        if (liveSub.supplier_id !== liveInst.supplier_id) {
          throw new Error('Supplier mismatch: receipt cannot be attached to another supplier transaction.');
        }
        if (liveSub.status === 'Attached' && liveSub.approved_installment_id === installmentId) {
          return { installmentId, attachedCount: 0 };
        }
      }

      const existingDocs = Array.isArray(liveInst.supplier_receipt_docs) ? liveInst.supplier_receipt_docs : [];
      const seenKeys = new Set(existingDocs.map((d) => d.url || d.id));
      const sanitizedNew = (documents || [])
        .map(sanitizeAttachmentForFirestore)
        .filter((d) => {
          const k = d.url || d.id;
          if (seenKeys.has(k)) return false;
          seenKeys.add(k);
          return true;
        });

      const mergedDocs = [...existingDocs.map(sanitizeAttachmentForFirestore), ...sanitizedNew].slice(0, 15);

      tx.update(instRef, {
        supplier_receipt_docs: mergedDocs,
        updatedAt: serverTimestamp(),
      });

      if (subRef && liveSub) {
        tx.update(
          subRef,
          stripUndefined({
            status: 'Attached',
            target_installment_id: installmentId,
            approved_installment_id: installmentId,
            reviewed_by: actorName.slice(0, 120),
            reviewed_at: now,
            review_notes: (reviewNotes || `Attached receipt document(s) to existing payment ${liveInst.payment_ref}.`).slice(
              0,
              1000,
            ),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      return { installmentId, attachedCount: sanitizedNew.length };
    });
  } catch (error) {
    const code = extractFirestoreErrorCode(error);
    if (code === 'permission-denied') {
      handleFirestoreError(error, OperationType.UPDATE, `payment_installments/${installmentId}`);
    }
    throw error;
  }
}

export interface RecordPaymentTransactionInput {
  idempotencyKey: string;
  createNewInvoice?: boolean;
  newInvoiceReference?: string;
  newInvoiceTitle?: string;
  newInvoiceDueDate?: string;
  newInvoiceDate?: string;
  newInvoiceTotalAmount?: string;
  poId?: string | null;
  supplierId: string;
  paymentRef: string;
  paidOn: string;
  method: string;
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
  notes?: string;
  confirmationImages: MediaAttachment[];
  supplierReceiptDocs?: MediaAttachment[];
  actorId: string;
  actorName: string;
  sourceSubmissionId?: string | null;
  /**
   * Optional list of existing active installments per target invoice so legacy Payment records
   * created before `verified_allocations_by_tx` was introduced are accurately seeded inside the transaction.
   */
  legacyActiveInstallments?: PaymentInstallment[];
}

export interface RecordPaymentTransactionResult {
  duplicate: boolean;
  installmentId: string;
  primaryPaymentRecordId: string;
  primaryReference: string;
  appliedAmount: string;
  unallocatedAmount: string;
  unallocatedCreditId?: string;
}

/**
 * Atomic, idempotent, currency-safe Firestore transaction for recording a verified payment.
 * Enforces on the backend:
 *  1. Idempotency key guard (repeated clicks/retries return safely without double-counting)
 *  2. Duplicate payment_ref guard per supplier (blocks duplicate active payment references)
 *  3. Live invoice balance & allocation limit checks across 1 or more same-supplier/same-currency invoices
 *  4. Explicit overpayment handling (allocate excess to another eligible invoice OR record as unallocated supplier credit)
 *  5. Atomic update of invoice OCC map/status/progress, installment doc, optional credit doc, and optional submission doc
 */
export async function recordPaymentTransactionInFirestore(
  input: RecordPaymentTransactionInput,
): Promise<RecordPaymentTransactionResult> {
  const cleanPaymentRef = input.paymentRef.trim().slice(0, 120);
  if (!cleanPaymentRef) throw new Error('Payment / wire reference is required.');
  const receivedCents = parseAmountCents(input.receivedAmount);
  if (receivedCents <= 0n) throw new Error('Payment amount must be greater than 0.00.');

  const now = new Date().toISOString();
  const idemKey = buildIdempotencyDedupKey('pay', input.idempotencyKey || `${input.supplierId}_${cleanPaymentRef}`);
  const txRefKey = buildPaymentTxDedupKey(input.supplierId, cleanPaymentRef);

  const idemRef = doc(db, 'payment_dedup_keys', idemKey);
  const txRefDoc = doc(db, 'payment_dedup_keys', txRefKey);
  const subRef = input.sourceSubmissionId
    ? doc(db, 'payment_submissions', input.sourceSubmissionId)
    : null;

  const newInvoiceRefClean = input.createNewInvoice
    ? (input.newInvoiceReference || '').trim().slice(0, 120)
    : '';
  const invDedupRef =
    input.createNewInvoice && newInvoiceRefClean
      ? doc(db, 'payment_dedup_keys', buildInvoiceDedupKey(input.supplierId, newInvoiceRefClean))
      : null;

  const uniqueInvoiceIds = Array.from(
    new Set(
      (input.allocations || [])
        .map((a) => String(a.payment_record_id || '').trim())
        .filter((id) => Boolean(id) && id !== '__NEW_INVOICE__'),
    ),
  );

  // Build fallback legacy allocation maps by invoice ID (only used if a legacy record lacks verified_allocations_by_tx)
  const legacyAllocMapByInvoice = new Map<string, Record<string, string>>();
  for (const legacyInst of input.legacyActiveInstallments || []) {
    if (legacyInst.reversed === true) continue;
    for (const alloc of getEffectiveInstallmentAllocations(legacyInst)) {
      const m = legacyAllocMapByInvoice.get(alloc.payment_record_id) || {};
      const prev = parseAmountCents(m[legacyInst.id]);
      m[legacyInst.id] = formatCentsPlain(prev + parseAmountCents(alloc.amount));
      legacyAllocMapByInvoice.set(alloc.payment_record_id, m);
    }
  }

  try {
    return await runTransaction(db, async (tx) => {
      // 1. Read all dedup keys + submission + live invoice docs BEFORE any writes
      const idemSnap = await tx.get(idemRef);
      if (idemSnap.exists()) {
        const d = idemSnap.data() as {
          target_id?: string;
          primary_record_id?: string;
          reference?: string;
          applied_amount?: string;
          unallocated_amount?: string;
          unallocated_credit_id?: string;
        };
        return {
          duplicate: true,
          installmentId: d.target_id || '',
          primaryPaymentRecordId: d.primary_record_id || uniqueInvoiceIds[0] || '',
          primaryReference: d.reference || cleanPaymentRef,
          appliedAmount: d.applied_amount || formatCentsPlain(receivedCents),
          unallocatedAmount: d.unallocated_amount || '0.00',
          unallocatedCreditId: d.unallocated_credit_id,
        };
      }

      const txRefSnap = await tx.get(txRefDoc);
      if (txRefSnap.exists()) {
        const existingTxKey = txRefSnap.data() as { status?: string; target_id?: string };
        if (existingTxKey.status !== 'reversed') {
          throw new Error(
            `Duplicate payment reference: "${cleanPaymentRef}" is already recorded for this supplier (transaction ${existingTxKey.target_id || 'existing'}). Use a unique reference or reverse the original payment first.`,
          );
        }
      }

      if (invDedupRef) {
        const invDedupSnap = await tx.get(invDedupRef);
        if (invDedupSnap.exists()) {
          const d = invDedupSnap.data() as { status?: string };
          if (d.status !== 'reversed') {
            throw new Error(
              `Duplicate invoice number: "${newInvoiceRefClean}" already exists for this supplier. Select the existing invoice instead.`,
            );
          }
        }
      }

      if (subRef) {
        const subSnap = await tx.get(subRef);
        if (!subSnap.exists()) throw new Error('Source supplier submission not found.');
        const liveSub = subSnap.data() as PaymentSubmission;
        if (liveSub.status === 'Approved' && liveSub.approved_installment_id) {
          return {
            duplicate: true,
            installmentId: liveSub.approved_installment_id,
            primaryPaymentRecordId: liveSub.payment_record_id || uniqueInvoiceIds[0] || '',
            primaryReference: cleanPaymentRef,
            appliedAmount: formatCentsPlain(receivedCents),
            unallocatedAmount: '0.00',
          };
        }
        if (liveSub.status !== 'Pending Review') {
          throw new Error(`Submission cannot be verified because its status is ${liveSub.status}.`);
        }
      }

      const liveInvoices = new Map<string, { rec: SFRecord; allocMap: Record<string, string>; balanceDueCents: bigint }>();
      for (const invId of uniqueInvoiceIds) {
        const snap = await tx.get(doc(db, 'records', invId));
        if (!snap.exists()) {
          throw new Error(`Target invoice (records/${invId}) was not found.`);
        }
        const rec = snap.data() as SFRecord;
        if (rec.kind !== 'Payment') {
          throw new Error(`Record ${rec.reference} is not a Payment invoice.`);
        }
        const allocMap: Record<string, string> =
          rec.verified_allocations_by_tx !== undefined
            ? { ...rec.verified_allocations_by_tx }
            : { ...(legacyAllocMapByInvoice.get(invId) || {}) };

        const summary = computeRecordStatusFromAllocMap({
          approvedAmount: rec.amount,
          allocationsByTx: allocMap,
          dueDate: rec.due,
          todayIso: now.slice(0, 10),
        });
        liveInvoices.set(invId, { rec, allocMap, balanceDueCents: summary.balanceCents });
      }

      // 2. Prepare synthetic new invoice entry if createNewInvoice is requested
      let createdInvoiceRecordId: string | null = null;
      let createdInvoiceRec: SFRecord | null = null;
      const effectiveAllocInputs = [...(input.allocations || [])];

      if (input.createNewInvoice) {
        if (!newInvoiceRefClean) {
          throw new Error('New invoice reference is required.');
        }
        const totalDueCents = parseAmountCents(input.newInvoiceTotalAmount || input.receivedAmount);
        if (totalDueCents <= 0n) {
          throw new Error('Approved invoice total must be greater than 0.00.');
        }
        createdInvoiceRecordId = `rec-pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        createdInvoiceRec = {
          id: createdInvoiceRecordId,
          kind: 'Payment',
          reference: newInvoiceRefClean,
          title: (input.newInvoiceTitle || `Supplier Invoice ${newInvoiceRefClean}`).trim().slice(0, 240),
          supplier_id: input.supplierId,
          status: 'Due',
          currency: input.currency,
          progress: 0,
          amount: formatCentsPlain(totalDueCents),
          due: (input.newInvoiceDueDate || input.paidOn || '').slice(0, 40) || undefined,
          invoice_date: (input.newInvoiceDate || '').slice(0, 40) || undefined,
          sf21_purchase_order: input.poId || null,
          details: (input.notes || '').trim().slice(0, 4000),
          approved_by: input.actorName.slice(0, 120),
          approved_at: now,
          verified_allocations_by_tx: {},
          created_at: now,
          updated_at: now,
        };
        liveInvoices.set(createdInvoiceRecordId, {
          rec: createdInvoiceRec,
          allocMap: {},
          balanceDueCents: totalDueCents,
        });

        // Replace placeholder or add default allocation against the new invoice
        let replaced = false;
        for (let i = 0; i < effectiveAllocInputs.length; i++) {
          if (effectiveAllocInputs[i].payment_record_id === '__NEW_INVOICE__') {
            effectiveAllocInputs[i] = {
              ...effectiveAllocInputs[i],
              payment_record_id: createdInvoiceRecordId,
              invoice_ref: createdInvoiceRec.reference,
              po_id: input.poId || null,
            };
            replaced = true;
          }
        }
        if (!replaced && effectiveAllocInputs.length === 0) {
          const applyCents = receivedCents <= totalDueCents ? receivedCents : totalDueCents;
          effectiveAllocInputs.push({
            payment_record_id: createdInvoiceRecordId,
            invoice_ref: createdInvoiceRec.reference,
            po_id: input.poId || null,
            amount: formatCentsPlain(applyCents),
          });
        }
      }

      // 3. Validate allocation plan strictly against live Firestore balances
      const balanceLookup = new Map<
        string,
        { supplier_id: string; currency: CurrencyCode; reference: string; balanceDueCents: bigint }
      >();
      for (const [id, entry] of liveInvoices.entries()) {
        balanceLookup.set(id, {
          supplier_id: entry.rec.supplier_id,
          currency: entry.rec.currency,
          reference: entry.rec.reference,
          balanceDueCents: entry.balanceDueCents,
        });
      }

      const plan = validatePaymentAllocationPlan({
        supplierId: input.supplierId,
        currency: input.currency,
        receivedAmount: input.receivedAmount,
        allocations: effectiveAllocInputs,
        overpaymentDecision: input.overpaymentDecision,
        invoiceBalancesById: balanceLookup,
      });

      if (!plan.ok) {
        throw new Error(plan.error);
      }

      const primaryPaymentRecordId =
        plan.normalizedAllocations[0]?.payment_record_id ||
        createdInvoiceRecordId ||
        uniqueInvoiceIds[0];

      if (!primaryPaymentRecordId) {
        throw new Error('At least one linked payable invoice is required to record a payment.');
      }

      const primaryEntry = liveInvoices.get(primaryPaymentRecordId)!;
      const installmentId = `payi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const unallocatedCreditId =
        plan.unallocatedCents > 0n && plan.overpaymentResolution === 'unallocated_credit'
          ? `cred-ovp-${installmentId}`
          : undefined;

      // 4. Write/update every affected invoice record with updated OCC map, status, and progress
      const appliedByInvoice = new Map<string, bigint>();
      for (const alloc of plan.normalizedAllocations) {
        appliedByInvoice.set(alloc.payment_record_id, parseAmountCents(alloc.amount));
      }

      if (createdInvoiceRecordId && createdInvoiceRec) {
        const appliedHere = appliedByInvoice.get(createdInvoiceRecordId) || 0n;
        const nextMap: Record<string, string> =
          appliedHere > 0n ? { [installmentId]: formatCentsPlain(appliedHere) } : {};
        const nextState = computeRecordStatusFromAllocMap({
          approvedAmount: createdInvoiceRec.amount,
          allocationsByTx: nextMap,
          dueDate: createdInvoiceRec.due,
          todayIso: now.slice(0, 10),
        });
        createdInvoiceRec.verified_allocations_by_tx = nextMap;
        createdInvoiceRec.status = nextState.status;
        createdInvoiceRec.progress = nextState.progress;

        tx.set(doc(db, 'records', createdInvoiceRecordId), {
          ...sanitizeRecordForFirestore(createdInvoiceRec),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (invDedupRef) {
          tx.set(invDedupRef, {
            id: invDedupRef.id,
            key_type: 'invoice_ref',
            supplier_id: input.supplierId,
            reference: newInvoiceRefClean,
            target_id: createdInvoiceRecordId,
            status: 'active',
            created_at: now,
            updated_at: now,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      for (const [invId, appliedHere] of appliedByInvoice.entries()) {
        if (invId === createdInvoiceRecordId) continue;
        const entry = liveInvoices.get(invId)!;
        const nextMap: Record<string, string> = {
          ...entry.allocMap,
          [installmentId]: formatCentsPlain(appliedHere),
        };
        const nextState = computeRecordStatusFromAllocMap({
          approvedAmount: entry.rec.amount,
          allocationsByTx: nextMap,
          dueDate: entry.rec.due,
          todayIso: now.slice(0, 10),
        });
        tx.update(doc(db, 'records', invId), {
          verified_allocations_by_tx: nextMap,
          status: nextState.status,
          progress: nextState.progress,
          updated_at: now,
          updatedAt: serverTimestamp(),
        });
      }

      // 5. Write the verified payment installment transaction
      const installmentPayload = stripUndefined({
        id: installmentId,
        payment_record_id: primaryPaymentRecordId,
        po_id: input.poId || primaryEntry.rec.sf21_purchase_order || undefined,
        supplier_id: input.supplierId,
        payment_ref: cleanPaymentRef,
        paid_on: input.paidOn.slice(0, 40),
        method: input.method.slice(0, 80),
        currency: input.currency,
        amount: formatCentsPlain(plan.receivedCents),
        allocations: plan.normalizedAllocations.map((a) =>
          stripUndefined({
            payment_record_id: a.payment_record_id,
            invoice_ref: a.invoice_ref?.slice(0, 120),
            po_id: a.po_id ? a.po_id.slice(0, 128) : undefined,
            po_ref: a.po_ref?.slice(0, 120),
            amount: a.amount,
          }),
        ),
        applied_amount: formatCentsPlain(plan.appliedCents),
        unallocated_amount: formatCentsPlain(plan.unallocatedCents),
        overpayment_resolution: plan.overpaymentResolution,
        unallocated_credit_id: unallocatedCreditId,
        notes: (input.notes || '').trim().slice(0, 1000) || undefined,
        confirmation_images: (input.confirmationImages || []).slice(0, 15).map(sanitizeAttachmentForFirestore),
        supplier_receipt_docs:
          input.supplierReceiptDocs && input.supplierReceiptDocs.length > 0
            ? input.supplierReceiptDocs.slice(0, 15).map(sanitizeAttachmentForFirestore)
            : undefined,
        source_submission_id: input.sourceSubmissionId || undefined,
        submission_idempotency_key: idemKey,
        recorded_by: input.actorName.slice(0, 120),
        recorded_at: now,
        verified_by: input.actorName.slice(0, 120),
        verified_at: now,
        supplier_confirmed: false,
        reversed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'payment_installments', installmentId), installmentPayload);

      // 6. Write unallocated overpayment credit record if explicitly chosen
      if (unallocatedCreditId && plan.unallocatedCents > 0n) {
        tx.set(
          doc(db, 'supplier_credits', unallocatedCreditId),
          stripUndefined({
            id: unallocatedCreditId,
            claim_id: primaryPaymentRecordId,
            claim_ref: cleanPaymentRef,
            supplier_id: input.supplierId,
            po_id: input.poId || primaryEntry.rec.sf21_purchase_order || undefined,
            currency: input.currency,
            amount: formatCentsPlain(plan.unallocatedCents),
            credit_ref: `OVP-${cleanPaymentRef}`.slice(0, 120),
            notes: `Unallocated overpayment credit from payment ${cleanPaymentRef} (${input.currency} ${formatCentsPlain(plan.unallocatedCents)} unallocated for finance review).`,
            status: 'Pending Confirmation',
            submitted_by: input.actorName.slice(0, 120),
            submitted_by_id: input.actorId.slice(0, 128),
            submitted_at: now,
            updated_at: now,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      // 7. Write backend dedup & idempotency keys
      tx.set(idemRef, {
        id: idemKey,
        key_type: 'payment_idem',
        supplier_id: input.supplierId,
        reference: cleanPaymentRef,
        target_id: installmentId,
        primary_record_id: primaryPaymentRecordId,
        applied_amount: formatCentsPlain(plan.appliedCents),
        unallocated_amount: formatCentsPlain(plan.unallocatedCents),
        unallocated_credit_id: unallocatedCreditId || '',
        status: 'active',
        created_at: now,
        updated_at: now,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(txRefDoc, {
        id: txRefKey,
        key_type: 'payment_ref',
        supplier_id: input.supplierId,
        reference: cleanPaymentRef,
        target_id: installmentId,
        primary_record_id: primaryPaymentRecordId,
        status: 'active',
        created_at: now,
        updated_at: now,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 8. Mark source supplier submission Approved if applicable
      if (subRef) {
        tx.update(
          subRef,
          stripUndefined({
            status: 'Approved',
            reference: cleanPaymentRef,
            payment_record_id: primaryPaymentRecordId,
            currency: input.currency,
            amount: formatCentsPlain(plan.receivedCents),
            payment_date: input.paidOn.slice(0, 40),
            payment_method: input.method.slice(0, 80),
            reviewed_by: input.actorName.slice(0, 120),
            reviewed_at: now,
            approved_record_id: primaryPaymentRecordId,
            approved_installment_id: installmentId,
            updatedAt: serverTimestamp(),
          }),
        );
      }

      return {
        duplicate: false,
        installmentId,
        primaryPaymentRecordId,
        primaryReference: primaryEntry.rec.reference,
        appliedAmount: formatCentsPlain(plan.appliedCents),
        unallocatedAmount: formatCentsPlain(plan.unallocatedCents),
        unallocatedCreditId,
      };
    });
  } catch (error) {
    const code = extractFirestoreErrorCode(error);
    if (code === 'permission-denied') {
      handleFirestoreError(error, OperationType.WRITE, `payment_installments/${txRefKey}`);
    }
    throw error;
  }
}

/**
 * Authorises and executes an audited reversal of a verified payment transaction.
 * Preserves the original ledger entry (`reversed: true`), recalculates all affected invoice
 * balances/statuses immediately, supersedes any unallocated overpayment credit created by the
 * transaction, and releases the payment_ref dedup key.
 */
export async function reversePaymentTransactionInFirestore(params: {
  installmentId: string;
  reason: string;
  actorName: string;
  legacyActiveInstallments?: PaymentInstallment[];
}): Promise<{ installmentId: string; affectedInvoiceIds: string[]; paymentRef: string; supplierId: string }> {
  const { installmentId, reason, actorName, legacyActiveInstallments = [] } = params;
  const cleanReason = reason.trim().slice(0, 1000);
  if (cleanReason.length < 3) {
    throw new Error('Provide a clear reversal reason (at least 3 characters) for the audit trail.');
  }

  const now = new Date().toISOString();
  const instRef = doc(db, 'payment_installments', installmentId);

  // Build legacy allocation fallback map (excluding the transaction being reversed)
  const legacyAllocMapByInvoice = new Map<string, Record<string, string>>();
  for (const legacyInst of legacyActiveInstallments) {
    if (legacyInst.reversed === true || legacyInst.id === installmentId) continue;
    for (const alloc of getEffectiveInstallmentAllocations(legacyInst)) {
      const m = legacyAllocMapByInvoice.get(alloc.payment_record_id) || {};
      const prev = parseAmountCents(m[legacyInst.id]);
      m[legacyInst.id] = formatCentsPlain(prev + parseAmountCents(alloc.amount));
      legacyAllocMapByInvoice.set(alloc.payment_record_id, m);
    }
  }

  try {
    return await runTransaction(db, async (tx) => {
      const instSnap = await tx.get(instRef);
      if (!instSnap.exists()) throw new Error('Payment transaction not found.');
      const liveInst = instSnap.data() as PaymentInstallment;
      if (liveInst.reversed === true) {
        throw new Error('This payment transaction has already been reversed.');
      }

      const allocs = getEffectiveInstallmentAllocations(liveInst);
      const affectedInvoiceIds = Array.from(
        new Set([liveInst.payment_record_id, ...allocs.map((a) => a.payment_record_id)].filter(Boolean)),
      );

      const liveInvoices = new Map<string, SFRecord>();
      for (const invId of affectedInvoiceIds) {
        const snap = await tx.get(doc(db, 'records', invId));
        if (snap.exists()) {
          liveInvoices.set(invId, snap.data() as SFRecord);
        }
      }

      const txRefKey = buildPaymentTxDedupKey(liveInst.supplier_id, liveInst.payment_ref);
      const txRefDoc = doc(db, 'payment_dedup_keys', txRefKey);
      const txRefSnap = await tx.get(txRefDoc);

      const creditRef = liveInst.unallocated_credit_id
        ? doc(db, 'supplier_credits', liveInst.unallocated_credit_id)
        : null;
      const creditSnap = creditRef ? await tx.get(creditRef) : null;

      // 1. Mark installment reversed (original amounts & confirmation fields stay preserved)
      tx.update(instRef, {
        reversed: true,
        reversed_by: actorName.slice(0, 120),
        reversed_at: now,
        reversal_reason: cleanReason,
        updatedAt: serverTimestamp(),
      });

      // 2. Recalculate every affected invoice immediately
      for (const [invId, rec] of liveInvoices.entries()) {
        const nextMap: Record<string, string> =
          rec.verified_allocations_by_tx !== undefined
            ? { ...rec.verified_allocations_by_tx }
            : { ...(legacyAllocMapByInvoice.get(invId) || {}) };
        delete nextMap[installmentId];

        const nextState = computeRecordStatusFromAllocMap({
          approvedAmount: rec.amount,
          allocationsByTx: nextMap,
          dueDate: rec.due,
          todayIso: now.slice(0, 10),
        });

        tx.update(doc(db, 'records', invId), {
          verified_allocations_by_tx: nextMap,
          status: nextState.status,
          progress: nextState.progress,
          updated_at: now,
          updatedAt: serverTimestamp(),
        });
      }

      // 3. Supersede unallocated overpayment credit if still open
      if (creditRef && creditSnap?.exists()) {
        const cred = creditSnap.data() as SupplierCreditRecord;
        if (cred.status !== 'Applied' && cred.status !== 'Superseded') {
          tx.update(creditRef, {
            status: 'Superseded',
            confirmed_by: actorName.slice(0, 120),
            confirmed_at: now,
            updated_at: now,
            updatedAt: serverTimestamp(),
          });
        }
      }

      // 4. Mark payment_ref dedup key reversed
      if (txRefSnap.exists()) {
        tx.update(txRefDoc, {
          status: 'reversed',
          updated_at: now,
          updatedAt: serverTimestamp(),
        });
      }

      return {
        installmentId,
        affectedInvoiceIds,
        paymentRef: liveInst.payment_ref,
        supplierId: liveInst.supplier_id,
      };
    });
  } catch (error) {
    const code = extractFirestoreErrorCode(error);
    if (code === 'permission-denied') {
      handleFirestoreError(error, OperationType.UPDATE, `payment_installments/${installmentId}`);
    }
    throw error;
  }
}

/**
 * Reconciles an existing overpaid invoice while preserving the original payment ledger intact.
 * Optionally creates an explicit unallocated supplier credit for the excess amount.
 */
export async function reconcileOverpaidInvoiceInFirestore(params: {
  paymentRecordId: string;
  excessAmount: string;
  createUnallocatedCredit: boolean;
  note: string;
  actorId: string;
  actorName: string;
}): Promise<{ paymentRecordId: string; creditId?: string }> {
  const { paymentRecordId, excessAmount, createUnallocatedCredit, note, actorId, actorName } = params;
  const excessCents = parseAmountCents(excessAmount);
  if (excessCents <= 0n) {
    throw new Error('Overpayment excess must be greater than 0.00 to reconcile.');
  }
  const cleanNote = note.trim().slice(0, 1000);
  if (cleanNote.length < 3) {
    throw new Error('Provide a reconciliation note (at least 3 characters) for the audit trail.');
  }

  const now = new Date().toISOString();
  const recRef = doc(db, 'records', paymentRecordId);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(recRef);
      if (!snap.exists()) throw new Error('Invoice record not found.');
      const live = snap.data() as SFRecord;
      if (live.kind !== 'Payment') throw new Error('Target record is not a Payment invoice.');
      if (live.overpayment_reconciled) {
        return { paymentRecordId, creditId: live.overpayment_credit_id };
      }

      const creditId = createUnallocatedCredit ? `cred-ovp-${paymentRecordId}` : undefined;

      tx.update(
        recRef,
        stripUndefined({
          overpayment_reconciled: true,
          overpayment_reconciled_by: actorName.slice(0, 120),
          overpayment_reconciled_at: now,
          overpayment_reconciliation_note: cleanNote,
          overpayment_credit_id: creditId,
          updated_at: now,
          updatedAt: serverTimestamp(),
        }),
      );

      if (creditId) {
        tx.set(
          doc(db, 'supplier_credits', creditId),
          stripUndefined({
            id: creditId,
            claim_id: paymentRecordId,
            claim_ref: live.reference,
            supplier_id: live.supplier_id,
            po_id: live.sf21_purchase_order || undefined,
            currency: live.currency,
            amount: formatCentsPlain(excessCents),
            credit_ref: `RECON-${live.reference}`.slice(0, 120),
            notes: `Reconciled overpayment credit on ${live.reference}: ${cleanNote}`.slice(0, 2000),
            status: 'Pending Confirmation',
            submitted_by: actorName.slice(0, 120),
            submitted_by_id: actorId.slice(0, 128),
            submitted_at: now,
            updated_at: now,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }

      return { paymentRecordId, creditId };
    });
  } catch (error) {
    const code = extractFirestoreErrorCode(error);
    if (code === 'permission-denied') {
      handleFirestoreError(error, OperationType.UPDATE, `records/${paymentRecordId}`);
    }
    throw error;
  }
}

export async function createAlertInFirestore(alert: AlertItem & { supplier_id: string }): Promise<void> {
  const path = `alerts/${alert.id}`;
  try {
    await setDoc(doc(db, 'alerts', alert.id), {
      id: alert.id,
      record_id: alert.record_id,
      supplier_id: alert.supplier_id || '',
      user_id: alert.user_id,
      body: alert.body.slice(0, 500),
      seen: Boolean(alert.seen),
      created_at: alert.created_at,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function markAlertsSeenInFirestore(alertIds: string[]): Promise<void> {
  if (!alertIds.length) return;
  const CONCURRENCY = 5;
  for (let i = 0; i < alertIds.length; i += CONCURRENCY) {
    await Promise.all(
      alertIds.slice(i, i + CONCURRENCY).map(async (id) => {
        try {
          await updateDoc(doc(db, 'alerts', id), { seen: true });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `alerts/${id}`);
        }
      }),
    );
  }
}

export async function createMessageInFirestore(msg: MessageItem & { supplier_id: string }): Promise<void> {
  const path = `messages/${msg.id}`;
  try {
    await setDoc(
      doc(db, 'messages', msg.id),
      stripUndefined({
        id: msg.id,
        record_id: msg.record_id,
        supplier_id: msg.supplier_id,
        author_id: msg.author_id,
        author_name: msg.author_name.slice(0, 120),
        body: msg.body.slice(0, 2000),
        attachments: msg.attachments
          ? msg.attachments.slice(0, 10).map(sanitizeAttachmentForFirestore)
          : undefined,
        created_at: msg.created_at,
        createdAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createActivityInFirestore(entry: ActivityEntry & { supplier_id: string }): Promise<void> {
  const path = `activity/${entry.id}`;
  try {
    await setDoc(
      doc(db, 'activity', entry.id),
      stripUndefined({
        id: entry.id,
        happened_at: entry.happened_at,
        actor_id: entry.actor_id,
        actor_name: entry.actor_name.slice(0, 120),
        actor_role: entry.actor_role.slice(0, 80),
        actor_company: entry.actor_company?.slice(0, 160),
        actor_country: entry.actor_country?.slice(0, 80),
        actor_timezone: entry.actor_timezone?.slice(0, 80),
        actor_local_datetime: entry.actor_local_datetime?.slice(0, 80),
        supplier_id: entry.supplier_id || '',
        entity_type: entry.entity_type,
        entity_id: entry.entity_id,
        entity_ref: (entry.entity_ref || '').slice(0, 160),
        action: entry.action.slice(0, 80),
        previous_status: entry.previous_status?.slice(0, 64),
        new_status: entry.new_status?.slice(0, 64),
        quantity_change: entry.quantity_change?.slice(0, 120),
        summary: entry.summary.slice(0, 1000),
        createdAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createFreightQuoteInFirestore(quote: FreightQuote): Promise<void> {
  const path = `freight_quotes/${quote.id}`;
  try {
    await setDoc(
      doc(db, 'freight_quotes', quote.id),
      stripUndefined({
        id: quote.id,
        quote_ref: quote.quote_ref.slice(0, 80),
        supplier_id: quote.supplier_id,
        freight_mode: quote.freight_mode,
        container_size: quote.container_size ? quote.container_size.slice(0, 64) : undefined,
        carrier_name: quote.carrier_name.slice(0, 140),
        pol: quote.pol.slice(0, 120),
        pod: quote.pod.slice(0, 120),
        currency: quote.currency,
        quoted_price: String(quote.quoted_price).slice(0, 32),
        sailing_days:
          quote.sailing_days !== undefined && quote.sailing_days !== null && Number.isFinite(Number(quote.sailing_days))
            ? Math.max(0, Math.min(365, Math.round(Number(quote.sailing_days))))
            : null,
        eta: quote.eta ? quote.eta.slice(0, 40) : undefined,
        valid_until: quote.valid_until ? quote.valid_until.slice(0, 40) : undefined,
        linked_po_id: quote.linked_po_id ? quote.linked_po_id.slice(0, 128) : null,
        notes: quote.notes ? quote.notes.slice(0, 1500) : undefined,
        status: quote.status,
        quoted_by: quote.quoted_by.slice(0, 120),
        quoted_at: quote.quoted_at.slice(0, 64),
        updated_at: quote.updated_at.slice(0, 64),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateFreightQuoteInFirestore(
  quoteId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const path = `freight_quotes/${quoteId}`;
  try {
    await updateDoc(
      doc(db, 'freight_quotes', quoteId),
      stripUndefined({
        ...patch,
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// =============================================================================
// ATOMIC CLAIM OUTCOME & WORKFLOW OPERATIONS (WRITE BATCH)
// =============================================================================

export interface SubmitClaimOutcomeBatchParams {
  claimId: string;
  claimPatch: Record<string, unknown>;
  creditRecord?: SupplierCreditRecord | null;
  replacementRecord?: ClaimReplacementRecord | null;
  supersedeCreditId?: string | null;
  cancelReplacementId?: string | null;
  alert: AlertItem & { supplier_id: string };
  activity: ActivityEntry & { supplier_id: string };
}

/**
 * Atomically persists a supplier's final claim outcome across:
 *   1. records/{claimId}
 *   2. supplier_credits/cred-{claimId} (for Credit Added) OR claim_replacements/repl-{claimId} (for Replacement Issued)
 *   3. alerts/{alertId} (importer notification)
 *   4. activity/{activityId} (immutable audit log)
 * Using deterministic IDs prevents duplicate credit/replacement records on re-submission.
 */
export async function submitClaimOutcomeBatchInFirestore(
  params: SubmitClaimOutcomeBatchParams,
): Promise<void> {
  const {
    claimId,
    claimPatch,
    creditRecord,
    replacementRecord,
    supersedeCreditId,
    cancelReplacementId,
    alert,
    activity,
  } = params;

  const creditRef = creditRecord
    ? doc(db, 'supplier_credits', creditRecord.id)
    : supersedeCreditId
    ? doc(db, 'supplier_credits', supersedeCreditId)
    : null;
  const replacementRef = replacementRecord
    ? doc(db, 'claim_replacements', replacementRecord.id)
    : cancelReplacementId
    ? doc(db, 'claim_replacements', cancelReplacementId)
    : null;

  // Check existence first so we use batch.set (create) for new docs and batch.update (preserving createdAt) for updates.
  const [creditSnap, replacementSnap] = await Promise.all([
    creditRef ? getDoc(creditRef).catch(() => null) : Promise.resolve(null),
    replacementRef ? getDoc(replacementRef).catch(() => null) : Promise.resolve(null),
  ]);

  const batch = writeBatch(db);

  // 1. Update Claim record
  batch.update(
    doc(db, 'records', claimId),
    stripUndefined({
      ...claimPatch,
      updatedAt: serverTimestamp(),
    }),
  );

  // 2a. Upsert Supplier Credit record (deterministic ID prevents duplicates)
  if (creditRecord && creditRef) {
    const cleanCredit = stripUndefined({
      id: creditRecord.id,
      claim_id: creditRecord.claim_id,
      claim_ref: creditRecord.claim_ref.slice(0, 120),
      supplier_id: creditRecord.supplier_id,
      po_id: creditRecord.po_id ? creditRecord.po_id.slice(0, 128) : null,
      po_ref: (creditRecord.po_ref || '').slice(0, 120),
      internal_sku: (creditRecord.internal_sku || '').slice(0, 80),
      product_name: (creditRecord.product_name || '').slice(0, 200),
      currency: creditRecord.currency,
      amount: String(creditRecord.amount).slice(0, 32),
      credit_ref: (creditRecord.credit_ref || '').slice(0, 120),
      notes: (creditRecord.notes || '').slice(0, 2000),
      status: creditRecord.status,
      submitted_by: creditRecord.submitted_by.slice(0, 120),
      submitted_by_id: creditRecord.submitted_by_id.slice(0, 128),
      submitted_at: creditRecord.submitted_at.slice(0, 64),
      updated_at: creditRecord.updated_at.slice(0, 64),
    });

    if (creditSnap?.exists()) {
      const { id: _id, claim_id: _cid, supplier_id: _sid, ...mutableCreditPatch } = cleanCredit;
      batch.update(creditRef, {
        ...mutableCreditPatch,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(creditRef, {
        ...cleanCredit,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } else if (supersedeCreditId && creditRef && creditSnap?.exists()) {
    batch.update(creditRef, {
      status: 'Superseded',
      updated_at: String(claimPatch.updated_at || new Date().toISOString()).slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  }

  // 2b. Upsert Claim Replacement record (deterministic ID prevents duplicates; never affects PO payable)
  if (replacementRecord && replacementRef) {
    const cleanRepl = stripUndefined({
      id: replacementRecord.id,
      claim_id: replacementRecord.claim_id,
      claim_ref: replacementRecord.claim_ref.slice(0, 120),
      supplier_id: replacementRecord.supplier_id,
      internal_sku: replacementRecord.internal_sku.slice(0, 80),
      product_name: replacementRecord.product_name.slice(0, 200),
      quantity: Math.max(1, Math.round(Number(replacementRecord.quantity || 1))),
      linked_po_id: replacementRecord.linked_po_id ? replacementRecord.linked_po_id.slice(0, 128) : null,
      linked_po_ref: (replacementRecord.linked_po_ref || '').slice(0, 120),
      linked_shipment_id: replacementRecord.linked_shipment_id
        ? replacementRecord.linked_shipment_id.slice(0, 128)
        : null,
      shipment_ref: replacementRecord.shipment_ref.slice(0, 120),
      status: replacementRecord.status,
      affects_po_payable: false,
      notes: (replacementRecord.notes || '').slice(0, 2000),
      submitted_by: replacementRecord.submitted_by.slice(0, 120),
      submitted_by_id: replacementRecord.submitted_by_id.slice(0, 128),
      submitted_at: replacementRecord.submitted_at.slice(0, 64),
      updated_at: replacementRecord.updated_at.slice(0, 64),
    });

    if (replacementSnap?.exists()) {
      const { id: _id, claim_id: _cid, supplier_id: _sid, ...mutableReplPatch } = cleanRepl;
      batch.update(replacementRef, {
        ...mutableReplPatch,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(replacementRef, {
        ...cleanRepl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } else if (cancelReplacementId && replacementRef && replacementSnap?.exists()) {
    batch.update(replacementRef, {
      status: 'Cancelled',
      updated_at: String(claimPatch.updated_at || new Date().toISOString()).slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  }

  // 3. Create Alert notification for Importer
  batch.set(doc(db, 'alerts', alert.id), {
    id: alert.id,
    record_id: alert.record_id,
    supplier_id: alert.supplier_id || '',
    user_id: alert.user_id,
    body: alert.body.slice(0, 500),
    seen: Boolean(alert.seen),
    created_at: alert.created_at,
    createdAt: serverTimestamp(),
  });

  // 4. Create Immutable Activity Log audit record
  batch.set(
    doc(db, 'activity', activity.id),
    stripUndefined({
      id: activity.id,
      happened_at: activity.happened_at,
      actor_id: activity.actor_id,
      actor_name: activity.actor_name.slice(0, 120),
      actor_role: activity.actor_role.slice(0, 80),
      actor_country: activity.actor_country?.slice(0, 80),
      actor_timezone: activity.actor_timezone?.slice(0, 80),
      actor_local_datetime: activity.actor_local_datetime?.slice(0, 80),
      supplier_id: activity.supplier_id || '',
      entity_type: activity.entity_type,
      entity_id: activity.entity_id,
      entity_ref: (activity.entity_ref || '').slice(0, 160),
      action: activity.action.slice(0, 80),
      summary: activity.summary.slice(0, 1000),
      createdAt: serverTimestamp(),
    }),
  );

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `records/${claimId}`);
  }
}

export interface UpdateClaimWorkflowBatchParams {
  claimId: string;
  claimPatch: Record<string, unknown>;
  creditIdToUpdate?: string | null;
  creditPatch?: Record<string, unknown> | null;
  replacementIdToUpdate?: string | null;
  replacementPatch?: Record<string, unknown> | null;
  replacementFallback?: ClaimReplacementRecord | null;
  alert?: (AlertItem & { supplier_id: string }) | null;
  activity: ActivityEntry & { supplier_id: string };
}

/**
 * Atomically commits Importer confirmation/resolution, Dispute/Reopen, status transition,
 * or Replacement-to-Shipment allocation in a single Firestore WriteBatch.
 */
export async function updateClaimWorkflowBatchInFirestore(
  params: UpdateClaimWorkflowBatchParams,
): Promise<void> {
  const {
    claimId,
    claimPatch,
    creditIdToUpdate,
    creditPatch,
    replacementIdToUpdate,
    replacementPatch,
    replacementFallback,
    alert,
    activity,
  } = params;

  const creditRef = creditIdToUpdate ? doc(db, 'supplier_credits', creditIdToUpdate) : null;
  const replRef = replacementIdToUpdate ? doc(db, 'claim_replacements', replacementIdToUpdate) : null;

  const [creditSnap, replSnap] = await Promise.all([
    creditRef && creditPatch ? getDoc(creditRef).catch(() => null) : Promise.resolve(null),
    replRef && (replacementPatch || replacementFallback)
      ? getDoc(replRef).catch(() => null)
      : Promise.resolve(null),
  ]);

  const batch = writeBatch(db);

  batch.update(
    doc(db, 'records', claimId),
    stripUndefined({
      ...claimPatch,
      updatedAt: serverTimestamp(),
    }),
  );

  if (creditRef && creditPatch && creditSnap?.exists()) {
    batch.update(
      creditRef,
      stripUndefined({
        ...creditPatch,
        updatedAt: serverTimestamp(),
      }),
    );
  }

  if (replRef && replacementPatch && replSnap !== null && replSnap.exists()) {
    batch.update(
      replRef,
      stripUndefined({
        ...replacementPatch,
        affects_po_payable: false,
        updatedAt: serverTimestamp(),
      }),
    );
  } else if (replRef && replacementFallback && replSnap !== null && !replSnap.exists()) {
    const cleanFallback = stripUndefined({
      id: replacementFallback.id,
      claim_id: replacementFallback.claim_id,
      claim_ref: (replacementFallback.claim_ref || replacementFallback.claim_id).slice(0, 120),
      supplier_id: replacementFallback.supplier_id,
      internal_sku: (replacementFallback.internal_sku || 'UNSPECIFIED-SKU').slice(0, 80),
      product_name: (replacementFallback.product_name || 'Claimed Item').slice(0, 200),
      quantity: Math.max(1, Math.round(Number(replacementFallback.quantity || 1))),
      linked_po_id: replacementFallback.linked_po_id
        ? replacementFallback.linked_po_id.slice(0, 128)
        : null,
      linked_po_ref: (replacementFallback.linked_po_ref || '').slice(0, 120),
      linked_shipment_id: replacementFallback.linked_shipment_id
        ? replacementFallback.linked_shipment_id.slice(0, 128)
        : null,
      shipment_ref: (replacementFallback.shipment_ref || 'Pending Shipment Allocation').slice(0, 120),
      status: replacementFallback.status,
      affects_po_payable: false,
      notes: (replacementFallback.notes || '').slice(0, 2000),
      submitted_by: (replacementFallback.submitted_by || 'User').slice(0, 120),
      submitted_by_id: replacementFallback.submitted_by_id.slice(0, 128),
      submitted_at: replacementFallback.submitted_at.slice(0, 64),
      updated_at: replacementFallback.updated_at.slice(0, 64),
    });
    batch.set(replRef, {
      ...cleanFallback,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (alert) {
    batch.set(doc(db, 'alerts', alert.id), {
      id: alert.id,
      record_id: alert.record_id,
      supplier_id: alert.supplier_id || '',
      user_id: alert.user_id,
      body: alert.body.slice(0, 500),
      seen: Boolean(alert.seen),
      created_at: alert.created_at,
      createdAt: serverTimestamp(),
    });
  }

  batch.set(
    doc(db, 'activity', activity.id),
    stripUndefined({
      id: activity.id,
      happened_at: activity.happened_at,
      actor_id: activity.actor_id,
      actor_name: (activity.actor_name || 'User').slice(0, 120),
      actor_role: (activity.actor_role || 'Member').slice(0, 80),
      actor_country: activity.actor_country?.slice(0, 80),
      actor_timezone: activity.actor_timezone?.slice(0, 80),
      actor_local_datetime: activity.actor_local_datetime?.slice(0, 80),
      supplier_id: activity.supplier_id || '',
      entity_type: activity.entity_type,
      entity_id: activity.entity_id,
      entity_ref: (activity.entity_ref || '').slice(0, 160),
      action: activity.action.slice(0, 80),
      summary: activity.summary.slice(0, 1000),
      createdAt: serverTimestamp(),
    }),
  );

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `records/${claimId}`);
  }
}

// =============================================================================
// LANDED COST CALCULATOR (IMPORTER PORTAL ONLY — STRICTLY CONFIDENTIAL)
// =============================================================================

export async function saveLandedCostSheetInFirestore(sheet: LandedCostSheet): Promise<void> {
  const path = `landed_cost_sheets/${sheet.id}`;
  const ref = doc(db, 'landed_cost_sheets', sheet.id);
  const existingSnap = await getDoc(ref).catch(() => null);
  const base = stripUndefined({
    id: sheet.id,
    shipment_id: sheet.shipment_id,
    shipment_ref: sheet.shipment_ref.slice(0, 120),
    status: sheet.status,
    quantity_basis: sheet.quantity_basis,
    estimated_fx_rates: sheet.estimated_fx_rates || { NZD: 1 },
    final_fx_rates: sheet.final_fx_rates || { NZD: 1 },
    po_fx_overrides: sheet.po_fx_overrides,
    applied_credit_ids: sheet.applied_credit_ids ? sheet.applied_credit_ids.slice(0, 100) : undefined,
    selling_price_targets: sheet.selling_price_targets,
    notes: sheet.notes !== undefined ? sheet.notes.slice(0, 2000) : undefined,
    finalised_at: sheet.finalised_at?.slice(0, 64),
    finalised_by: sheet.finalised_by?.slice(0, 120),
    finalised_revision: sheet.finalised_revision,
    finalised_snapshot: sheet.finalised_snapshot,
    updated_by: sheet.updated_by.slice(0, 120),
    updated_at: sheet.updated_at.slice(0, 64),
  });

  try {
    if (existingSnap?.exists()) {
      await updateDoc(ref, {
        ...base,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...base,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, existingSnap?.exists() ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function saveShipmentExpenseInFirestore(
  expense: ShipmentExpense,
  isUpdate: boolean,
): Promise<void> {
  const path = `shipment_expenses/${expense.id}`;
  const ref = doc(db, 'shipment_expenses', expense.id);
  const base = stripUndefined({
    id: expense.id,
    shipment_id: expense.shipment_id,
    shipment_ref: expense.shipment_ref.slice(0, 120),
    stage: expense.stage,
    category: expense.category.slice(0, 80),
    custom_category: expense.custom_category ? expense.custom_category.slice(0, 80) : undefined,
    description: (expense.description || '').slice(0, 400),
    invoice_ref: expense.invoice_ref ? expense.invoice_ref.slice(0, 120) : undefined,
    invoice_date: expense.invoice_date ? expense.invoice_date.slice(0, 40) : undefined,
    currency: (expense.currency || 'NZD').toUpperCase().slice(0, 16),
    amount: String(expense.amount || '0.00').slice(0, 32),
    exchange_rate: String(expense.exchange_rate || '1').slice(0, 32),
    nzd_amount: String(expense.nzd_amount || '0.00').slice(0, 32),
    gst_amount: String(expense.gst_amount || '0.00').slice(0, 32),
    recoverable_gst: String(expense.recoverable_gst || '0.00').slice(0, 32),
    non_recoverable_gst: String(expense.non_recoverable_gst || '0.00').slice(0, 32),
    allocation_method: expense.allocation_method,
    specific_sku_ids: expense.specific_sku_ids ? expense.specific_sku_ids.slice(0, 200) : undefined,
    custom_percentages: expense.custom_percentages,
    manual_allocations: expense.manual_allocations,
    payment_status: expense.payment_status,
    invoice_attachment: expense.invoice_attachment
      ? sanitizeAttachmentForFirestore(expense.invoice_attachment)
      : null,
    notes: expense.notes ? expense.notes.slice(0, 1000) : undefined,
    created_by: expense.created_by.slice(0, 120),
    created_at: expense.created_at.slice(0, 64),
    updated_at: expense.updated_at.slice(0, 64),
  });

  try {
    if (isUpdate) {
      const { id: _id, created_at: _c, created_by: _cb, ...updateFields } = base;
      await updateDoc(ref, {
        ...updateFields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...base,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteShipmentExpenseInFirestore(expenseId: string): Promise<void> {
  const path = `shipment_expenses/${expenseId}`;
  try {
    await deleteDoc(doc(db, 'shipment_expenses', expenseId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function finaliseLandedCostBatchInFirestore(params: {
  sheet: LandedCostSheet;
  historyEntries: SkuLandedCostHistoryEntry[];
  activity: ActivityEntry;
}): Promise<void> {
  const { sheet, historyEntries, activity } = params;
  await saveLandedCostSheetInFirestore(sheet);

  // Write immutable SKU cost history records in bounded parallel chunks
  const CONCURRENCY = 5;
  for (let i = 0; i < historyEntries.length; i += CONCURRENCY) {
    await Promise.all(
      historyEntries.slice(i, i + CONCURRENCY).map(async (entry) => {
        const path = `sku_landed_cost_history/${entry.id}`;
        try {
          await setDoc(
            doc(db, 'sku_landed_cost_history', entry.id),
            stripUndefined({
              id: entry.id,
              shipment_id: entry.shipment_id,
              shipment_ref: entry.shipment_ref.slice(0, 120),
              container_no: (entry.container_no || '').slice(0, 120),
              po_id: entry.po_id,
              po_reference: entry.po_reference.slice(0, 120),
              supplier_id: entry.supplier_id,
              supplier_name: entry.supplier_name.slice(0, 160),
              internal_sku: entry.internal_sku.slice(0, 80),
              supplier_sku: (entry.supplier_sku || '').slice(0, 80),
              product_name: entry.product_name.slice(0, 200),
              quantity_basis: entry.quantity_basis,
              applicable_qty: Number(entry.applicable_qty || 0),
              original_currency: entry.original_currency.slice(0, 16),
              original_unit_price: String(entry.original_unit_price).slice(0, 32),
              exchange_rate: String(entry.exchange_rate).slice(0, 32),
              purchase_unit_cost_nzd: String(entry.purchase_unit_cost_nzd).slice(0, 32),
              freight_per_unit_nzd: String(entry.freight_per_unit_nzd).slice(0, 32),
              duty_per_unit_nzd: String(entry.duty_per_unit_nzd).slice(0, 32),
              insurance_per_unit_nzd: String(entry.insurance_per_unit_nzd).slice(0, 32),
              clearance_per_unit_nzd: String(entry.clearance_per_unit_nzd).slice(0, 32),
              transport_per_unit_nzd: String(entry.transport_per_unit_nzd).slice(0, 32),
              other_per_unit_nzd: String(entry.other_per_unit_nzd).slice(0, 32),
              estimated_landed_unit_cost_nzd: String(entry.estimated_landed_unit_cost_nzd).slice(0, 32),
              final_landed_unit_cost_nzd: String(entry.final_landed_unit_cost_nzd).slice(0, 32),
              total_landed_cost_nzd: String(entry.total_landed_cost_nzd).slice(0, 32),
              previous_landed_unit_cost_nzd: entry.previous_landed_unit_cost_nzd?.slice(0, 32),
              cost_diff_pct: entry.cost_diff_pct?.slice(0, 32),
              recorded_at: entry.recorded_at.slice(0, 64),
              recorded_by: entry.recorded_by.slice(0, 120),
              createdAt: serverTimestamp(),
            }),
          );
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      }),
    );
  }

  // Write importer-scoped activity entry (supplier_id = '' so suppliers never see landed cost logs)
  try {
    await setDoc(
      doc(db, 'activity', activity.id),
      stripUndefined({
        id: activity.id,
        happened_at: activity.happened_at,
        actor_id: activity.actor_id,
        actor_name: activity.actor_name.slice(0, 120),
        actor_role: activity.actor_role.slice(0, 80),
        actor_company: activity.actor_company?.slice(0, 160),
        actor_country: activity.actor_country?.slice(0, 80),
        actor_timezone: activity.actor_timezone?.slice(0, 80),
        actor_local_datetime: activity.actor_local_datetime?.slice(0, 80),
        supplier_id: '',
        entity_type: 'LandedCost',
        entity_id: activity.entity_id,
        entity_ref: (activity.entity_ref || '').slice(0, 160),
        action: activity.action.slice(0, 80),
        previous_status: activity.previous_status?.slice(0, 64),
        new_status: activity.new_status?.slice(0, 64),
        summary: activity.summary.slice(0, 1000),
        createdAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `activity/${activity.id}`);
  }
}

// =============================================================================
// ADMIN TEST DATA SEEDER (PERSISTS INITIAL V2.2 TEST RECORDS TO FIRESTORE)
// =============================================================================

// =============================================================================
// V2.3 ATOMIC CONFIRMED-PO -> MASTER PRODUCT CATALOGUE SYNC
// =============================================================================

export interface SyncConfirmedPoResult {
  createdSkus: string[];
  updatedSkus: string[];
  flaggedSpecMismatchSkus: string[];
  skippedPlaceholderSkus: string[];
  linkedLineProductIds: Record<string, string>;
}

/**
 * Atomically registers new internal SKUs and updates existing master products
 * when a Purchase Order is Confirmed. Uses Firestore `runTransaction` on
 * `/sku_index/{skuKey}`, `/products/{productId}`, and deterministic
 * `/price_history/ph-cpo-{poId}-{lineId}` so repeat runs never duplicate
 * catalogue products or purchase history entries, and never creates a
 * catalogue entry named "New SKU".
 */
export async function syncConfirmedPoToCatalogueTransactionInFirestore(params: {
  po: SFRecord;
  supplierName: string;
  actorName: string;
  existingCatalogue: CatalogueProduct[];
}): Promise<SyncConfirmedPoResult> {
  const { po, supplierName, actorName, existingCatalogue } = params;
  const lines = po.po_lines || [];
  const createdSkus: string[] = [];
  const updatedSkus: string[] = [];
  const flaggedSpecMismatchSkus: string[] = [];
  const skippedPlaceholderSkus: string[] = [];
  const linkedLineProductIds: Record<string, string> = {};
  const now = new Date().toISOString();

  // Map existing catalogue by normalized SKU for legacy products created before sku_index existed
  const existingByNorm = new Map<string, CatalogueProduct>();
  for (const p of existingCatalogue) {
    const k = normalizeSku(p.normalized_sku || p.internal_sku);
    if (k && !existingByNorm.has(k)) existingByNorm.set(k, p);
  }

  for (const line of lines) {
    if (isNewSkuPlaceholder(line.internal_sku)) {
      skippedPlaceholderSkus.push(String(line.internal_sku || 'New SKU').trim());
      continue;
    }
    const normSku = normalizeSku(line.internal_sku).slice(0, 80);
    if (!normSku || isNewSkuPlaceholder(normSku)) {
      if (normSku) skippedPlaceholderSkus.push(normSku);
      continue;
    }
    const skuKey = skuIndexDocId(normSku);
    const idxRef = doc(db, 'sku_index', skuKey);
    const fallbackExisting = existingByNorm.get(normSku);
    const deterministicProdId = `prod-${skuKey}`.slice(0, 128);
    const safeLineSuffix = line.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    const safePoSuffix = po.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    const phId = `ph-cpo-${safePoSuffix}-${safeLineSuffix}`;
    const phRef = doc(db, 'price_history', phId);

    try {
      const idxSnap = await getDoc(idxRef);
      const phSnap = await getDoc(phRef);

      let targetProductId =
        (idxSnap.exists() ? String(idxSnap.data()?.product_id || '') : '') ||
        line.product_id ||
        fallbackExisting?.id ||
        deterministicProdId;

      let prodRef = doc(db, 'products', targetProductId);
      let prodSnap = await getDoc(prodRef);

      if (!prodSnap.exists() && fallbackExisting && fallbackExisting.id !== targetProductId) {
        targetProductId = fallbackExisting.id;
        prodRef = doc(db, 'products', targetProductId);
        prodSnap = await getDoc(prodRef);
      }

      const unitPriceStr = String(line.unit_price || '0.00');
      const numericPrice = Number(unitPriceStr);
      const numericQty = Math.max(0, Number(line.quantity || 0));
      const safeCurrency: CurrencyCode =
        po.currency === 'NZD' || po.currency === 'CNY' ? po.currency : 'USD';

      let outcome: {
        mode: 'created' | 'updated';
        productId: string;
        specsMismatch: boolean;
        syncedProduct: CatalogueProduct;
      };

      if (!prodSnap.exists()) {
        // Create brand-new Master Catalogue Product automatically from Confirmed PO
        const initialMappings = line.supplier_sku?.trim()
          ? [
              {
                supplier_id: po.supplier_id,
                supplier_name: supplierName || po.supplier_id,
                supplier_sku: line.supplier_sku.trim(),
                introduced_at: now,
                active: true,
                last_unit_price: unitPriceStr,
                currency: safeCurrency,
                source_ref: po.reference,
                confirmed_by: actorName,
                specs_note: line.specifications || undefined,
                specs_mismatch_pending: false,
              },
            ]
          : [];

        const newProduct: CatalogueProduct = {
          id: targetProductId,
          internal_sku: normSku,
          normalized_sku: normSku,
          supplier_sku: (line.supplier_sku || '').trim(),
          name: (line.name || normSku).trim(),
          specifications: line.specifications || undefined,
          photo: line.product_image || null,
          supplier_id: po.supplier_id || null,
          supplier_ids: po.supplier_id ? [po.supplier_id] : [],
          supplier_sku_mappings: initialMappings,
          unit: line.unit || 'pcs',
          default_currency: safeCurrency,
          last_unit_price: unitPriceStr,
          last_price_source: po.reference,
          last_price_date: now.slice(0, 10),
          last_lead_time: line.lead_time || undefined,
          moq: line.moq || undefined,
          units_per_carton: Math.max(1, Number(line.units_per_carton) || 1),
          carton_dimensions: line.carton_dimensions || undefined,
          carton_cbm: String(line.carton_cbm || '0.0000'),
          carton_gross_kg: String(line.carton_gross_kg || '0.00'),
          carton_net_kg: String(line.carton_net_kg || '0.00'),
          hs_code: line.hs_code || undefined,
          country_of_origin: line.country_of_origin || undefined,
          creation_source: 'Confirmed PO',
          purchase_summary: {
            first_purchase_date: now,
            latest_purchase_date: now,
            first_purchase_price: unitPriceStr,
            latest_purchase_price: unitPriceStr,
            lowest_purchase_price: unitPriceStr,
            average_purchase_price: unitPriceStr,
            weighted_average_purchase_price: unitPriceStr,
            purchase_currency: safeCurrency,
            total_purchased_qty: numericQty,
            confirmed_po_count: 1,
            last_supplier_id: po.supplier_id,
            last_supplier_name: supplierName || po.supplier_id,
            last_supplier_sku: (line.supplier_sku || '').trim(),
            last_po_ref: po.reference,
            last_rfq_ref: line.source_rfq_ref || undefined,
          },
          status: 'Active',
          created_at: now,
          updated_at: now,
        };

        try {
          await setDoc(prodRef, {
            ...sanitizeProductForFirestore(newProduct),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `products/${targetProductId}`);
        }

        const existingIdx = idxSnap.exists() ? (idxSnap.data() as Record<string, unknown>) : null;
        try {
          await setDoc(idxRef, {
            id: skuKey,
            normalized_sku: normSku,
            internal_sku: normSku,
            product_id: targetProductId,
            created_at:
              existingIdx && typeof existingIdx.created_at === 'string' && existingIdx.created_at.trim()
                ? existingIdx.created_at.trim().slice(0, 64)
                : now,
            updated_at: now,
            createdAt: existingIdx?.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `sku_index/${skuKey}`);
        }

        if (!phSnap.exists() && Number.isFinite(numericPrice) && numericPrice > 0) {
          try {
            await setDoc(
              phRef,
              stripUndefined({
                id: phId,
                product_id: targetProductId,
                internal_sku: normSku,
                supplier_sku: (line.supplier_sku || '').trim().slice(0, 80),
                supplier_id: po.supplier_id || null,
                supplier_name: (supplierName || po.supplier_id || 'Supplier').slice(0, 160),
                currency: safeCurrency,
                unit_price: (unitPriceStr || '0').trim().slice(0, 32) || '0',
                quantity: String(numericQty).slice(0, 32),
                po_id: String(po.id).slice(0, 128),
                rfq_ref: line.source_rfq_ref ? String(line.source_rfq_ref).slice(0, 120) : undefined,
                confirmed_po: true,
                source_type: 'PO',
                source_ref: (po.reference || po.id || 'PO').slice(0, 120),
                recorded_at: now,
                createdAt: serverTimestamp(),
              }),
            );
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, `price_history/${phId}`);
          }
        }

        outcome = {
          mode: 'created',
          productId: targetProductId,
          specsMismatch: false,
          syncedProduct: newProduct,
        };
      } else {
        // Existing product -> preserve internal_sku, append/update multi-supplier SKU history & purchase summary
        const existingProd = prodSnap.data() as CatalogueProduct;
        const currentMappings = Array.isArray(existingProd.supplier_sku_mappings)
          ? [...existingProd.supplier_sku_mappings]
          : existingProd.supplier_id && existingProd.supplier_sku
          ? [
              {
                supplier_id: existingProd.supplier_id,
                supplier_name: existingProd.supplier_id,
                supplier_sku: existingProd.supplier_sku,
                introduced_at: existingProd.created_at || now,
                active: true,
                last_unit_price: existingProd.last_unit_price,
                currency: existingProd.default_currency,
                source_ref: existingProd.last_price_source || 'Catalogue',
              },
            ]
          : [];

        const mapResult = upsertSupplierSkuMapping({
          existingMappings: currentMappings,
          supplierId: po.supplier_id,
          supplierName: supplierName || po.supplier_id,
          supplierSku: line.supplier_sku || existingProd.supplier_sku || '',
          unitPrice: unitPriceStr,
          currency: safeCurrency,
          sourceRef: po.reference,
          confirmedBy: actorName,
          existingProductName: existingProd.name,
          incomingProductName: line.name,
          existingSpecs: existingProd.specifications || existingProd.description,
          incomingSpecs: line.specifications,
          nowIso: now,
        });

        const nextSupplierIds = Array.from(
          new Set([
            ...(existingProd.supplier_ids || []),
            ...(existingProd.supplier_id ? [existingProd.supplier_id] : []),
            ...(po.supplier_id ? [po.supplier_id] : []),
          ]),
        ).slice(0, 50);

        const prevSummary = existingProd.purchase_summary || {};
        const prevLatestPrice = prevSummary.latest_purchase_price || existingProd.last_unit_price;
        const isNewPurchaseEvent = !phSnap.exists() && prevSummary.last_po_ref !== po.reference;
        const nextTotalQty = isNewPurchaseEvent
          ? Number(prevSummary.total_purchased_qty || 0) + numericQty
          : Number(prevSummary.total_purchased_qty || numericQty);

        const mergedProduct: CatalogueProduct = {
          ...existingProd,
          id: targetProductId,
          internal_sku: existingProd.internal_sku, // NEVER overwrite existing internal_sku
          normalized_sku: normalizeSku(existingProd.internal_sku),
          supplier_sku:
            existingProd.supplier_id === po.supplier_id && line.supplier_sku?.trim()
              ? line.supplier_sku.trim()
              : existingProd.supplier_sku || (line.supplier_sku || '').trim(),
          supplier_id: existingProd.supplier_id || po.supplier_id || null,
          supplier_ids: nextSupplierIds,
          supplier_sku_mappings: mapResult.mappings,
          photo: existingProd.photo || line.product_image || null,
          specifications: existingProd.specifications || line.specifications,
          carton_dimensions: existingProd.carton_dimensions || line.carton_dimensions,
          hs_code: existingProd.hs_code || line.hs_code,
          country_of_origin: existingProd.country_of_origin || line.country_of_origin,
          last_lead_time: line.lead_time || existingProd.last_lead_time,
          moq: line.moq || existingProd.moq,
          last_unit_price: Number.isFinite(numericPrice) && numericPrice > 0 ? unitPriceStr : existingProd.last_unit_price,
          default_currency: safeCurrency || existingProd.default_currency,
          last_price_source: po.reference,
          last_price_date: now.slice(0, 10),
          purchase_summary: {
            ...prevSummary,
            first_purchase_date: prevSummary.first_purchase_date || now,
            latest_purchase_date: now,
            first_purchase_price: prevSummary.first_purchase_price || unitPriceStr,
            previous_purchase_price: isNewPurchaseEvent ? prevLatestPrice : prevSummary.previous_purchase_price,
            latest_purchase_price: unitPriceStr,
            purchase_currency: safeCurrency,
            total_purchased_qty: nextTotalQty,
            confirmed_po_count: isNewPurchaseEvent
              ? Number(prevSummary.confirmed_po_count || 0) + 1
              : Math.max(1, Number(prevSummary.confirmed_po_count || 1)),
            last_supplier_id: po.supplier_id,
            last_supplier_name: supplierName || po.supplier_id,
            last_supplier_sku: (line.supplier_sku || '').trim(),
            last_po_ref: po.reference,
            last_rfq_ref: line.source_rfq_ref || prevSummary.last_rfq_ref,
          },
          updated_at: now,
        };

        const existingProdRaw = prodSnap.data() as Record<string, unknown>;
        const sanitized = sanitizeProductForFirestore(mergedProduct);

        try {
          await setDoc(prodRef, {
            ...sanitized,
            id: targetProductId,
            created_at:
              typeof existingProd.created_at === 'string' && existingProd.created_at.trim()
                ? existingProd.created_at.trim().slice(0, 64)
                : now,
            createdAt: existingProdRaw.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `products/${targetProductId}`);
        }

        if (!idxSnap.exists()) {
          try {
            await setDoc(idxRef, {
              id: skuKey,
              normalized_sku: normSku,
              internal_sku: existingProd.internal_sku,
              product_id: targetProductId,
              created_at:
                typeof existingProd.created_at === 'string' && existingProd.created_at.trim()
                  ? existingProd.created_at.trim().slice(0, 64)
                  : now,
              updated_at: now,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, `sku_index/${skuKey}`);
          }
        }

        if (!phSnap.exists() && Number.isFinite(numericPrice) && numericPrice > 0) {
          try {
            await setDoc(
              phRef,
              stripUndefined({
                id: phId,
                product_id: targetProductId,
                internal_sku: normSku,
                supplier_sku: (line.supplier_sku || '').trim().slice(0, 80),
                supplier_id: po.supplier_id || null,
                supplier_name: (supplierName || po.supplier_id || 'Supplier').slice(0, 160),
                currency: safeCurrency,
                unit_price: (unitPriceStr || '0').trim().slice(0, 32) || '0',
                quantity: String(numericQty).slice(0, 32),
                po_id: String(po.id).slice(0, 128),
                rfq_ref: line.source_rfq_ref ? String(line.source_rfq_ref).slice(0, 120) : undefined,
                confirmed_po: true,
                source_type: 'PO',
                source_ref: (po.reference || po.id || 'PO').slice(0, 120),
                recorded_at: now,
                createdAt: serverTimestamp(),
              }),
            );
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, `price_history/${phId}`);
          }
        }

        outcome = {
          mode: 'updated',
          productId: targetProductId,
          specsMismatch: mapResult.specsMismatch,
          syncedProduct: mergedProduct,
        };
      }

      await syncSupplierProductsForMasterProduct(outcome.syncedProduct);
      linkedLineProductIds[line.id] = outcome.productId;
      if (outcome.mode === 'created') createdSkus.push(normSku);
      else updatedSkus.push(normSku);
      if (outcome.specsMismatch) flaggedSpecMismatchSkus.push(normSku);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('{"error":')) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, `products/sync_${normSku}`);
    }
  }

  // Link resolved product_ids back to the PO lines and mark catalogue_synced_at only when no placeholder lines remain
  const updatedLines = lines.map((l) =>
    linkedLineProductIds[l.id] ? { ...l, product_id: linkedLineProductIds[l.id] } : l,
  );
  const poPatch: Record<string, unknown> = {
    po_lines: updatedLines,
    updated_at: now,
  };
  if (skippedPlaceholderSkus.length === 0) {
    poPatch.catalogue_synced_at = now;
  }
  await updateRecordInFirestore(po.id, poPatch);

  return {
    createdSkus,
    updatedSkus,
    flaggedSpecMismatchSkus,
    skippedPlaceholderSkus,
    linkedLineProductIds,
  };
}

export interface RepairPoPlaceholderSkuResult {
  repaired: boolean;
  poId: string;
  poRef: string;
  lineId: string;
  oldInternalSku: string;
  newInternalSku: string;
  productId: string | null;
  catalogueMode: 'created' | 'updated' | 'skipped_unconfirmed';
  cleanedPlaceholderProductId: string | null;
  updatedSourceRfq: boolean;
}

/**
 * Repairs an existing PO line whose Internal SKU is a placeholder ("new" / "New SKU")
 * while keeping the existing PO line ID and all shipment/claim links intact:
 * 1. Checks live Firestore (`/sku_index`, `/products`) and cached catalogue for a conflict first.
 * 2. If the proposed SKU belongs to a DIFFERENT catalogue product (and was not explicitly linked
 *    by the importer), throws `SKU_CONFLICT` so the importer can resolve it explicitly.
 * 3. If the SKU is free or belongs to the same product (or explicitly linked), updates the PO line
 *    in place (keeping `line.id`), reconciles the confirmed-PO catalogue entry (`products`, `sku_index`,
 *    `supplier_products`, and deterministic `price_history`) without duplicating product or purchase
 *    history, and removes any obsolete placeholder catalogue entry (`prod-sku_NEW` / `sku_NEW`).
 */
export async function repairPoPlaceholderSkuInFirestore(params: {
  po: SFRecord;
  lineId: string;
  targetInternalSku: string;
  linkExistingProductId?: string | null;
  supplierName: string;
  actorName: string;
  existingCatalogue: CatalogueProduct[];
  allRecords: SFRecord[];
  isAdmin: boolean;
}): Promise<RepairPoPlaceholderSkuResult> {
  const {
    po,
    lineId,
    targetInternalSku,
    linkExistingProductId = null,
    supplierName,
    actorName,
    existingCatalogue,
    allRecords,
    isAdmin,
  } = params;

  const trimmedTarget = String(targetInternalSku || '').trim();
  const normSku = normalizeSku(trimmedTarget).slice(0, 80);
  if (!normSku || isNewSkuPlaceholder(trimmedTarget) || isNewSkuPlaceholder(normSku)) {
    throw new Error('INVALID_SKU: Please enter a valid non-placeholder Internal SKU.');
  }

  const lines = po.po_lines || [];
  const targetLine = lines.find((l) => l.id === lineId);
  if (!targetLine) {
    throw new Error(`PO line ${lineId} not found on ${po.reference}.`);
  }

  const oldInternalSku = String(targetLine.internal_sku || '').trim();
  const now = new Date().toISOString();
  const skuKey = skuIndexDocId(normSku);
  const idxRef = doc(db, 'sku_index', skuKey);
  const deterministicProdId = `prod-${skuKey}`.slice(0, 128);
  const safeLineSuffix = targetLine.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const safePoSuffix = po.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const phId = `ph-cpo-${safePoSuffix}-${safeLineSuffix}`;
  const phRef = doc(db, 'price_history', phId);

  // 1. Live catalogue conflict check before writing anything
  let existingTargetProduct: CatalogueProduct | null = null;
  const cachedBySku =
    existingCatalogue.find((p) => normalizeSku(p.normalized_sku || p.internal_sku) === normSku) || null;
  try {
    const liveIdxSnap = await getDoc(idxRef);
    if (liveIdxSnap.exists()) {
      const liveProdId = String(liveIdxSnap.data()?.product_id || '');
      if (liveProdId) {
        const liveProdSnap = await getDoc(doc(db, 'products', liveProdId));
        if (liveProdSnap.exists()) {
          existingTargetProduct = liveProdSnap.data() as CatalogueProduct;
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `sku_index/${skuKey}`);
  }
  if (!existingTargetProduct && cachedBySku) {
    existingTargetProduct = cachedBySku;
  }

  if (existingTargetProduct) {
    const explicitlyLinked = Boolean(linkExistingProductId && linkExistingProductId === existingTargetProduct.id);
    const sameProduct =
      explicitlyLinked || isSameCatalogueProductForPoLine(existingTargetProduct, po, targetLine, normSku);
    if (!sameProduct) {
      throw new Error(
        `SKU_CONFLICT: Internal SKU "${normSku}" already belongs to catalogue product ${existingTargetProduct.internal_sku} (${existingTargetProduct.name}). Link that existing product or enter a unique Internal SKU.`,
      );
    }
  }

  // Locate any obsolete placeholder catalogue product (e.g. prod-sku_NEW) created for this placeholder line
  const obsoleteCandidates: CatalogueProduct[] = [];
  if (targetLine.product_id) {
    const linked = existingCatalogue.find((p) => p.id === targetLine.product_id);
    if (linked && isNewSkuPlaceholder(linked.internal_sku)) obsoleteCandidates.push(linked);
  }
  if (isNewSkuPlaceholder(oldInternalSku)) {
    const oldNorm = normalizeSku(oldInternalSku);
    const byOldSku = existingCatalogue.find(
      (p) =>
        isNewSkuPlaceholder(p.internal_sku) &&
        normalizeSku(p.normalized_sku || p.internal_sku) === oldNorm &&
        !obsoleteCandidates.some((c) => c.id === p.id),
    );
    if (byOldSku) obsoleteCandidates.push(byOldSku);
  }
  const obsoletePlaceholderProd = obsoleteCandidates[0] || null;

  let resolvedProductId: string | null = existingTargetProduct?.id || null;
  let catalogueMode: 'created' | 'updated' | 'skipped_unconfirmed' = 'skipped_unconfirmed';
  let cleanedPlaceholderProductId: string | null = null;

  // 2. If PO is confirmed, reconcile Master Catalogue & deterministic price_history without duplicating
  if (isConfirmedPurchaseOrder(po)) {
    let preservedRecordedAt = now;
    let hadExistingPriceHistoryForLine = false;
    let deletedPlaceholderPriceHistory = false;

    try {
      const existingPhSnap = await getDoc(phRef);
      if (existingPhSnap.exists()) {
        hadExistingPriceHistoryForLine = true;
        const phData = existingPhSnap.data() as Record<string, unknown>;
        if (typeof phData.recorded_at === 'string' && phData.recorded_at.trim()) {
          preservedRecordedAt = phData.recorded_at;
        }
        const phSku = String(phData.internal_sku || '');
        const phProdId = String(phData.product_id || '');
        const needsPhReplace =
          isNewSkuPlaceholder(phSku) ||
          normalizeSku(phSku) !== normSku ||
          Boolean(obsoletePlaceholderProd && phProdId === obsoletePlaceholderProd.id);
        if (needsPhReplace && isAdmin) {
          // `price_history` is append-only (update: false, admin delete: true); replace the exact deterministic doc ID
          await deleteDoc(phRef);
          deletedPlaceholderPriceHistory = true;
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `price_history/${phId}`);
    }

    const effectiveSupplierSku = (targetLine.supplier_sku || trimmedTarget || '').trim();
    const unitPriceStr = String(targetLine.unit_price || '0.00');
    const numericPrice = Number(unitPriceStr);
    const numericQty = Math.max(0, Number(targetLine.quantity || 0));

    let syncedProduct: CatalogueProduct | null = null;
    const safeCurrency: CurrencyCode =
      po.currency === 'NZD' || po.currency === 'CNY' ? po.currency : 'USD';

    try {
      const idxSnap = await getDoc(idxRef);
      const phSnap = await getDoc(phRef);

      let targetProdId =
        (existingTargetProduct?.id || '') ||
        (idxSnap.exists() ? String(idxSnap.data()?.product_id || '') : '') ||
        deterministicProdId;

      let prodRef = doc(db, 'products', targetProdId);
      let prodSnap = await getDoc(prodRef);

      if (!prodSnap.exists() && existingTargetProduct && existingTargetProduct.id !== targetProdId) {
        targetProdId = existingTargetProduct.id;
        prodRef = doc(db, 'products', targetProdId);
        prodSnap = await getDoc(prodRef);
      }

      if (!prodSnap.exists()) {
        const initialMappings = effectiveSupplierSku
          ? [
              {
                supplier_id: po.supplier_id,
                supplier_name: supplierName || po.supplier_id,
                supplier_sku: effectiveSupplierSku,
                introduced_at: preservedRecordedAt,
                active: true,
                last_unit_price: unitPriceStr,
                currency: safeCurrency,
                source_ref: po.reference,
                confirmed_by: actorName,
                specs_note: targetLine.specifications || obsoletePlaceholderProd?.specifications || undefined,
                specs_mismatch_pending: false,
              },
            ]
          : [];

        const newProduct: CatalogueProduct = {
          id: targetProdId,
          internal_sku: normSku,
          normalized_sku: normSku,
          supplier_sku: effectiveSupplierSku,
          name: (targetLine.name || obsoletePlaceholderProd?.name || normSku).trim(),
          category: obsoletePlaceholderProd?.category,
          description: obsoletePlaceholderProd?.description,
          specifications: targetLine.specifications || obsoletePlaceholderProd?.specifications || undefined,
          photo: targetLine.product_image || obsoletePlaceholderProd?.photo || null,
          supplier_id: po.supplier_id || null,
          supplier_ids: po.supplier_id ? [po.supplier_id] : [],
          supplier_sku_mappings: initialMappings,
          unit: targetLine.unit || obsoletePlaceholderProd?.unit || 'pcs',
          default_currency: safeCurrency,
          last_unit_price: unitPriceStr,
          last_price_source: po.reference,
          last_price_date: preservedRecordedAt.slice(0, 10),
          last_lead_time: targetLine.lead_time || obsoletePlaceholderProd?.last_lead_time || undefined,
          moq: targetLine.moq || obsoletePlaceholderProd?.moq || undefined,
          units_per_carton: Math.max(1, Number(targetLine.units_per_carton) || obsoletePlaceholderProd?.units_per_carton || 1),
          carton_dimensions: targetLine.carton_dimensions || obsoletePlaceholderProd?.carton_dimensions || undefined,
          carton_cbm: String(targetLine.carton_cbm || obsoletePlaceholderProd?.carton_cbm || '0.0000'),
          carton_gross_kg: String(targetLine.carton_gross_kg || obsoletePlaceholderProd?.carton_gross_kg || '0.00'),
          carton_net_kg: String(targetLine.carton_net_kg || obsoletePlaceholderProd?.carton_net_kg || '0.00'),
          hs_code: targetLine.hs_code || obsoletePlaceholderProd?.hs_code || undefined,
          country_of_origin: targetLine.country_of_origin || obsoletePlaceholderProd?.country_of_origin || undefined,
          creation_source: 'Confirmed PO',
          purchase_summary: {
            first_purchase_date: preservedRecordedAt,
            latest_purchase_date: preservedRecordedAt,
            first_purchase_price: unitPriceStr,
            latest_purchase_price: unitPriceStr,
            lowest_purchase_price: unitPriceStr,
            average_purchase_price: unitPriceStr,
            weighted_average_purchase_price: unitPriceStr,
            purchase_currency: safeCurrency,
            total_purchased_qty: numericQty,
            confirmed_po_count: 1,
            last_supplier_id: po.supplier_id,
            last_supplier_name: supplierName || po.supplier_id,
            last_supplier_sku: effectiveSupplierSku,
            last_po_ref: po.reference,
            last_rfq_ref: targetLine.source_rfq_ref || undefined,
          },
          status: 'Active',
          created_at: obsoletePlaceholderProd?.created_at || preservedRecordedAt,
          updated_at: now,
        };

        try {
          await setDoc(prodRef, {
            ...sanitizeProductForFirestore(newProduct),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `products/${targetProdId}`);
        }

        const existingIdx = idxSnap.exists() ? (idxSnap.data() as Record<string, unknown>) : null;
        try {
          await setDoc(idxRef, {
            id: skuKey,
            normalized_sku: normSku,
            internal_sku: normSku,
            product_id: targetProdId,
            created_at:
              existingIdx && typeof existingIdx.created_at === 'string' && existingIdx.created_at.trim()
                ? existingIdx.created_at.trim().slice(0, 64)
                : now,
            updated_at: now,
            createdAt: existingIdx?.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `sku_index/${skuKey}`);
        }

        if (!phSnap.exists() && Number.isFinite(numericPrice) && numericPrice > 0) {
          try {
            await setDoc(
              phRef,
              stripUndefined({
                id: phId,
                product_id: targetProdId,
                internal_sku: normSku,
                supplier_sku: effectiveSupplierSku.slice(0, 80),
                supplier_id: po.supplier_id || null,
                supplier_name: (supplierName || po.supplier_id || 'Supplier').slice(0, 160),
                currency: safeCurrency,
                unit_price: (unitPriceStr || '0').trim().slice(0, 32) || '0',
                quantity: String(numericQty).slice(0, 32),
                po_id: String(po.id).slice(0, 128),
                rfq_ref: targetLine.source_rfq_ref ? String(targetLine.source_rfq_ref).slice(0, 120) : undefined,
                confirmed_po: true,
                source_type: 'PO',
                source_ref: (po.reference || po.id || 'PO').slice(0, 120),
                recorded_at: String(preservedRecordedAt || now).trim().slice(0, 64) || now,
                createdAt: serverTimestamp(),
              }),
            );
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, `price_history/${phId}`);
          }
        }

        resolvedProductId = targetProdId;
        catalogueMode = 'created';
        syncedProduct = newProduct;
      } else {
        // Existing product (same product or explicitly linked) -> reconcile without duplicating purchase counts
        const existingProd = prodSnap.data() as CatalogueProduct;
        const currentMappings = Array.isArray(existingProd.supplier_sku_mappings)
          ? [...existingProd.supplier_sku_mappings]
          : existingProd.supplier_id && existingProd.supplier_sku
          ? [
              {
                supplier_id: existingProd.supplier_id,
                supplier_name: existingProd.supplier_id,
                supplier_sku: existingProd.supplier_sku,
                introduced_at: existingProd.created_at || now,
                active: true,
                last_unit_price: existingProd.last_unit_price,
                currency: existingProd.default_currency,
                source_ref: existingProd.last_price_source || 'Catalogue',
              },
            ]
          : [];

        const mapResult = upsertSupplierSkuMapping({
          existingMappings: currentMappings,
          supplierId: po.supplier_id,
          supplierName: supplierName || po.supplier_id,
          supplierSku: effectiveSupplierSku || existingProd.supplier_sku || '',
          unitPrice: unitPriceStr,
          currency: safeCurrency,
          sourceRef: po.reference,
          confirmedBy: actorName,
          existingProductName: existingProd.name,
          incomingProductName: targetLine.name,
          existingSpecs: existingProd.specifications || existingProd.description,
          incomingSpecs: targetLine.specifications,
          nowIso: preservedRecordedAt,
        });

        const nextSupplierIds = Array.from(
          new Set([
            ...(existingProd.supplier_ids || []),
            ...(existingProd.supplier_id ? [existingProd.supplier_id] : []),
            ...(po.supplier_id ? [po.supplier_id] : []),
          ]),
        ).slice(0, 50);

        const prevSummary = existingProd.purchase_summary || {};
        const alreadyCountedPo =
          hadExistingPriceHistoryForLine ||
          deletedPlaceholderPriceHistory ||
          prevSummary.last_po_ref === po.reference;
        const shouldIncrementPurchaseStats = !phSnap.exists() && !alreadyCountedPo;
        const nextTotalQty = shouldIncrementPurchaseStats
          ? Number(prevSummary.total_purchased_qty || 0) + numericQty
          : Math.max(numericQty, Number(prevSummary.total_purchased_qty || 0));
        const nextPoCount = shouldIncrementPurchaseStats
          ? Number(prevSummary.confirmed_po_count || 0) + 1
          : Math.max(1, Number(prevSummary.confirmed_po_count || 1));

        const mergedProduct: CatalogueProduct = {
          ...existingProd,
          id: targetProdId,
          internal_sku: existingProd.internal_sku,
          normalized_sku: normalizeSku(existingProd.internal_sku),
          supplier_sku:
            existingProd.supplier_id === po.supplier_id && effectiveSupplierSku
              ? effectiveSupplierSku
              : existingProd.supplier_sku || effectiveSupplierSku,
          supplier_id: existingProd.supplier_id || po.supplier_id || null,
          supplier_ids: nextSupplierIds,
          supplier_sku_mappings: mapResult.mappings,
          photo: existingProd.photo || targetLine.product_image || obsoletePlaceholderProd?.photo || null,
          specifications: existingProd.specifications || targetLine.specifications,
          carton_dimensions: existingProd.carton_dimensions || targetLine.carton_dimensions,
          hs_code: existingProd.hs_code || targetLine.hs_code,
          country_of_origin: existingProd.country_of_origin || targetLine.country_of_origin,
          last_lead_time: targetLine.lead_time || existingProd.last_lead_time,
          moq: targetLine.moq || existingProd.moq,
          last_unit_price: Number.isFinite(numericPrice) && numericPrice > 0 ? unitPriceStr : existingProd.last_unit_price,
          default_currency: safeCurrency || existingProd.default_currency,
          last_price_source: po.reference,
          last_price_date: preservedRecordedAt.slice(0, 10),
          purchase_summary: {
            ...prevSummary,
            first_purchase_date: prevSummary.first_purchase_date || preservedRecordedAt,
            latest_purchase_date: prevSummary.latest_purchase_date || preservedRecordedAt,
            first_purchase_price: prevSummary.first_purchase_price || unitPriceStr,
            latest_purchase_price: unitPriceStr,
            purchase_currency: safeCurrency,
            total_purchased_qty: nextTotalQty,
            confirmed_po_count: nextPoCount,
            last_supplier_id: po.supplier_id,
            last_supplier_name: supplierName || po.supplier_id,
            last_supplier_sku: effectiveSupplierSku,
            last_po_ref: po.reference,
            last_rfq_ref: targetLine.source_rfq_ref || prevSummary.last_rfq_ref,
          },
          updated_at: now,
        };

        const existingProdRaw = prodSnap.data() as Record<string, unknown>;
        const sanitized = sanitizeProductForFirestore(mergedProduct);

        try {
          await setDoc(prodRef, {
            ...sanitized,
            id: targetProdId,
            created_at:
              typeof existingProd.created_at === 'string' && existingProd.created_at.trim()
                ? existingProd.created_at.trim().slice(0, 64)
                : now,
            createdAt: existingProdRaw.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `products/${targetProdId}`);
        }

        if (!idxSnap.exists()) {
          try {
            await setDoc(idxRef, {
              id: skuKey,
              normalized_sku: normSku,
              internal_sku: existingProd.internal_sku,
              product_id: targetProdId,
              created_at:
                typeof existingProd.created_at === 'string' && existingProd.created_at.trim()
                  ? existingProd.created_at.trim().slice(0, 64)
                  : now,
              updated_at: now,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, `sku_index/${skuKey}`);
          }
        }

        if (!phSnap.exists() && Number.isFinite(numericPrice) && numericPrice > 0) {
          try {
            await setDoc(
              phRef,
              stripUndefined({
                id: phId,
                product_id: targetProdId,
                internal_sku: normalizeSku(existingProd.internal_sku),
                supplier_sku: effectiveSupplierSku.slice(0, 80),
                supplier_id: po.supplier_id || null,
                supplier_name: (supplierName || po.supplier_id || 'Supplier').slice(0, 160),
                currency: safeCurrency,
                unit_price: (unitPriceStr || '0').trim().slice(0, 32) || '0',
                quantity: String(numericQty).slice(0, 32),
                po_id: String(po.id).slice(0, 128),
                rfq_ref: targetLine.source_rfq_ref ? String(targetLine.source_rfq_ref).slice(0, 120) : undefined,
                confirmed_po: true,
                source_type: 'PO',
                source_ref: (po.reference || po.id || 'PO').slice(0, 120),
                recorded_at: String(preservedRecordedAt || now).trim().slice(0, 64) || now,
                createdAt: serverTimestamp(),
              }),
            );
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, `price_history/${phId}`);
          }
        }

        resolvedProductId = targetProdId;
        catalogueMode = 'updated';
        syncedProduct = mergedProduct;
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('{"error":')) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, `products/repair_${normSku}`);
    }

    if (syncedProduct) {
      await syncSupplierProductsForMasterProduct(syncedProduct);
    }

    // 3. Remove obsolete placeholder product ("NEW" / "New SKU") if admin & distinct from resolved product
    if (
      isAdmin &&
      obsoletePlaceholderProd &&
      obsoletePlaceholderProd.id !== resolvedProductId &&
      isNewSkuPlaceholder(obsoletePlaceholderProd.internal_sku)
    ) {
      const oldSkuKey = skuIndexDocId(obsoletePlaceholderProd.internal_sku);
      const oldSupplierIds = collectDistinctProductSupplierIds(obsoletePlaceholderProd);
      for (const sid of oldSupplierIds) {
        const spId = supplierProductDocId(sid, obsoletePlaceholderProd.id);
        if (!spId) continue;
        try {
          const spSnap = await getDoc(doc(db, 'supplier_products', spId));
          if (spSnap.exists()) {
            await deleteDoc(doc(db, 'supplier_products', spId));
          }
        } catch (err) {
          console.warn(`Could not delete obsolete placeholder supplier_products/${spId}:`, err);
        }
      }
      if (oldSkuKey && oldSkuKey !== skuKey) {
        try {
          const oldIdxSnap = await getDoc(doc(db, 'sku_index', oldSkuKey));
          if (oldIdxSnap.exists() && String(oldIdxSnap.data()?.product_id || '') === obsoletePlaceholderProd.id) {
            await deleteDoc(doc(db, 'sku_index', oldSkuKey));
          }
        } catch (err) {
          console.warn(`Could not delete obsolete placeholder sku_index/${oldSkuKey}:`, err);
        }
      }
      try {
        await deleteDoc(doc(db, 'products', obsoletePlaceholderProd.id));
        cleanedPlaceholderProductId = obsoletePlaceholderProd.id;
      } catch (err) {
        console.warn(`Could not delete obsolete placeholder products/${obsoletePlaceholderProd.id}:`, err);
      }
    }
  }

  // 4. Update the PO line IN PLACE — preserving line.id and ALL shipment/claim links
  const finalInternalSku = existingTargetProduct ? existingTargetProduct.internal_sku : normSku;
  const updatedLines = lines.map((l) =>
    l.id === lineId
      ? {
          ...l,
          internal_sku: finalInternalSku,
          product_id: resolvedProductId || l.product_id,
        }
      : l,
  );
  const stillHasPlaceholders = updatedLines.some((l) => isNewSkuPlaceholder(l.internal_sku));
  const poUpdatePatch: Record<string, unknown> = {
    po_lines: updatedLines,
    updated_at: now,
  };
  if (isConfirmedPurchaseOrder(po) && !stillHasPlaceholders) {
    poUpdatePatch.catalogue_synced_at = now;
  }
  await updateRecordInFirestore(po.id, poUpdatePatch);

  // 5. Also keep source RFQ line consistent if it still has a placeholder SKU (non-fatal)
  let updatedSourceRfq = false;
  if (targetLine.source_rfq_id && targetLine.source_rfq_line_id) {
    const sourceRfq = allRecords.find((r) => r.kind === 'RFQ' && r.id === targetLine.source_rfq_id);
    const rfqLine = sourceRfq?.rfq_lines?.find((rl) => rl.id === targetLine.source_rfq_line_id);
    if (sourceRfq && rfqLine && isNewSkuPlaceholder(rfqLine.internal_sku)) {
      try {
        const nextRfqLines = (sourceRfq.rfq_lines || []).map((rl) =>
          rl.id === targetLine.source_rfq_line_id
            ? {
                ...rl,
                internal_sku: finalInternalSku,
                product_id: resolvedProductId || rl.product_id,
              }
            : rl,
        );
        await updateRecordInFirestore(sourceRfq.id, {
          rfq_lines: nextRfqLines,
          updated_at: now,
        });
        updatedSourceRfq = true;
      } catch (err) {
        console.warn(`Could not backfill source RFQ ${sourceRfq.reference} placeholder SKU:`, err);
      }
    }
  }

  return {
    repaired: true,
    poId: po.id,
    poRef: po.reference,
    lineId: targetLine.id,
    oldInternalSku,
    newInternalSku: finalInternalSku,
    productId: resolvedProductId,
    catalogueMode,
    cleanedPlaceholderProductId,
    updatedSourceRfq,
  };
}

// =============================================================================
// V2.3 ADMIN-ONLY AUDITED TEST / DUMMY DATA CLEANUP
// =============================================================================

const CLEANUP_DELETE_ORDER: CleanupCandidate['collection'][] = [
  'allocations',
  'custom_docs',
  'payment_installments',
  'shipment_expenses',
  'sku_landed_cost_history',
  'landed_cost_sheets',
  'supplier_credits',
  'claim_replacements',
  'freight_quotes',
  'alerts',
  'messages',
  'activity',
  'price_history',
  'records',
];

/**
 * Permanently deletes ONLY the administrator-confirmed test/demonstration records
 * in strict child-before-parent referential order. Never touches `profiles`,
 * `access_requests`, `suppliers`, `products`, `sku_index`, or protected security audit logs.
 */
export async function executeAdminTestDataCleanupInFirestore(
  candidates: CleanupCandidate[],
): Promise<{ deletedCount: number; deletedByCollection: Record<string, number> }> {
  const deletedByCollection: Record<string, number> = {};
  let deletedCount = 0;

  for (const colName of CLEANUP_DELETE_ORDER) {
    const items = candidates.filter((c) => c.collection === colName);
    if (items.length === 0) continue;

    const CONCURRENCY = 5;
    for (let i = 0; i < items.length; i += CONCURRENCY) {
      await Promise.all(
        items.slice(i, i + CONCURRENCY).map(async (item) => {
          const path = `${item.collection}/${item.id}`;
          try {
            await deleteDoc(doc(db, item.collection, item.id));
            if (item.collection === 'records' && item.id.startsWith('rec-rfq-')) {
              const targetRef = doc(db, 'rfq_private_targets', item.id);
              const targetSnap = await getDoc(targetRef);
              if (targetSnap.exists()) {
                await deleteDoc(targetRef);
              }
            }
            deletedCount += 1;
            deletedByCollection[item.collection] = (deletedByCollection[item.collection] || 0) + 1;
          } catch (error) {
            handleFirestoreError(error, OperationType.DELETE, path);
          }
        }),
      );
    }
  }

  return { deletedCount, deletedByCollection };
}

