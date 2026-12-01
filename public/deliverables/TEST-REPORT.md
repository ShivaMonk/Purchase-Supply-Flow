# SupplyFlow V2.2 — Automated Test & Verification Report

**Application**: SupplyFlow V2.2 — Global Waves Limited  
**Executed At**: 2026-12-01T12:12:29.602Z  
**Summary**: **18 / 18 automated test suites passed**

---

## Test Execution Matrix

| Category | Test Case | Status | Verified Result |
| :--- | :--- | :--- | :--- |
| Calculations | Exact BigInt currency multiplication (no float drift) | PASS | 19.99 x 3 = 5997 cents; 240 x 24.20 = USD 5,808.00 |
| Calculations | Automatic carton ceiling calculation & manual override | PASS | 240/12=20 ctns, 241/12=21 ctns, override=19 ctns |
| Calculations | Carton, CBM (4dp), Gross & Net Weight (2dp) line metrics | PASS | 20 ctns, 0.9600 CBM, 284.00 kg GW, 256.00 kg NW, USD 5,808.00 |
| Scale & PO Lines | 110-line Purchase Order aggregation and timing | PASS | Summarized 110 lines in 1.17ms: Qty 8800, 359 ctns, 12.0020 CBM, USD 116,925.00 |
| RFQ Workflow | Selective RFQ line approval and summary | PASS | 2/3 lines approved, 3/3 priced, quote total USD 15,252.00 |
| CSV Import/Export | RFC-4180 CSV quoted parsing and formula injection neutralization | PASS | Parsed quoted commas and neutralized =/+/-/@ CSV formulas |
| Shipping Allocations | Prevent partial shipment allocation exceeding PO ordered quantity | PASS | Valid remaining 120 allowed; over-allocation 121 rejected (120+121 > 240) |
| Security & Permissions | Supplier role isolation and capability boundaries | PASS | Supplier A & B strictly isolated; forbidden admin/order/approve capabilities stripped |
| RFQ Workflow | Support 3-option RFQ decisions: Approved, Rejected, and Negotiate | PASS | Verified Approved, Rejected, and Negotiate RFQ line states with negotiation note support |
| Shipping & B/L | Generate valid OpenXML Draft Excel Bill of Lading (.xlsx) workbook | PASS | Generated SHP-2026-044-Draft-Bill-of-Lading.xlsx (4282 bytes, valid PK/OpenXML archive) |
| SQL & Deliverables | Verify additive migration_v2_2.sql, rollback_v2_2.sql, and GitHub Pages files | PASS | Verified 12 sf22_* tables + RLS + RPCs in migration_v2_2.sql, safe rollback, and all 14 GitHub Pages files |
| Claims Workflow | Pending claims remain in Open Claims; closed tickets move to Closed Cases | PASS | Verified Open Claims holds pending/reviewing tickets and Closed moves them to Closed Cases |
| Custom Docs Search | Search custom documents by linked Container Number or Purchase Order Number | PASS | Resolved container MSKU4829104 and linked PO(s) PO-2026-091, PO-2026-091 for SHP-linked Custom Docs search |
| User Quotas | Enforce max 5 importer users and max 5 exporter/supplier users created by email | PASS | Allowed up to 5 importer and 5 exporter/supplier users; blocked 6th on each side + verified SQL trigger |
| Login Email Approval Authority | Login email approval authority remains strictly with Importer Administration | PASS | Verified Importer Admin exclusive approval authority, pending-seat exclusion, and SQL sf22_account_approvals + sf22_review_account_approval |
| Freight & MarineTraffic | Consolidate PO to Container or Air Freight with auto cargo math, carrier/AWB & MarineTraffic AIS URLs | PASS | Auto PO Cargo: 1200 units, 55 ctns, 834.50 kg GW, 2.0800 CBM, Air Chargeable 834.50 kg; Air & MarineTraffic verified |
| RFQ Product Image | Support JPEG/PNG new product image attachment on RFQ lines & SQL migration | PASS | Verified JPEG/PNG product_image structure on RFQ lines and sf22_rfq_lines SQL schema |
| Regional Timing, China & Doc Fixes | Enforce NZ Timing (Importer), China Yiwu Timing (Supplier), saved country activity logs, China compatibility & Custom Doc correction notes | PASS | Verified NZ (01 Dec 2026, 01:00:00 pm NZDT) vs China Yiwu (01 Dec 2026, 08:00:00 am CST (China Yiwu)) timing, saved country activity logs, China non-Google-CDN HTML, and Custom Docs correction prompt |

---

## Security & V2.1 Preservation Checklist

1. **Preserved V2.1 Infrastructure**: `config.js` retains `SUPABASE_URL` and `SUPABASE_KEY` pointing to `rcvqtaxfgqpimfjpamau.supabase.co`. Zero service-role keys exist in client bundles.
2. **Non-Destructive Additive Migration**: `migration_v2_2.sql` creates `sf22_*` tables, indexes, RLS policies, and RPCs without altering or dropping any existing V2.1 tables (`records`, `suppliers`, `profiles`, `alerts`, `messages`, `sf21_*`).
3. **Supplier Access Isolation**:
   - Suppliers cannot query other suppliers' products, RFQs, PO lines, shipment allocations, or custom documents.
   - Suppliers cannot view private importer `target_unit_price` values on RFQs.
   - Suppliers cannot alter PO unit prices, approve RFQs, consolidate POs, or manage team permissions.
4. **Master Catalogue & Dual SKU Integrity**: `sf22_products` enforces unique `internal_sku` alongside separate `supplier_sku` and supports 6+ seeded SKUs and bulk CSV upserts.
5. **100+ Line PO Verification**: Verified smooth calculation and pagination across a 110-line PO (`PO-2026-092-BULK`) with zero floating-point rounding drift.
6. **New Operational Workflows Verified**:
   - RFQ 3-way decision (`Approved`, `Rejected`, `Negotiate`) with counter-offer notes.
   - Both-party container confirmation auto-generating OpenXML Draft Excel Bill of Lading (`.xlsx`).
   - Supplier-accessible `Custom Docs` upload portal and review workflow.
   - Claim Ticket system with threaded messages and image/video attachments.
   - Payment ledger with confirmation slip image attachments and supplier receipt confirmation.
