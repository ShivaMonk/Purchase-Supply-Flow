export type BaseRole = 'importer' | 'employee' | 'supplier';
export type TeamRole = 'admin' | 'purchasing' | 'accounts' | 'sales' | 'logistics';

export type PermissionKey =
  | 'team'
  | 'suppliers'
  | 'orders'
  | 'approve'
  | 'production'
  | 'confirm'
  | 'shipping'
  | 'customs'
  | 'payment_view'
  | 'payment_write'
  | 'receipt'
  | 'payment_confirm'
  | 'claims'
  | 'quote'
  | 'chat'
  | 'files';

export type CurrencyCode = 'USD' | 'NZD' | 'CNY';

export type FreightMode = 'Container' | 'Air Freight';

export type RecordKind = 'PO' | 'RFQ' | 'Shipment' | 'Payment' | 'Claim' | 'Product';

export interface UserProfile {
  id: string;
  role: BaseRole;
  name: string;
  email?: string;
  supplier_id?: string | null;
  team_role: TeamRole;
  permissions: Partial<Record<PermissionKey, boolean>>;
  password_set?: boolean;
  user_password?: string;
  approval_status?: 'pending_approval' | 'approved' | 'rejected';
  country?: string;
  timezone?: string;
  updated_at?: string;
}

export interface Supplier {
  id: string;
  name: string;
  country: string;
  email: string;
  updated_at?: string;
}

export interface CatalogueProduct {
  id: string;
  internal_sku: string;
  supplier_sku: string;
  name: string;
  description?: string;
  supplier_id: string | null;
  unit: string;
  default_currency: CurrencyCode;
  last_unit_price: string; // exact decimal string
  last_price_source?: string;
  last_price_date?: string;
  units_per_carton: number;
  carton_cbm: string; // 4 decimals
  carton_gross_kg: string; // 2 decimals
  carton_net_kg: string; // 2 decimals
  status: 'Active' | 'Inactive';
  created_at: string;
  updated_at: string;
}

export interface PriceHistoryEntry {
  id: string;
  product_id?: string | null;
  internal_sku: string;
  supplier_sku?: string;
  supplier_id?: string | null;
  currency: CurrencyCode;
  unit_price: string;
  source_type: 'Catalogue' | 'RFQ' | 'PO';
  source_ref: string;
  recorded_at: string;
}

export interface RFQLine {
  id: string;
  internal_sku: string;
  supplier_sku: string;
  product_id?: string | null;
  description: string;
  quantity: string;
  unit: string;
  target?: string; // hidden from suppliers
  price?: string; // supplier unit price
  lead_time?: string;
  units_per_carton: number;
  carton_cbm: string;
  carton_gross_kg: string;
  carton_net_kg: string;
  approval_status: 'Pending' | 'Approved' | 'Rejected' | 'Negotiate';
  approved_qty?: string;
  approved_by?: string;
  approved_at?: string;
  negotiation_note?: string;
  counter_offer_price?: string;
  consolidated_po_id?: string | null;
  previous_unit_price?: string;
  previous_price_ref?: string;
  product_image?: MediaAttachment | null;
}

export interface POLine {
  id: string;
  po_id: string;
  line_no: number;
  source_rfq_id?: string | null;
  source_rfq_ref?: string | null;
  source_rfq_line_id?: string | null;
  product_id?: string | null;
  internal_sku: string;
  supplier_sku: string;
  name: string;
  quantity: string;
  unit: string;
  unit_price: string;
  units_per_carton: number;
  cartons_override?: number | null;
  carton_cbm: string;
  carton_gross_kg: string;
  carton_net_kg: string;
  supplier_confirmed: boolean;
  supplier_confirmed_by?: string;
  supplier_confirmed_at?: string;
  importer_confirmed: boolean;
  importer_confirmed_by?: string;
  importer_confirmed_at?: string;
  remarks?: string;
}

export interface ContainerRecord {
  id: string;
  shipment_id: string;
  container_no: string;
  size: string;
  booking_no?: string;
  seal_no?: string;
  bill_of_lading?: string;
  max_cbm: number;
  max_kg: number;
  importer_confirmed?: boolean;
  supplier_confirmed?: boolean;
}

export interface AccessRequest {
  uid: string;
  email: string;
  name: string;
  requested_side: 'importer' | 'supplier';
  company_note: string;
  country: string;
  timezone: string;
  status: 'pending' | 'approved' | 'rejected';
  review_note?: string;
  reviewed_by?: string;
}

export interface ShipmentAllocation {
  id: string;
  shipment_id: string;
  supplier_id?: string;
  freight_mode?: FreightMode;
  container_id?: string | null;
  po_id: string;
  po_line_id: string;
  allocated_qty: string;
  cartons: number;
  cbm: string;
  gross_kg: string;
  net_kg: string;
  created_by: string;
  created_at: string;
}

export interface ActivityEntry {
  id: string;
  happened_at: string;
  actor_id: string;
  actor_name: string;
  actor_role: string;
  actor_country?: string;
  actor_timezone?: string;
  actor_local_datetime?: string;
  supplier_id?: string;
  entity_type: 'Catalogue' | 'RFQ' | 'PO' | 'Shipment' | 'Document' | 'Payment' | 'Claim' | 'Team';
  entity_id: string;
  entity_ref: string;
  action: string;
  summary: string;
}

export interface MediaAttachment {
  id: string;
  name: string;
  mime_type: string;
  kind: 'image' | 'video' | 'file';
  size_bytes: number;
  url: string;
}

export type CustomDocCategory =
  | 'Draft Bill of Lading'
  | 'Final Bill of Lading'
  | 'Commercial Invoice'
  | 'Packing List'
  | 'Certificate of Origin'
  | 'Fumigation Certificate'
  | 'Inspection / Phytosanitary'
  | 'Export Customs Declaration'
  | 'Insurance Certificate'
  | 'Other';

export interface CustomDocument {
  id: string;
  record_id: string;
  supplier_id: string;
  doc_category: CustomDocCategory;
  doc_title: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  data_url?: string;
  uploaded_by: string;
  uploaded_role: string;
  uploaded_at: string;
  review_status: 'Uploaded' | 'Under Review' | 'Approved' | 'Corrections Requested';
  review_notes?: string;
  auto_generated?: boolean;
}

export interface PaymentInstallment {
  id: string;
  payment_record_id: string;
  po_id?: string;
  supplier_id: string;
  payment_ref: string;
  paid_on: string;
  method: string;
  currency: CurrencyCode;
  amount: string;
  notes?: string;
  confirmation_images: MediaAttachment[];
  recorded_by: string;
  recorded_at: string;
  supplier_confirmed?: boolean;
  supplier_confirmed_by?: string;
  supplier_confirmed_at?: string;
}

export type FreightQuoteStatus = 'Quoted' | 'Negotiating' | 'Accepted' | 'Declined';

export interface FreightQuote {
  id: string;
  quote_ref: string;
  supplier_id: string;
  freight_mode: FreightMode;
  container_size?: string;
  carrier_name: string;
  pol: string;
  pod: string;
  currency: CurrencyCode;
  quoted_price: string;
  sailing_days?: number | null;
  eta?: string;
  valid_until?: string;
  linked_po_id?: string | null;
  notes?: string;
  status: FreightQuoteStatus;
  counter_offer_price?: string;
  negotiation_note?: string;
  quoted_by: string;
  quoted_at: string;
  reviewed_by?: string;
  reviewed_at?: string;
  booked_shipment_id?: string | null;
  updated_at: string;
}

export type ClaimOutcome = 'Credit Added' | 'Replacement Issued' | 'Declined';

export interface SFRecord {
  id: string;
  kind: RecordKind;
  reference: string;
  title: string;
  supplier_id: string;
  status: string;
  currency: CurrencyCode;
  progress: number;
  amount: string;
  due?: string;
  eta?: string;
  details?: string;
  sf21_source?: string | null;
  sf21_purchase_order?: string | null;
  freight_mode?: FreightMode;
  carrier_name?: string;
  tracking_number?: string;
  flight_number?: string;
  incoterms?: string;
  vessel?: string;
  vessel_imo?: string;
  vessel_mmsi?: string;
  voyage?: string;
  pol?: string;
  pod?: string;
  consignee?: string;
  notify_party?: string;
  importer_confirmed?: boolean;
  importer_confirmed_by?: string;
  importer_confirmed_at?: string;
  supplier_confirmed?: boolean;
  supplier_confirmed_by?: string;
  supplier_confirmed_at?: string;
  draft_bl_number?: string;
  draft_bl_generated_at?: string;
  claim_category?: string;
  priority?: 'Low' | 'Medium' | 'High' | 'Critical';
  claim_attachments?: MediaAttachment[];
  claim_outcome?: ClaimOutcome;
  claim_outcome_amount?: string;
  claim_outcome_ref?: string;
  claim_outcome_notes?: string;
  claim_outcome_by?: string;
  claim_outcome_at?: string;
  created_at: string;
  updated_at: string;
  rfq_lines?: RFQLine[];
  po_lines?: POLine[];
  containers?: ContainerRecord[];
}

export interface AlertItem {
  id: string;
  record_id: string;
  supplier_id?: string;
  user_id: string;
  body: string;
  seen: boolean;
  created_at: string;
}

export interface MessageItem {
  id: string;
  record_id: string;
  supplier_id?: string;
  author_id: string;
  author_name: string;
  body: string;
  attachments?: MediaAttachment[];
  created_at: string;
}

export interface InvoiceMeta {
  invoice_no: string;
  invoice_date: string;
  incoterms: string;
  payment_terms: string;
  pol: string;
  pod: string;
  consignee: string;
}
