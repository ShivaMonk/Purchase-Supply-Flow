# SupplyFlow V2.2 — Deployment Guide (Global Waves Limited)

## Overview

SupplyFlow V2.2 upgrades `ShivaMonk/Purchase-Order` on GitHub Pages and your existing Supabase project (`rcvqtaxfgqpimfjpamau.supabase.co`) using **purely additive database objects** (`sf22_*`) and **zero-build static ES modules**. All existing V2.1 user accounts, supplier logins, permissions, records, attachments, and history remain preserved.

---

## Pre-Deployment Checklist

1. **Backup Production Database**: In Supabase Dashboard -> Database -> Backups, verify a current snapshot is available before running any SQL.
2. **Verify `config.js`**: Confirm `config.js` contains your Supabase Project URL and publishable key (`SUPABASE_URL`, `SUPABASE_KEY`). Never commit a `service_role` key or database password.
3. **Staging First**: If available, test `migration_v2_2.sql` on a staging branch/project before running on production.

---

## Step 1: Apply Additive Database Migration (`migration_v2_2.sql`)

1. Open **Supabase Dashboard** -> **SQL Editor** -> **New Query**.
2. Copy the full contents of `migration_v2_2.sql` and click **Run**.
3. Confirm execution completes with `Success. No rows returned` inside the `BEGIN ... COMMIT;` transaction.
4. Verify the seven new tables appear in **Table Editor**:
   - `sf22_products`
   - `sf22_product_price_history`
   - `sf22_rfq_lines`
   - `sf22_po_lines`
   - `sf22_shipment_allocations`
   - `sf22_documents`
   - `sf22_activity_log`

---

## Step 2: Deploy Static Frontend Files to GitHub Pages

1. Unzip `SupplyFlow-V2.2-GitHub.zip`.
2. Copy the contents of the `github-pages/` folder into the root of your `ShivaMonk/Purchase-Order` repository:
   - `index.html`
   - `style.css`
   - `config.js` (verify URL/key match your existing file)
   - `app.js`
   - `workflows.js`
   - `rfq-grid.js`
   - `calculations.js`
   - `catalogue.js`
   - `po-grid.js`
   - `shipping-alloc.js`
   - `exports.js`
   - `README.md`
3. Commit and push to `main`:
   ```bash
   git add .
   git commit -m "Upgrade to SupplyFlow V2.2"
   git push origin main
   ```
4. In GitHub **Settings -> Pages**, confirm source remains `Deploy from a branch` -> `main` -> `/ (root)`.

---

## Step 3: Post-Deployment Acceptance Verification

Run these checks with **two supplier accounts** and **one importer administrator account** before opening to live operations:

1. **Supplier Isolation Test**: Sign in as Supplier A and query `sf22_products`, `sf22_po_lines`, `sf22_rfq_lines`, and `sf22_shipment_allocations`. Confirm zero rows from Supplier B are returned and `target_unit_price` on RFQs is never exposed.
2. **Supplier Mutation Boundary Test**: Confirm Supplier A can check `Supplier Confirmed` on their own PO lines, cannot modify PO `unit_price`, cannot approve RFQs, and cannot consolidate POs.
3. **Master Catalogue CSV Import**: Import a sample CSV with both `internal_sku` and `supplier_sku`, then open `+ New RFQ` and verify typing either SKU auto-fills the product name, packing specs, and previous unit price.
4. **Multi-RFQ Consolidation & 100+ Line PO**: Approve lines from two RFQs for the same supplier, consolidate into one PO, verify automatic quantity/carton/CBM/weight totals, and export both Commercial Invoice PDF and Packing List PDF.
5. **Partial Shipment Allocation**: Allocate partial quantities across two containers and verify remaining PO line balances prevent over-allocation.
