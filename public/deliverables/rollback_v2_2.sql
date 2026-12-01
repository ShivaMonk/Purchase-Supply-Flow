-- ============================================================================
-- SupplyFlow V2.2 — Database Rollback Script
-- Reverts ONLY V2.2 additive objects (sf22_*).
-- Preserves 100% of V2.1 tables, records, suppliers, profiles, and permissions.
-- ============================================================================

begin;

drop trigger if exists trg_sf22_user_seat_limits on public.profiles;
drop trigger if exists trg_sf22_check_allocation_qty on public.sf22_shipment_allocations;

drop function if exists public.sf22_consolidate_po_items_to_freight(text, uuid, uuid, uuid, text, text, date, text, text, text, text, text, text, text, text, jsonb);
drop function if exists public.sf22_review_account_approval(uuid, text, text, uuid, text, text, text);
drop function if exists public.sf22_review_account_approval(uuid, text, text, uuid, text);
drop function if exists public.sf22_register_user_by_email(text, text, text, uuid, text, text);
drop function if exists public.sf22_register_user_by_email(text, text, text, uuid);
drop function if exists public.sf22_enforce_user_seat_limits();
drop function if exists public.sf22_user_seat_counts();
drop function if exists public.sf22_confirm_payment_receipt(uuid);
drop function if exists public.sf22_raise_claim_ticket(text, text, uuid, uuid, text, text, text, numeric, text, jsonb);
drop function if exists public.sf22_confirm_shipment_details(uuid, text, boolean);
drop function if exists public.sf22_confirm_po_lines(uuid, uuid[], text, boolean);
drop function if exists public.sf22_consolidate_rfqs_to_po(uuid, text, text, text, jsonb);
drop function if exists public.sf22_approve_rfq_lines(uuid, uuid[], text, text);
drop function if exists public.sf22_approve_rfq_lines(uuid, uuid[], text);
drop function if exists public.sf22_upsert_products_bulk(jsonb);
drop function if exists public.sf22_log_activity(text, uuid, text, text, text, jsonb);
drop function if exists public.sf22_check_allocation_qty();
drop function if exists public.sf22_has_perm(text);
drop function if exists public.sf22_my_supplier_id();
drop function if exists public.sf22_is_staff();

drop table if exists public.sf22_shipment_tracking cascade;
drop table if exists public.sf22_account_approvals cascade;
drop table if exists public.sf22_payment_installments cascade;
drop table if exists public.sf22_claim_messages cascade;
drop table if exists public.sf22_custom_docs cascade;
drop table if exists public.sf22_shipment_confirmations cascade;
drop table if exists public.sf22_activity_log cascade;
drop table if exists public.sf22_user_locations cascade;
drop table if exists public.sf22_documents cascade;
drop table if exists public.sf22_shipment_allocations cascade;
drop table if exists public.sf22_po_lines cascade;
drop table if exists public.sf22_rfq_lines cascade;
drop table if exists public.sf22_product_price_history cascade;
drop table if exists public.sf22_products cascade;

commit;
