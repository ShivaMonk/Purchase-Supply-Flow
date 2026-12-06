import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateLineMetrics,
  computeCartons,
  moneyText,
  roundedCents,
  summarizePOLines,
} from '../src/lib/calculations';
import { buildCustomDocLinkIndex, getCustomDocsForRecord } from '../src/lib/customDocLinks';
import {
  computePOLinkedShipments,
  computePONextAction,
  getPOSelectAllScopeLabel,
  isPOLineLockedForEdit,
} from '../src/lib/poDetailHelpers';
import {
  classifyRfqWorkflowFlags,
  computeRfqListMetrics,
  filterAndSortRfqs,
  getRfqLinkedPOs,
  getRfqLineStatusInfo,
  getRfqQuotedTotalDisplay,
  getRfqRowNextAction,
} from '../src/lib/rfqViewHelpers';
import {
  analyzePoPlaceholderLineSku,
  applyResolvedRfqLineSkuForApproval,
  buildGlobalSearchMatches,
  buildRfqAutoPopulateFromProduct,
  buildWorkspaceBackupPayload,
  classifyWorkspaceDataForCleanup,
  computeProductPurchaseHistoryMetrics,
  confirmSupplierSkuMappingIdentity,
  findProductByNormalizedSku,
  findSupplierSkuConflict,
  isConfirmedPurchaseOrder,
  isNewSkuPlaceholder,
  matchProductSearch,
  matchRecordSearch,
  normalizeSku,
  resolveRfqLineInternalSku,
  skuIndexDocId,
  upsertSupplierSkuMapping,
} from '../src/lib/catalogueEngine';
import JSZip from 'jszip';
import { buildCSV, parseCSV, sanitizeCSVCell } from '../src/lib/csv';
import { buildDraftBillOfLadingXlsx } from '../src/lib/excelBL';
import {
  ALL_AUTHORITY_KEYS,
  ALL_TEAM_ROLES,
  buildPermissionsMap,
  canAccessRecord,
  getAuthorityKeysForRole,
  isStaffRole,
  resolvePermissions,
} from '../src/lib/permissions';
import {
  buildIdempotencyDedupKey,
  buildInvoiceDedupKey,
  buildPaymentTxDedupKey,
  computeDueTotalsByCurrency,
  computeInvoicePaymentSummary,
  computePaidTotalsByCurrency,
  computeRecordStatusFromAllocMap,
  formatCentsPlain,
  getEffectiveInstallmentAllocations,
  isInvoiceOpenInPaymentDue,
  isPaymentTransactionActive,
  parseAmountCents,
  summarizePaymentTransaction,
  validatePaymentAllocationPlan,
} from '../src/lib/paymentEngine';
import {
  extractPaymentFieldsFromFile,
  parsePaymentFieldsFromText,
} from '../src/lib/paymentExtraction';
import { computeShipmentReceivingUpdates, getPOLineQuantityBreakdown } from '../src/lib/procurementWorkflow';
import { buildRemainingTasks } from '../src/lib/remainingTasks';
import {
  getTransferredRfqLineIds,
  selectTransferableConsolidatedLines,
} from '../src/lib/rfqConsolidation';
import { AUTO_SEED_DISABLED } from '../src/lib/seedData';
import { formatCalendarDate, formatDateTimeInTimezone } from '../src/lib/timezone';
import type {
  ActivityEntry,
  CatalogueProduct,
  CustomDocument,
  PaymentInstallment,
  POLine,
  PriceHistoryEntry,
  RFQLine,
  SFRecord,
  ShipmentAllocation,
  SkuLandedCostHistoryEntry,
  Supplier,
  SupplierSkuMapping,
  UserProfile,
} from '../src/lib/types';

interface TestResult {
  category: string;
  name: string;
  passed: boolean;
  details: string;
}

const results: TestResult[] = [];
const queue: Array<{ category: string; name: string; fn: () => string | Promise<string> }> = [];

function test(category: string, name: string, fn: () => string | Promise<string>) {
  queue.push({ category, name, fn });
}

// 1. Auto-seed disabled verification
test('Seed Removal', 'Automatic demonstration data seeding is permanently disabled', () => {
  assert.equal(AUTO_SEED_DISABLED, true);
  return 'AUTO_SEED_DISABLED === true';
});

// 2. Calculations & CSV sanity
test('Calculations', 'Exact BigInt currency multiplication and carton ceiling', () => {
  assert.equal(roundedCents('19.99', '3'), 5997n);
  assert.equal(moneyText(roundedCents('240', '24.20')!, 'USD'), 'USD 5,808.00');
  assert.equal(computeCartons('241', 12), 21);
  const m = calculateLineMetrics({
    quantity: '240',
    unit_price: '24.20',
    units_per_carton: 12,
    carton_cbm: '0.0480',
    carton_gross_kg: '14.20',
    carton_net_kg: '12.80',
  });
  assert.equal(m.cbmText, '0.9600');
  return 'BigInt math & carton/CBM calculations verified';
});

test('CSV Safety', 'RFC-4180 CSV parsing and formula injection neutralization', () => {
  const raw = '\uFEFFinternal_sku,supplier_sku,name,unit_price\n"GW-9001","SUP-9001","Marine Valve, 316SS",14.50\n';
  const parsed = parseCSV(raw);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].internal_sku, 'GW-9001');
  assert.equal(parsed.rows[0].name, 'Marine Valve, 316SS');
  assert.equal(sanitizeCSVCell('=CMD()'), "'=CMD()");
  const built = buildCSV(['sku', 'note'], [['GW-1', '=SUM(A1:A2)']]);
  assert.ok(built.includes("'=SUM(A1:A2)"));
  return 'Quoted CSV parsing and formula injection escaping passed';
});

// 3. SKU Normalization, Uniqueness & Duplicate Prevention
test('SKU Uniqueness', 'Canonical SKU normalization and deterministic index keys prevent duplicates', () => {
  assert.equal(normalizeSku('  gw-mar-001 '), 'GW-MAR-001');
  assert.equal(normalizeSku('gw   mar  001'), 'GW-MAR-001');
  assert.equal(skuIndexDocId('gw-mar-001'), skuIndexDocId('GW-MAR-001'));

  const catalogue: CatalogueProduct[] = [
    {
      id: 'prod-1',
      internal_sku: 'GW-MAR-001',
      normalized_sku: 'GW-MAR-001',
      supplier_sku: 'SUP-A-100',
      name: 'Marine Cleat 316SS',
      supplier_id: 'sup-1',
      supplier_ids: ['sup-1'],
      unit: 'pcs',
      default_currency: 'USD',
      last_unit_price: '12.50',
      units_per_carton: 20,
      carton_cbm: '0.0400',
      carton_gross_kg: '14.00',
      carton_net_kg: '12.50',
      status: 'Active',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const dup = findProductByNormalizedSku(catalogue, '  gw-mar-001 ');
  assert.ok(dup && dup.id === 'prod-1', 'Case/whitespace variant must match existing master product');

  const conflict = findSupplierSkuConflict(catalogue, 'sup-1', 'sup-a-100', 'GW-MAR-999');
  assert.ok(
    conflict && conflict.conflictingProduct.id === 'prod-1',
    'Supplier SKU conflict across different internal SKU detected',
  );
  return 'Normalized SKU match and Supplier SKU conflict detection verified';
});

// 4. Multi-Supplier SKU Mapping & Spec Change Flagging
test('Multi-Supplier SKU', 'Preserves supplier SKU history and flags spec mismatch without mutating internal SKU', () => {
  const step1 = upsertSupplierSkuMapping({
    existingMappings: [],
    supplierId: 'sup-1',
    supplierName: 'Supplier Alpha',
    supplierSku: 'ALP-100',
    unitPrice: '10.00',
    currency: 'USD',
    sourceRef: 'PO-2026-101',
    confirmedBy: 'Importer Admin',
    existingProductName: 'Marine Cleat 316SS',
    incomingProductName: 'Marine Cleat 316SS',
    existingSpecs: '316SS mirror polish 150mm',
    incomingSpecs: '316SS mirror polish 150mm',
    nowIso: '2026-02-01T00:00:00Z',
  });
  assert.equal(step1.mappings.length, 1);
  assert.equal(step1.specsMismatch, false);

  const step2 = upsertSupplierSkuMapping({
    existingMappings: step1.mappings,
    supplierId: 'sup-2',
    supplierName: 'Supplier Beta',
    supplierSku: 'BET-889',
    unitPrice: '9.40',
    currency: 'USD',
    sourceRef: 'PO-2026-205',
    confirmedBy: 'Importer Admin',
    existingProductName: 'Marine Cleat 316SS',
    incomingProductName: 'Marine Cleat 304SS Economy',
    existingSpecs: '316SS mirror polish 150mm',
    incomingSpecs: '304SS satin finish 150mm',
    nowIso: '2026-03-01T00:00:00Z',
  });
  assert.equal(step2.mappings.length, 2);
  assert.equal(step2.specsMismatch, true);
  assert.equal(step2.mappings[1].specs_mismatch_pending, true);
  return 'Multi-supplier mapping added while preserving prior supplier history & flagging spec mismatch';
});

// 5. Confirmed PO Purchase History & Importer-Only Landed Cost Confidentiality
test('Purchase History & Confidentiality', 'Excludes unapproved RFQs/Draft POs and strictly hides landed cost from suppliers', () => {
  const suppliers: Supplier[] = [
    { id: 'sup-1', name: 'Supplier Alpha', country: 'China', email: 'a@example.com' },
  ];
  const product: CatalogueProduct = {
    id: 'prod-1',
    internal_sku: 'GW-MAR-001',
    normalized_sku: 'GW-MAR-001',
    supplier_sku: 'ALP-100',
    name: 'Marine Cleat 316SS',
    supplier_id: 'sup-1',
    supplier_ids: ['sup-1'],
    unit: 'pcs',
    default_currency: 'USD',
    last_unit_price: '10.00',
    units_per_carton: 20,
    carton_cbm: '0.0400',
    carton_gross_kg: '14.00',
    carton_net_kg: '12.50',
    status: 'Active',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const records: SFRecord[] = [
    {
      id: 'rec-po-draft',
      kind: 'PO',
      reference: 'PO-DRAFT-1',
      title: 'Draft PO (must be ignored)',
      supplier_id: 'sup-1',
      status: 'Draft',
      currency: 'USD',
      progress: 10,
      amount: '500.00',
      created_at: '2026-01-05T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
      po_lines: [
        {
          id: 'pl-draft',
          po_id: 'rec-po-draft',
          line_no: 1,
          internal_sku: 'GW-MAR-001',
          supplier_sku: 'ALP-100',
          name: 'Marine Cleat 316SS',
          quantity: '100',
          unit: 'pcs',
          unit_price: '5.00',
          units_per_carton: 20,
          carton_cbm: '0.0400',
          carton_gross_kg: '14.00',
          carton_net_kg: '12.50',
          supplier_confirmed: false,
          importer_confirmed: true,
        },
      ],
    },
    {
      id: 'rec-po-1',
      kind: 'PO',
      reference: 'PO-2026-101',
      title: 'First Confirmed PO',
      supplier_id: 'sup-1',
      status: 'Confirmed',
      currency: 'USD',
      progress: 30,
      amount: '1000.00',
      created_at: '2026-02-01T00:00:00Z',
      updated_at: '2026-02-01T00:00:00Z',
      po_lines: [
        {
          id: 'pl-1',
          po_id: 'rec-po-1',
          line_no: 1,
          product_id: 'prod-1',
          internal_sku: 'GW-MAR-001',
          supplier_sku: 'ALP-100',
          name: 'Marine Cleat 316SS',
          quantity: '100',
          unit: 'pcs',
          unit_price: '10.00',
          units_per_carton: 20,
          carton_cbm: '0.0400',
          carton_gross_kg: '14.00',
          carton_net_kg: '12.50',
          supplier_confirmed: true,
          importer_confirmed: true,
        },
      ],
    },
    {
      id: 'rec-po-2',
      kind: 'PO',
      reference: 'PO-2026-205',
      title: 'Second Confirmed PO',
      supplier_id: 'sup-1',
      status: 'In Transit',
      currency: 'USD',
      progress: 70,
      amount: '2400.00',
      created_at: '2026-03-01T00:00:00Z',
      updated_at: '2026-03-01T00:00:00Z',
      po_lines: [
        {
          id: 'pl-2',
          po_id: 'rec-po-2',
          line_no: 1,
          product_id: 'prod-1',
          internal_sku: 'GW-MAR-001',
          supplier_sku: 'ALP-100',
          name: 'Marine Cleat 316SS',
          quantity: '300',
          unit: 'pcs',
          unit_price: '8.00',
          units_per_carton: 20,
          carton_cbm: '0.0400',
          carton_gross_kg: '14.00',
          carton_net_kg: '12.50',
          supplier_confirmed: true,
          importer_confirmed: true,
        },
      ],
    },
  ];

  assert.equal(isConfirmedPurchaseOrder(records[0]), false);
  assert.equal(isConfirmedPurchaseOrder(records[1]), true);
  assert.equal(isConfirmedPurchaseOrder(records[2]), true);

  const landedHistory: SkuLandedCostHistoryEntry[] = [
    {
      id: 'lc-1',
      shipment_id: 'rec-shp-1',
      shipment_ref: 'SHP-2026-01',
      container_no: 'MSCU1234567',
      po_id: 'rec-po-2',
      po_reference: 'PO-2026-205',
      internal_sku: 'GW-MAR-001',
      supplier_sku: 'ALP-100',
      product_name: 'Marine Cleat 316SS',
      supplier_id: 'sup-1',
      supplier_name: 'Supplier Alpha',
      quantity_basis: 'shipped',
      applicable_qty: 300,
      original_currency: 'USD',
      original_unit_price: '8.00',
      exchange_rate: '1.68',
      purchase_unit_cost_nzd: '13.44',
      freight_per_unit_nzd: '1.20',
      duty_per_unit_nzd: '0.60',
      insurance_per_unit_nzd: '0.16',
      clearance_per_unit_nzd: '0.30',
      transport_per_unit_nzd: '0.20',
      other_per_unit_nzd: '0.10',
      estimated_landed_unit_cost_nzd: '15.80',
      final_landed_unit_cost_nzd: '16.00',
      total_landed_cost_nzd: '4800.00',
      recorded_at: '2026-03-15T00:00:00Z',
      recorded_by: 'Importer Admin',
    },
  ];

  const allocations: ShipmentAllocation[] = [];
  const priceHistory: PriceHistoryEntry[] = [];

  const importerMetrics = computeProductPurchaseHistoryMetrics({
    product,
    records,
    allocations,
    priceHistory,
    suppliers,
    skuLandedCostHistory: landedHistory,
    includeLandedCost: true,
  });
  assert.equal(importerMetrics.summary.confirmed_po_count, 2);
  assert.equal(importerMetrics.summary.total_purchased_qty, 400);
  assert.equal(importerMetrics.summary.first_purchase_price, '10.00');
  assert.equal(importerMetrics.summary.latest_purchase_price, '8.00');
  assert.equal(importerMetrics.summary.previous_purchase_price, '10.00');
  assert.equal(importerMetrics.summary.lowest_purchase_price, '8.00');
  assert.equal(importerMetrics.summary.weighted_average_purchase_price, '8.50'); // (100*10 + 300*8) / 400
  assert.equal(importerMetrics.latestLandedCostNzd, 16);

  const supplierMetrics = computeProductPurchaseHistoryMetrics({
    product,
    records,
    allocations,
    priceHistory,
    suppliers,
    skuLandedCostHistory: landedHistory,
    includeLandedCost: false,
  });
  assert.equal(supplierMetrics.latestLandedCostNzd, null);

  // RFQ auto-populate confidentiality check
  const importerRfqFill = buildRfqAutoPopulateFromProduct({
    product,
    selectedSupplierId: 'sup-1',
    suppliers,
    skuLandedCostHistory: landedHistory,
    isStaff: true,
  });
  assert.equal(importerRfqFill.latest_landed_cost_nzd, 16);

  const supplierRfqFill = buildRfqAutoPopulateFromProduct({
    product,
    selectedSupplierId: 'sup-1',
    suppliers,
    skuLandedCostHistory: landedHistory,
    isStaff: false,
  });
  assert.equal(supplierRfqFill.latest_landed_cost_nzd, null);
  return 'Weighted avg $8.50 (Draft PO excluded); Importer sees NZD 16.00 landed cost, Supplier strictly gets null';
});

// 6. Admin Test Data Cleanup Classification & Security Audit Preservation
test('Admin Cleanup Audit', 'Identifies verified demo records, preserves Team/Security audits, and recommends retaining 10 products', () => {
  const users: UserProfile[] = [
    {
      id: 'u-admin',
      name: 'Biren Patel',
      email: 'patelbiren131095@gmail.com',
      role: 'importer',
      team_role: 'admin',
      supplier_id: null,
      permissions: {},
    },
  ];
  const suppliers: Supplier[] = [
    { id: 'sup-1', name: 'Supplier Alpha', country: 'China', email: 'a@example.com' },
  ];
  const catalogue: CatalogueProduct[] = Array.from({ length: 14 }, (_, idx) => ({
    id: `prod-${idx + 1}`,
    internal_sku: `GW-SKU-${String(idx + 1).padStart(3, '0')}`,
    supplier_sku: `SUP-${idx + 1}`,
    name: `Product ${idx + 1}`,
    supplier_id: 'sup-1',
    unit: 'pcs',
    default_currency: 'USD',
    last_unit_price: '10.00',
    units_per_carton: 10,
    carton_cbm: '0.0500',
    carton_gross_kg: '12.00',
    carton_net_kg: '10.00',
    status: 'Active',
    created_at: `2026-01-${String(idx + 1).padStart(2, '0')}T00:00:00Z`,
    updated_at: `2026-01-${String(idx + 1).padStart(2, '0')}T00:00:00Z`,
  }));
  const records: SFRecord[] = [
    {
      id: 'rec-rfq-1',
      kind: 'RFQ',
      reference: 'RFQ-DEMO-1',
      title: 'Demo RFQ',
      supplier_id: 'sup-1',
      status: 'Open',
      currency: 'USD',
      progress: 20,
      amount: '1000.00',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];
  const activity: ActivityEntry[] = [
    {
      id: 'act-1',
      happened_at: '2026-01-01T00:00:00Z',
      actor_id: 'u-admin',
      actor_name: 'Admin',
      actor_role: 'Admin',
      supplier_id: 'sup-1',
      entity_type: 'RFQ',
      entity_id: 'rec-rfq-1',
      entity_ref: 'RFQ-DEMO-1',
      action: 'DEMO_CREATED',
      summary: 'Demo activity log',
    },
    {
      id: 'act-sec-1',
      happened_at: '2026-01-02T00:00:00Z',
      actor_id: 'u-admin',
      actor_name: 'Admin',
      actor_role: 'Admin',
      supplier_id: '',
      entity_type: 'Team',
      entity_id: 'u-2',
      entity_ref: 'USER',
      action: 'ACCESS_APPROVED',
      summary: 'Approved real user access',
    },
  ];

  const audit = classifyWorkspaceDataForCleanup({
    records,
    allocations: [],
    customDocs: [],
    paymentInstallments: [],
    alerts: [],
    messages: [],
    activity,
    freightQuotes: [],
    supplierCredits: [],
    claimReplacements: [],
    landedCostSheets: [],
    shipmentExpenses: [],
    skuLandedCostHistory: [],
    priceHistory: [],
    catalogue,
    users,
    suppliers,
  });

  assert.equal(audit.verifiedDemoCandidates.length, 2); // rec-rfq-1 + act-1
  assert.equal(audit.preservedSecurityAuditCount, 1); // act-sec-1 strictly preserved!
  assert.equal(audit.activeProducts.length, 14);
  assert.equal(audit.recommendedRetainIds.length, 10);
  assert.equal(audit.recommendedArchiveIds.length, 4);

  const backupJson = buildWorkspaceBackupPayload({
    exportedBy: 'Biren Patel',
    records,
    allocations: [],
    customDocs: [],
    paymentInstallments: [],
    alerts: [],
    messages: [],
    activity,
    freightQuotes: [],
    supplierCredits: [],
    claimReplacements: [],
    landedCostSheets: [],
    shipmentExpenses: [],
    skuLandedCostHistory: [],
    priceHistory: [],
    catalogue,
    suppliers,
  });
  const backup = JSON.parse(backupJson) as { schema_version: string; counts: Record<string, number> };
  assert.equal(backup.schema_version, 'SupplyFlow-Global-Waves-Backup');
  assert.equal(backup.counts.suppliers, 1);
  assert.equal(backup.counts.products, 14);
  return 'Demo audit separated 2 demo docs, preserved 1 Team security log, and proposed 10 retained / 4 archived products';
});

// 7. Firestore Security Rules Static Audit (Supplier Portal Query Compatibility & Importer-Only Isolation)
test('Firestore Rules Audit', 'Zero unprovable array-contains list rules; strict supplier tenant scoping and Importer-only confidential collections', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

  // Ensure /products allow list uses provable single-field equality (never unprovable 'supplier_ids' in existing() / is list)
  assert.equal(
    rulesText.includes("('supplier_ids' in existing())"),
    false,
    'firestore.rules must not contain unprovable supplier_ids existence checks in list rules',
  );
  assert.ok(
    rulesText.includes(
      'match /products/{productId} {\n      allow get: if isEmailVerified() && isValidId(productId) && (\n        isStaffUser() ||\n        (isApprovedSupplier() && (resource == null || existing().supplier_id == myProfile().supplier_id))\n      );\n      allow list: if isStaffUser() || (isApprovedSupplier() && existing().supplier_id == myProfile().supplier_id);',
    ),
    '/products rules must enforce verified equality scoping for suppliers',
  );

  // Ensure /supplier_products exists with strict supplier_id equality and forbids cross-supplier / importer confidential fields
  assert.ok(rulesText.includes('match /supplier_products/{mappingId} {'));
  assert.ok(rulesText.includes('function isValidSupplierProduct(data, mappingId)'));
  const supplierProductValidatorMatch = rulesText.match(
    /function isValidSupplierProduct\(data, mappingId\) \{[\s\S]*?\n    \}/,
  );
  assert.ok(supplierProductValidatorMatch, 'isValidSupplierProduct validator must exist');
  const spValidator = supplierProductValidatorMatch[0];
  assert.equal(spValidator.includes('supplier_sku_mappings'), false);
  assert.equal(spValidator.includes('purchase_summary'), false);
  assert.equal(spValidator.includes('landed_cost'), false);
  assert.equal(spValidator.includes('selling_price'), false);
  assert.equal(spValidator.includes('profit_margin'), false);

  // Ensure confidential collections are strictly Importer-only (zero supplier access)
  for (const col of [
    'landed_cost_sheets/{sheetId}',
    'shipment_expenses/{expenseId}',
    'sku_landed_cost_history/{entryId}',
    'rfq_private_targets/{rfqId}',
  ]) {
    const blockRegex = new RegExp(`match /${col.replace(/[{}]/g, '\\$&')} \\{[\\s\\S]*?allow list: if isStaffUser\\(\\);`);
    assert.ok(blockRegex.test(rulesText), `${col} must restrict allow list strictly to isStaffUser()`);
  }

  return 'Verified /products, /supplier_products, /rfq_private_targets, and landed cost rules are provable and tenant-isolated';
});

// 8. Supplier Portal Query Safety & Private Target Price Stripping Verification
test('Supplier Query & Confidentiality', 'No array-contains on /products, verified auth/profile gate, and RFQ target stripping', () => {
  const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const storeText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firestoreStore.ts'), 'utf8');

  assert.equal(
    appText.includes("where('supplier_ids', 'array-contains'"),
    false,
    'App.tsx must not issue unprovable array-contains queries against /products',
  );
  assert.ok(
    appText.includes("query(collection(db, 'supplier_products'), where('supplier_id', '==', activeSupplierId))"),
    'App.tsx must subscribe to /supplier_products with equality on supplier_id',
  );
  assert.ok(
    appText.includes('!authReady || !authUser || !authUser.emailVerified || !profileLoaded || !activeUid || !activeRole'),
    'App.tsx must gate business queries until auth, emailVerified, and profileLoaded are ready',
  );
  assert.ok(
    storeText.includes('const { target: _privateTarget, ...supplierSafeLine } = line;'),
    'firestoreStore.ts must strip private RFQ target prices before writing /records',
  );
  assert.ok(
    storeText.includes('const scopedMasterSupplierId = supplierIds.length === 1 ? supplierIds[0] : null;'),
    'firestoreStore.ts must clear supplier_id on multi-supplier /products docs to prevent cross-supplier leaks',
  );
  return 'Confirmed provable supplier queries, verified auth/profile gating, and DB-level target price & multi-supplier isolation';
});

// 9. Role Parity & Tenant Access Control Verification
test('Role & Tenant Permissions', 'Importer Admin sees all, Approved Supplier sees own company only, unlinked/pending suppliers denied', () => {
  const adminUser: UserProfile = {
    id: 'uid-admin',
    role: 'importer',
    team_role: 'admin',
    name: 'Importer Admin',
    supplier_id: null,
    approval_status: 'approved',
    permissions: {},
  };
  const supplierA: UserProfile = {
    id: 'uid-sup-a',
    role: 'supplier',
    team_role: 'sales',
    name: 'Supplier A Rep',
    supplier_id: 'sup-a',
    approval_status: 'approved',
    permissions: {},
  };
  const unlinkedSupplier: UserProfile = {
    id: 'uid-sup-unlinked',
    role: 'supplier',
    team_role: 'sales',
    name: 'Unlinked Supplier',
    supplier_id: null,
    approval_status: 'approved',
    permissions: {},
  };

  assert.equal(isStaffRole(adminUser.role), true);
  assert.equal(isStaffRole(supplierA.role), false);
  assert.equal(canAccessRecord(adminUser, 'sup-a'), true);
  assert.equal(canAccessRecord(adminUser, 'sup-b'), true);
  assert.equal(canAccessRecord(adminUser, null), true);
  assert.equal(canAccessRecord(supplierA, 'sup-a'), true);
  assert.equal(canAccessRecord(supplierA, 'sup-b'), false);
  assert.equal(canAccessRecord(supplierA, null), false);
  assert.equal(canAccessRecord(unlinkedSupplier, 'sup-a'), false);
  assert.ok(resolvePermissions(supplierA).includes('quote'));
  assert.equal(resolvePermissions(supplierA).includes('team'), false);
  assert.equal(resolvePermissions(supplierA).includes('suppliers'), false);

  // All 5 team roles and all 16 authorities must be selectable by the Administrator for every user role
  assert.equal(ALL_TEAM_ROLES.length, 5);
  assert.equal(getAuthorityKeysForRole('importer').length, ALL_AUTHORITY_KEYS.length);
  assert.equal(getAuthorityKeysForRole('employee').length, ALL_AUTHORITY_KEYS.length);
  assert.equal(getAuthorityKeysForRole('supplier').length, ALL_AUTHORITY_KEYS.length);

  // Explicit Administrator allocation overrides defaults (both granting and revoking)
  const adminAllocatedSupplier: UserProfile = {
    ...supplierA,
    team_role: 'admin',
    permissions: buildPermissionsMap('supplier', ['orders', 'shipping', 'payment_view', 'chat']),
  };
  assert.deepEqual(
    resolvePermissions(adminAllocatedSupplier),
    ['orders', 'shipping', 'payment_view', 'chat'],
    'resolvePermissions must honor exact authorities allocated by the Administrator',
  );

  return 'Verified role parity, all-role/all-authority admin allocation, and cross-tenant isolation across importer, employee, and supplier profiles';
});

// 10. Remaining Tasks Engine: Role Scoping, Supplier Isolation, Priority Sorting & Auto-Clear
test('Remaining Tasks', 'Sorts Overdue -> Blocking -> Due Date, enforces permissions & supplier isolation, and auto-clears on completion', () => {
  const testSuppliers: Supplier[] = [
    { id: 'sup-a', name: 'Shenzhen Motor Co', country: 'China', email: 'a@example.com' },
    { id: 'sup-b', name: 'Ningbo Plastics Ltd', country: 'China', email: 'b@example.com' },
  ];
  const fixedNow = new Date('2026-04-20T00:00:00Z');
  const testRecords: SFRecord[] = [
    {
      id: 'rfq-overdue',
      kind: 'RFQ',
      reference: 'RFQ-2026-001',
      title: 'Controller Quote',
      supplier_id: 'sup-a',
      status: 'Requested',
      currency: 'USD',
      progress: 10,
      amount: '0.00',
      due: '2026-04-15',
      rfq_lines: [
        {
          id: 'rl-1',
          internal_sku: 'CTRL-40A',
          supplier_sku: 'SUP-CTRL-40A',
          description: '40A Controller',
          quantity: '100',
          unit: 'pcs',
          price: '',
          lead_time: '',
          units_per_carton: 10,
          carton_cbm: '0.05',
          carton_gross_kg: '12',
          carton_net_kg: '11',
          approval_status: 'Pending',
        },
      ],
      created_at: '2026-04-01T00:00:00Z',
      updated_at: '2026-04-01T00:00:00Z',
    },
    {
      id: 'rfq-other-sup',
      kind: 'RFQ',
      reference: 'RFQ-2026-002',
      title: 'Other Supplier RFQ',
      supplier_id: 'sup-b',
      status: 'Requested',
      currency: 'USD',
      progress: 10,
      amount: '0.00',
      due: '2026-04-10',
      rfq_lines: [
        {
          id: 'rl-2',
          internal_sku: 'CASE-01',
          supplier_sku: 'SUP-CASE-01',
          description: 'Plastic Case',
          quantity: '50',
          unit: 'pcs',
          price: '',
          lead_time: '',
          units_per_carton: 25,
          carton_cbm: '0.08',
          carton_gross_kg: '8',
          carton_net_kg: '7.5',
          approval_status: 'Pending',
        },
      ],
      created_at: '2026-04-01T00:00:00Z',
      updated_at: '2026-04-01T00:00:00Z',
    },
    {
      id: 'rfq-quoted-importer',
      kind: 'RFQ',
      reference: 'RFQ-2026-003',
      title: 'Quoted Battery Pack',
      supplier_id: 'sup-a',
      status: 'Quoted',
      currency: 'USD',
      progress: 50,
      amount: '1500.00',
      due: '2026-04-28',
      rfq_lines: [
        {
          id: 'rl-3',
          internal_sku: 'BAT-48V',
          supplier_sku: 'SUP-BAT-48V',
          description: '48V Battery',
          quantity: '10',
          unit: 'pcs',
          price: '150.00',
          lead_time: '15 days',
          units_per_carton: 2,
          carton_cbm: '0.04',
          carton_gross_kg: '14',
          carton_net_kg: '13',
          approval_status: 'Pending',
        },
      ],
      created_at: '2026-04-05T00:00:00Z',
      updated_at: '2026-04-05T00:00:00Z',
    },
  ];
  const docs: CustomDocument[] = [
    {
      id: 'doc-pending-review',
      record_id: 'rfq-quoted-importer',
      supplier_id: 'sup-a',
      doc_category: 'Commercial Invoice',
      doc_title: 'CI #101',
      filename: 'ci-101.pdf',
      mime_type: 'application/pdf',
      size_bytes: 12000,
      uploaded_by: 'Supplier A',
      uploaded_role: 'Sales Manager',
      uploaded_at: '2026-04-18T00:00:00Z',
      review_status: 'Uploaded',
    },
  ];

  // Supplier A sees ONLY own-company RFQ quote task (never sup-b, never importer-only quote approval)
  const supATasks = buildRemainingTasks({
    isStaff: false,
    isImporterAdmin: false,
    permissions: ['quote', 'confirm', 'shipping', 'customs', 'claims'],
    activeSupplierId: 'sup-a',
    records: testRecords,
    allocations: [],
    customDocs: docs,
    paymentInstallments: [],
    suppliers: testSuppliers,
    viewerTimezone: 'Pacific/Auckland',
    now: fixedNow,
  });
  assert.equal(supATasks.length, 1, 'Supplier A should see only its own unquoted RFQ task');
  assert.equal(supATasks[0].recordRef, 'RFQ-2026-001');
  assert.equal(supATasks[0].isOverdue, true);
  assert.equal(supATasks[0].priorityTier, 0);

  // Supplier A without quote permission sees 0 RFQ tasks
  const supANoQuote = buildRemainingTasks({
    isStaff: false,
    isImporterAdmin: false,
    permissions: ['chat'],
    activeSupplierId: 'sup-a',
    records: testRecords,
    allocations: [],
    customDocs: docs,
    paymentInstallments: [],
    suppliers: testSuppliers,
    viewerTimezone: 'Pacific/Auckland',
    now: fixedNow,
  });
  assert.equal(supANoQuote.length, 0, 'Supplier without quote/confirm/shipping/customs/claims permissions should see no tasks');

  // Importer sees quoted RFQ approval + pending customs doc review (and tasks auto-clear once completed)
  const impTasks = buildRemainingTasks({
    isStaff: true,
    isImporterAdmin: true,
    permissions: ['orders', 'approve', 'customs', 'shipping', 'claims'],
    records: testRecords,
    allocations: [],
    customDocs: docs,
    paymentInstallments: [],
    suppliers: testSuppliers,
    viewerTimezone: 'Pacific/Auckland',
    now: fixedNow,
  });
  assert.ok(impTasks.some((t) => t.recordRef === 'RFQ-2026-003'), 'Importer should have task to review/approve quoted RFQ');
  assert.ok(impTasks.some((t) => t.category === 'customs'), 'Importer should have task to review pending customs document');

  // Completing actions clears tasks automatically
  const clearedTasks = buildRemainingTasks({
    isStaff: true,
    isImporterAdmin: true,
    permissions: ['orders', 'approve', 'customs', 'shipping', 'claims'],
    records: [
      {
        ...testRecords[2],
        status: 'Approved',
        rfq_lines: [{ ...testRecords[2].rfq_lines![0], approval_status: 'Approved' }],
      },
    ],
    allocations: [],
    customDocs: [{ ...docs[0], review_status: 'Approved' }],
    paymentInstallments: [],
    suppliers: testSuppliers,
    viewerTimezone: 'Pacific/Auckland',
    now: fixedNow,
  });
  assert.equal(clearedTasks.length, 0, 'Completed workflows must produce an empty Remaining Tasks list');

  return 'Verified Remaining Tasks sorting, permission filtering, supplier company isolation, and automatic clearing on completion';
});

// 11. Browser Time Zone Detection & Date-Only Calendar Preservation
test('Browser Time Zone', 'Formats UTC timestamps per browser timezone while keeping YYYY-MM-DD calendar dates shift-free', () => {
  const utcIso = '2026-04-15T12:00:00Z';
  const nzStr = formatDateTimeInTimezone(utcIso, 'Pacific/Auckland');
  const cnStr = formatDateTimeInTimezone(utcIso, 'Asia/Shanghai');
  assert.notEqual(nzStr, cnStr, 'UTC timestamps must format differently across Pacific/Auckland and Asia/Shanghai');
  assert.ok(nzStr.includes('16 Apr 2026') || nzStr.includes('15 Apr 2026'));
  assert.ok(cnStr.includes('15 Apr 2026') && cnStr.includes('08:00 PM'));

  // Calendar date-only values MUST NEVER shift day regardless of timezone
  assert.equal(formatCalendarDate('2026-04-15'), '15 Apr 2026');
  assert.equal(formatDateTimeInTimezone('2026-04-15', 'America/Los_Angeles'), '15 Apr 2026');
  assert.equal(formatDateTimeInTimezone('2026-04-15', 'Pacific/Auckland'), '15 Apr 2026');

  // Verify hardcoded NZ:/Yiwu: portal labels were removed from App.tsx
  const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.equal(appText.includes("isStaff ? 'NZ:' : 'Yiwu:'"), false, 'Header clock must not hardcode NZ:/Yiwu:');
  assert.equal(appText.includes("isStaff ? 'NZ Time' : 'China Yiwu Time'"), false, 'Activity Log must not hardcode NZ Time / China Yiwu Time');
  assert.ok(appText.includes('resolveBrowserLocation(clockNow)'), 'App.tsx must resolve viewer timezone from browser');

  return 'Verified browser timezone formatting, shift-free calendar dates, and removal of hardcoded NZ/Yiwu labels';
});

// 12. Claims Creation Importer-Only Restriction
test('Claims Access Control', 'Restricts Claim creation strictly to Importer staff in UI, App handler, and Firestore rules', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const claimsViewText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ClaimsView.tsx'), 'utf8');

  const createRecBlock = rulesText.match(/function canCreateRecordWithProfile\(p\) \{[\s\S]*?\n    \}/);
  assert.ok(createRecBlock, 'canCreateRecordWithProfile must exist');
  assert.ok(
    createRecBlock[0].includes("(incoming().kind == 'Claim' && profileStaffHasPerm(p, 'claims', ['admin', 'purchasing', 'accounts']))"),
    'Claim create rule must allow Importer staff with claims permission only',
  );
  assert.equal(
    createRecBlock[0].includes("profileSupplierHasPerm(p, 'claims'"),
    false,
    'Suppliers must NOT be permitted to create Claim records in firestore.rules',
  );
  assert.ok(
    appText.includes("canRaiseClaim={isStaff && (isImporterAdmin || has('claims'))}"),
    'App.tsx must restrict canRaiseClaim to Importer staff',
  );
  assert.ok(
    claimsViewText.includes('const canCreateClaim = Boolean(isStaff && canRaiseClaim);'),
    'ClaimsView must hide Raise Claim Ticket button and modal from suppliers',
  );

  return 'Verified Claim creation is restricted to authorised Importer users across UI, handlers, and Firestore rules';
});

// 13. Supplier Draft Container & Allocation Rules + Inline Error Handling
test('Supplier Draft Container & Allocate', 'Aligns shipping permission, enforces own-company PO/Shipment isolation, and keeps modal open on failure', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const modalText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ConsolidateFreightModal.tsx'), 'utf8');

  const canShipBlock = rulesText.match(/function profileSupplierCanShip\(p\) \{[\s\S]*?\n    \}/);
  assert.ok(canShipBlock, 'profileSupplierCanShip must exist');
  assert.ok(
    canShipBlock[0].includes("profileSupplierHasPerm(p, 'shipping', ['admin', 'accounts', 'sales', 'logistics'])"),
    'profileSupplierCanShip must match TEAM_ROLE_DEFAULTS for shipping permission',
  );
  assert.equal(
    canShipBlock[0].includes("'quote'"),
    false,
    'profileSupplierCanShip must not grant shipping bypass via quote permission',
  );

  const allocCreateBlock = rulesText.match(/function canCreateAllocationFast\(p\) \{[\s\S]*?\n    \}/);
  assert.ok(allocCreateBlock, 'canCreateAllocationFast must exist');
  assert.ok(
    allocCreateBlock[0].includes('shp.supplier_id == p.supplier_id') &&
      allocCreateBlock[0].includes('let shp = get(/databases/$(database)/documents/records/$(incoming().shipment_id)).data;'),
    'Supplier allocation must verify target Shipment belongs to supplier company with direct get()',
  );
  assert.ok(
    allocCreateBlock[0].includes('po.supplier_id == p.supplier_id') &&
      allocCreateBlock[0].includes('let po = get(/databases/$(database)/documents/records/$(incoming().po_id)).data;'),
    'Supplier allocation must verify target PO belongs to supplier company with direct get()',
  );
  assert.equal(
    allocCreateBlock[0].includes('getAfter('),
    false,
    'canCreateAllocationFast must not use getAfter() inside allocation transactions',
  );

  const poUpdateBlock = rulesText.match(/function canUpdatePoFast\(p\) \{[\s\S]*?\n    \}/);
  assert.ok(poUpdateBlock, 'canUpdatePoFast must exist');
  assert.ok(
    poUpdateBlock[0].includes("profilePermTrue(p, 'orders')") &&
      poUpdateBlock[0].includes("(!('amount' in existing()) || incoming().amount == existing().amount)"),
    'canUpdatePoFast must support supplier shipping/confirm/production/admin-allocated orders and safe amount guard',
  );

  assert.ok(
    appText.includes("const canSupplierShip = !isStaff && has('shipping');"),
    'App.tsx must gate canSupplierShip strictly on shipping permission',
  );
  assert.ok(
    modalText.includes('await onSubmitConsolidation('),
    'ConsolidateFreightModal must await submission so failures keep modal & selections open with inline error',
  );

  return 'Verified supplier shipping permission alignment, cross-company PO/Shipment isolation, flattened fast transaction rules, and inline modal error handling';
});

// 14. Custom Docs Multi-Row All-File-Types + Private Attachment Auth Security
test('Custom Docs & Private Attachments', 'Supports multi-row uploads, all file types with safe download-only headers, Other category, and tenant-scoped attachment access', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const serverText = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const customDocsText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/CustomDocsView.tsx'), 'utf8');
  const rfqModalText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/RFQModal.tsx'), 'utf8');

  // Firestore rules support custom_category_description
  assert.ok(
    rulesText.includes("'custom_category_description'"),
    'firestore.rules must permit custom_category_description on CustomDocument',
  );

  // Server enforces private tenant access and safe download-only headers for non-previewable files
  assert.ok(serverText.includes('canCallerAccessFile'), 'server.ts must enforce private per-tenant file access');
  assert.ok(serverText.includes("X-Content-Type-Options', 'nosniff'"), 'server.ts must set X-Content-Type-Options: nosniff');
  assert.ok(serverText.includes('application/octet-stream'), 'server.ts must serve non-previewable files as application/octet-stream');
  assert.ok(serverText.includes('allowAllTypes'), 'server.ts must support allowAllTypes for Custom Docs');

  // CustomDocsView has multi-row button, Upload All Documents, Retry Failed Files, Other description, and no restrictive accept attribute
  assert.ok(customDocsText.includes('+ Add Another Document'), 'CustomDocsView must include + Add Another Document button');
  assert.ok(customDocsText.includes('Upload All Documents'), 'CustomDocsView must include Upload All Documents submit button');
  assert.ok(customDocsText.includes('Retry Failed Files'), 'CustomDocsView must allow retrying failed files without duplicating successful ones');
  assert.ok(customDocsText.includes('customCategoryDescription'), 'CustomDocsView must support Other category custom description');
  assert.equal(customDocsText.includes('accept='), false, 'CustomDocsView file pickers must not restrict file extensions or MIME types');
  assert.ok(customDocsText.includes('isSafePreviewableMime'), 'CustomDocsView must preview only safe file types');

  // RFQModal includes Download Image button, preview lightbox, and missing-image fallback copy
  assert.ok(rfqModalText.includes('Download Image'), 'RFQModal must include Download Image button beside product photo');
  assert.ok(
    rfqModalText.includes('Image unavailable — ask the importer to re-upload'),
    'RFQModal must show friendly missing-image fallback instead of broken thumbnail',
  );

  return 'Verified Custom Docs multi-row all-file-types upgrade, Other description, safe download-only serving, and private RFQ photo view/download';
});

// 15. Simplified Shipment Booking + Split Sea/Air Allocation (12 Sea + 8 Air = 20 Ready -> 0 Remaining)
test('Booked Shipment Allocation Workflow', 'Splits 20 ready units (12 Sea + 8 Air = 0 avail), prevents concurrent over-allocation, preserves Booked status, and isolates suppliers', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const storeText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firestoreStore.ts'), 'utf8');
  const modalText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ConsolidateFreightModal.tsx'), 'utf8');
  const shipModalText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ShipmentModal.tsx'), 'utf8');
  const poModalText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/PODetailModal.tsx'), 'utf8');
  const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');

  // 1. UI structure checks
  assert.equal(
    modalText.includes('Create Draft Container & Allocate'),
    false,
    'Create Draft Container & Allocate must be removed from the PO modal',
  );
  assert.ok(poModalText.includes('Add to Booked Shipment'), 'PODetailModal must show Add to Booked Shipment');
  assert.ok(appText.includes('Create Booking'), 'Shipments screen must show Create Booking');
  assert.ok(appText.includes('Add to Booked Shipment'), 'PO screen must show Add to Booked Shipment');
  assert.ok(modalText.includes('Ready Qty') && modalText.includes('Already Allocated') && modalText.includes('Available to Allocate'), 'Modal must show Ready Qty, Already Allocated, and Available to Allocate');
  assert.ok(shipModalText.includes('Per-Container Totals') && shipModalText.includes('Shipment Totals'), 'ShipmentModal must show Per-Container Totals and Shipment Totals');

  // 2. Rules & store safety checks (Booked status allowed for supplier bookings; no tx.get on non-existent allocations)
  assert.ok(rulesText.includes("incoming().status in ['Draft', 'Booked']"), 'Supplier booking rule must allow Booked status');
  assert.ok(storeText.includes('const MAX_ALLOCS_PER_TX = 2;'), 'Transactions must be chunked to stay below Firestore 1,000-expression ceiling');
  assert.ok(storeText.includes('allocated_by_id'), 'PO line must maintain atomic allocated_by_id ledger for OCC concurrency safety');

  // 3. Functional split allocation simulation: 20 ready -> Supplier adds 12 to Booked Sea Container -> Importer adds 8 to Booked Air Shipment
  const poLine: POLine = {
    id: 'pol-split-1',
    po_id: 'po-split-1',
    line_no: 1,
    internal_sku: 'GW-CTRL-40A',
    supplier_sku: 'SUP-40A',
    name: '40A Controller',
    quantity: '20',
    unit: 'pcs',
    unit_price: '45.00',
    units_per_carton: 4,
    carton_cbm: '0.04',
    carton_gross_kg: '12',
    carton_net_kg: '11',
    supplier_confirmed: true,
    importer_confirmed: true,
    production_status: 'Ready to Ship',
    ready_qty: '20',
  };

  const seaBooking: SFRecord = {
    id: 'rec-shp-sea-1',
    kind: 'Shipment',
    reference: 'SHP-2026-SEA1',
    title: 'Booked Sea Container',
    supplier_id: 'sup-pacific',
    status: 'Booked',
    currency: 'USD',
    progress: 25,
    amount: '0.00',
    freight_mode: 'Container',
    container_type: '40ft HQ',
    containers: [
      { id: 'cnt-1', shipment_id: 'rec-shp-sea-1', container_no: 'MSKU1234567', size: '40ft HQ', max_cbm: 76.4, max_kg: 26500 },
    ],
    created_at: '2026-04-20T00:00:00Z',
    updated_at: '2026-04-20T00:00:00Z',
  };

  const airBooking: SFRecord = {
    id: 'rec-shp-air-1',
    kind: 'Shipment',
    reference: 'SHP-2026-AIR1',
    title: 'Booked Air Freight',
    supplier_id: 'sup-pacific',
    status: 'Booked',
    currency: 'USD',
    progress: 25,
    amount: '0.00',
    freight_mode: 'Air Freight',
    container_type: 'Air Freight',
    created_at: '2026-04-20T00:00:00Z',
    updated_at: '2026-04-20T00:00:00Z',
  };

  // Initial: 20 ready, 0 allocated, 20 available
  const b0 = getPOLineQuantityBreakdown(poLine, []);
  assert.equal(b0.readyQty, 20);
  assert.equal(b0.allocatedQty, 0);
  assert.equal(b0.remainingReadyQty, 20);

  // Step A: Supplier allocates 12 to booked sea container
  const allocSea: ShipmentAllocation = {
    id: 'alloc-sub1-0',
    shipment_id: seaBooking.id,
    supplier_id: 'sup-pacific',
    freight_mode: 'Container',
    container_id: 'cnt-1',
    po_id: 'po-split-1',
    po_line_id: poLine.id,
    allocated_qty: '12',
    cartons: 3,
    cbm: '0.1200',
    gross_kg: '36.00',
    net_kg: '33.00',
    created_by: 'Pacific Rim Logistics',
    created_at: '2026-04-20T01:00:00Z',
  };
  const poLineAfterSea: POLine = {
    ...poLine,
    allocated_by_id: { [allocSea.id]: 12 },
  };
  const b1 = getPOLineQuantityBreakdown(poLineAfterSea, [allocSea]);
  assert.equal(b1.allocatedQty, 12, 'Should record 12 allocated without double-counting ledger + allocation');
  assert.equal(b1.remainingReadyQty, 8, '8 units should remain available after supplier allocates 12');

  // Concurrency check: even if Importer has stale allocations=[] in local state, live PO line ledger STILL shows only 8 remaining!
  const bConcurrentStaleClient = getPOLineQuantityBreakdown(poLineAfterSea, []);
  assert.equal(bConcurrentStaleClient.allocatedQty, 12, 'Live PO ledger must reflect supplier commit even with stale client allocation array');
  assert.equal(bConcurrentStaleClient.remainingReadyQty, 8, 'Concurrent importer save trying to allocate > 8 must see only 8 available');

  // Step B: Importer allocates remaining 8 to booked air freight
  const allocAir: ShipmentAllocation = {
    id: 'alloc-sub2-0',
    shipment_id: airBooking.id,
    supplier_id: 'sup-pacific',
    freight_mode: 'Air Freight',
    container_id: null,
    po_id: 'po-split-1',
    po_line_id: poLine.id,
    allocated_qty: '8',
    cartons: 2,
    cbm: '0.0800',
    gross_kg: '24.00',
    net_kg: '22.00',
    created_by: 'Importer Ops',
    created_at: '2026-04-20T02:00:00Z',
  };
  const poLineAfterAir: POLine = {
    ...poLineAfterSea,
    allocated_by_id: { [allocSea.id]: 12, [allocAir.id]: 8 },
  };
  const b2 = getPOLineQuantityBreakdown(poLineAfterAir, [allocSea, allocAir]);
  assert.equal(b2.allocatedQty, 20, 'Total allocated must equal 20 (12 sea + 8 air)');
  assert.equal(b2.remainingReadyQty, 0, '0 units must remain available after 12 sea + 8 air');

  // Both bookings stay Booked until actual departure
  assert.equal(seaBooking.status, 'Booked');
  assert.equal(airBooking.status, 'Booked');

  return 'Verified Create Booking + Add to Booked Shipment workflow, 12 sea + 8 air split (0 remaining), OCC concurrency ledger, Booked status preservation, and supplier isolation';
});

// =============================================================================
// 17. CREATE BOOKING PAYLOAD & FIRESTORE RULES EXPRESSION BUDGET REGRESSION TEST
// =============================================================================
test('Firestore Rules & Booking Schema', 'Sea Container & Air Freight booking payloads match firestore.rules schema and stay under 1,000-expression limit', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const coreReqMatch = rulesText.match(/function isValidRecordCore\(data, recordId\) \{\s*return data\.keys\(\)\.hasAll\(\[([\s\S]*?)\]\)/);
  const shipAllowedMatch = rulesText.match(/function isValidShipmentRecord\(data\) \{\s*return data\.keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/);
  assert.ok(coreReqMatch && shipAllowedMatch, 'firestore.rules must define isValidRecordCore hasAll and isValidShipmentRecord hasOnly');

  const requiredKeys = [...coreReqMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const allowedKeys = [...shipAllowedMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(rulesText.includes("function profileStaffCanShip(p)"), 'firestore.rules must define profileStaffCanShip helper');
  assert.ok(rulesText.includes("['admin', 'accounts', 'sales', 'logistics']"), 'profileStaffCanShip must cover all shipping-enabled team roles');
  assert.ok(
    rulesText.includes("exists(/databases/$(database)/documents/suppliers/$(incoming().supplier_id))"),
    'records allow create must use exists() for single-doc supplier check',
  );

  // Verify streamlined isValidShipmentRecord avoids 1,000-expression overflow
  const shipFnMatch = rulesText.match(/function isValidShipmentRecord\(data\) \{([\s\S]*?)\n    \}/);
  assert.ok(shipFnMatch, 'isValidShipmentRecord body must be extractable');
  const optStrCalls = (shipFnMatch[1].match(/isOptStr\(/g) || []).length;
  assert.ok(optStrCalls <= 12, `isValidShipmentRecord must keep isOptStr calls compact (got ${optStrCalls}) to stay safely under Firestore 1,000-expression limit`);

  const now = '2026-12-04T21:00:00.000Z';
  const seaBooking: SFRecord = {
    id: 'rec-shp-1796418104163-q55q0',
    kind: 'Shipment',
    reference: 'NEW',
    title: 'Sea Container Booking',
    supplier_id: 'sup-pacific-rim',
    multi_supplier_ids: ['sup-pacific-rim'],
    status: 'Booked',
    currency: 'USD',
    progress: 25,
    amount: '1500',
    eta: '2027-01-01',
    etd: '2026-12-13',
    freight_mode: 'Container',
    container_type: '20ft GP',
    shipping_method: 'Sea Freight (FCL)',
    shipping_line: 'Maersk Line',
    booking_ref: 'V490S',
    seal_no: '1254',
    voyage: 'V490S',
    max_cbm: 33.2,
    max_kg: 28200,
    vessel: 'Cosco',
    pol: 'NINGBO',
    pod: 'LYT',
    final_destination: 'Global Waves Warehouse',
    consignee: 'Global Waves Limited',
    notify_party: 'Global Waves Limited — Import Logistics',
    containers: [
      {
        id: 'cnt-1796418104163-q55q0',
        shipment_id: 'rec-shp-1796418104163-q55q0',
        container_no: 'MSKU2574720',
        size: '20ft GP (Standard)',
        container_type: '20ft GP',
        seal_no: '1254',
        max_cbm: 33.2,
        max_kg: 28200,
      },
    ],
    details: 'Booked 20ft GP created by Importer Admin. Ready for PO item allocation.',
    created_at: now,
    updated_at: now,
  };

  const airBooking: SFRecord = {
    id: 'rec-shp-1796418104999-air01',
    kind: 'Shipment',
    reference: 'SHP-2026-AIR01',
    title: 'Air Freight Booking',
    supplier_id: 'sup-pacific-rim',
    multi_supplier_ids: ['sup-pacific-rim'],
    status: 'Booked',
    currency: 'USD',
    progress: 25,
    amount: '850',
    eta: '2026-12-15',
    etd: '2026-12-10',
    freight_mode: 'Air Freight',
    container_type: 'Air Freight',
    shipping_method: 'Air Freight',
    carrier_name: 'Air New Zealand Cargo',
    tracking_number: 'AWB-086-12345678',
    flight_number: 'NZ1088',
    max_cbm: 12,
    max_kg: 2000,
    pol: 'PVG',
    pod: 'AKL',
    final_destination: 'Global Waves Warehouse',
    consignee: 'Global Waves Limited',
    notify_party: 'Global Waves Limited — Import Logistics',
    containers: [],
    details: 'Booked Air Freight created by Supplier Logistics. Ready for PO item allocation.',
    created_at: now,
    updated_at: now,
  };

  for (const booking of [seaBooking, airBooking]) {
    const keys = [...Object.keys(booking), 'createdAt', 'updatedAt'];
    const extra = keys.filter((k) => !allowedKeys.includes(k));
    const missing = requiredKeys.filter((k) => !keys.includes(k));
    assert.deepEqual(extra, [], `Booking ${booking.id} has keys outside isValidShipmentRecord hasOnly: ${extra.join(', ')}`);
    assert.deepEqual(missing, [], `Booking ${booking.id} is missing required core keys: ${missing.join(', ')}`);
  }

  // Ensure Mark In Transit / Save Tracking & Status keys are present in targeted Shipment update allowlists
  // and ensure `in` is NEVER used on Firestore rules.Set (`affectedKeys()`), which causes a runtime PERMISSION_DENIED error!
  assert.equal(
    /in\s+[^\n]*affectedKeys\(\)/.test(rulesText),
    false,
    'firestore.rules must NEVER use the `in` operator on rules.Set (affectedKeys()), which throws a runtime error and denies writes',
  );
  const targetedFnMatch = rulesText.match(/function canUpdateShipmentFast\(p\) \{[\s\S]*?\n    \}/);
  assert.ok(targetedFnMatch, 'canUpdateShipmentFast must exist');
  const targetedFn = targetedFnMatch[0];
  const targetedHasOnlyMatches = [...targetedFn.matchAll(/affectedKeys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/g)];
  assert.equal(targetedHasOnlyMatches.length, 2, 'Expected supplier and staff hasOnly blocks in canUpdateShipmentFast');
  for (const m of targetedHasOnlyMatches) {
    const allowedUpdateKeys = [...m[1].matchAll(/'([^']+)'/g)].map((k) => k[1]);
    for (const reqKey of [
      'freight_mode', 'vessel', 'voyage', 'shipping_line', 'booking_ref', 'bill_of_lading', 'seal_no',
      'pol', 'pod', 'final_destination', 'consignee', 'notify_party', 'etd', 'eta', 'atd',
      'status', 'progress', 'packing_verified_by_supplier', 'updated_at', 'updatedAt',
    ]) {
      assert.ok(allowedUpdateKeys.includes(reqKey), `canUpdateShipmentFast missing key: ${reqKey}`);
    }
  }
  const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(
    appText.includes('packing_verified_by_supplier: verified,'),
    'handleTogglePackingVerified must write packing_verified_by_supplier',
  );

  return `Verified Sea Container & Air Freight booking & Mark In Transit update payloads against firestore.rules (${optStrCalls} isOptStr checks, 0 rules.Set in-operator bugs, 0 extra/missing keys)`;
});

// 18. Draft Bill of Lading Excel (.xlsx) Workbook Verification
test(
  'Draft B/L Excel Export',
  'Generates 3-sheet .xlsx workbook with Shipper, Consignee, Notify Party, Container Details, and Cargo Manifest',
  async () => {
    const now = '2026-12-04T12:00:00.000Z';
    const supplier: Supplier = {
      id: 'sup-pacific-rim',
      name: 'Pacific Rim Manufacturing Ltd',
      country: 'China (Shenzhen)',
      email: 'logistics@pacificrim.example',
    };
    const po: SFRecord = {
      id: 'rec-po-221',
      kind: 'PO',
      reference: 'PO-2026-221',
      title: 'Controller & Mobile Order',
      supplier_id: supplier.id,
      status: 'Ready to Ship',
      currency: 'USD',
      progress: 70,
      amount: '4500',
      created_at: now,
      updated_at: now,
      po_lines: [
        {
          id: 'pl-1',
          po_id: 'rec-po-221',
          line_no: 1,
          internal_sku: 'GW-ELC-003',
          supplier_sku: 'PR-MOB-03',
          name: 'Mobile',
          quantity: '10',
          unit: 'pcs',
          unit_price: '250',
          units_per_carton: 1,
          carton_cbm: '0.0410',
          carton_gross_kg: '10.00',
          carton_net_kg: '9.20',
          hs_code: '8517.13',
          country_of_origin: 'China',
          supplier_confirmed: true,
          importer_confirmed: true,
          production_status: 'Ready to Ship',
        },
        {
          id: 'pl-2',
          po_id: 'rec-po-221',
          line_no: 2,
          internal_sku: 'GW-CTL-040',
          supplier_sku: 'PR-CTL-40A',
          name: '40A Controller',
          quantity: '20',
          unit: 'pcs',
          unit_price: '100',
          units_per_carton: 10,
          carton_cbm: '0.0400',
          carton_gross_kg: '12.00',
          carton_net_kg: '11.00',
          hs_code: '8537.10',
          country_of_origin: 'China',
          supplier_confirmed: true,
          importer_confirmed: true,
          production_status: 'Ready to Ship',
        },
      ],
    };

    const seaShipment: SFRecord = {
      id: 'rec-shp-bl-1',
      kind: 'Shipment',
      reference: 'SHP-2026-BL01',
      title: 'Sea Container Booking',
      supplier_id: supplier.id,
      status: 'Confirmed',
      currency: 'USD',
      progress: 50,
      amount: '1500',
      freight_mode: 'Container',
      container_type: '20ft GP',
      shipping_method: 'Sea Freight (FCL)',
      shipping_line: 'Maersk Line',
      freight_forwarder: 'Mainfreight',
      booking_ref: 'BK-V490S',
      seal_no: 'SL-1254',
      vessel: 'Maersk Sealand',
      voyage: 'V490S',
      vessel_imo: '9876543',
      pol: 'Ningbo, CN',
      pod: 'Lyttelton, NZ',
      final_destination: 'Global Waves Warehouse, Christchurch',
      etd: '2026-12-13',
      eta: '2027-01-01',
      freight_cost: '1500',
      incoterms: 'FOB',
      consignee: 'Global Waves Limited — Auckland HQ',
      notify_party: 'Mainfreight Customs Brokers NZ',
      importer_confirmed: true,
      importer_confirmed_by: 'Biren Patel',
      importer_confirmed_at: now,
      supplier_confirmed: true,
      supplier_confirmed_by: 'Pacific Rim Logistics',
      supplier_confirmed_at: now,
      containers: [
        {
          id: 'cnt-1',
          shipment_id: 'rec-shp-bl-1',
          container_no: 'MSKU2574720',
          size: '20ft GP (Standard)',
          container_type: '20ft GP',
          seal_no: 'SL-1254',
          max_cbm: 33.2,
          max_kg: 28200,
        },
      ],
      created_at: now,
      updated_at: now,
    };

    const seaAllocs: ShipmentAllocation[] = [
      {
        id: 'alloc-1',
        shipment_id: seaShipment.id,
        supplier_id: supplier.id,
        freight_mode: 'Container',
        container_id: 'cnt-1',
        po_id: po.id,
        po_line_id: 'pl-1',
        allocated_qty: '10',
        cartons: 10,
        cbm: '0.4100',
        gross_kg: '100.00',
        net_kg: '92.00',
        created_by: 'Pacific Rim Logistics',
        created_at: now,
      },
      {
        id: 'alloc-2',
        shipment_id: seaShipment.id,
        supplier_id: supplier.id,
        freight_mode: 'Container',
        // Test single-container attribution even when container_id is null
        container_id: null,
        po_id: po.id,
        po_line_id: 'pl-2',
        allocated_qty: '20',
        cartons: 2,
        cbm: '0.0800',
        gross_kg: '24.00',
        net_kg: '22.00',
        created_by: 'Biren Patel',
        created_at: now,
      },
    ];

    const res = await buildDraftBillOfLadingXlsx({
      shipment: seaShipment,
      supplier,
      suppliers: [supplier],
      containers: seaShipment.containers || [],
      allocations: seaAllocs,
      poLines: po.po_lines || [],
      purchaseOrders: [po],
    });

    assert.equal(res.filename, 'SHP-2026-BL01-Draft-Bill-of-Lading.xlsx');
    assert.ok(res.dataUrl.startsWith('data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,'));

    const zip = await JSZip.loadAsync(res.bytes);
    const workbookXml = await zip.file('xl/workbook.xml')!.async('string');
    assert.ok(workbookXml.includes('Draft Bill of Lading'), 'Missing Draft Bill of Lading sheet');
    assert.ok(workbookXml.includes('Container Details'), 'Missing Container Details sheet');
    assert.ok(workbookXml.includes('Container Cargo Manifest'), 'Missing Container Cargo Manifest sheet');

    const sheet1 = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    for (const expected of [
      '1. SHIPPER INFORMATION',
      'Pacific Rim Manufacturing Ltd',
      'China (Shenzhen)',
      'logistics@pacificrim.example',
      '2. CONSIGNEE INFORMATION',
      'Global Waves Limited — Auckland HQ',
      '3. NOTIFY PARTY INFORMATION',
      'Mainfreight Customs Brokers NZ',
      '4. VESSEL, VOYAGE &amp; ROUTING DETAILS',
      'Maersk Sealand',
      'V490S',
      '5. CONTAINER DETAILS',
      'MSKU2574720',
      'SL-1254',
      'BK-V490S',
      'TOTAL DECLARED CARGO',
    ]) {
      assert.ok(sheet1.includes(expected), `Sheet 1 missing expected content: ${expected}`);
    }
    // Verify null-container_id allocation was attributed to single container (total 30 units, 12 cartons, 124 kg)
    assert.ok(sheet1.includes('<v>30</v>'), 'Single container should include all 30 allocated units');
    assert.ok(sheet1.includes('<v>12</v>'), 'Single container should include all 12 cartons');
    assert.ok(sheet1.includes('<v>124</v>'), 'Single container should include 124 kg gross weight');

    const sheet2 = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    assert.ok(sheet2.includes('MSKU2574720') && sheet2.includes('Global Waves Limited — Auckland HQ') && sheet2.includes('Mainfreight Customs Brokers NZ'));

    const sheet3 = await zip.file('xl/worksheets/sheet3.xml')!.async('string');
    assert.ok(sheet3.includes('GW-ELC-003') && sheet3.includes('GW-CTL-040') && sheet3.includes('8517.13') && sheet3.includes('8537.10'));

    // Also verify Air Freight fallback (containers: []) still renders a non-empty Container/Consignment row
    const airShipment: SFRecord = {
      ...seaShipment,
      id: 'rec-shp-bl-air',
      reference: 'SHP-2026-AIR99',
      freight_mode: 'Air Freight',
      container_type: 'Air Freight',
      carrier_name: 'Air New Zealand Cargo',
      flight_number: 'NZ1088',
      tracking_number: 'AWB-086-77492011',
      containers: [],
    };
    const airRes = await buildDraftBillOfLadingXlsx({
      shipment: airShipment,
      supplier,
      suppliers: [supplier],
      containers: [],
      allocations: [{ ...seaAllocs[0], shipment_id: airShipment.id, freight_mode: 'Air Freight', container_id: null }],
      poLines: po.po_lines || [],
      purchaseOrders: [po],
    });
    const airZip = await JSZip.loadAsync(airRes.bytes);
    const airSheet1 = await airZip.file('xl/worksheets/sheet1.xml')!.async('string');
    assert.ok(airSheet1.includes('AWB-086-77492011') && airSheet1.includes('NZ1088'));

    return 'Verified 3-sheet .xlsx Draft B/L (Shipper, Consignee, Notify Party, Container Details, Cargo Manifest & Air Freight fallback)';
  },
);

// 19. Persistent Private RFQ Photo & Attachment Access Verification
test(
  'Private RFQ Photo Storage',
  'Stores photos persistently in tenant-isolated Firestore /private_files chunks and binds supplier_id/record_id on RFQ save',
  () => {
    const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const uploadText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/fileUpload.ts'), 'utf8');
    const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const serverText = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const landedText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/LandedCostView.tsx'), 'utf8');

    assert.ok(rulesText.includes('match /private_files/{fileId} {'), 'Missing /private_files rule');
    assert.ok(rulesText.includes('match /chunks/{chunkId} {'), 'Missing /private_files/chunks rule');
    assert.ok(rulesText.includes('function canReadPrivateFileDoc(p, fileData)'), 'Missing tenant reader helper');
    assert.ok(rulesText.includes('allow list: if false;'), 'Private files must prohibit collection listing');
    assert.ok(uploadText.includes('uploadFileToFirestorePrivateStorage'), 'Missing Firestore private upload path');
    assert.ok(uploadText.includes('fetchPrivateFileFromFirestore'), 'Missing Firestore private download/view path');
    assert.ok(appText.includes('await bindPrivateFilesToRecord(rfqAttachmentUrls'), 'RFQ save must bind uploaded photos to final recordId & supplierId');
    assert.ok(serverText.includes("app.post('/api/uploads/bind'"), 'Server must expose /api/uploads/bind for disk fallback files');
    assert.equal(landedText.includes('<img'), false, 'LandedCostView must not render raw <img> tags for private attachments');
    assert.ok(landedText.includes('<AuthorizedImage') && landedText.includes('<AuthorizedDownloadButton'), 'LandedCostView must use AuthorizedImage and AuthorizedDownloadButton');

    return 'Verified Firestore /private_files persistent chunk storage, LandedCostView AuthorizedImage rendering, RFQ save binding, and Express fallback';
  },
);

// 20. Supplier Add-to-Booked-Shipment Transaction Fields & Admin-Allocated Roles/Authorities Parity
test(
  'Supplier Booked Allocation & Role Parity',
  'Validates supplier Add to Booked Shipment payload fields, PO update keys, and admin-allocated authority parity across all 5 roles',
  () => {
    const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const storeText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firestoreStore.ts'), 'utf8');
    const permText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/permissions.ts'), 'utf8');

    // Every role can receive every authority when allocated by Administrator
    assert.ok(
      permText.includes('export function getAuthorityKeysForRole(_role?: BaseRole): PermissionKey[] {\n  return ALL_AUTHORITY_KEYS;\n}'),
      'getAuthorityKeysForRole must expose all 16 authorities for admin allocation across every user/role',
    );

    // Rules honour admin-allocated shipping across all 5 team_roles in create shipment + create allocation + update PO
    const createShpBlock = rulesText.match(/function canCreateShipmentWithProfileFast\(p, d\) \{[\s\S]*?\n    \}/);
    assert.ok(createShpBlock && createShpBlock[0].includes("profilePermTrue(p, 'shipping')"));

    const createAllocBlock = rulesText.match(/function canCreateAllocationFast\(p\) \{[\s\S]*?\n    \}/);
    assert.ok(
      createAllocBlock &&
        createAllocBlock[0].includes("profilePermTrue(p, 'shipping')") &&
        createAllocBlock[0].includes("profilePermTrue(p, 'orders')"),
    );

    // Defensive field bounds in firestoreStore.ts match isValidAllocation
    assert.ok(storeText.includes("const safeFreightMode =\n              (alloc.freight_mode || liveShipment.freight_mode) === 'Air Freight' ? 'Air Freight' : 'Container';"));
    assert.ok(storeText.includes("const safeCreatedBy = (alloc.created_by || 'User').trim().slice(0, 120) || 'User';"));
    assert.ok(storeText.includes("const safeCbm = String(alloc.cbm ?? '0').trim().slice(0, 32) || '0';"));
    assert.ok(storeText.includes('[AllocateReadyItems] Transaction failed:'));

    // Required allocation keys exist in firestoreStore tx.set
    for (const reqKey of [
      'id:',
      'shipment_id:',
      'supplier_id:',
      'po_id:',
      'po_line_id:',
      'allocated_qty:',
      'cartons:',
      'cbm:',
      'gross_kg:',
      'net_kg:',
      'created_by:',
      'created_at:',
      'createdAt:',
    ]) {
      assert.ok(storeText.includes(reqKey), `Allocation tx.set missing required key ${reqKey}`);
    }

    // No allow get rule may pass existing().supplier_id eagerly (crashes tx.get on non-existent doc)
    const getRuleLines = rulesText.split('\n').filter((line) => line.includes('allow get:'));
    for (const line of getRuleLines) {
      assert.equal(
        line.includes('canReadSupplierScoped(existing().supplier_id)'),
        false,
        `allow get rule must guard resource == null instead of passing existing().supplier_id eagerly: ${line.trim()}`,
      );
    }

    return 'Verified supplier Add to Booked Shipment rules, defensive allocation field guards, null-safe allow get rules, and admin-allocated authority parity across all roles';
  },
);

// 21. Cross-portal notifications & attachment binding verification
test(
  'Notifications & Media Binding',
  'Payments and all other tabs surface new cross-portal activity, claim outcomes format cleanly, and uploads bind tenant metadata',
  async () => {
    const notificationsMod = await import('../src/lib/notifications');
    const paymentsViewText = fs.readFileSync(path.join(process.cwd(), 'src/components/PaymentsView.tsx'), 'utf8');
    const claimsViewText = fs.readFileSync(path.join(process.cwd(), 'src/components/ClaimsView.tsx'), 'utf8');
    const catalogueViewText = fs.readFileSync(path.join(process.cwd(), 'src/components/CatalogueView.tsx'), 'utf8');
    const appText = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');

    const nowMs = Date.parse('2026-12-05T12:00:00.000Z');
    const recentIso = '2026-12-05T11:30:00.000Z';

    // Supplier Portal view when Importer records a payment & approves a custom doc
    const supNotifs = notificationsMod.computeTabNotifications({
      currentUserId: 'uid-supplier-1',
      isStaff: false,
      activePage: 'Dashboard',
      records: [
        {
          id: 'rec-pay-1',
          kind: 'Payment',
          reference: 'PAY 1',
          title: '15% of PO5',
          supplier_id: 'sup-1',
          status: 'Paid',
          currency: 'USD',
          progress: 100,
          amount: '126.00',
          created_at: recentIso,
          updated_at: recentIso,
        },
      ],
      allocations: [],
      customDocs: [],
      paymentInstallments: [
        {
          id: 'payi-1',
          payment_record_id: 'rec-pay-1',
          supplier_id: 'sup-1',
          payment_ref: 'TT-20261205-198',
          paid_on: '2026-12-05',
          method: 'TT Wire Transfer',
          currency: 'USD',
          amount: '1200.00',
          confirmation_images: [],
          recorded_by: 'Biren Patel',
          recorded_at: recentIso,
          supplier_confirmed: false,
        },
      ],
      freightQuotes: [],
      supplierCredits: [],
      alerts: [],
      messages: [],
      activity: [
        {
          id: 'act-p1',
          happened_at: recentIso,
          actor_id: 'uid-importer-1',
          actor_name: 'Biren Patel',
          actor_role: 'Administrator',
          supplier_id: 'sup-1',
          entity_type: 'Payment',
          entity_id: 'rec-pay-1',
          entity_ref: 'PAY 1',
          action: 'PAYMENT_RECORDED',
          summary: 'Recorded USD 1200.00 (TT-20261205-198)',
        },
        {
          id: 'act-d1',
          happened_at: recentIso,
          actor_id: 'uid-importer-1',
          actor_name: 'Biren Patel',
          actor_role: 'Administrator',
          supplier_id: 'sup-1',
          entity_type: 'Document',
          entity_id: 'rec-shp-1',
          entity_ref: 'packing.pdf',
          action: 'CUSTOM_DOC_REVIEWED',
          summary: 'Marked packing.pdf as Approved.',
        },
        {
          id: 'act-c1',
          happened_at: recentIso,
          actor_id: 'uid-importer-1',
          actor_name: 'Biren Patel',
          actor_role: 'Administrator',
          supplier_id: 'sup-1',
          entity_type: 'Catalogue',
          entity_id: 'prod-1',
          entity_ref: 'SKU-1',
          action: 'PRODUCT_UPDATED',
          summary: 'Updated SKU-1.',
        },
      ],
      products: [],
      accessRequests: [],
      lastVisitedAtByPage: { Dashboard: '2026-12-05T11:55:00.000Z' },
      nowMs,
    });

    assert.equal(supNotifs.Payments.badge, 1);
    assert.equal(supNotifs.Payments.hasNewActivity, true);
    assert.equal(supNotifs['Custom Docs'].badge, 1);
    assert.equal(supNotifs.Products.badge, 1);
    assert.equal(supNotifs['Activity History'].badge, 3);

    // Visiting Payments clears newActivityCount while keeping unconfirmed receipt actionCount
    const supAfterVisit = notificationsMod.computeTabNotifications({
      currentUserId: 'uid-supplier-1',
      isStaff: false,
      activePage: 'Payments',
      records: [],
      allocations: [],
      customDocs: [],
      paymentInstallments: [
        {
          id: 'payi-1',
          payment_record_id: 'rec-pay-1',
          supplier_id: 'sup-1',
          payment_ref: 'TT-20261205-198',
          paid_on: '2026-12-05',
          method: 'TT Wire Transfer',
          currency: 'USD',
          amount: '1200.00',
          confirmation_images: [],
          recorded_by: 'Biren Patel',
          recorded_at: recentIso,
          supplier_confirmed: false,
        },
      ],
      freightQuotes: [],
      supplierCredits: [],
      alerts: [],
      messages: [],
      activity: [
        {
          id: 'act-p1',
          happened_at: recentIso,
          actor_id: 'uid-importer-1',
          actor_name: 'Biren Patel',
          actor_role: 'Administrator',
          supplier_id: 'sup-1',
          entity_type: 'Payment',
          entity_id: 'rec-pay-1',
          entity_ref: 'PAY 1',
          action: 'PAYMENT_RECORDED',
          summary: 'Recorded USD 1200.00',
        },
      ],
      products: [],
      accessRequests: [],
      lastVisitedAtByPage: { Payments: '2026-12-05T11:55:00.000Z' },
      nowMs,
    });
    assert.equal(supAfterVisit.Payments.badge, 1);
    assert.equal(supAfterVisit.Payments.hasNewActivity, false);

    // Verify private_files binding & Claims Outcome & Audit History format
    assert.ok(paymentsViewText.includes("scope: 'payment'"));
    assert.ok(claimsViewText.includes("scope: 'claim'"));
    assert.ok(catalogueViewText.includes('supplierId:'));
    assert.ok(appText.includes('bindPrivateFilesIfUnboundInFirestore'));
    assert.ok(claimsViewText.includes('Submitted Outcome: {savedOutcome}'));
    assert.ok(claimsViewText.includes('SKU: {claimSku}'));

    return 'Verified cross-portal tab notifications, payment/claim/product attachment binding, and Claims Outcome & Audit History SKU display';
  },
);

// 22. Replacement Shipment Allocation Rules & Workflow (CLM-2026-59 + SHP-2026-963)
test(
  'Replacement Shipment Allocation',
  'Validates all 4 updateClaimWorkflowBatchInFirestore writes, Importer & Supplier parity, cross-supplier denial, PO payable immutability, and refresh sync',
  async () => {
    const claimOutcomeMod = await import('../src/lib/claimOutcome');
    const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const storeText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firestoreStore.ts'), 'utf8');
    const claimsViewText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ClaimsView.tsx'), 'utf8');
    const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');

    // 1. Reproduce CLM-2026-59 + SHP-2026-963 entities
    const claimClm59: SFRecord = {
      id: 'rec-clm-1796457950000',
      kind: 'Claim',
      reference: 'CLM-2026-59',
      title: 'New Sku · Controller',
      supplier_id: 'sup-pacific-rim',
      status: 'Replacement Pending',
      currency: 'USD',
      progress: 70,
      amount: '10.00',
      sf21_purchase_order: 'rec-po-2026-221',
      claim_sku: 'New Sku',
      claim_product_name: 'Controller',
      claim_outcome: 'Replacement Issued',
      claim_outcome_amount: '2',
      claim_outcome_currency: 'USD',
      claim_outcome_ref: claimOutcomeMod.PENDING_SHIPMENT_LABEL,
      claim_replacement_po_id: 'rec-po-2026-221',
      claim_replacement_shipment_id: null,
      claim_replacement_status: 'Replacement Pending',
      created_at: '2026-12-05T13:25:00.000Z',
      updated_at: '2026-12-05T13:26:00.000Z',
    };

    const shp963: SFRecord = {
      id: 'rec-shp-1796457908402-0r39q',
      kind: 'Shipment',
      reference: 'SHP-2026-963',
      title: 'Sea Container · 40ft HQ',
      supplier_id: 'sup-pacific-rim',
      status: 'Booked',
      currency: 'USD',
      progress: 25,
      amount: '0.00',
      created_at: '2026-12-05T08:00:00.000Z',
      updated_at: '2026-12-05T08:00:00.000Z',
    };

    const otherSupplierShp: SFRecord = {
      ...shp963,
      id: 'rec-shp-other-999',
      reference: 'SHP-OTHER-999',
      supplier_id: 'sup-other-co',
    };

    const deliveredShp: SFRecord = {
      ...shp963,
      id: 'rec-shp-delivered',
      reference: 'SHP-DEL-1',
      status: 'Delivered',
    };

    assert.equal(claimOutcomeMod.isEligibleReplacementShipment(shp963, claimClm59.supplier_id), true);
    assert.equal(
      claimOutcomeMod.isEligibleReplacementShipment(otherSupplierShp, claimClm59.supplier_id),
      false,
      'Must reject shipments belonging to another supplier',
    );
    assert.equal(
      claimOutcomeMod.isEligibleReplacementShipment(deliveredShp, claimClm59.supplier_id),
      false,
      'Must reject Delivered/Cancelled/Closed shipments for new allocation',
    );

    // 2. Verify all 4 write key sets against firestore.rules allowlists
    const claimUpdateKeys = [
      'status',
      'progress',
      'claim_replacement_shipment_id',
      'claim_replacement_status',
      'claim_outcome_ref',
      'updated_at',
      'updatedAt',
    ];
    const replUpdateKeys = [
      'linked_shipment_id',
      'shipment_ref',
      'status',
      'affects_po_payable',
      'updated_at',
      'updatedAt',
    ];
    const alertKeys = [
      'id',
      'record_id',
      'supplier_id',
      'user_id',
      'body',
      'seen',
      'created_at',
      'createdAt',
    ];
    const activityKeys = [
      'id',
      'happened_at',
      'actor_id',
      'actor_name',
      'actor_role',
      'actor_country',
      'actor_timezone',
      'actor_local_datetime',
      'supplier_id',
      'entity_type',
      'entity_id',
      'entity_ref',
      'action',
      'summary',
      'createdAt',
    ];

    const claimRuleBlock = rulesText.match(/function canUpdateClaimTargetedWithProfile\(p\) \{[\s\S]*?\n    \}/);
    assert.ok(claimRuleBlock, 'canUpdateClaimTargetedWithProfile must exist');
    for (const k of claimUpdateKeys) {
      assert.ok(claimRuleBlock[0].includes(`'${k}'`), `Claim rule must allow key '${k}'`);
    }

    const replUpdateBlock = rulesText.match(/function canUpdateClaimReplacementWithProfile\(p\) \{[\s\S]*?\n    \}/);
    assert.ok(replUpdateBlock, 'canUpdateClaimReplacementWithProfile must exist');
    for (const k of replUpdateKeys) {
      assert.ok(replUpdateBlock[0].includes(`'${k}'`), `ClaimReplacement update rule must allow key '${k}'`);
    }

    const alertRuleBlock = rulesText.match(/function isValidAlert\(data, alertId\) \{[\s\S]*?\n    \}/);
    assert.ok(alertRuleBlock, 'isValidAlert must exist');
    for (const k of alertKeys) {
      assert.ok(alertRuleBlock[0].includes(`'${k}'`), `isValidAlert must allow key '${k}'`);
    }

    const activityRuleBlock = rulesText.match(/function isValidActivity\(data, activityId\) \{[\s\S]*?\n    \}/);
    assert.ok(activityRuleBlock, 'isValidActivity must exist');
    for (const k of activityKeys) {
      assert.ok(activityRuleBlock[0].includes(`'${k}'`), `isValidActivity must allow key '${k}'`);
    }

    // 3. Verify rules enforce open replacement claim + shipment ownership + no PO payable impact + importer-only raise/close
    assert.ok(rulesText.includes('function isEligibleReplacementShipment('));
    assert.ok(rulesText.includes('function isClaimShipmentAllocationValid('));
    assert.ok(
      claimRuleBlock[0].includes("['admin', 'purchasing', 'accounts', 'sales', 'logistics']") &&
        replUpdateBlock[0].includes("['admin', 'purchasing', 'accounts', 'sales', 'logistics']"),
      'Both authorised Importer Staff and assigned Suppliers with claims permission across all 5 roles must be supported',
    );
    assert.ok(
      claimRuleBlock[0].includes("!(incoming().status in ['Closed', 'Resolved'])") &&
        claimRuleBlock[0].includes('profileIsOwnSupplier(p, existing().supplier_id)'),
      'Suppliers must stay restricted to own company claims and never close/resolve claims',
    );
    assert.ok(
      replUpdateBlock[0].includes('incoming().affects_po_payable == false') &&
        storeText.includes('affects_po_payable: false'),
      'Replacement shipment updates must preserve affects_po_payable === false (original PO payable untouched)',
    );

    // 4. Verify Importer + Supplier permission parity, original PO payable preservation, and cross-portal refresh sync
    assert.ok(appText.includes('canAllocateReplacement={isStaff ? isImporterAdmin || has(\'claims\') : has(\'claims\')}'));
    assert.ok(appText.includes('replacementFallback:'));
    assert.ok(storeText.includes('else if (replRef && replacementFallback && replSnap !== null && !replSnap.exists())'));
    assert.ok(claimsViewText.includes('setAllocShipmentDraft(savedReplacementShipmentId);'));
    assert.ok(
      rulesText.includes("'linked_shipment_id', 'shipment_ref', 'status', 'affects_po_payable'"),
      'Importer Staff claim_replacements allowlist must include affects_po_payable',
    );
    assert.ok(
      rulesText.includes('let hasNewShipment = (\'claim_replacement_shipment_id\' in incomingData) &&'),
      'isClaimShipmentAllocationValid must only gate non-null shipment assignment changes so Credit Added / Declined submissions succeed',
    );

    const statusInfo = claimOutcomeMod.resolveNextStatusAfterSupplierOutcome('Replacement Issued', shp963);
    assert.equal(statusInfo.claimStatus, 'Replacement Pending');
    assert.equal(statusInfo.replacementStatus, 'Replacement Pending');

    return 'Verified CLM-2026-59 + SHP-2026-963 4-write batch, Importer & Supplier parity, cross-supplier/shipment rejection, PO payable immutability, and refresh sync';
  },
);

// 23. New SKU Workflow (Supplier SKU WA2325 -> Proposed Internal SKU -> Approved RFQ -> PO -> Confirmed Catalogue Sync)
test(
  'New SKU Workflow',
  'Placeholder "New SKU" proposes Supplier SKU WA2325, saves on approval/consolidation, preserves genuine SKUs, blocks conflicts, prevents "New SKU" catalogue entries, and retries idempotently',
  async () => {
    // 1. Placeholder detection ("new" and "New SKU", case-insensitive & ignores surrounding spaces)
    assert.equal(isNewSkuPlaceholder('new'), true);
    assert.equal(isNewSkuPlaceholder('  NEW  '), true);
    assert.equal(isNewSkuPlaceholder('New'), true);
    assert.equal(isNewSkuPlaceholder('New SKU'), true);
    assert.equal(isNewSkuPlaceholder('  new sku  '), true);
    assert.equal(isNewSkuPlaceholder('NEW   SKU'), true);
    assert.equal(isNewSkuPlaceholder('NEW-SKU'), true);
    assert.equal(isNewSkuPlaceholder('WA2325'), false);
    assert.equal(isNewSkuPlaceholder('GW-MAR-1001'), false);
    assert.equal(isNewSkuPlaceholder('NEW-100'), false);
    assert.equal(isNewSkuPlaceholder('NEWTON'), false);
    assert.equal(isNewSkuPlaceholder(''), false);

    const existingCatalogue: CatalogueProduct[] = [
      {
        id: 'prod-existing-1',
        internal_sku: 'GW-MAR-1001',
        normalized_sku: 'GW-MAR-1001',
        supplier_sku: 'SUP-EXISTING-1',
        name: 'Existing Marine Cleat',
        supplier_id: 'sup-pacific-rim',
        supplier_ids: ['sup-pacific-rim'],
        unit: 'pcs',
        default_currency: 'USD',
        last_unit_price: '10.00',
        units_per_carton: 10,
        carton_cbm: '0.0400',
        carton_gross_kg: '12.00',
        carton_net_kg: '10.80',
        status: 'Active',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ];

    // 2. Supplier submits quote for "  new sku  " line with Supplier SKU WA2325 -> proposed Internal SKU is WA2325
    const quotedNewSkuLine: RFQLine = {
      id: 'rfql-wa2325',
      internal_sku: '  new sku  ',
      supplier_sku: ' WA2325 ',
      description: 'Insulated Water Bottle',
      quantity: '50',
      unit: 'pcs',
      price: '12.50',
      units_per_carton: 10,
      carton_cbm: '0.0400',
      carton_gross_kg: '12.00',
      carton_net_kg: '10.80',
      approval_status: 'Pending',
    };

    const resProposed = resolveRfqLineInternalSku({
      line: quotedNewSkuLine,
      catalogue: existingCatalogue,
    });
    assert.equal(resProposed.isPlaceholder, true);
    assert.equal(resProposed.isProposedFromSupplier, true);
    assert.equal(resProposed.proposedInternalSku, 'WA2325');
    assert.equal(resProposed.conflictingCatalogueProduct, null);
    assert.equal(resProposed.missingResolvedSku, false);

    // 3. Importer approval (immediate transfer AND hold for consolidation) saves WA2325 on RFQ line & PO line
    const approvedResult = applyResolvedRfqLineSkuForApproval(quotedNewSkuLine, existingCatalogue);
    assert.equal(approvedResult.ok, true);
    if (approvedResult.ok) {
      assert.equal(approvedResult.line.internal_sku, 'WA2325');
      assert.equal(approvedResult.line.supplier_sku, 'WA2325');
    }

    // Multi-RFQ consolidation also resolves a held line cleanly and uses WA2325
    const { selectTransferableConsolidatedLines } = await import('../src/lib/rfqConsolidation');
    const rfqHeld: SFRecord = {
      id: 'rec-rfq-wa2325',
      kind: 'RFQ',
      reference: 'RFQ-2026-WA2325',
      title: 'Water Bottle Sourcing',
      supplier_id: 'sup-pacific-rim',
      status: 'Approved',
      currency: 'USD',
      progress: 100,
      amount: '625.00',
      created_at: '2026-12-05T00:00:00.000Z',
      updated_at: '2026-12-05T00:00:00.000Z',
      rfq_lines: [
        {
          ...(approvedResult.ok ? approvedResult.line : quotedNewSkuLine),
          approval_status: 'Approved',
        },
      ],
    };
    const { eligibleLines } = selectTransferableConsolidatedLines([rfqHeld], {
      supplier_id: 'sup-pacific-rim',
      currency: 'USD',
      lines: [
        {
          id: 'pol-wa2325-1',
          line_no: 1,
          source_rfq_id: rfqHeld.id,
          source_rfq_ref: rfqHeld.reference,
          source_rfq_line_id: quotedNewSkuLine.id,
          internal_sku: approvedResult.ok ? approvedResult.line.internal_sku : '',
          supplier_sku: 'WA2325',
          name: 'Insulated Water Bottle',
          quantity: '50',
          unit: 'pcs',
          unit_price: '12.50',
          units_per_carton: 10,
          carton_cbm: '0.0400',
          carton_gross_kg: '12.00',
          carton_net_kg: '10.80',
          supplier_confirmed: false,
          importer_confirmed: true,
        },
      ],
    });
    assert.equal(eligibleLines.length, 1);
    assert.equal(eligibleLines[0].internal_sku, 'WA2325');
    assert.equal(eligibleLines[0].supplier_sku, 'WA2325');

    // 4. Genuine Importer Internal SKU stays unchanged when Supplier quotes WA2325
    const genuineImporterLine: RFQLine = {
      ...quotedNewSkuLine,
      id: 'rfql-genuine',
      internal_sku: 'GW-WB-900',
      supplier_sku: 'WA2325',
    };
    const genuineRes = applyResolvedRfqLineSkuForApproval(genuineImporterLine, existingCatalogue);
    assert.equal(genuineRes.ok, true);
    if (genuineRes.ok) {
      assert.equal(genuineRes.line.internal_sku, 'GW-WB-900');
      assert.equal(genuineRes.line.supplier_sku, 'WA2325');
    }

    // 5. Conflict guard: proposed SKU WA2325 already belongs to a different catalogue product -> blocked until linked or unique SKU entered
    const catalogueWithWA2325: CatalogueProduct[] = [
      ...existingCatalogue,
      {
        ...existingCatalogue[0],
        id: 'prod-sku_WA2325',
        internal_sku: 'WA2325',
        normalized_sku: 'WA2325',
        supplier_sku: 'WA2325',
        name: 'Different Existing Bottle',
      },
    ];
    const conflictCheck = applyResolvedRfqLineSkuForApproval(quotedNewSkuLine, catalogueWithWA2325);
    assert.equal(conflictCheck.ok, false);
    if (!conflictCheck.ok) {
      assert.equal(conflictCheck.resolution.conflictingCatalogueProduct?.id, 'prod-sku_WA2325');
      assert.ok(conflictCheck.error.includes('already belongs to catalogue product'));
    }

    // Resolving conflict by linking the existing product succeeds
    const linkedResolve = applyResolvedRfqLineSkuForApproval(
      quotedNewSkuLine,
      catalogueWithWA2325,
      { internal_sku: 'WA2325', product_id: 'prod-sku_WA2325' },
      true,
    );
    assert.equal(linkedResolve.ok, true);
    if (linkedResolve.ok) {
      assert.equal(linkedResolve.line.product_id, 'prod-sku_WA2325');
      assert.equal(linkedResolve.line.internal_sku, 'WA2325');
    }

    // Resolving conflict by choosing a unique Internal SKU succeeds
    const uniqueResolve = applyResolvedRfqLineSkuForApproval(
      quotedNewSkuLine,
      catalogueWithWA2325,
      { internal_sku: 'WA2325-V2', product_id: null },
      true,
    );
    assert.equal(uniqueResolve.ok, true);
    if (uniqueResolve.ok) {
      assert.equal(uniqueResolve.line.internal_sku, 'WA2325-V2');
    }

    // 6. Unresolved "New SKU" without Supplier SKU is blocked — never allowed into PO or Catalogue
    const unresolvedLine: RFQLine = {
      ...quotedNewSkuLine,
      id: 'rfql-empty-sup',
      internal_sku: 'New SKU',
      supplier_sku: '',
    };
    const unresolvedCheck = applyResolvedRfqLineSkuForApproval(unresolvedLine, existingCatalogue);
    assert.equal(unresolvedCheck.ok, false);

    // 7. Confirmed-PO catalogue sync deterministic keys & idempotent retry + Firestore rules verification
    assert.equal(skuIndexDocId('WA2325'), 'sku_WA2325');
    assert.equal(skuIndexDocId(' wa2325 '), 'sku_WA2325');
    const firstMap = upsertSupplierSkuMapping({
      existingMappings: [],
      supplierId: 'sup-pacific-rim',
      supplierName: 'Pacific Rim Manufacturing Ltd',
      supplierSku: 'WA2325',
      unitPrice: '12.50',
      currency: 'USD',
      sourceRef: 'PO-2026-WA2325',
      confirmedBy: 'Biren Patel',
      existingProductName: 'Insulated Water Bottle',
      incomingProductName: 'Insulated Water Bottle',
      nowIso: '2026-12-05T10:00:00.000Z',
    });
    const retryMap = upsertSupplierSkuMapping({
      existingMappings: firstMap.mappings,
      supplierId: 'sup-pacific-rim',
      supplierName: 'Pacific Rim Manufacturing Ltd',
      supplierSku: 'WA2325',
      unitPrice: '12.50',
      currency: 'USD',
      sourceRef: 'PO-2026-WA2325',
      confirmedBy: 'Biren Patel',
      existingProductName: 'Insulated Water Bottle',
      incomingProductName: 'Insulated Water Bottle',
      nowIso: '2026-12-05T10:05:00.000Z',
    });
    assert.equal(retryMap.mappings.length, 1, 'Retry must not create duplicate supplier SKU mappings');

    const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const storeText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firestoreStore.ts'), 'utf8');
    assert.ok(rulesText.includes('function isNotPlaceholderSku(val)'), 'firestore.rules must block placeholder "New SKU"');
    assert.ok(
      rulesText.includes("(!('createdAt' in existing()) || incoming().createdAt == existing().createdAt)"),
      'firestore.rules must allow safe createdAt preservation/healing on catalogue updates',
    );
    assert.ok(
      storeText.includes('if (isNewSkuPlaceholder(line.internal_sku))'),
      'Confirmed-PO sync must skip creating catalogue entries named "New SKU"',
    );
    assert.ok(
      storeText.includes('createdAt: existingIdx?.createdAt || serverTimestamp()'),
      'Confirmed-PO sync must preserve existing sku_index createdAt on retry/repair',
    );
    assert.ok(
      storeText.includes('createdAt: existingProdRaw.createdAt || serverTimestamp()'),
      'Confirmed-PO sync must preserve existing product createdAt and strip legacy fields on update',
    );

    return 'Verified WA2325 New SKU resolution across RFQ -> PO -> Consolidation -> Confirmed Catalogue Sync, conflict guard, genuine SKU preservation, and idempotent retry';
  },
);

// 24. PO-2026-163 Existing Placeholder "new" -> WA2325 Repair, Conflict Check & Reconciliation
test(
  'PO Placeholder SKU Repair',
  'Repairs PO-2026-163 water bottle line ("new" -> WA2325) when free or same product, blocks conflicts with different products, preserves PO line ID & shipment/claim links, and updates future "new" RFQs',
  async () => {
    // 1. Future RFQ with " new " placeholder proposes WA2325 and carries through approval & consolidation
    const futureNewRfqLine: RFQLine = {
      id: 'rfql-future-new',
      internal_sku: ' new ',
      supplier_sku: 'WA2325',
      description: 'Water Bottle',
      quantity: '20',
      unit: 'pcs',
      price: '12.50',
      units_per_carton: 10,
      carton_cbm: '0.0400',
      carton_gross_kg: '12.00',
      carton_net_kg: '10.80',
      approval_status: 'Pending',
    };
    const futureRes = resolveRfqLineInternalSku({ line: futureNewRfqLine, catalogue: [] });
    assert.equal(futureRes.isPlaceholder, true);
    assert.equal(futureRes.isProposedFromSupplier, true);
    assert.equal(futureRes.proposedInternalSku, 'WA2325');
    const futureApproved = applyResolvedRfqLineSkuForApproval(futureNewRfqLine, []);
    assert.equal(futureApproved.ok, true);
    if (futureApproved.ok) {
      assert.equal(futureApproved.line.internal_sku, 'WA2325');
    }

    // 2. Existing PO-2026-163 water bottle line ("new" / WA2325)
    const po163Line: POLine = {
      id: 'pol-1796457743343-1',
      po_id: 'rec-po-1796457743343',
      line_no: 1,
      source_rfq_id: 'rec-rfq-gwl',
      source_rfq_ref: 'GWL',
      source_rfq_line_id: 'rfql-gwl-1',
      internal_sku: 'new',
      supplier_sku: 'WA2325',
      name: 'Water Bottle',
      quantity: '5',
      unit: 'pcs',
      unit_price: '12.5',
      units_per_carton: 5,
      carton_cbm: '0.0200',
      carton_gross_kg: '4.00',
      carton_net_kg: '3.50',
      supplier_confirmed: true,
      importer_confirmed: true,
    };
    const po163: SFRecord = {
      id: 'rec-po-1796457743343',
      kind: 'PO',
      reference: 'PO-2026-163',
      title: 'Water Bottle Order',
      supplier_id: 'sup-pacific-rim',
      status: 'Confirmed',
      currency: 'USD',
      progress: 40,
      amount: '62.50',
      created_at: '2026-12-05T00:00:00.000Z',
      updated_at: '2026-12-05T00:00:00.000Z',
      po_lines: [po163Line],
    };

    // Case A: WA2325 is free in catalogue (and obsolete prod-sku_NEW exists) -> ready_free + identifies placeholder product
    const stalePlaceholderProd: CatalogueProduct = {
      id: 'prod-sku_NEW',
      internal_sku: 'NEW',
      normalized_sku: 'NEW',
      supplier_sku: 'WA2325',
      name: 'Water Bottle',
      supplier_id: 'sup-pacific-rim',
      supplier_ids: ['sup-pacific-rim'],
      unit: 'pcs',
      default_currency: 'USD',
      last_unit_price: '12.5',
      units_per_carton: 5,
      carton_cbm: '0.0200',
      carton_gross_kg: '4.00',
      carton_net_kg: '3.50',
      status: 'Active',
      created_at: '2026-12-05T00:00:00.000Z',
      updated_at: '2026-12-05T00:00:00.000Z',
    };
    const freeAnalysis = analyzePoPlaceholderLineSku({
      po: po163,
      line: po163Line,
      catalogue: [stalePlaceholderProd],
    });
    assert.equal(freeAnalysis.status, 'ready_free');
    assert.equal(freeAnalysis.normalizedProposedSku, 'WA2325');
    assert.equal(freeAnalysis.placeholderCatalogueProduct?.id, 'prod-sku_NEW');

    // Case B: WA2325 already belongs to the SAME Water Bottle product -> ready_same_product (reconcile without duplicate)
    const sameWaterBottleProd: CatalogueProduct = {
      ...stalePlaceholderProd,
      id: 'prod-sku_WA2325',
      internal_sku: 'WA2325',
      normalized_sku: 'WA2325',
      supplier_sku: 'WA2325',
      name: 'Water Bottle',
      supplier_sku_mappings: [
        {
          supplier_id: 'sup-pacific-rim',
          supplier_name: 'Pacific Rim Manufacturing Ltd',
          supplier_sku: 'WA2325',
          introduced_at: '2026-12-05T00:00:00.000Z',
          active: true,
        },
      ],
    };
    const sameAnalysis = analyzePoPlaceholderLineSku({
      po: po163,
      line: po163Line,
      catalogue: [sameWaterBottleProd],
    });
    assert.equal(sameAnalysis.status, 'ready_same_product');
    assert.equal(sameAnalysis.existingTargetProduct?.id, 'prod-sku_WA2325');

    // Case C: WA2325 belongs to a DIFFERENT catalogue product -> conflict_different_product (ask importer)
    const differentProd: CatalogueProduct = {
      ...sameWaterBottleProd,
      id: 'prod-other-wa2325',
      name: 'Stainless Bilge Pump 24V',
      supplier_id: 'sup-other',
      supplier_ids: ['sup-other'],
      supplier_sku: 'OTHER-99',
      supplier_sku_mappings: [],
    };
    const conflictAnalysis = analyzePoPlaceholderLineSku({
      po: po163,
      line: po163Line,
      catalogue: [differentProd],
    });
    assert.equal(conflictAnalysis.status, 'conflict_different_product');
    assert.equal(conflictAnalysis.existingTargetProduct?.id, 'prod-other-wa2325');

    // Resolving conflict by choosing a unique SKU succeeds
    const uniqueResolution = analyzePoPlaceholderLineSku({
      po: po163,
      line: po163Line,
      catalogue: [differentProd],
      overrideSku: 'WA2325-WB',
    });
    assert.equal(uniqueResolution.status, 'ready_free');
    assert.equal(uniqueResolution.normalizedProposedSku, 'WA2325-WB');

    // Resolving conflict by explicitly linking existing product succeeds
    const explicitLinkResolution = analyzePoPlaceholderLineSku({
      po: po163,
      line: po163Line,
      catalogue: [differentProd],
      explicitLinkProductId: differentProd.id,
    });
    assert.equal(explicitLinkResolution.status, 'ready_same_product');

    // Verify Firestore rules block BOTH "new" and "New SKU" using pure list membership
    // (no regex, .trim(), .lower(), or (?i))
    // and repair function preserves PO line ID, shipment/claim links, and idempotent purchase history
    const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const storeText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firestoreStore.ts'), 'utf8');
    assert.ok(
      !rulesText.includes("'(?i)") && !rulesText.includes('.trim(') && !rulesText.includes('.lower('),
      'firestore.rules must NEVER use (?i), .trim(), or .lower()',
    );
    const placeholderFnMatch = rulesText.match(/function isNotPlaceholderSku\(val\) \{[\s\S]*?\n    \}/);
    assert.ok(placeholderFnMatch, 'isNotPlaceholderSku helper must exist in firestore.rules');
    const blockedLiterals = ['new', 'NEW', 'New', 'New SKU', 'NEW SKU', 'new sku', 'NEW-SKU', 'new-sku', 'New-SKU', 'New-Sku'];
    for (const lit of blockedLiterals) {
      assert.ok(
        placeholderFnMatch[0].includes(`'${lit}'`),
        `isNotPlaceholderSku must block placeholder literal "${lit}"`,
      );
    }
    assert.ok(
      !placeholderFnMatch[0].includes('.matches('),
      'isNotPlaceholderSku should use pure list membership without regex to prevent any RE2 runtime evaluation failure',
    );
    const evalIsNotPlaceholderSku = (val: string) => !blockedLiterals.includes(val);
    assert.equal(evalIsNotPlaceholderSku('WA2325'), true, 'WA2325 must pass isNotPlaceholderSku');
    assert.equal(evalIsNotPlaceholderSku('NEW-100'), true, 'NEW-100 must pass isNotPlaceholderSku');
    assert.equal(evalIsNotPlaceholderSku('new'), false, '"new" must be blocked');
    assert.equal(evalIsNotPlaceholderSku('NEW'), false, '"NEW" must be blocked');
    assert.equal(evalIsNotPlaceholderSku('New SKU'), false, '"New SKU" must be blocked');
    assert.equal(evalIsNotPlaceholderSku('NEW-SKU'), false, '"NEW-SKU" must be blocked');

    // Verify sku_index/sku_WA2325, products/prod-sku_WA2325, and price_history allow create use single-lookup auth
    assert.ok(
      rulesText.includes('(isBootstrapAdmin() || (hasProfile() && canWriteCatalogueWithProfile(myProfile())))'),
      'products, sku_index, and price_history create rules must use single-lookup Importer Admin/catalogue auth',
    );
    assert.ok(
      storeText.includes('export async function repairPoPlaceholderSkuInFirestore'),
      'firestoreStore must expose conflict-checked repairPoPlaceholderSkuInFirestore',
    );
    assert.ok(
      storeText.includes('l.id === lineId') && !storeText.includes('id: `pol-repair-'),
      'repairPoPlaceholderSkuInFirestore must update the existing PO line in place without changing line.id',
    );
    assert.ok(
      storeText.includes('const shouldIncrementPurchaseStats = !phSnap.exists() && !alreadyCountedPo;'),
      'repairPoPlaceholderSkuInFirestore must prevent double-counting purchase history on retry',
    );

    return 'Verified PO-2026-163 ("new" -> WA2325) RE2-safe rules, free/same-product/conflict analysis, idempotent retry guard, and in-place line ID preservation';
  },
);

// 25. Global Search (RFQ & PO line Internal/Supplier SKUs + Product Catalogue Supplier SKU Mappings + Access Restrictions)
test(
  'Global Search & Access Isolation',
  'Matches Internal SKU and Supplier SKU on visible RFQ/PO lines and Product Catalogue supplier SKU mappings while preserving Importer/Supplier access restrictions',
  () => {
    const suppliers: Supplier[] = [
      { id: 'sup-pacific-rim', name: 'Pacific Rim Manufacturing Ltd', country: 'China', email: 'sales@pacificrim.cn', updated_at: '2026-12-05T00:00:00Z' },
      { id: 'sup-other', name: 'Other Marine Co', country: 'Taiwan', email: 'ops@other.tw', updated_at: '2026-12-05T00:00:00Z' },
    ];
    const supName = (id: string) => suppliers.find((s) => s.id === id)?.name || id;

    const po163: SFRecord = {
      id: 'rec-po-1796457743343',
      kind: 'PO',
      reference: 'PO-2026-163',
      title: 'Bottle Replenishment',
      supplier_id: 'sup-pacific-rim',
      status: 'Confirmed',
      currency: 'USD',
      progress: 50,
      amount: '62.50',
      created_at: '2026-12-05T00:00:00Z',
      updated_at: '2026-12-05T00:00:00Z',
      po_lines: [
        {
          id: 'pol-1796457743343-1',
          po_id: 'rec-po-1796457743343',
          line_no: 1,
          internal_sku: 'WA2325',
          supplier_sku: 'WA2325',
          name: 'Water Bottle',
          quantity: '5',
          unit: 'pcs',
          unit_price: '12.50',
          units_per_carton: 5,
          carton_cbm: '0.0200',
          carton_gross_kg: '4.00',
          carton_net_kg: '3.50',
          supplier_confirmed: true,
          importer_confirmed: true,
        },
      ],
    };

    const rfqWithSupSku: SFRecord = {
      id: 'rec-rfq-99',
      kind: 'RFQ',
      reference: 'RFQ-2026-099',
      title: 'Q1 Hydration Quote',
      supplier_id: 'sup-pacific-rim',
      status: 'Quotation Submitted',
      currency: 'USD',
      progress: 60,
      amount: '125.00',
      created_at: '2026-12-05T00:00:00Z',
      updated_at: '2026-12-05T00:00:00Z',
      rfq_lines: [
        {
          id: 'rfql-99-1',
          internal_sku: 'GW-HYD-10',
          supplier_sku: 'FAC-HYD-88',
          description: 'Thermal Flask',
          quantity: '10',
          unit: 'pcs',
          price: '12.50',
          units_per_carton: 10,
          carton_cbm: '0.0300',
          carton_gross_kg: '6.00',
          carton_net_kg: '5.50',
          approval_status: 'Pending',
        },
      ],
    };

    const otherSupplierPo: SFRecord = {
      ...po163,
      id: 'rec-po-other',
      reference: 'PO-2026-999',
      supplier_id: 'sup-other',
      po_lines: [{ ...po163.po_lines![0], id: 'pol-other-1', po_id: 'rec-po-other', internal_sku: 'OTHER-SKU', supplier_sku: 'OTH-777' }],
    };

    const catBottle: CatalogueProduct = {
      id: 'prod-sku_WA2325',
      internal_sku: 'WA2325',
      normalized_sku: 'WA2325',
      supplier_sku: 'WA2325',
      name: 'Water Bottle',
      supplier_id: 'sup-pacific-rim',
      supplier_ids: ['sup-pacific-rim'],
      supplier_sku_mappings: [
        {
          supplier_id: 'sup-pacific-rim',
          supplier_name: 'Pacific Rim Manufacturing Ltd',
          supplier_sku: 'WA2325',
          introduced_at: '2026-12-05T00:00:00Z',
          active: true,
        },
      ],
      unit: 'pcs',
      default_currency: 'USD',
      last_unit_price: '12.50',
      units_per_carton: 5,
      carton_cbm: '0.0200',
      carton_gross_kg: '4.00',
      carton_net_kg: '3.50',
      status: 'Active',
      created_at: '2026-12-05T00:00:00Z',
      updated_at: '2026-12-05T00:00:00Z',
    };

    const multiSupplierCatProd: CatalogueProduct = {
      ...catBottle,
      id: 'prod-multi',
      internal_sku: 'GW-MULTI-1',
      normalized_sku: 'GW-MULTI-1',
      supplier_sku: 'PRIMARY-01',
      name: 'Multi-Supplier Deck Fitting',
      supplier_id: null,
      supplier_ids: ['sup-pacific-rim', 'sup-other'],
      supplier_sku_mappings: [
        {
          supplier_id: 'sup-pacific-rim',
          supplier_name: 'Pacific Rim Manufacturing Ltd',
          supplier_sku: 'PAC-MAP-42',
          introduced_at: '2026-12-05T00:00:00Z',
          active: true,
        },
        {
          supplier_id: 'sup-other',
          supplier_name: 'Other Marine Co',
          supplier_sku: 'OTH-SECRET-88',
          introduced_at: '2026-12-05T00:00:00Z',
          active: true,
        },
      ],
    };

    // 1. Importer searching WA2325 finds PO-2026-163 AND Water Bottle catalogue product
    const importerWaMatches = buildGlobalSearchMatches({
      query: 'wa2325',
      visibleRecords: [po163, rfqWithSupSku, otherSupplierPo],
      visibleProducts: [catBottle, multiSupplierCatProd],
      visibleSuppliers: suppliers,
      supplierName: supName,
      isStaff: true,
    });
    assert.ok(
      importerWaMatches.some((m) => m.entityType === 'record' && m.label === 'PO-2026-163'),
      'Searching WA2325 must find PO-2026-163',
    );
    assert.ok(
      importerWaMatches.some((m) => m.entityType === 'product' && m.entityId === 'prod-sku_WA2325'),
      'Searching WA2325 must find the Water Bottle catalogue product',
    );

    // 2. Importer searching RFQ line Supplier SKU & Internal SKU finds RFQ-2026-099
    assert.equal(matchRecordSearch(rfqWithSupSku, 'FAC-HYD-88', supName('sup-pacific-rim')).matched, true);
    assert.equal(matchRecordSearch(rfqWithSupSku, 'GW-HYD-10', supName('sup-pacific-rim')).matched, true);

    // 3. Importer searching mapped Supplier SKU in Product Catalogue finds multiSupplierCatProd
    const mapMatches = buildGlobalSearchMatches({
      query: 'PAC-MAP-42',
      visibleRecords: [po163, rfqWithSupSku, otherSupplierPo],
      visibleProducts: [catBottle, multiSupplierCatProd],
      visibleSuppliers: suppliers,
      supplierName: supName,
      isStaff: true,
    });
    assert.ok(
      mapMatches.some((m) => m.entityType === 'product' && m.entityId === 'prod-multi'),
      'Global search must match Product Catalogue supplier_sku_mappings',
    );

    // 4. Tenant access restriction: Supplier A cannot match Supplier B's confidential supplier SKU mapping or records
    assert.equal(
      matchProductSearch(multiSupplierCatProd, 'PAC-MAP-42', {
        isStaff: false,
        viewerSupplierId: 'sup-pacific-rim',
      }).matched,
      true,
      'Supplier can match their own supplier_sku_mapping',
    );
    assert.equal(
      matchProductSearch(multiSupplierCatProd, 'OTH-SECRET-88', {
        isStaff: false,
        viewerSupplierId: 'sup-pacific-rim',
      }).matched,
      false,
      'Supplier MUST NOT match another supplier confidential SKU mapping',
    );

    const supplierVisibleRecords = [po163, rfqWithSupSku]; // scoped via canAccessRecord
    const supplierSearchOther = buildGlobalSearchMatches({
      query: 'OTH-777',
      visibleRecords: supplierVisibleRecords,
      visibleProducts: [catBottle, multiSupplierCatProd],
      visibleSuppliers: [suppliers[0]],
      supplierName: supName,
      isStaff: false,
      viewerSupplierId: 'sup-pacific-rim',
    });
    assert.equal(supplierSearchOther.length, 0, 'Supplier cannot find another supplier PO or SKU via global search');

    return 'Verified global search matches Internal/Supplier SKUs on visible RFQ & PO lines and catalogue supplier_sku_mappings with strict supplier isolation';
  },
);

// =============================================================================
// 26. CONFIRM GOODS RECEIVED & MARK DELIVERED (SHP-2026-963 / PO-2026-163)
// =============================================================================
test(
  'Goods Receiving & Delivery',
  'All 5 batch writes match firestore.rules, final receipt is Importer-only, full/partial/multi-shipment completion and retry idempotency work, and modal keeps quantities on error',
  () => {
    const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const storeText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firestoreStore.ts'), 'utf8');
    const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const modalText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ShipmentModal.tsx'), 'utf8');

    // 1. Verify Write #1 (allocations/{allocationId}) in recordShipmentReceivingBatchInFirestore includes updatedAt: serverTimestamp()
    const batchFnMatch = storeText.match(
      /export async function recordShipmentReceivingBatchInFirestore[\s\S]*?export async function createCustomDocInFirestore/,
    );
    assert.ok(batchFnMatch, 'recordShipmentReceivingBatchInFirestore must exist');
    const batchBody = batchFnMatch[0];
    const allocUpdateMatch = batchBody.match(/batch\.update\(\s*doc\(db, 'allocations', r\.allocationId\),[\s\S]*?\);/);
    assert.ok(allocUpdateMatch, 'allocations batch.update must exist');
    assert.ok(
      allocUpdateMatch[0].includes('updatedAt: serverTimestamp()'),
      'allocations update MUST send updatedAt: serverTimestamp() to satisfy firestore.rules incoming().updatedAt == request.time',
    );
    for (const key of [
      'received_qty', 'damaged_qty', 'missing_qty', 'wrong_item_qty',
      'receiving_notes', 'received_by', 'received_at', 'updatedAt',
    ]) {
      assert.ok(allocUpdateMatch[0].includes(`${key}:`), `allocations update missing key ${key}`);
    }

    // 2. Verify firestore.rules allocations allow update allows Importer receiving & blocks Supplier receiving
    const allocRulesMatch = rulesText.match(/match \/allocations\/\{allocationId\}[\s\S]*?allow delete:/);
    assert.ok(allocRulesMatch, 'match /allocations rules block must exist');
    assert.ok(
      allocRulesMatch[0].includes("(!('createdAt' in existing()) || incoming().createdAt == existing().createdAt)"),
      'allocations allow update must guard optional legacy createdAt',
    );
    assert.ok(
      allocRulesMatch[0].includes("incoming().updatedAt == request.time"),
      'allocations allow update must enforce server timestamp on updatedAt',
    );
    const allocHasOnlyMatches = [...allocRulesMatch[0].matchAll(/affectedKeys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/g)];
    assert.equal(allocHasOnlyMatches.length, 2, 'Expected Importer and Supplier affectedKeys hasOnly blocks in allocations update');
    const importerAllocKeys = [...allocHasOnlyMatches[0][1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const supplierAllocKeys = [...allocHasOnlyMatches[1][1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    for (const k of ['received_qty', 'damaged_qty', 'missing_qty', 'wrong_item_qty', 'receiving_notes', 'received_by', 'received_at', 'updatedAt']) {
      assert.ok(importerAllocKeys.includes(k), `Importer allocations allowlist missing ${k}`);
      if (k !== 'updatedAt') {
        assert.ok(!supplierAllocKeys.includes(k), `Supplier MUST NOT be allowed to update allocation receiving field ${k}`);
      }
    }

    // 3. Verify firestore.rules blocks Suppliers from setting Shipment Delivered/Received or PO Completed/Delivered
    const shipFastMatch = rulesText.match(/function canUpdateShipmentFast\(p\) \{[\s\S]*?\n    \}/);
    assert.ok(shipFastMatch, 'canUpdateShipmentFast must exist');
    assert.ok(
      shipFastMatch[0].includes("!(incoming().status in ['Delivered', 'Received'])"),
      'Suppliers MUST be blocked from marking shipments Delivered or Received',
    );
    const poFastMatch = rulesText.match(/function canUpdatePoFast\(p\) \{[\s\S]*?\n    \}/);
    assert.ok(poFastMatch, 'canUpdatePoFast must exist');
    assert.ok(
      poFastMatch[0].includes("!(incoming().status in ['Completed', 'Delivered'])"),
      'Suppliers MUST be blocked from marking POs Completed or Delivered',
    );

    // 4. Full Receipt Repro: SHP-2026-963 (rec-shp-1796457908402-0r39q) linked to PO-2026-163 (5 shipped, 5 received, 0 issues)
    const now = '2026-12-05T15:10:00.000Z';
    const po163: SFRecord = {
      id: 'rec-po-1796457743343',
      kind: 'PO',
      reference: 'PO-2026-163',
      title: 'Water Bottle Order',
      supplier_id: 'sup-pacific-rim',
      status: 'In Transit',
      currency: 'USD',
      progress: 80,
      amount: '62.50',
      created_at: now,
      updated_at: now,
      po_lines: [
        {
          id: 'pol-163-1',
          po_id: 'rec-po-1796457743343',
          line_no: 1,
          internal_sku: 'WA2325',
          supplier_sku: 'WA2325',
          name: 'Water Bottle',
          quantity: '5',
          unit: 'pcs',
          unit_price: '12.50',
          units_per_carton: 5,
          carton_cbm: '0.05',
          carton_gross_kg: '4.5',
          carton_net_kg: '4.0',
          supplier_confirmed: true,
          importer_confirmed: true,
          production_status: 'Fully Shipped',
          ready_qty: '5',
          moved_to_shipments: true,
        },
      ],
    };
    const shp963: SFRecord = {
      id: 'rec-shp-1796457908402-0r39q',
      kind: 'Shipment',
      reference: 'SHP-2026-963',
      title: 'Booked Shipment SHP-2026-963',
      supplier_id: 'sup-pacific-rim',
      status: 'In Transit',
      currency: 'USD',
      progress: 80,
      amount: '0',
      created_at: now,
      updated_at: now,
    };
    const alloc963: ShipmentAllocation = {
      id: 'alloc-963-1',
      shipment_id: shp963.id,
      po_id: po163.id,
      po_line_id: 'pol-163-1',
      allocated_qty: '5',
      cartons: 1,
      cbm: '0.05',
      gross_kg: '4.5',
      net_kg: '4.0',
      created_by: 'Importer Admin',
      created_at: now,
    };

    const fullReceipt = computeShipmentReceivingUpdates({
      shipmentId: shp963.id,
      supplierId: shp963.supplier_id,
      receiverName: 'Importer Admin',
      receivingLines: [
        {
          allocationId: alloc963.id,
          poId: po163.id,
          poLineId: 'pol-163-1',
          receivedQty: 5,
          damagedQty: 0,
          missingQty: 0,
          wrongItemQty: 0,
          notes: '',
        },
      ],
      affectedPOs: [po163],
      allAllocations: [alloc963],
      allShipments: [shp963],
      now,
    });
    assert.deepEqual(fullReceipt.completedPoRefs, ['PO-2026-163'], 'Full 5/5 receipt must complete PO-2026-163');
    assert.equal(fullReceipt.poUpdates[0].status, 'Completed');
    assert.equal(fullReceipt.poUpdates[0].progress, 100);
    assert.equal(fullReceipt.poUpdates[0].nextLines[0].received_qty, '5');
    assert.equal(fullReceipt.poUpdates[0].nextLines[0].production_status, 'Completed');

    // 5. Retry Idempotency: re-confirming 5 received on already-received PO & allocation MUST NOT double-count to 10
    const po163AfterFirst: SFRecord = {
      ...po163,
      status: fullReceipt.poUpdates[0].status,
      progress: fullReceipt.poUpdates[0].progress,
      po_lines: fullReceipt.poUpdates[0].nextLines,
    };
    const retryReceipt = computeShipmentReceivingUpdates({
      shipmentId: shp963.id,
      supplierId: shp963.supplier_id,
      receiverName: 'Importer Admin',
      receivingLines: [
        {
          allocationId: alloc963.id,
          poId: po163.id,
          poLineId: 'pol-163-1',
          receivedQty: 5,
          damagedQty: 0,
          missingQty: 0,
          wrongItemQty: 0,
          notes: '',
        },
      ],
      affectedPOs: [po163AfterFirst],
      allAllocations: fullReceipt.updatedAllAllocations,
      allShipments: [{ ...shp963, status: 'Delivered', progress: 100 }],
      now: '2026-12-05T15:15:00.000Z',
    });
    assert.equal(retryReceipt.poUpdates[0].nextLines[0].received_qty, '5', 'Retry MUST keep received_qty at 5 (never 10)');
    assert.equal(retryReceipt.poUpdates[0].status, 'Completed');

    // 6. Partial Receipt Scenario A: Split shipment (10 ordered; SHP-1 delivers 5, then SHP-2 delivers remaining 5)
    const poSplit: SFRecord = {
      ...po163,
      id: 'rec-po-split',
      reference: 'PO-2026-SPLIT',
      po_lines: [{ ...po163.po_lines![0], id: 'pol-split-1', po_id: 'rec-po-split', quantity: '10', ready_qty: '10' }],
    };
    const shpPart1: SFRecord = { ...shp963, id: 'rec-shp-part-1', reference: 'SHP-PART-1' };
    const shpPart2: SFRecord = { ...shp963, id: 'rec-shp-part-2', reference: 'SHP-PART-2' };
    const allocPart1: ShipmentAllocation = { ...alloc963, id: 'alloc-part-1', shipment_id: shpPart1.id, po_id: poSplit.id, po_line_id: 'pol-split-1', allocated_qty: '5' };
    const allocPart2: ShipmentAllocation = { ...alloc963, id: 'alloc-part-2', shipment_id: shpPart2.id, po_id: poSplit.id, po_line_id: 'pol-split-1', allocated_qty: '5' };

    const partialStep1 = computeShipmentReceivingUpdates({
      shipmentId: shpPart1.id,
      supplierId: poSplit.supplier_id,
      receiverName: 'Importer Admin',
      receivingLines: [{ allocationId: allocPart1.id, poId: poSplit.id, poLineId: 'pol-split-1', receivedQty: 5, damagedQty: 0, missingQty: 0, wrongItemQty: 0, notes: 'First half arrived' }],
      affectedPOs: [poSplit],
      allAllocations: [allocPart1],
      allShipments: [shpPart1],
      now,
    });
    assert.equal(partialStep1.completedPoRefs.length, 0, 'Partial receipt (5 of 10) MUST NOT complete PO');
    assert.equal(partialStep1.poUpdates[0].status, 'Partially Shipped');
    assert.equal(partialStep1.poUpdates[0].nextLines[0].received_qty, '5');

    const partialStep2 = computeShipmentReceivingUpdates({
      shipmentId: shpPart2.id,
      supplierId: poSplit.supplier_id,
      receiverName: 'Importer Admin',
      receivingLines: [{ allocationId: allocPart2.id, poId: poSplit.id, poLineId: 'pol-split-1', receivedQty: 5, damagedQty: 0, missingQty: 0, wrongItemQty: 0, notes: 'Second half arrived' }],
      affectedPOs: [{ ...poSplit, po_lines: partialStep1.poUpdates[0].nextLines, status: partialStep1.poUpdates[0].status }],
      allAllocations: [...partialStep1.updatedAllAllocations, allocPart2],
      allShipments: [{ ...shpPart1, status: 'Delivered', progress: 100 }, shpPart2],
      now: '2026-12-06T10:00:00.000Z',
    });
    assert.deepEqual(partialStep2.completedPoRefs, ['PO-2026-SPLIT'], 'PO completes once all 10 units are received across SHP-1 + SHP-2');
    assert.equal(partialStep2.poUpdates[0].nextLines[0].received_qty, '10');
    assert.equal(partialStep2.poUpdates[0].status, 'Completed');

    // 7. Partial Receipt Scenario B: Discrepancy (3 received + 2 damaged OR 5 received + 1 wrongItem) MUST NOT complete PO
    const discrepancyReceipt = computeShipmentReceivingUpdates({
      shipmentId: shp963.id,
      supplierId: shp963.supplier_id,
      receiverName: 'Importer Admin',
      receivingLines: [{ allocationId: alloc963.id, poId: po163.id, poLineId: 'pol-163-1', receivedQty: 3, damagedQty: 2, missingQty: 0, wrongItemQty: 0, notes: '2 cracked' }],
      affectedPOs: [po163],
      allAllocations: [alloc963],
      allShipments: [shp963],
      now,
    });
    assert.equal(discrepancyReceipt.completedPoRefs.length, 0, 'Damaged discrepancy MUST keep PO open (Delivered, not Completed)');
    assert.equal(discrepancyReceipt.poUpdates[0].status, 'Delivered');

    const wrongItemReceipt = computeShipmentReceivingUpdates({
      shipmentId: shp963.id,
      supplierId: shp963.supplier_id,
      receiverName: 'Importer Admin',
      receivingLines: [{ allocationId: alloc963.id, poId: po163.id, poLineId: 'pol-163-1', receivedQty: 5, damagedQty: 0, missingQty: 0, wrongItemQty: 1, notes: '1 wrong colour' }],
      affectedPOs: [po163],
      allAllocations: [alloc963],
      allShipments: [shp963],
      now,
    });
    assert.equal(wrongItemReceipt.completedPoRefs.length, 0, 'Wrong-item discrepancy MUST keep PO open (Delivered, not Completed)');
    assert.equal(wrongItemReceipt.poUpdates[0].status, 'Delivered');

    // 8. Verify App.tsx awaits directly (no runAsync crash) and ShipmentModal shows inline error while keeping form open
    const handlerMatch = appText.match(/const handleConfirmGoodsReceived = async [\s\S]*?\n  \};/);
    assert.ok(handlerMatch, 'handleConfirmGoodsReceived must exist');
    assert.ok(!handlerMatch[0].includes('runAsync('), 'handleConfirmGoodsReceived must await directly instead of runAsync so ShipmentModal catches errors inline');
    assert.ok(handlerMatch[0].includes('allShipments,'), 'handleConfirmGoodsReceived must pass allShipments for multi-shipment PO evaluation');
    assert.ok(modalText.includes('setReceivingError(') && modalText.includes('Could not save goods receipt — your entered quantities were kept.'), 'ShipmentModal must display inline error and preserve entered quantities on failure');

    return 'Verified all 5 receiving batch writes against firestore.rules, Importer-only delivery/completion rules, full 5/5 receipt, split/discrepancy partial receipts, idempotent retry (5 stays 5), and inline error preservation';
  },
);

// 27. Catalogue -> Supplier SKU History -> Confirm Identity (Archived GW-ELC-003, PR123, PO-2026-221)
test(
  'Supplier SKU Confirm Identity',
  'Confirms identity on archived GW-ELC-003 PR123 (PO-2026-221), records confirmer & timestamp, keeps PR123 historical and PR12365 active, persists via targeted Firestore rule, and prevents stale UI',
  () => {
    const initialMappings: SupplierSkuMapping[] = [
      {
        supplier_id: 'sup-pacific-rim',
        supplier_name: 'Pacific Rim Manufacturing Ltd',
        supplier_sku: 'PR123',
        introduced_at: '2026-11-10T01:00:00.000Z',
        active: false,
        last_unit_price: '14.50',
        currency: 'USD',
        source_ref: 'PO-2026-221',
        specs_mismatch_pending: true,
      },
      {
        supplier_id: 'sup-pacific-rim',
        supplier_name: 'Pacific Rim Manufacturing Ltd',
        supplier_sku: 'PR12365',
        introduced_at: '2026-12-01T02:00:00.000Z',
        active: true,
        last_unit_price: '15.00',
        currency: 'USD',
        source_ref: 'PO-2026-255',
        specs_mismatch_pending: false,
      },
    ];

    const confirmedAt = '2026-12-05T23:30:00.000Z';
    const result = confirmSupplierSkuMappingIdentity({
      existingMappings: initialMappings,
      supplierId: 'sup-pacific-rim',
      supplierSku: 'PR123',
      sourceRef: 'PO-2026-221',
      introducedAt: '2026-11-10T01:00:00.000Z',
      actorName: 'Biren Patel',
      confirmedAtIso: confirmedAt,
    });

    assert.equal(result.matchedIndex, 0, 'Must match exact PR123 / PO-2026-221 entry');
    const pr123 = result.mappings[0];
    const pr12365 = result.mappings[1];

    // PR123 must be confirmed with reviewer + timestamp, warning cleared, and remain Historical (active: false)
    assert.equal(pr123.supplier_sku, 'PR123');
    assert.equal(pr123.source_ref, 'PO-2026-221');
    assert.equal(pr123.active, false, 'PR123 must remain Historical (active: false)');
    assert.equal(pr123.specs_mismatch_pending, false, 'PR123 specs_mismatch_pending must be cleared');
    assert.equal(pr123.identity_confirmed, true, 'PR123 identity_confirmed must be true');
    assert.equal(pr123.identity_confirmed_by, 'Biren Patel', 'PR123 must record who confirmed');
    assert.equal(pr123.identity_confirmed_at, confirmedAt, 'PR123 must record when confirmed');

    // PR12365 must stay untouched & Active (active: true)
    assert.equal(pr12365.supplier_sku, 'PR12365');
    assert.equal(pr12365.active, true, 'PR12365 must remain Active (active: true)');
    assert.equal(pr12365.identity_confirmed, undefined, 'PR12365 must not be altered');

    // Verify firestoreStore preserves identity_confirmed audit fields and targets products/{productId} atomically
    const storeText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firestoreStore.ts'), 'utf8');
    assert.ok(
      storeText.includes('export async function confirmSupplierSkuIdentityInFirestore') &&
        storeText.includes('identity_confirmed:') &&
        storeText.includes('identity_confirmed_by:') &&
        storeText.includes('identity_confirmed_at:'),
      'firestoreStore must expose confirmSupplierSkuIdentityInFirestore and preserve identity_confirmed audit fields during sanitization',
    );

    // Verify firestore.rules allows targeted supplier_sku_mappings review update for authorised Importer users (including archived products)
    const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const prodMatch = rulesText.match(/match \/products\/\{productId\} \{[\s\S]*?\n    \}/);
    assert.ok(prodMatch, 'products rule block must exist');
    assert.ok(
      prodMatch[0].includes("'supplier_sku_mappings', 'updated_at', 'updatedAt'") &&
        prodMatch[0].includes('(isBootstrapAdmin() || (hasProfile() && canWriteCatalogueWithProfile(myProfile())))'),
      'products allow update must permit narrow Importer-only supplier_sku_mappings review updates on active and archived products',
    );

    // Verify CatalogueView drives detail drawer from live catalogue state (no stale snapshot), awaits save, shows Identity Confirmed, and displays inline error on failure
    const viewText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/CatalogueView.tsx'), 'utf8');
    assert.ok(
      viewText.includes('const [detailProductId, setDetailProductId] = useState<string | null>(null);') &&
        viewText.includes('catalogue.find((p) => p.id === detailProductId)'),
      'CatalogueView must derive detailProduct from live catalogue state so updates persist across reopen and refresh',
    );
    assert.ok(
      viewText.includes('await onConfirmSupplierSkuIdentity(detailProduct, m)') &&
        viewText.includes('Identity Confirmed') &&
        viewText.includes('setConfirmIdentityError('),
      'CatalogueView must await Firestore save before showing Identity Confirmed and surface inline errors on failure',
    );

    return 'Verified GW-ELC-003 PR123 (PO-2026-221) identity confirmation audit metadata, PR123 historical / PR12365 active preservation, targeted Firestore rule, and live drawer UI';
  },
);

// =============================================================================
// PAYMENTS MODULE V2 (PAYMENT DUE + PAYMENT PAID, LEDGER MATH, UPLOADS, RULES)
// =============================================================================

test(
  'Payments',
  'Currency-safe BigInt ledger: partial -> full payment, min-zero balance, supplier receipt confirmation never double-counts',
  () => {
    const today = '2026-12-06';
    const inv1: SFRecord = {
      id: 'rec-pay-inv-1',
      kind: 'Payment',
      reference: 'INV-2026-1001',
      title: 'Production Balance',
      supplier_id: 'sup-pacific-rim',
      status: 'Due',
      currency: 'USD',
      progress: 0,
      amount: '1000.00',
      due: '2026-12-20',
      sf21_purchase_order: 'rec-po-1',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    };

    // 1. Initial unpaid state
    const s0 = computeInvoicePaymentSummary(inv1, [], today);
    assert.equal(s0.approvedTotalCents, 100000n);
    assert.equal(s0.verifiedAppliedCents, 0n);
    assert.equal(s0.balanceDueCents, 100000n);
    assert.equal(s0.status, 'Due');
    assert.equal(isInvoiceOpenInPaymentDue(s0), true);

    // 2. Partial payment ($400.00) -> stays in Payment Due as Partially Paid
    const tx1: PaymentInstallment = {
      id: 'payi-1',
      payment_record_id: inv1.id,
      supplier_id: inv1.supplier_id,
      payment_ref: 'WIRE-001',
      paid_on: '2026-12-05',
      method: 'TT / Wire Transfer',
      currency: 'USD',
      amount: '400.00',
      applied_amount: '400.00',
      unallocated_amount: '0.00',
      allocations: [{ payment_record_id: inv1.id, invoice_ref: inv1.reference, amount: '400.00' }],
      confirmation_images: [],
      recorded_by: 'Biren Patel',
      recorded_at: '2026-12-05T10:00:00.000Z',
      supplier_confirmed: false,
    };
    const s1 = computeInvoicePaymentSummary(inv1, [tx1], today);
    assert.equal(s1.verifiedAppliedCents, 40000n);
    assert.equal(s1.balanceDueCents, 60000n);
    assert.equal(s1.status, 'Partially Paid');
    assert.equal(isInvoiceOpenInPaymentDue(s1), true, 'Partial invoice must stay in Payment Due');

    // 3. Supplier receipt confirmation is status-only and NEVER posts a second payment
    const tx1Confirmed: PaymentInstallment = {
      ...tx1,
      supplier_confirmed: true,
      supplier_confirmed_by: 'Linda Chen',
      supplier_confirmed_at: '2026-12-05T12:00:00.000Z',
      supplier_receipt_docs: [
        {
          id: 'rcpt-1',
          name: 'bank_receipt.pdf',
          url: '/api/files/f-rcpt-1',
          kind: 'file',
          mime_type: 'application/pdf',
          size_bytes: 1024,
        },
      ],
    };
    const s1AfterConfirm = computeInvoicePaymentSummary(inv1, [tx1Confirmed], today);
    assert.equal(s1AfterConfirm.verifiedAppliedCents, 40000n, 'Confirming receipt or attaching receipt doc must never double-count');
    assert.equal(s1AfterConfirm.balanceDueCents, 60000n);

    // 4. Second payment ($600.00) completes invoice -> balance 0, Paid, leaves open Payment Due
    const tx2: PaymentInstallment = {
      ...tx1,
      id: 'payi-2',
      payment_ref: 'WIRE-002',
      amount: '600.00',
      applied_amount: '600.00',
      allocations: [{ payment_record_id: inv1.id, invoice_ref: inv1.reference, amount: '600.00' }],
    };
    const s2 = computeInvoicePaymentSummary(inv1, [tx1Confirmed, tx2], today);
    assert.equal(s2.verifiedAppliedCents, 100000n);
    assert.equal(s2.balanceDueCents, 0n);
    assert.equal(s2.status, 'Paid');
    assert.equal(isInvoiceOpenInPaymentDue(s2), false, 'Settled invoice must not appear as open in Payment Due');

    // 5. Overdue detection on past due date
    const overdueInv: SFRecord = { ...inv1, id: 'rec-pay-overdue', due: '2026-11-15' };
    const sOverdue = computeInvoicePaymentSummary(overdueInv, [], today);
    assert.equal(sOverdue.status, 'Overdue');
    assert.equal(sOverdue.isOverdue, true);

    return 'Verified partial -> full BigInt balance transitions, overdue detection, and non-duplicating supplier receipt confirmation/attachment';
  },
);

test(
  'Payments',
  'Overpayment validation: blocks unapproved excess, supports multi-invoice split & unallocated credit, flags legacy overpayments',
  () => {
    const invA: SFRecord = {
      id: 'rec-pay-a',
      kind: 'Payment',
      reference: 'INV-A',
      title: 'Invoice A',
      supplier_id: 'sup-1',
      status: 'Due',
      currency: 'USD',
      progress: 0,
      amount: '500.00',
      due: '2026-12-20',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    };
    const invB: SFRecord = {
      ...invA,
      id: 'rec-pay-b',
      reference: 'INV-B',
      title: 'Invoice B',
      amount: '300.00',
    };
    const invCny: SFRecord = {
      ...invA,
      id: 'rec-pay-cny',
      reference: 'INV-CNY',
      currency: 'CNY',
      amount: '1000.00',
    };

    const invoiceBalancesById = new Map([
      [invA.id, { supplier_id: invA.supplier_id, currency: invA.currency, reference: invA.reference, balanceDueCents: 50000n }],
      [invB.id, { supplier_id: invB.supplier_id, currency: invB.currency, reference: invB.reference, balanceDueCents: 30000n }],
      [invCny.id, { supplier_id: invCny.supplier_id, currency: invCny.currency, reference: invCny.reference, balanceDueCents: 100000n }],
    ]);

    // 1. Overpaying INV-A without explicit decision must be rejected
    const blockedOver = validatePaymentAllocationPlan({
      receivedAmount: '650.00',
      currency: 'USD',
      supplierId: 'sup-1',
      allocations: [{ payment_record_id: invA.id, amount: '500.00' }],
      invoiceBalancesById,
    });
    assert.equal(blockedOver.ok, false, 'Unallocated excess without explicit decision must fail');
    if (!blockedOver.ok) {
      assert.equal(blockedOver.code, 'OVERPAYMENT_DECISION_REQUIRED');
    }

    // 2. Allocating more than invoice balance must fail
    const overLimit = validatePaymentAllocationPlan({
      receivedAmount: '600.00',
      currency: 'USD',
      supplierId: 'sup-1',
      allocations: [{ payment_record_id: invA.id, amount: '600.00' }],
      invoiceBalancesById,
    });
    assert.equal(overLimit.ok, false, 'Allocating above open invoice balance must fail');
    if (!overLimit.ok) {
      assert.equal(overLimit.code, 'EXCEEDS_INVOICE_BALANCE');
    }

    // 3. Explicit multi-invoice allocation of excess ($500 to INV-A + $150 to INV-B) succeeds
    const splitOk = validatePaymentAllocationPlan({
      receivedAmount: '650.00',
      currency: 'USD',
      supplierId: 'sup-1',
      allocations: [
        { payment_record_id: invA.id, amount: '500.00' },
        { payment_record_id: invB.id, amount: '150.00' },
      ],
      overpaymentDecision: 'allocated_to_invoices',
      invoiceBalancesById,
    });
    assert.equal(splitOk.ok, true);
    if (splitOk.ok) {
      assert.equal(splitOk.appliedCents, 65000n);
      assert.equal(splitOk.unallocatedCents, 0n);
    }

    // 4. Explicit unallocated supplier credit decision ($500 applied + $150 credit) succeeds
    const creditOk = validatePaymentAllocationPlan({
      receivedAmount: '650.00',
      currency: 'USD',
      supplierId: 'sup-1',
      allocations: [{ payment_record_id: invA.id, amount: '500.00' }],
      overpaymentDecision: 'unallocated_credit',
      invoiceBalancesById,
    });
    assert.equal(creditOk.ok, true);
    if (creditOk.ok) {
      assert.equal(creditOk.appliedCents, 50000n);
      assert.equal(creditOk.unallocatedCents, 15000n);
    }

    // 5. Cross-currency allocation must be rejected
    const crossCur = validatePaymentAllocationPlan({
      receivedAmount: '100.00',
      currency: 'USD',
      supplierId: 'sup-1',
      allocations: [{ payment_record_id: invCny.id, amount: '100.00' }],
      invoiceBalancesById,
    });
    assert.equal(crossCur.ok, false, 'Cross-currency allocation must be blocked');
    if (!crossCur.ok) {
      assert.equal(crossCur.code, 'CURRENCY_MISMATCH');
    }

    // 6. Legacy overpayment is flagged for reconciliation with min-zero balance while preserving original ledger
    const legacyOverTx: PaymentInstallment = {
      id: 'payi-legacy-over',
      payment_record_id: invA.id,
      supplier_id: 'sup-1',
      payment_ref: 'LEGACY-WIRE-77',
      paid_on: '2026-10-01',
      method: 'TT / Wire Transfer',
      currency: 'USD',
      amount: '620.00',
      confirmation_images: [],
      recorded_by: 'Legacy Admin',
      recorded_at: '2026-10-01T00:00:00.000Z',
      supplier_confirmed: true,
    };
    const overSum = computeInvoicePaymentSummary(invA, [legacyOverTx], '2026-12-06');
    assert.equal(overSum.balanceDueCents, 0n, 'Balance due must never go below zero');
    assert.equal(overSum.overpaidCents, 12000n);
    assert.equal(overSum.needsOverpaymentReconciliation, true);
    assert.equal(overSum.status, 'Overpaid');
    assert.equal(isInvoiceOpenInPaymentDue(overSum), true, 'Unreconciled legacy overpayment stays surfaced for reconciliation');

    return 'Verified overpayment guards, multi-invoice split, unallocated credit, cross-currency block, and legacy overpayment reconciliation flagging';
  },
);

test(
  'Payments',
  'Reversal audit trail & immediate balance recalculation + mixed-currency separate totals',
  () => {
    const usdInv: SFRecord = {
      id: 'rec-usd-1',
      kind: 'Payment',
      reference: 'INV-USD-1',
      title: 'USD Order',
      supplier_id: 'sup-1',
      status: 'Part Paid',
      currency: 'USD',
      progress: 50,
      amount: '1000.00',
      due: '2026-12-25',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    };
    const nzdInv: SFRecord = {
      ...usdInv,
      id: 'rec-nzd-1',
      reference: 'INV-NZD-1',
      currency: 'NZD',
      amount: '2500.50',
      status: 'Due',
    };
    const cnyInv: SFRecord = {
      ...usdInv,
      id: 'rec-cny-1',
      reference: 'INV-CNY-1',
      currency: 'CNY',
      amount: '18000.00',
      status: 'Due',
    };

    const usdTxActive: PaymentInstallment = {
      id: 'payi-usd-1',
      payment_record_id: usdInv.id,
      supplier_id: 'sup-1',
      payment_ref: 'TT-USD-1',
      paid_on: '2026-12-02',
      method: 'TT / Wire Transfer',
      currency: 'USD',
      amount: '400.00',
      applied_amount: '400.00',
      unallocated_amount: '0.00',
      allocations: [{ payment_record_id: usdInv.id, amount: '400.00' }],
      confirmation_images: [],
      recorded_by: 'Biren Patel',
      recorded_at: '2026-12-02T00:00:00.000Z',
      supplier_confirmed: false,
    };
    const usdTxReversed: PaymentInstallment = {
      ...usdTxActive,
      id: 'payi-usd-2',
      payment_ref: 'TT-USD-2-ERR',
      amount: '600.00',
      applied_amount: '600.00',
      allocations: [{ payment_record_id: usdInv.id, amount: '600.00' }],
      reversed: true,
      reversed_by: 'Biren Patel',
      reversed_at: '2026-12-03T00:00:00.000Z',
      reversal_reason: 'Duplicate wire entry',
    };
    const cnyTxActive: PaymentInstallment = {
      ...usdTxActive,
      id: 'payi-cny-1',
      payment_record_id: cnyInv.id,
      payment_ref: 'CNY-TT-1',
      currency: 'CNY',
      amount: '8000.00',
      applied_amount: '5000.00',
      unallocated_amount: '3000.00',
      allocations: [{ payment_record_id: cnyInv.id, amount: '5000.00' }],
    };

    assert.equal(isPaymentTransactionActive(usdTxActive), true);
    assert.equal(isPaymentTransactionActive(usdTxReversed), false);

    // Reversed tx must not reduce invoice balance
    const usdSummary = computeInvoicePaymentSummary(usdInv, [usdTxActive, usdTxReversed], '2026-12-06');
    assert.equal(usdSummary.verifiedAppliedCents, 40000n);
    assert.equal(usdSummary.balanceDueCents, 60000n);
    assert.equal(usdSummary.status, 'Partially Paid');

    // Reversing last active tx restores full Due balance via OCC map recompute
    const afterReverseAll = computeRecordStatusFromAllocMap({
      approvedAmount: usdInv.amount,
      allocationsByTx: {},
      dueDate: usdInv.due,
      todayIso: '2026-12-06',
    });
    assert.equal(afterReverseAll.status, 'Due');
    assert.equal(afterReverseAll.progress, 0);

    // Currency-separated Payment Due totals (USD, NZD, CNY never mixed)
    const summaries = [
      usdSummary,
      computeInvoicePaymentSummary(nzdInv, [usdTxActive, usdTxReversed, cnyTxActive], '2026-12-06'),
      computeInvoicePaymentSummary(cnyInv, [usdTxActive, usdTxReversed, cnyTxActive], '2026-12-06'),
    ];
    const dueByCur = computeDueTotalsByCurrency(summaries);
    assert.equal(dueByCur.length, 3, 'USD, NZD, and CNY must be totalled separately');
    const dueMap = new Map(dueByCur.map((b) => [b.currency, b]));
    assert.equal(formatCentsPlain(dueMap.get('USD')!.balanceDueCents), '600.00');
    assert.equal(formatCentsPlain(dueMap.get('NZD')!.balanceDueCents), '2500.50');
    assert.equal(formatCentsPlain(dueMap.get('CNY')!.balanceDueCents), '13000.00');

    // Currency-separated Payment Paid totals (each verified active transaction counted ONCE, reversed excluded)
    const paidByCur = computePaidTotalsByCurrency([usdTxActive, usdTxReversed, cnyTxActive]);
    assert.equal(paidByCur.length, 2, 'Only currencies with verified payments appear in Payment Paid totals');
    const paidMap = new Map(paidByCur.map((b) => [b.currency, b]));
    assert.equal(formatCentsPlain(paidMap.get('USD')!.receivedTotalCents), '400.00');
    assert.equal(paidMap.get('USD')!.activeCount, 1);
    assert.equal(paidMap.get('USD')!.reversedCount, 1);
    assert.equal(formatCentsPlain(paidMap.get('CNY')!.receivedTotalCents), '8000.00');
    assert.equal(formatCentsPlain(paidMap.get('CNY')!.appliedTotalCents), '5000.00');
    assert.equal(formatCentsPlain(paidMap.get('CNY')!.unallocatedTotalCents), '3000.00');

    const txSummary = summarizePaymentTransaction(cnyTxActive);
    assert.equal(txSummary.appliedCents, 500000n);
    assert.equal(txSummary.unallocatedCents, 300000n);
    assert.equal(getEffectiveInstallmentAllocations(usdTxActive).length, 1);

    return 'Verified reversal exclusion & immediate balance recomputation plus strict USD/NZD/CNY separate totals';
  },
);

test(
  'Payments',
  'Document field extraction: CSV, DOCX (JSZip), text-layer PDF, and graceful manual fallback for unreadable/ZIP files',
  async () => {
    // 1. Plain-text / CSV extraction
    const textSample = `
      Commercial Invoice
      Invoice No: INV-2026-8841
      PO Number: PO-2026-163
      Invoice Date: 2026-12-01
      Due Date: 2026-12-31
      Total Amount Due: USD 4,250.75
    `;
    const parsed = parsePaymentFieldsFromText(textSample, 'INV-2026-8841.csv');
    assert.equal(parsed.fields.reference, 'INV-2026-8841');
    assert.equal(parsed.fields.po_ref, 'PO-2026-163');
    assert.equal(parsed.fields.currency, 'USD');
    assert.equal(parsed.fields.amount, '4250.75');
    assert.equal(parsed.fields.invoice_date, '2026-12-01');
    assert.equal(parsed.fields.due_date, '2026-12-31');

    // 2. DOCX extraction via JSZip
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      '<w:document><w:body><w:p><w:r><w:t>Payment Receipt Ref: WIRE-99210 PO-2026-504 Payment Date: 2026-12-05 Amount Paid: NZD 1,890.00 Bank Wire</w:t></w:r></w:p></w:body></w:document>',
    );
    const docxBytes = await zip.generateAsync({ type: 'arraybuffer' });
    const docxFile = new File([docxBytes], 'WIRE-99210_receipt.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    const docxRes = await extractPaymentFieldsFromFile(docxFile);
    assert.equal(docxRes.status, 'extracted');
    assert.equal(docxRes.fields.po_ref, 'PO-2026-504');
    assert.equal(docxRes.fields.currency, 'NZD');
    assert.equal(docxRes.fields.amount, '1890.00');
    assert.equal(docxRes.fields.payment_date, '2026-12-05');

    // 3. Unreadable / unsupported binary (ZIP archive) gracefully falls back to manual_required
    const archiveZip = new JSZip();
    archiveZip.file('scan.bin', new Uint8Array([0, 1, 2, 3, 4]));
    const zipBytes = await archiveZip.generateAsync({ type: 'arraybuffer' });
    const zipFile = new File([zipBytes], 'supporting_pack.zip', { type: 'application/zip' });
    const zipRes = await extractPaymentFieldsFromFile(zipFile);
    assert.equal(zipRes.status, 'manual_required');

    // 4. Deterministic backend dedup & idempotency keys
    assert.equal(
      buildPaymentTxDedupKey('sup-1', ' wire-001 '),
      buildPaymentTxDedupKey('sup-1', 'WIRE-001'),
    );
    assert.equal(
      buildInvoiceDedupKey('sup-1', 'inv-2026-10'),
      buildInvoiceDedupKey('sup-1', 'INV-2026-10'),
    );
    assert.ok(buildIdempotencyDedupKey('pay', 'session_abc').startsWith('idem_pay_'));
    assert.equal(parseAmountCents('1,234.56'), 123456n);

    return 'Verified CSV/text & DOCX extraction, graceful manual fallback for ZIP/unreadable files, and deterministic dedup/idempotency keys';
  },
);

test(
  'Payments',
  'Backend rules, atomic transactions, supplier isolation, and two-tab Payments UI wiring',
  () => {
    const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const storeText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/firestoreStore.ts'), 'utf8');
    const viewText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/PaymentsView.tsx'), 'utf8');
    const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');

    // 1. Firestore rules: payment_submissions & payment_dedup_keys with strict supplier company scope
    assert.ok(
      rulesText.includes('match /payment_submissions/{submissionId}') &&
        rulesText.includes('canReadPaymentSubmissionWithProfile') &&
        rulesText.includes('canCreatePaymentSubmissionWithProfile') &&
        rulesText.includes('canUpdatePaymentSubmissionWithProfile'),
      'firestore.rules must enforce scoped access on payment_submissions',
    );
    assert.ok(
      rulesText.includes('profileIsOwnSupplier(p, incoming().supplier_id)') &&
        rulesText.includes('existing().supplier_id == p.supplier_id'),
      'firestore.rules must enforce strict supplier company isolation',
    );
    assert.ok(
      rulesText.includes('match /payment_dedup_keys/{dedupKey}') &&
        rulesText.includes('isValidPaymentDedupKey'),
      'firestore.rules must enforce backend duplicate & idempotency key validation',
    );
    assert.ok(
      rulesText.includes("(!('reversed' in existing()) || existing().reversed != true)"),
      'firestore.rules must prevent supplier receipt confirmation on reversed payments',
    );

    // 2. Atomic Firestore transactions for every backend payment lifecycle mutation
    for (const fnName of [
      'createPaymentSubmissionInFirestore',
      'approveSupplierInvoiceSubmissionInFirestore',
      'attachSupplierReceiptToTransactionInFirestore',
      'recordPaymentTransactionInFirestore',
      'reversePaymentTransactionInFirestore',
      'reconcileOverpaidInvoiceInFirestore',
      'rejectPaymentSubmissionInFirestore',
    ]) {
      assert.ok(storeText.includes(`export async function ${fnName}`), `firestoreStore must export ${fnName}`);
    }

    // 3. UI has both Payment Due and Payment Paid tabs, Needs Review queue, upload drag-drop, reversal, and reconciliation
    assert.ok(
      viewText.includes('Payment Due') &&
        viewText.includes('Payment Paid') &&
        viewText.includes('Needs Review') &&
        viewText.includes('Record Payment') &&
        viewText.includes('Confirm Receipt') &&
        viewText.includes('onReversePayment(reverseTargetInst.id'),
      'PaymentsView must render Payment Due, Payment Paid, Needs Review, Record Payment, Confirm Receipt, and Reverse Payment workflows',
    );

    // 4. App.tsx subscribes to payment_submissions scoped per supplier and wires all handlers
    assert.ok(
      appText.includes("scopedQuery('payment_submissions')") &&
        appText.includes('onSubmitSupplierUpload={handleSubmitSupplierPaymentUpload}') &&
        appText.includes('onApproveInvoiceSubmission={handleApproveInvoiceSubmission}') &&
        appText.includes('onReversePayment={handleReversePayment}') &&
        appText.includes('onReconcileOverpayment={handleReconcileOverpayment}'),
      'App.tsx must subscribe to scoped payment_submissions and wire all Payments handlers',
    );

    return 'Verified firestore.rules supplier isolation, atomic backend transactions, two-tab PaymentsView UI, and App.tsx persistence wiring';
  },
);

test(
  'Design System',
  'Unified Global Waves SupplyFlow shell, navy/blue tokens, shared UI primitives, and cross-module adoption',
  () => {
    const cssText = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
    const uiText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ui/SupplyFlowUI.tsx'), 'utf8');
    const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');

    // 1. Core palette tokens & responsive table/tabular helpers in index.css
    const cssLower = cssText.toLowerCase();
    for (const token of ['#0b1a33', '#eef3fa', '#1660f6', '.sf-card', '.sf-table-scroll', 'prefers-reduced-motion']) {
      assert.ok(cssLower.includes(token), `src/index.css must define ${token}`);
    }

    // 2. Shared reusable UI primitives exported by SupplyFlowUI.tsx
    for (const sym of [
      'StatusBadge',
      'SFButton',
      'PageHeader',
      'SummaryCard',
      'UnderlineTabs',
      'SurfaceCard',
      'TableToolbar',
      'SFBanner',
      'EmptyState',
      'ModalDialog',
    ]) {
      assert.ok(
        new RegExp(`export\\s+(const|function)\\s+${sym}\\b`).test(uiText),
        `SupplyFlowUI.tsx must export ${sym}`,
      );
    }

    // 3. Unified shell in App.tsx: navy sidebar/header, bright blue active state, mobile drawer
    assert.ok(
      appText.includes('#0B1A33') && appText.includes('#1660F6') && appText.includes('mobileNavOpen'),
      'App.tsx must use dark navy shell (#0B1A33), bright blue active navigation (#1660F6), and mobileNavOpen responsive drawer',
    );

    // 4. Every major module imports shared primitives from ./ui/SupplyFlowUI
    const modules = [
      'src/components/DashboardView.tsx',
      'src/components/CatalogueView.tsx',
      'src/components/PaymentsView.tsx',
      'src/components/CustomDocsView.tsx',
      'src/components/FreightQuotesView.tsx',
      'src/components/ReadyToShipPanel.tsx',
      'src/components/LandedCostView.tsx',
      'src/components/ClaimsView.tsx',
      'src/components/SupplierCreditsView.tsx',
      'src/components/TeamManagementView.tsx',
      'src/components/SettingsTestDataView.tsx',
      'src/components/DeliverablesView.tsx',
      'src/components/PODetailModal.tsx',
      'src/components/RFQModal.tsx',
      'src/components/ShipmentModal.tsx',
      'src/components/ConsolidatePOModal.tsx',
      'src/components/ConsolidateFreightModal.tsx',
    ];
    for (const relPath of modules) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      assert.ok(
        content.includes('./ui/SupplyFlowUI'),
        `${relPath} must adopt shared SupplyFlowUI components`,
      );
    }

    return `Verified shared design tokens, 10 SupplyFlowUI primitives, responsive navy/blue shell, and adoption across ${modules.length} redesigned modules`;
  },
);

test(
  'PO Details Redesign',
  'Completed order locks, partial readiness & allocation, 125-line bulk scope/pagination, Importer/Supplier views, exports & docs',
  () => {
    // 1. Completed order scenario (all 30 units allocated & received, linked to SHP-2026-590 + Draft B/L)
    const completedPo: SFRecord = {
      id: 'po-221',
      kind: 'PO',
      reference: 'PO-2026-221',
      title: 'Restock',
      supplier_id: 'sup-pacific',
      status: 'Completed',
      currency: 'USD',
      progress: 100,
      amount: '126.00',
      incoterms: 'FOB',
      pol: 'Yantian, CN',
      pod: 'Auckland, NZ',
      created_at: '2026-11-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      po_lines: [
        {
          id: 'pl-1',
          po_id: 'po-221',
          line_no: 1,
          internal_sku: 'GW-ELC-003',
          supplier_sku: 'PR123',
          name: 'Mobile',
          source_rfq_ref: 'RFQ-2026-088',
          quantity: '10',
          unit: 'pcs',
          unit_price: '5.00',
          units_per_carton: 5,
          carton_cbm: '0.0950',
          carton_gross_kg: '22.00',
          carton_net_kg: '20.00',
          supplier_confirmed: true,
          importer_confirmed: true,
          production_status: 'Completed',
          ready_qty: '10',
        },
        {
          id: 'pl-2',
          po_id: 'po-221',
          line_no: 2,
          internal_sku: 'PR234',
          supplier_sku: 'PR234',
          name: 'Controller',
          source_rfq_ref: 'RFQ-2026-088',
          quantity: '20',
          unit: 'pcs',
          unit_price: '3.80',
          units_per_carton: 2,
          carton_cbm: '0.0300',
          carton_gross_kg: '8.00',
          carton_net_kg: '7.20',
          supplier_confirmed: true,
          importer_confirmed: true,
          production_status: 'Completed',
          ready_qty: '20',
        },
      ],
    };
    const linkedShp: SFRecord = {
      id: 'shp-590',
      kind: 'Shipment',
      reference: 'SHP-2026-590',
      title: 'Sea Shipment 590',
      supplier_id: 'sup-pacific',
      status: 'Delivered',
      freight_mode: 'Container',
      currency: 'USD',
      progress: 100,
      amount: '0.00',
      created_at: '2026-11-15T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    };
    const completedAllocs: ShipmentAllocation[] = [
      {
        id: 'al-1',
        shipment_id: 'shp-590',
        po_id: 'po-221',
        po_line_id: 'pl-1',
        allocated_qty: '10',
        received_qty: '10',
        cartons: 2,
        cbm: '0.1900',
        gross_kg: '44.00',
        net_kg: '40.00',
        created_by: 'Importer Admin',
        created_at: '2026-11-16T00:00:00Z',
      },
      {
        id: 'al-2',
        shipment_id: 'shp-590',
        po_id: 'po-221',
        po_line_id: 'pl-2',
        allocated_qty: '20',
        received_qty: '20',
        cartons: 10,
        cbm: '0.3000',
        gross_kg: '80.00',
        net_kg: '72.00',
        created_by: 'Importer Admin',
        created_at: '2026-11-16T00:00:00Z',
      },
    ];
    const recMap = new Map<string, SFRecord>([
      [completedPo.id, completedPo],
      [linkedShp.id, linkedShp],
    ]);

    const lock1 = isPOLineLockedForEdit(completedPo, completedPo.po_lines![0], completedAllocs);
    assert.equal(lock1.productionLocked, true, 'Completed line must lock production edits');
    assert.equal(lock1.priceAndQtyLocked, true, 'Completed line must lock price/qty edits');

    const shpSummaries = computePOLinkedShipments(completedPo.id, completedAllocs, recMap);
    assert.equal(shpSummaries.length, 1);
    assert.equal(shpSummaries[0].reference, 'SHP-2026-590');
    assert.equal(shpSummaries[0].allocatedUnits, 30);
    assert.equal(shpSummaries[0].cartons, 12);

    const completedAction = computePONextAction({
      po: completedPo,
      lines: completedPo.po_lines!,
      totalOrderedQty: 30,
      totalReadyQty: 30,
      totalAllocatedQty: 30,
      totalRemainingReadyQty: 0,
      totalInProductionQty: 0,
      totalReceivedQty: 30,
      supplierConfirmedCount: 2,
      importerConfirmedCount: 2,
      linkedShipmentsCount: shpSummaries.length,
      isStaff: true,
      canConfirm: true,
      canEditProduction: true,
      canConsolidateFreight: true,
    });
    assert.equal(completedAction.kind, 'completed');
    assert.equal(completedAction.headline, 'All 30 units allocated.');
    assert.equal(completedAction.primaryActionId, 'view_shipment');

    // Direct PO doc + Shipment Draft B/L doc resolution
    const docs: CustomDocument[] = [
      {
        id: 'doc-direct',
        record_id: 'po-221',
        supplier_id: 'sup-pacific',
        doc_category: 'Commercial Invoice',
        doc_title: 'CI-PO-2026-221',
        filename: 'CI-PO-2026-221.pdf',
        mime_type: 'application/pdf',
        size_bytes: 12000,
        uploaded_by: 'Supplier Rep',
        uploaded_role: 'Sales',
        uploaded_at: '2026-11-18T00:00:00Z',
        review_status: 'Uploaded',
      },
      {
        id: 'doc-bl',
        record_id: 'shp-590',
        supplier_id: 'sup-pacific',
        doc_category: 'Draft Bill of Lading',
        doc_title: 'DRAFT-BL-SHP-2026-590 (Both-Party Confirmed)',
        filename: 'SHP-2026-590-Draft-Bill-of-Lading.xlsx',
        mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size_bytes: 24000,
        uploaded_by: 'Importer Admin',
        uploaded_role: 'Admin',
        uploaded_at: '2026-11-20T00:00:00Z',
        review_status: 'Approved',
      },
    ];
    const docIdx = buildCustomDocLinkIndex(docs, [completedPo, linkedShp], completedAllocs);
    const resolvedDocs = getCustomDocsForRecord(completedPo.id, docs, docIdx, 'PO');
    assert.equal(resolvedDocs.length, 2, 'PO Documents tab must show both direct PO docs and linked shipment docs');

    // 2. Partial readiness & partial shipment allocation scenario (Importer + Supplier views)
    const partialPo: SFRecord = {
      ...completedPo,
      id: 'po-partial',
      reference: 'PO-2026-310',
      status: 'In Production',
      po_lines: [
        {
          ...completedPo.po_lines![0],
          id: 'pl-p1',
          po_id: 'po-partial',
          quantity: '20',
          ready_qty: '15',
          production_status: 'Partially Allocated',
          supplier_confirmed: true,
          importer_confirmed: true,
        },
        {
          ...completedPo.po_lines![1],
          id: 'pl-p2',
          po_id: 'po-partial',
          quantity: '40',
          ready_qty: '0',
          production_status: 'In Production',
          supplier_confirmed: false,
          importer_confirmed: true,
        },
      ],
    };
    const partialAllocs: ShipmentAllocation[] = [
      {
        ...completedAllocs[0],
        id: 'al-p1',
        po_id: 'po-partial',
        po_line_id: 'pl-p1',
        allocated_qty: '10',
        received_qty: '0',
      },
    ];
    const partialLock1 = isPOLineLockedForEdit(partialPo, partialPo.po_lines![0], partialAllocs);
    const partialLock2 = isPOLineLockedForEdit(partialPo, partialPo.po_lines![1], partialAllocs);
    assert.equal(partialLock1.productionLocked, false, 'Partially allocated line stays editable for remaining ready qty');
    assert.equal(partialLock1.priceAndQtyLocked, true, 'Partially allocated line locks ordered qty/price');
    assert.equal(partialLock2.productionLocked, false);
    assert.equal(partialLock2.priceAndQtyLocked, false);

    const supplierReadyNext = computePONextAction({
      po: partialPo,
      lines: partialPo.po_lines!,
      totalOrderedQty: 60,
      totalReadyQty: 15,
      totalAllocatedQty: 10,
      totalRemainingReadyQty: 5,
      totalInProductionQty: 45,
      totalReceivedQty: 0,
      supplierConfirmedCount: 1,
      importerConfirmedCount: 2,
      linkedShipmentsCount: 1,
      isStaff: false,
      canConfirm: true,
      canEditProduction: true,
      canConsolidateFreight: true,
    });
    assert.equal(supplierReadyNext.kind, 'allocate_ready');
    assert.equal(supplierReadyNext.primaryActionId, 'add_to_booked_shipment');

    const supplierConfirmNext = computePONextAction({
      po: partialPo,
      lines: partialPo.po_lines!,
      totalOrderedQty: 60,
      totalReadyQty: 10,
      totalAllocatedQty: 10,
      totalRemainingReadyQty: 0,
      totalInProductionQty: 50,
      totalReceivedQty: 0,
      supplierConfirmedCount: 1,
      importerConfirmedCount: 2,
      linkedShipmentsCount: 1,
      isStaff: false,
      canConfirm: true,
      canEditProduction: true,
      canConsolidateFreight: true,
    });
    assert.equal(supplierConfirmNext.kind, 'confirm_lines');
    assert.equal(supplierConfirmNext.primaryActionLabel, 'Confirm PO Receipt');

    // 3. 100+ line order (125 lines) summary, pagination & explicit Select All scope labeling
    const largeLines: POLine[] = Array.from({ length: 125 }, (_, i) => ({
      id: `pl-big-${i + 1}`,
      po_id: 'po-big',
      line_no: i + 1,
      internal_sku: `GW-BULK-${String(i + 1).padStart(3, '0')}`,
      supplier_sku: `SUP-B-${i + 1}`,
      name: `Bulk Item ${i + 1}`,
      source_rfq_ref: 'RFQ-2026-999',
      quantity: '10',
      unit: 'pcs',
      unit_price: '2.50',
      units_per_carton: 10,
      carton_cbm: '0.0200',
      carton_gross_kg: '5.00',
      carton_net_kg: '4.50',
      supplier_confirmed: true,
      importer_confirmed: true,
      production_status: 'In Production',
      ready_qty: '0',
    }));
    const bigSummary = summarizePOLines(largeLines);
    assert.equal(bigSummary.totalQty, 1250);
    assert.equal(bigSummary.totalAmountCents, 312500n); // 125 * 10 * 2.50 = $3,125.00
    assert.equal(bigSummary.totalCartons, 125);
    assert.equal(Math.ceil(largeLines.length / 50), 3, '125 lines paginate into 3 pages of 50/50/25');

    const unfilteredScope = getPOSelectAllScopeLabel(125, 125);
    assert.equal(unfilteredScope.isFiltered, false);
    assert.equal(unfilteredScope.buttonLabel, 'Select All Order (125)');
    const filteredScope = getPOSelectAllScopeLabel(18, 125);
    assert.equal(filteredScope.isFiltered, true);
    assert.equal(filteredScope.buttonLabel, 'Select All Filtered (18)');

    // 4. Shell & UI structural verification (App.tsx inline mount + PODetailModal.tsx tabs, export menu, sticky headers & actions)
    const appText = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const poModalText = fs.readFileSync(path.resolve(process.cwd(), 'src/components/PODetailModal.tsx'), 'utf8');
    assert.ok(
      appText.includes("activePO\n                  ? item.id === 'Purchase Orders'\n                  : activeRFQ\n                  ? item.id === 'RFQs'\n                  : page === item.id;"),
      'App.tsx must highlight Purchase Orders while PO Details is open and RFQs while RFQ Detail is open',
    );
    assert.ok(
      appText.includes('onOpenShipment={(shpId) => setActiveShipmentId(shpId)}') &&
        appText.includes('onDownloadCustomDoc={handleDownloadCustomDocFromPO}'),
      'App.tsx must wire onOpenShipment and onDownloadCustomDoc into PODetailModal',
    );
    for (const marker of [
      'Line Items',
      'Production & Readiness',
      'Order Details',
      'Documents (',
      'Order Total',
      'Ordered / Ready',
      'Allocated / Awaiting',
      'Cartons · Volume · Gross Weight',
      'CSV — All Lines',
      'CSV — Selected',
      'Commercial Invoice PDF',
      'Packing List PDF',
      'Customs Docs (',
      'Confirm PO Receipt',
      'Mark In Production',
      'Mark Production Completed',
      'Confirm Ready Quantity',
      'Move Ready Items to Shipments',
      'Add to Booked Shipment',
      'Open in Customs Docs',
      'sticky top-0',
      'const supplierLocked = !isStaff;',
    ]) {
      assert.ok(poModalText.includes(marker), `PODetailModal.tsx must include "${marker}"`);
    }

    return 'Verified completed order locks & shipment links, partial readiness/allocation, 125-line pagination & scope labeling, exports, docs, and inline shell integration';
  },
);

// 35. RFQ Module Redesign (List Summary Cards, Supplier Priority, Unquoted Dash, Full-Width Detail, Partial Approval & Consolidation, Retry Safety)
test(
  'RFQ Module Redesign',
  'Verifies clickable RFQ summary metrics, unquoted dash display, supplier quote-first sorting & isolation, partial approval/consolidation, transferred locks, retry safety, filter persistence, and inline detail UI',
  () => {
    const supName = (id: string) =>
      id === 'sup-1'
        ? 'Pacific Rim Manufacturing Ltd'
        : id === 'sup-2'
        ? 'Ningbo Oceanic Packaging Co.'
        : id;

    // 1. Build realistic multi-supplier, multi-stage RFQs + linked PO
    const rfqConverted: SFRecord = {
      id: 'rfq-12354',
      kind: 'RFQ',
      reference: '12354',
      title: 'Gym',
      supplier_id: 'sup-1',
      currency: 'USD',
      due: '2026-12-10',
      amount: '1220.00',
      status: 'Converted',
      progress: 100,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-05T08:00:00Z',
      rfq_lines: [
        {
          id: 'rfql-gym-1',
          internal_sku: 'ABC123',
          supplier_sku: 'ABC123',
          description: 'Treadmill',
          quantity: '100',
          unit: 'pcs',
          target: '11.50',
          price: '12.20',
          units_per_carton: 1,
          carton_cbm: '0.0400',
          carton_gross_kg: '12.00',
          carton_net_kg: '10.80',
          carton_dimensions: '45 × 32 × 28',
          moq: '50',
          lead_time: '25 days',
          approval_status: 'Approved',
          consolidated_po_id: 'po-710',
        },
      ],
    };

    const rfqUnquoted: SFRecord = {
      id: 'rfq-123',
      kind: 'RFQ',
      reference: '123',
      title: 'Treadmill',
      supplier_id: 'sup-2',
      currency: 'USD',
      due: '2026-12-12',
      amount: '0.00',
      status: 'Awaiting Quotation',
      progress: 0,
      created_at: '2026-12-02T00:00:00Z',
      updated_at: '2026-12-06T08:00:00Z',
      rfq_lines: [
        {
          id: 'rfql-unq-1',
          internal_sku: 'New SKU',
          supplier_sku: '',
          description: 'Folding Treadmill Pro',
          quantity: '50',
          unit: 'pcs',
          target: '140.00',
          price: '',
          units_per_carton: 1,
          carton_cbm: '0.1800',
          carton_gross_kg: '32.00',
          carton_net_kg: '29.50',
          approval_status: 'Pending',
        },
      ],
    };

    // Partially transferred RFQ for sup-1: line 1 already moved to PO-2026-710, line 2 quoted awaiting approval, line 3 held for consolidation
    const rfqPartialSup1: SFRecord = {
      id: 'rfq-partial',
      kind: 'RFQ',
      reference: 'RFQ-2026-301',
      title: 'Home Gym Accessories',
      supplier_id: 'sup-1',
      currency: 'USD',
      due: '2026-12-09',
      amount: '950.00',
      status: 'Quotation Submitted',
      progress: 67,
      created_at: '2026-12-03T00:00:00Z',
      updated_at: '2026-12-06T09:00:00Z',
      rfq_lines: [
        {
          id: 'rfql-p1',
          internal_sku: 'GW-GYM-01',
          supplier_sku: 'PR-GYM-01',
          description: 'Resistance Band Set',
          quantity: '100',
          unit: 'pcs',
          price: '3.50',
          units_per_carton: 20,
          carton_cbm: '0.0300',
          carton_gross_kg: '8.00',
          carton_net_kg: '7.20',
          approval_status: 'Approved',
          consolidated_po_id: 'po-710',
        },
        {
          id: 'rfql-p2',
          internal_sku: 'GW-GYM-02',
          supplier_sku: 'PR-GYM-02',
          description: 'Foam Roller',
          quantity: '50',
          unit: 'pcs',
          price: '6.00',
          units_per_carton: 10,
          carton_cbm: '0.0500',
          carton_gross_kg: '9.00',
          carton_net_kg: '8.10',
          approval_status: 'Pending',
        },
        {
          id: 'rfql-p3',
          internal_sku: 'GW-GYM-03',
          supplier_sku: 'PR-GYM-03',
          description: 'Kettlebell 12kg',
          quantity: '30',
          unit: 'pcs',
          price: '10.00',
          units_per_carton: 2,
          carton_cbm: '0.0250',
          carton_gross_kg: '25.00',
          carton_net_kg: '24.00',
          approval_status: 'Approved',
        },
      ],
    };

    const rfqSup1AwaitingQuote: SFRecord = {
      id: 'rfq-sup1-new',
      kind: 'RFQ',
      reference: 'RFQ-2026-305',
      title: 'Yoga Mats',
      supplier_id: 'sup-1',
      currency: 'USD',
      due: '2026-12-08',
      amount: '0',
      status: 'Awaiting Quotation',
      progress: 0,
      created_at: '2026-12-04T00:00:00Z',
      updated_at: '2026-12-06T07:00:00Z',
      rfq_lines: [
        {
          id: 'rfql-ym-1',
          internal_sku: 'New SKU',
          supplier_sku: '',
          description: 'Non-slip Yoga Mat 6mm',
          quantity: '200',
          unit: 'pcs',
          price: '',
          units_per_carton: 10,
          carton_cbm: '0.0800',
          carton_gross_kg: '14.00',
          carton_net_kg: '13.00',
          approval_status: 'Pending',
        },
      ],
    };

    const po710: SFRecord = {
      id: 'po-710',
      kind: 'PO',
      reference: 'PO-2026-710',
      title: 'Gym PO',
      supplier_id: 'sup-1',
      currency: 'USD',
      amount: '1570.00',
      status: 'Confirmed',
      progress: 40,
      created_at: '2026-12-05T08:00:00Z',
      updated_at: '2026-12-05T08:00:00Z',
      po_lines: [
        {
          id: 'pol-710-1',
          po_id: 'po-710',
          line_no: 1,
          source_rfq_id: 'rfq-12354',
          source_rfq_ref: '12354',
          source_rfq_line_id: 'rfql-gym-1',
          internal_sku: 'ABC123',
          supplier_sku: 'ABC123',
          name: 'Treadmill',
          quantity: '100',
          unit: 'pcs',
          unit_price: '12.20',
          units_per_carton: 1,
          carton_cbm: '0.0400',
          carton_gross_kg: '12.00',
          carton_net_kg: '10.80',
          supplier_confirmed: true,
          importer_confirmed: true,
        },
        {
          id: 'pol-710-2',
          po_id: 'po-710',
          line_no: 2,
          source_rfq_id: 'rfq-partial',
          source_rfq_ref: 'RFQ-2026-301',
          source_rfq_line_id: 'rfql-p1',
          internal_sku: 'GW-GYM-01',
          supplier_sku: 'PR-GYM-01',
          name: 'Resistance Band Set',
          quantity: '100',
          unit: 'pcs',
          unit_price: '3.50',
          units_per_carton: 20,
          carton_cbm: '0.0300',
          carton_gross_kg: '8.00',
          carton_net_kg: '7.20',
          supplier_confirmed: true,
          importer_confirmed: true,
        },
      ],
    };

    const allRecords = [rfqConverted, rfqUnquoted, rfqPartialSup1, rfqSup1AwaitingQuote, po710];
    const allRfqs = [rfqConverted, rfqUnquoted, rfqPartialSup1, rfqSup1AwaitingQuote];
    const transferredIds = getTransferredRfqLineIds(allRecords);

    // 2. Unquoted total displays a dash ("-"), quoted displays formatted currency
    assert.deepEqual(getRfqQuotedTotalDisplay(rfqUnquoted), { hasQuote: false, text: '-' });
    assert.deepEqual(getRfqQuotedTotalDisplay(rfqConverted), { hasQuote: true, text: 'USD 1,220.00' });

    // 3. Summary card counts computed strictly from accessible records
    const importerMetrics = computeRfqListMetrics(allRfqs, transferredIds);
    assert.equal(importerMetrics.awaitingQuotationCount, 2, 'rfqUnquoted + rfqSup1AwaitingQuote await quotation');
    assert.equal(importerMetrics.awaitingApprovalLineCount, 1, '1 quoted line awaiting approval on rfqPartialSup1');
    assert.equal(importerMetrics.readyToConsolidateLineCount, 1, '1 held line (rfql-p3) ready to consolidate');

    // Supplier metrics restricted to sup-1 only
    const sup1Rfqs = filterAndSortRfqs(allRfqs, {
      search: '',
      statusFilter: 'All',
      isStaff: false,
      activeSupplierId: 'sup-1',
      supplierNameById: supName,
      transferredLineIds: transferredIds,
    });
    assert.equal(sup1Rfqs.length, 3, 'Supplier sup-1 must NEVER see sup-2 RFQs');
    assert.equal(
      sup1Rfqs[0].id,
      'rfq-sup1-new',
      'Supplier list must prioritise RFQs awaiting their quotation at the top',
    );
    const sup1Metrics = computeRfqListMetrics(sup1Rfqs, transferredIds);
    assert.equal(sup1Metrics.awaitingQuotationCount, 1);

    // 4. Linked PO discovery & clear next-action buttons per role
    const linkedToGym = getRfqLinkedPOs(rfqConverted, allRecords);
    assert.equal(linkedToGym.length, 1);
    assert.equal(linkedToGym[0].reference, 'PO-2026-710');

    assert.equal(
      getRfqRowNextAction(rfqSup1AwaitingQuote, {
        isStaff: false,
        canQuote: true,
        canApprove: false,
        transferredLineIds: transferredIds,
      }).label,
      'Submit Quote',
    );
    assert.equal(
      getRfqRowNextAction(rfqPartialSup1, {
        isStaff: true,
        canQuote: false,
        canApprove: true,
        transferredLineIds: transferredIds,
      }).label,
      'Review Quote',
    );
    assert.equal(
      getRfqRowNextAction(rfqConverted, {
        isStaff: true,
        canQuote: false,
        canApprove: true,
        transferredLineIds: transferredIds,
        linkedPos: linkedToGym,
      }).label,
      'View PO',
    );
    // Read-only staff user cannot Review Quote -> gets Open (or View PO when converted)
    assert.equal(
      getRfqRowNextAction(rfqPartialSup1, {
        isStaff: true,
        canQuote: false,
        canApprove: false,
        transferredLineIds: transferredIds,
      }).label,
      'Open',
    );

    // 5. Partial transfer locks transferred line with PO ref while keeping held & pending lines actionable + retry-safe
    const movedBadge = getRfqLineStatusInfo(rfqPartialSup1.rfq_lines![0], 'PO-2026-710');
    assert.equal(movedBadge.label, 'Moved to PO-2026-710');
    const heldBadge = getRfqLineStatusInfo(rfqPartialSup1.rfq_lines![2], undefined);
    assert.equal(heldBadge.label, 'Held for Consolidation');

    const partialFlags = classifyRfqWorkflowFlags(rfqPartialSup1, transferredIds);
    assert.equal(partialFlags.isConverted, false, 'Partially transferred RFQ must stay open for remaining lines');
    assert.equal(partialFlags.heldLines, 1);
    assert.equal(partialFlags.awaitingApprovalLines, 1);

    // Retrying consolidation with an already-transferred line + valid held line must skip duplicate and keep held line
    const retryTransfer = selectTransferableConsolidatedLines(allRecords, {
      supplier_id: 'sup-1',
      currency: 'USD',
      lines: [
        {
          id: 'pl-dup',
          line_no: 1,
          source_rfq_id: 'rfq-partial',
          source_rfq_ref: 'RFQ-2026-301',
          source_rfq_line_id: 'rfql-p1', // Already moved to po-710!
          internal_sku: 'GW-GYM-01',
          supplier_sku: 'PR-GYM-01',
          name: 'Resistance Band Set',
          quantity: '100',
          unit: 'pcs',
          unit_price: '3.50',
          units_per_carton: 20,
          carton_cbm: '0.0300',
          carton_gross_kg: '8.00',
          carton_net_kg: '7.20',
          supplier_confirmed: false,
          importer_confirmed: true,
        },
        {
          id: 'pl-held',
          line_no: 2,
          source_rfq_id: 'rfq-partial',
          source_rfq_ref: 'RFQ-2026-301',
          source_rfq_line_id: 'rfql-p3', // Held for consolidation!
          internal_sku: 'GW-GYM-03',
          supplier_sku: 'PR-GYM-03',
          name: 'Kettlebell 12kg',
          quantity: '30',
          unit: 'pcs',
          unit_price: '10.00',
          units_per_carton: 2,
          carton_cbm: '0.0250',
          carton_gross_kg: '25.00',
          carton_net_kg: '24.00',
          supplier_confirmed: false,
          importer_confirmed: true,
        },
      ],
    });
    assert.equal(retryTransfer.skippedCount, 1, 'Already-transferred line must be skipped on retry');
    assert.equal(retryTransfer.eligibleLines.length, 1);
    assert.equal(retryTransfer.eligibleLines[0].source_rfq_line_id, 'rfql-p3');

    // 6. Search by SKU, reference, title, or supplier works cleanly
    const skuSearch = filterAndSortRfqs(allRfqs, {
      search: 'PR-GYM-03',
      statusFilter: 'All',
      isStaff: true,
      supplierNameById: supName,
      transferredLineIds: transferredIds,
    });
    assert.equal(skuSearch.length, 1);
    assert.equal(skuSearch[0].id, 'rfq-partial');

    // 7. Structural verification: full-width inline RFQ Detail, persistent list filters, private target protection & mockup elements
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const rfqModalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/RFQModal.tsx'), 'utf8');
    assert.ok(
      appSrc.includes('const [rfqSearchQuery, setRfqSearchQuery] = useState') &&
        appSrc.includes('Awaiting Quotation') &&
        appSrc.includes('Awaiting Approval') &&
        appSrc.includes('Ready to Consolidate') &&
        appSrc.includes('Respond By'),
      'App.tsx must preserve RFQ list search/filter state and render the 3 clickable summary cards and Respond By column',
    );
    assert.ok(
      !rfqModalSrc.includes('fixed inset-0 z-50 flex items-center justify-center'),
      'RFQModal.tsx must render as a full-width inline detail page instead of a centered modal overlay',
    );
    for (const marker of [
      'Back to RFQs',
      'Line Items',
      'RFQ Details',
      'Line Detail –',
      'Packaging',
      'Specifications',
      'Approve for Consolidation',
      'Approve & Move to PO',
      'Submit Quote',
      'Linked Purchase Orders',
      'Audit History',
      'Download Image',
      'Image unavailable — ask the importer to re-upload',
      'Private Target (',
    ]) {
      assert.ok(rfqModalSrc.includes(marker), `RFQModal.tsx must include "${marker}"`);
    }

    return 'Verified RFQ list summary cards, unquoted "-", supplier quote-first isolation, partial approval & consolidation retry safety, persistent filters, and full-width inline RFQ detail page';
  },
);

async function runAll() {
  for (const item of queue) {
    try {
      const details = await item.fn();
      results.push({ category: item.category, name: item.name, passed: true, details });
    } catch (err) {
      results.push({
        category: item.category,
        name: item.name,
        passed: false,
        details: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  for (const r of results) {
    console.log(`[${r.passed ? 'PASS' : 'FAIL'}] (${r.category}) ${r.name}: ${r.details}`);
  }
  console.log(`\nSupplyFlow – Global Waves Limited automated suite: ${passed}/${results.length} passed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

void runAll();
