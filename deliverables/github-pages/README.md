# SupplyFlow V2.2 — Global Waves Limited

Upgraded static web client for GitHub Pages backed by Supabase PostgreSQL, Row-Level Security (RLS), and Storage.

## What's New in V2.2

- **+ New RFQ**: Renamed RFQ creation flow with automatic SKU search, product name fill, and previous unit price detection.
- **Master Product Catalogue**: Centralized catalogue with bulk CSV import, separate Internal SKU and Supplier SKU fields, and default packing metrics.
- **Selective & Bulk RFQ Approval**: Approve or reject individual or bulk RFQ lines without all-or-nothing conversion.
- **Multi-RFQ to PO Consolidation (100+ Lines)**: Merge approved lines from multiple RFQs into a single Purchase Order supporting 100+ lines with search, pagination, and bulk selection.
- **Dual Importer & Supplier Confirmations**: Track line-level supplier and importer confirmations while preserving supplier pricing & data boundaries.
- **Automatic Logistics Math**: Real-time quantity, unit price, line total, carton count, CBM, and gross/net weight calculations.
- **Partial Shipments & Container Allocation**: Allocate PO line quantities across multiple containers and partial shipments with over-allocation protection.
- **Commercial Invoice & Packing List PDF + CSV Exports**: Export selected or all products cleanly.
- **Activity History**: Automatic timestamped user audit trail across all V2.2 workflows.
- **Full V2.1 Preservation**: Retains all existing V2.1 accounts, suppliers, records, freight quotes, customs document reviews, claim settlements, payment ledgers, messages, alerts, and 2 GB TUS uploads.
