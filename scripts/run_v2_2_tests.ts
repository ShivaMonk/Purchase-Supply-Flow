import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateLineMetrics,
  computeCartons,
  moneyText,
  roundedCents,
} from '../src/lib/calculations';
import {
  buildRfqAutoPopulateFromProduct,
  buildWorkspaceBackupPayload,
  classifyWorkspaceDataForCleanup,
  computeProductPurchaseHistoryMetrics,
  findProductByNormalizedSku,
  findSupplierSkuConflict,
  isConfirmedPurchaseOrder,
  normalizeSku,
  skuIndexDocId,
  upsertSupplierSkuMapping,
} from '../src/lib/catalogueEngine';
import { buildCSV, parseCSV, sanitizeCSVCell } from '../src/lib/csv';
import { canAccessRecord, isStaffRole, resolvePermissions } from '../src/lib/permissions';
import { AUTO_SEED_DISABLED } from '../src/lib/seedData';
import type {
  ActivityEntry,
  CatalogueProduct,
  PriceHistoryEntry,
  SFRecord,
  ShipmentAllocation,
  SkuLandedCostHistoryEntry,
  Supplier,
  UserProfile,
} from '../src/lib/types';

interface TestResult {
  category: string;
  name: string;
  passed: boolean;
  details: string;
}

const results: TestResult[] = [];
const queue: Array<{ category: string; name: string; fn: () => string }> = [];

function test(category: string, name: string, fn: () => string) {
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

  return 'Verified role parity across importer admin, approved supplier, cross-tenant supplier, and unlinked supplier profiles';
});

for (const item of queue) {
  try {
    const details = item.fn();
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
