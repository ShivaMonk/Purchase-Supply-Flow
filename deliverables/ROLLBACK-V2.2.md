# SupplyFlow V2.2 — Database Rollback Instructions

This rollback procedure cleanly removes all V2.2 database additions (`sf22_*` tables, triggers, policies, and RPCs) **without touching or deleting any V2.1 tables, accounts, suppliers, purchase orders, RFQs, shipments, payments, claims, or storage files**.

## When to Roll Back

- A pre-deployment verification check fails during staging testing.
- You need to revert the frontend on GitHub Pages back to V2.1 (`ShivaMonk/Purchase-Order` previous commit).

## Step 1: Take a Pre-Rollback Snapshot (Recommended)

In Supabase Dashboard -> **Database** -> **Backups** (or via `pg_dump`), confirm a recent point-in-time snapshot exists. If V2.2 product catalogue or PO line records were created during testing and you want to archive them first, export the `sf22_*` tables as CSV from **Table Editor**.

## Step 2: Execute `rollback_v2_2.sql`

1. Open Supabase Dashboard -> **SQL Editor**.
2. Paste the contents of `rollback_v2_2.sql`.
3. Click **Run** (executes inside a single `BEGIN ... COMMIT;` transaction).
4. Verify that V2.1 tables remain intact by running:
   ```sql
   select count(*) as records_count from public.records;
   select count(*) as suppliers_count from public.suppliers;
   select count(*) as profiles_count from public.profiles;
   ```

## Step 3: Revert GitHub Pages Frontend (If Already Deployed)

```bash
git checkout <v2.1-commit-sha> -- index.html style.css app.js workflows.js rfq-grid.js
git commit -m "Rollback frontend to SupplyFlow V2.1"
git push origin main
```

GitHub Pages will republish V2.1 within 60 seconds, and existing V2.1 users can continue working with zero downtime.
