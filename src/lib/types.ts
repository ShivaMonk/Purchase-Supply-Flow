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

export type NavPage =
  | 'Dashboard'
  | 'Products'
  | 'RFQs'
  | 'Purchase Orders'
  | 'Shipments'
  | 'Landed Cost'
  | 'Custom Docs'
  | 'Suppliers'
  | 'Payments'
  | 'Claims'
  | 'Supplier Credits'
  | 'Activity History'
  | 'Team'
  | 'Alerts'
  | 'Settings'
  | 'Deliverables & Zip';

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

export type CatalogueCreationSource = 'Manual' | 'CSV Import' | 'Confirmed PO';
export type CatalogueProductStatus = 'Active' | 'Archived' | 'Inactive';

export interface SupplierSkuMapping {
  supplier_id: string;
  supplier_name: string;
  supplier_sku: string;
  introduced_at: string;
  active: boolean;
  last_unit_price?: string;
  currency?: CurrencyCode;
  source_ref?: string;
  confirmed_by?: string;
  specs_note?: string;
  specs_mismatch_pending?: boolean;
  identity_confirmed?: boolean;
  identity_confirmed_by?: string;
  identity_confirmed_at?: string;
}

export interface ProductPurchaseSummary {
  first_purchase_date?: string;
  latest_purchase_date?: string;
  first_purchase_price?: string;
  latest_purchase_price?: string;
  previous_purchase_price?: string;
  lowest_purchase_price?: string;
  average_purchase_price?: string;
  weighted_average_purchase_price?: string;
  purchase_currency?: CurrencyCode;
  fx_basis_note?: string;
  total_purchased_qty?: number;
  confirmed_po_count?: number;
  last_supplier_id?: string | null;
  last_supplier_name?: string;
  last_supplier_sku?: string;
  last_po_ref?: string;
  last_rfq_ref?: string;
  container_history?: string[];
}

export interface CatalogueProduct {
  id: string;
  internal_sku: string;
  normalized_sku?: string;
  supplier_sku: string;
  name: string;
  category?: string;
  description?: string;
  specifications?: string;
  photo?: MediaAttachment | null;
  supplier_id: string | null;
  supplier_ids?: string[];
  supplier_sku_mappings?: SupplierSkuMapping[];
  unit: string;
  default_currency: CurrencyCode;
  last_unit_price: string; // exact decimal string
  last_price_source?: string;
  last_price_date?: string;
  last_lead_time?: string;
  moq?: string;
  units_per_carton: number;
  carton_dimensions?: string;
  carton_cbm: string; // 4 decimals
  carton_gross_kg: string; // 2 decimals
  carton_net_kg: string; // 2 decimals
  hs_code?: string;
  country_of_origin?: string;
  creation_source?: CatalogueCreationSource;
  purchase_summary?: ProductPurchaseSummary;
  status: CatalogueProductStatus;
  archived_at?: string;
  archived_by?: string;
  created_at: string;
  updated_at: string;
}

export interface SupplierProductRecord {
  id: string;
  product_id: string;
  supplier_id: string;
  internal_sku: string;
  normalized_sku?: string;
  supplier_sku: string;
  name: string;
  category?: string;
  description?: string;
  specifications?: string;
  photo?: MediaAttachment | null;
  unit: string;
  default_currency: CurrencyCode;
  last_unit_price: string;
  last_price_source?: string;
  last_price_date?: string;
  last_lead_time?: string;
  moq?: string;
  units_per_carton: number;
  carton_dimensions?: string;
  carton_cbm: string;
  carton_gross_kg: string;
  carton_net_kg: string;
  hs_code?: string;
  country_of_origin?: string;
  creation_source?: CatalogueCreationSource;
  status: CatalogueProductStatus;
  archived_at?: string;
  archived_by?: string;
  created_at: string;
  updated_at: string;
}

export interface PriceHistoryEntry {
  id: string;
  product_id?: string | null;
  internal_sku: string;
  supplier_sku?: string;
  supplier_id?: string | null;
  supplier_name?: string;
  currency: CurrencyCode;
  unit_price: string;
  quantity?: string;
  po_id?: string | null;
  rfq_ref?: string;
  container_ref?: string;
  confirmed_po?: boolean;
  source_type: 'Catalogue' | 'RFQ' | 'PO';
  source_ref: string;
  recorded_at: string;
}

export type POLineStatus =
  | 'PO Confirmed'
  | 'Awaiting Production'
  | 'In Production'
  | 'Production Completed'
  | 'Ready to Ship'
  | 'Partially Allocated'
  | 'Fully Allocated'
  | 'Partially Shipped'
  | 'Fully Shipped'
  | 'Delivered'
  | 'Completed'
  | 'Cancelled';

export type ContainerType =
  | '20ft GP'
  | '40ft GP'
  | '40ft HQ'
  | '45ft HQ'
  | 'LCL'
  | 'Air Freight'
  | 'Custom Shipment';

export type ContainerWorkflowStatus =
  | 'Draft'
  | 'Booked'
  | 'Awaiting Supplier Confirmation'
  | 'Awaiting Importer Confirmation'
  | 'Confirmed'
  | 'Booking Confirmed'
  | 'Loading'
  | 'Loaded'
  | 'Ready for Dispatch'
  | 'In Transit'
  | 'Customs Clearance'
  | 'Arrived'
  | 'Delivered'
  | 'Completed'
  | 'Cancelled';

export interface RFQLine {
  id: string;
  internal_sku: string;
  supplier_sku: string;
  product_id?: string | null;
  description: string;
  specifications?: string;
  packaging_requirements?: string;
  quantity: string;
  unit: string;
  target?: string; // hidden from suppliers
  price?: string; // supplier unit price
  moq?: string;
  lead_time?: string;
  est_completion_date?: string;
  units_per_carton: number;
  carton_dimensions?: string;
  carton_cbm: string;
  carton_gross_kg: string;
  carton_net_kg: string;
  quotation_notes?: string;
  hs_code?: string;
  country_of_origin?: string;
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
  supporting_docs?: MediaAttachment[];
}

export interface RfqPrivateTargetsRecord {
  id: string;
  rfq_id: string;
  targets_by_line_id: Record<string, string>;
  updated_by: string;
  updated_at: string;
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
  specifications?: string;
  product_image?: MediaAttachment | null;
  quantity: string;
  unit: string;
  unit_price: string;
  moq?: string;
  lead_time?: string;
  units_per_carton: number;
  cartons_override?: number | null;
  carton_dimensions?: string;
  carton_cbm: string;
  carton_gross_kg: string;
  carton_net_kg: string;
  hs_code?: string;
  country_of_origin?: string;
  supplier_confirmed: boolean;
  supplier_confirmed_by?: string;
  supplier_confirmed_at?: string;
  importer_confirmed: boolean;
  importer_confirmed_by?: string;
  importer_confirmed_at?: string;
  production_status?: POLineStatus;
  production_progress?: number;
  est_completion_date?: string;
  ready_qty?: string;
  allocated_by_id?: Record<string, number>;
  moved_to_shipments?: boolean;
  ready_date?: string;
  supplier_notes?: string;
  received_qty?: string;
  damaged_qty?: string;
  missing_qty?: string;
  wrong_item_qty?: string;
  receiving_notes?: string;
  received_at?: string;
  received_by?: string;
  remarks?: string;
}

export interface ContainerRecord {
  id: string;
  shipment_id: string;
  container_no: string;
  size: string;
  container_type?: ContainerType;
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
  received_qty?: string;
  damaged_qty?: string;
  missing_qty?: string;
  wrong_item_qty?: string;
  receiving_notes?: string;
  received_by?: string;
  received_at?: string;
  created_by: string;
  created_at: string;
}

export interface ActivityEntry {
  id: string;
  happened_at: string;
  actor_id: string;
  actor_name: string;
  actor_role: string;
  actor_company?: string;
  actor_country?: string;
  actor_timezone?: string;
  actor_local_datetime?: string;
  supplier_id?: string;
  entity_type:
    | 'Catalogue'
    | 'RFQ'
    | 'PO'
    | 'Shipment'
    | 'Document'
    | 'Payment'
    | 'Claim'
    | 'Team'
    | 'LandedCost'
    | 'Settings';
  entity_id: string;
  entity_ref: string;
  action: string;
  previous_status?: string;
  new_status?: string;
  quantity_change?: string;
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
  custom_category_description?: string;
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

export interface PaymentAllocationItem {
  payment_record_id: string;
  invoice_ref?: string;
  po_id?: string | null;
  po_ref?: string;
  amount: string; // exact 2-decimal string
}

export type PaymentOverpaymentResolution = 'none' | 'allocated_to_invoices' | 'unallocated_credit';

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
  allocations?: PaymentAllocationItem[];
  applied_amount?: string;
  unallocated_amount?: string;
  overpayment_resolution?: PaymentOverpaymentResolution;
  unallocated_credit_id?: string;
  notes?: string;
  confirmation_images: MediaAttachment[];
  supplier_receipt_docs?: MediaAttachment[];
  source_submission_id?: string;
  submission_idempotency_key?: string;
  recorded_by: string;
  recorded_at: string;
  verified_by?: string;
  verified_at?: string;
  supplier_confirmed?: boolean;
  supplier_confirmed_by?: string;
  supplier_confirmed_at?: string;
  reversed?: boolean;
  reversed_by?: string;
  reversed_at?: string;
  reversal_reason?: string;
}

export type PaymentSubmissionType = 'invoice' | 'payment_receipt';
export type PaymentSubmissionStatus = 'Pending Review' | 'Approved' | 'Rejected' | 'Attached';
export type PaymentExtractionStatus = 'extracted' | 'partial' | 'manual_required';

export interface PaymentExtractedFields {
  reference?: string;
  po_ref?: string;
  currency?: CurrencyCode;
  amount?: string;
  invoice_date?: string;
  due_date?: string;
  payment_date?: string;
  payment_method?: string;
}

export interface PaymentSubmission {
  id: string;
  supplier_id: string;
  submission_type: PaymentSubmissionType;
  status: PaymentSubmissionStatus;
  po_id?: string | null;
  po_ref?: string;
  payment_record_id?: string | null;
  invoice_ref?: string;
  target_installment_id?: string | null;
  reference: string;
  title?: string;
  currency: CurrencyCode;
  amount: string;
  invoice_date?: string;
  due_date?: string;
  payment_date?: string;
  payment_method?: string;
  notes?: string;
  extraction_status: PaymentExtractionStatus;
  extraction_summary?: string;
  extracted_fields?: PaymentExtractedFields;
  documents: MediaAttachment[];
  submitted_by: string;
  submitted_by_id: string;
  submitted_at: string;
  reviewed_by?: string;
  reviewed_at?: string;
  review_notes?: string;
  approved_record_id?: string;
  approved_installment_id?: string;
  idempotency_key?: string;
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

export type ClaimStatus =
  | 'Open'
  | 'Under Review'
  | 'Supplier Outcome Submitted'
  | 'Awaiting Importer Confirmation'
  | 'Replacement Pending'
  | 'Replacement In Transit'
  | 'Resolved'
  | 'Reopened';

export type ReplacementStatus = 'Replacement Pending' | 'Replacement In Transit' | 'Received' | 'Cancelled';

export type SupplierCreditStatus = 'Pending Confirmation' | 'Confirmed' | 'Applied' | 'Superseded';

export interface SupplierCreditRecord {
  id: string;
  claim_id: string;
  claim_ref: string;
  supplier_id: string;
  po_id?: string | null;
  po_ref?: string;
  internal_sku?: string;
  product_name?: string;
  currency: CurrencyCode;
  amount: string;
  credit_ref?: string;
  notes?: string;
  status: SupplierCreditStatus;
  submitted_by: string;
  submitted_by_id: string;
  submitted_at: string;
  confirmed_by?: string;
  confirmed_at?: string;
  updated_at: string;
}

export interface ClaimReplacementRecord {
  id: string;
  claim_id: string;
  claim_ref: string;
  supplier_id: string;
  internal_sku: string;
  product_name: string;
  quantity: number;
  linked_po_id?: string | null;
  linked_po_ref?: string;
  linked_shipment_id?: string | null;
  shipment_ref: string;
  status: ReplacementStatus;
  affects_po_payable: boolean;
  notes?: string;
  submitted_by: string;
  submitted_by_id: string;
  submitted_at: string;
  received_by?: string;
  received_at?: string;
  updated_at: string;
}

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
  catalogue_synced_at?: string;
  is_test_record?: boolean;
  freight_mode?: FreightMode;
  container_type?: ContainerType;
  shipping_method?: string;
  freight_forwarder?: string;
  shipping_line?: string;
  booking_ref?: string;
  bill_of_lading?: string;
  seal_no?: string;
  carrier_name?: string;
  tracking_number?: string;
  tracking_link?: string;
  flight_number?: string;
  incoterms?: string;
  vessel?: string;
  vessel_imo?: string;
  vessel_mmsi?: string;
  voyage?: string;
  pol?: string;
  pod?: string;
  final_destination?: string;
  etd?: string;
  atd?: string;
  freight_quote_ref?: string;
  freight_cost?: string;
  max_cbm?: number;
  max_kg?: number;
  multi_supplier_ids?: string[];
  consignee?: string;
  notify_party?: string;
  importer_confirmed?: boolean;
  importer_confirmed_by?: string;
  importer_confirmed_at?: string;
  supplier_confirmed?: boolean;
  supplier_confirmed_by?: string;
  supplier_confirmed_at?: string;
  packing_verified_by_supplier?: boolean;
  packing_verified_at?: string;
  delivered_at?: string;
  delivered_by?: string;
  draft_bl_number?: string;
  draft_bl_generated_at?: string;
  claim_category?: string;
  priority?: 'Low' | 'Medium' | 'High' | 'Critical';
  claim_sku?: string;
  claim_product_name?: string;
  claim_attachments?: MediaAttachment[];
  claim_outcome?: ClaimOutcome;
  claim_outcome_amount?: string;
  claim_outcome_currency?: CurrencyCode;
  claim_outcome_ref?: string;
  claim_outcome_notes?: string;
  claim_outcome_by?: string;
  claim_outcome_by_id?: string;
  claim_outcome_at?: string;
  claim_replacement_po_id?: string | null;
  claim_replacement_shipment_id?: string | null;
  claim_replacement_status?: ReplacementStatus;
  claim_dispute_note?: string;
  claim_importer_confirmed_by?: string;
  claim_importer_confirmed_at?: string;
  invoice_date?: string;
  invoice_documents?: MediaAttachment[];
  approved_by?: string;
  approved_at?: string;
  source_submission_id?: string;
  verified_allocations_by_tx?: Record<string, string>;
  overpayment_reconciled?: boolean;
  overpayment_reconciled_by?: string;
  overpayment_reconciled_at?: string;
  overpayment_reconciliation_note?: string;
  overpayment_credit_id?: string;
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

// =============================================================================
// LANDED COST CALCULATOR (IMPORTER PORTAL ONLY — STRICTLY CONFIDENTIAL)
// =============================================================================

export type LandedCostCurrency = 'NZD' | 'USD' | 'CNY' | 'AUD' | 'EUR' | 'GBP' | string;

export type ExpenseCategory =
  | 'Sea Freight'
  | 'Air Freight'
  | 'China Domestic Transportation'
  | 'Freight Forwarder Charges'
  | 'Marine Insurance'
  | 'Customs Duty'
  | 'Customs Clearance'
  | 'MPI Inspection'
  | 'Biosecurity Charges'
  | 'Port Charges'
  | 'Container Unloading'
  | 'Local Transportation'
  | 'Warehouse Handling'
  | 'Bank Transfer Fees'
  | 'Currency Conversion Fees'
  | 'Quality Inspection'
  | 'Fumigation'
  | 'Demurrage'
  | 'Detention'
  | 'Other Expenses';

export type CostAllocationMethod =
  | 'CBM'
  | 'Gross Weight'
  | 'Product Quantity'
  | 'Product Purchase Value'
  | 'Carton Quantity'
  | 'Specific SKU'
  | 'Custom Percentage'
  | 'Manual Allocation';

export type QuantityBasis = 'shipped' | 'received' | 'sellable';

export type ExpenseStage = 'Estimated' | 'Final';

export type ExpensePaymentStatus = 'Unpaid' | 'Scheduled' | 'Paid';

export interface ShipmentExpense {
  id: string;
  shipment_id: string;
  shipment_ref: string;
  stage: ExpenseStage;
  category: ExpenseCategory;
  custom_category?: string;
  description: string;
  invoice_ref?: string;
  invoice_date?: string;
  currency: LandedCostCurrency;
  amount: string; // Net ex-GST amount in original currency
  exchange_rate: string; // NZD per 1 unit of foreign currency
  nzd_amount: string; // Automatically calculated amount * exchange_rate (ex-GST)
  gst_amount: string; // Total GST in NZD
  recoverable_gst: string; // Excluded from inventory landed cost, shown separately
  non_recoverable_gst: string; // Included in inventory landed cost
  allocation_method: CostAllocationMethod;
  specific_sku_ids?: string[]; // allocation_ids (or po_line_ids) targeted for Specific SKU
  custom_percentages?: Record<string, number>; // allocation_id -> percentage (0..100)
  manual_allocations?: Record<string, number>; // allocation_id -> NZD amount
  payment_status: ExpensePaymentStatus;
  invoice_attachment?: MediaAttachment | null;
  notes?: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface SellingPriceTarget {
  target_margin_pct: number; // e.g., 40 means 40% gross margin
  wholesale_price_ex_gst?: number | null;
  retail_price_inc_gst?: number | null;
  gst_rate_pct?: number; // default 15% NZ GST
}

export interface LandedCostSnapshotLine {
  allocation_id: string;
  po_id: string;
  po_reference: string;
  supplier_id: string;
  supplier_name: string;
  internal_sku: string;
  supplier_sku: string;
  product_name: string;
  shipped_qty: number;
  received_qty: number;
  sellable_qty: number;
  applicable_qty: number;
  original_unit_price: number;
  original_currency: string;
  exchange_rate: number;
  purchase_unit_cost_nzd: number;
  total_cbm: number;
  freight_per_unit: number;
  customs_duty_per_unit: number;
  insurance_per_unit: number;
  clearance_per_unit: number;
  transport_per_unit: number;
  other_per_unit: number;
  estimated_landed_unit_cost: number;
  final_landed_unit_cost: number;
  previous_landed_unit_cost: number | null;
  cost_diff_pct: number | null;
  total_landed_cost: number;
}

export interface LandedCostFinalisedSnapshot {
  finalised_at: string;
  finalised_by: string;
  revision: number;
  quantity_basis: QuantityBasis;
  final_fx_rates: Record<string, number>;
  total_purchase_nzd: number;
  total_expenses_nzd: number;
  total_recoverable_gst_nzd: number;
  total_non_recoverable_gst_nzd: number;
  total_credits_nzd: number;
  total_landed_cost_nzd: number;
  lines: LandedCostSnapshotLine[];
}

export interface LandedCostSheet {
  id: string; // matches shipment_id (e.g. "rec-shp-1")
  shipment_id: string;
  shipment_ref: string;
  status: 'Draft' | 'Estimated' | 'Finalised';
  quantity_basis: QuantityBasis;
  estimated_fx_rates: Record<string, number>; // currency -> NZD per 1 unit
  final_fx_rates: Record<string, number>; // actual bank settlement FX rates
  po_fx_overrides?: Record<string, number>; // optional per-PO actual FX override
  applied_credit_ids?: string[]; // supplier_credits IDs reducing landed cost
  selling_price_targets?: Record<string, SellingPriceTarget>; // internal_sku -> target pricing
  notes?: string;
  finalised_at?: string;
  finalised_by?: string;
  finalised_revision?: number;
  finalised_snapshot?: LandedCostFinalisedSnapshot | null;
  updated_by: string;
  updated_at: string;
}

export interface SkuLandedCostHistoryEntry {
  id: string;
  shipment_id: string;
  shipment_ref: string;
  container_no: string;
  po_id: string;
  po_reference: string;
  supplier_id: string;
  supplier_name: string;
  internal_sku: string;
  supplier_sku: string;
  product_name: string;
  quantity_basis: QuantityBasis;
  applicable_qty: number;
  original_currency: string;
  original_unit_price: string;
  exchange_rate: string;
  purchase_unit_cost_nzd: string;
  freight_per_unit_nzd: string;
  duty_per_unit_nzd: string;
  insurance_per_unit_nzd: string;
  clearance_per_unit_nzd: string;
  transport_per_unit_nzd: string;
  other_per_unit_nzd: string;
  estimated_landed_unit_cost_nzd: string;
  final_landed_unit_cost_nzd: string;
  total_landed_cost_nzd: string;
  previous_landed_unit_cost_nzd?: string;
  cost_diff_pct?: string;
  recorded_at: string;
  recorded_by: string;
}

