import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  INITIAL_ACTIVITY,
  INITIAL_ALERTS,
  INITIAL_ALLOCATIONS,
  INITIAL_CUSTOM_DOCS,
  INITIAL_MESSAGES,
  INITIAL_PAYMENT_INSTALLMENTS,
  INITIAL_PRICE_HISTORY,
  INITIAL_PRODUCTS,
  INITIAL_RECORDS,
  INITIAL_SUPPLIERS,
} from './seedData';
import type {
  AccessRequest,
  ActivityEntry,
  AlertItem,
  BaseRole,
  CatalogueProduct,
  CustomDocument,
  FreightQuote,
  MediaAttachment,
  MessageItem,
  PaymentInstallment,
  PermissionKey,
  PriceHistoryEntry,
  SFRecord,
  ShipmentAllocation,
  Supplier,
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
  if (rec.freight_mode !== undefined) cleaned.freight_mode = rec.freight_mode;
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
  if (rec.claim_attachments !== undefined) {
    cleaned.claim_attachments = rec.claim_attachments.slice(0, 20).map(sanitizeAttachmentForFirestore);
  }
  if (rec.claim_outcome !== undefined) cleaned.claim_outcome = rec.claim_outcome;
  if (rec.claim_outcome_amount !== undefined) cleaned.claim_outcome_amount = String(rec.claim_outcome_amount).slice(0, 32);
  if (rec.claim_outcome_ref !== undefined) cleaned.claim_outcome_ref = rec.claim_outcome_ref.slice(0, 120);
  if (rec.claim_outcome_notes !== undefined) cleaned.claim_outcome_notes = rec.claim_outcome_notes.slice(0, 2000);
  if (rec.claim_outcome_by !== undefined) cleaned.claim_outcome_by = rec.claim_outcome_by.slice(0, 120);
  if (rec.claim_outcome_at !== undefined) cleaned.claim_outcome_at = rec.claim_outcome_at.slice(0, 64);
  if (rec.rfq_lines !== undefined) {
    cleaned.rfq_lines = rec.rfq_lines.slice(0, 250).map((line) =>
      stripUndefined({
        ...line,
        product_image: line.product_image ? sanitizeAttachmentForFirestore(line.product_image) : null,
      }),
    );
  }
  if (rec.po_lines !== undefined) {
    cleaned.po_lines = rec.po_lines.slice(0, 500).map((l) => stripUndefined(l));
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

export async function saveProductInFirestore(product: CatalogueProduct, isUpdate: boolean): Promise<void> {
  const path = `products/${product.id}`;
  const base = stripUndefined({
    id: product.id,
    internal_sku: product.internal_sku.slice(0, 80),
    supplier_sku: (product.supplier_sku || '').slice(0, 80),
    name: product.name.slice(0, 200),
    description: product.description ? product.description.slice(0, 1000) : undefined,
    supplier_id: product.supplier_id || null,
    unit: (product.unit || 'pcs').slice(0, 32),
    default_currency: product.default_currency,
    last_unit_price: String(product.last_unit_price || '0').slice(0, 32),
    last_price_source: product.last_price_source?.slice(0, 80),
    last_price_date: product.last_price_date?.slice(0, 40),
    units_per_carton: Math.max(1, Number(product.units_per_carton || 1)),
    carton_cbm: String(product.carton_cbm || '0.0000').slice(0, 32),
    carton_gross_kg: String(product.carton_gross_kg || '0.00').slice(0, 32),
    carton_net_kg: String(product.carton_net_kg || '0.00').slice(0, 32),
    status: product.status,
    created_at: product.created_at,
    updated_at: product.updated_at,
  });

  try {
    if (isUpdate) {
      const { id: _id, created_at: _c, ...updateFields } = base;
      await updateDoc(doc(db, 'products', product.id), {
        ...updateFields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'products', product.id), {
        ...base,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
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
              currency: e.currency,
              unit_price: String(e.unit_price).slice(0, 32),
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

export async function updateRecordInFirestore(
  recordId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const path = `records/${recordId}`;
  const cleanedPatch: Record<string, unknown> = stripUndefined({ ...patch });
  if (Array.isArray(cleanedPatch.rfq_lines)) {
    cleanedPatch.rfq_lines = (cleanedPatch.rfq_lines as Array<Record<string, unknown>>)
      .slice(0, 250)
      .map((line) =>
        stripUndefined({
          ...line,
          product_image: line.product_image
            ? sanitizeAttachmentForFirestore(line.product_image as MediaAttachment)
            : null,
        }),
      );
  }
  if (Array.isArray(cleanedPatch.po_lines)) {
    cleanedPatch.po_lines = (cleanedPatch.po_lines as Array<Record<string, unknown>>)
      .slice(0, 500)
      .map((line) => stripUndefined(line));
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

export async function deleteAllocationInFirestore(allocationId: string): Promise<void> {
  const path = `allocations/${allocationId}`;
  try {
    await deleteDoc(doc(db, 'allocations', allocationId));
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
        notes: inst.notes?.slice(0, 1000),
        confirmation_images: (inst.confirmation_images || []).slice(0, 10).map(sanitizeAttachmentForFirestore),
        recorded_by: inst.recorded_by.slice(0, 120),
        recorded_at: inst.recorded_at,
        supplier_confirmed: Boolean(inst.supplier_confirmed),
        supplier_confirmed_by: inst.supplier_confirmed_by?.slice(0, 120),
        supplier_confirmed_at: inst.supplier_confirmed_at,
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
    await updateDoc(doc(db, 'payment_installments', installmentId), {
      supplier_confirmed: true,
      supplier_confirmed_by: confirmedBy.slice(0, 120),
      supplier_confirmed_at: confirmedAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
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
        actor_country: entry.actor_country?.slice(0, 80),
        actor_timezone: entry.actor_timezone?.slice(0, 80),
        actor_local_datetime: entry.actor_local_datetime?.slice(0, 80),
        supplier_id: entry.supplier_id || '',
        entity_type: entry.entity_type,
        entity_id: entry.entity_id,
        entity_ref: (entry.entity_ref || '').slice(0, 160),
        action: entry.action.slice(0, 80),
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
// ADMIN TEST DATA SEEDER (PERSISTS INITIAL V2.2 TEST RECORDS TO FIRESTORE)
// =============================================================================

export interface SeedExistingIds {
  suppliers: Set<string>;
  products: Set<string>;
  priceHistory: Set<string>;
  records: Set<string>;
  allocations: Set<string>;
  customDocs: Set<string>;
  paymentInstallments: Set<string>;
  alerts: Set<string>;
  messages: Set<string>;
  activity: Set<string>;
}

async function commitSeedChunk(
  stepPath: string,
  ops: Array<{ collection: string; id: string; data: Record<string, unknown> }>,
  concurrency: number,
): Promise<number> {
  if (ops.length === 0) return 0;
  let committed = 0;
  // Execute individual setDoc calls in bounded parallel waves rather than a single
  // writeBatch so every document gets its own 1,000-expression and 10-lookup rule budget.
  for (let i = 0; i < ops.length; i += concurrency) {
    const slice = ops.slice(i, i + concurrency);
    const results = await Promise.all(
      slice.map(async (op) => {
        const ref = doc(db, op.collection, op.id);
        try {
          const existingSnap = await getDoc(ref);
          if (existingSnap.exists()) return 0;
          await setDoc(ref, op.data);
          return 1;
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `${stepPath}/${op.id}`);
        }
      }),
    );
    for (const n of results) committed += n;
  }
  return committed;
}

export async function seedSampleTestDataToFirestore(existing?: SeedExistingIds): Promise<number> {
  const recordSupplierMap = new Map<string, string>(
    INITIAL_RECORDS.map((r) => [r.id, r.supplier_id]),
  );

  let totalInserted = 0;

  // Commit in strict parent-before-child order with small batches (<= 4-5 docs each)
  // so every writeBatch stays well below Firestore's 20 security-rule lookup limit.

  // 1. Suppliers (parents for products and operational records)
  const supplierOps = INITIAL_SUPPLIERS
    .filter((s) => !existing?.suppliers.has(s.id))
    .map((s) => ({
      collection: 'suppliers',
      id: s.id,
      data: {
        id: s.id,
        name: s.name,
        country: s.country,
        email: s.email,
        updated_at: s.updated_at || new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    }));
  totalInserted += await commitSeedChunk('seed_test_data/suppliers', supplierOps, 5);

  // 2. Master Products (references suppliers)
  const productOps = INITIAL_PRODUCTS
    .filter((p) => !existing?.products.has(p.id))
    .map((p) => ({
      collection: 'products',
      id: p.id,
      data: stripUndefined({
        ...p,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    }));
  totalInserted += await commitSeedChunk('seed_test_data/products', productOps, 5);

  // 3. Price History
  const priceHistoryOps = INITIAL_PRICE_HISTORY
    .filter((ph) => !existing?.priceHistory.has(ph.id))
    .map((ph) => ({
      collection: 'price_history',
      id: ph.id,
      data: stripUndefined({
        ...ph,
        createdAt: serverTimestamp(),
      }),
    }));
  totalInserted += await commitSeedChunk('seed_test_data/price_history', priceHistoryOps, 5);

  // 4. Operational Records (RFQs, POs, Shipments, Payments, Claims — references suppliers)
  const recordOps = INITIAL_RECORDS
    .filter((rec) => !existing?.records.has(rec.id))
    .map((rec) => ({
      collection: 'records',
      id: rec.id,
      data: {
        ...sanitizeRecordForFirestore(rec),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    }));
  totalInserted += await commitSeedChunk('seed_test_data/records', recordOps, 5);

  // 5. Shipment Allocations (2 existsAfter checks each -> max 4 per batch)
  const allocationOps = INITIAL_ALLOCATIONS
    .filter((alloc) => !existing?.allocations.has(alloc.id))
    .map((alloc) => {
      const supId =
        recordSupplierMap.get(alloc.shipment_id) ||
        recordSupplierMap.get(alloc.po_id) ||
        'sup-pacific-rim';
      return {
        collection: 'allocations',
        id: alloc.id,
        data: stripUndefined({
          ...alloc,
          supplier_id: supId,
          createdAt: serverTimestamp(),
        }),
      };
    });
  totalInserted += await commitSeedChunk('seed_test_data/allocations', allocationOps, 4);

  // 6. Customs Documents & Payment Installments (references records)
  const customDocOps = INITIAL_CUSTOM_DOCS
    .filter((d) => !existing?.customDocs.has(d.id))
    .map((d) => ({
      collection: 'custom_docs',
      id: d.id,
      data: stripUndefined({
        ...d,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    }));
  totalInserted += await commitSeedChunk('seed_test_data/custom_docs', customDocOps, 5);

  const paymentInstallmentOps = INITIAL_PAYMENT_INSTALLMENTS
    .filter((pi) => !existing?.paymentInstallments.has(pi.id))
    .map((pi) => ({
      collection: 'payment_installments',
      id: pi.id,
      data: stripUndefined({
        ...pi,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    }));
  totalInserted += await commitSeedChunk('seed_test_data/payment_installments', paymentInstallmentOps, 5);

  // 7. Alerts, Messages & Activity Log
  const alertOps = INITIAL_ALERTS
    .filter((al) => !existing?.alerts.has(al.id))
    .map((al) => ({
      collection: 'alerts',
      id: al.id,
      data: {
        ...al,
        supplier_id: recordSupplierMap.get(al.record_id) || '',
        createdAt: serverTimestamp(),
      },
    }));
  totalInserted += await commitSeedChunk('seed_test_data/alerts', alertOps, 5);

  const messageOps = INITIAL_MESSAGES
    .filter((msg) => !existing?.messages.has(msg.id))
    .map((msg) => ({
      collection: 'messages',
      id: msg.id,
      data: stripUndefined({
        ...msg,
        supplier_id: recordSupplierMap.get(msg.record_id) || 'sup-pacific-rim',
        createdAt: serverTimestamp(),
      }),
    }));
  totalInserted += await commitSeedChunk('seed_test_data/messages', messageOps, 5);

  const activityOps = INITIAL_ACTIVITY
    .filter((act) => !existing?.activity.has(act.id))
    .map((act) => ({
      collection: 'activity',
      id: act.id,
      data: stripUndefined({
        ...act,
        supplier_id: recordSupplierMap.get(act.entity_id) || '',
        createdAt: serverTimestamp(),
      }),
    }));
  totalInserted += await commitSeedChunk('seed_test_data/activity', activityOps, 5);

  return totalInserted;
}
