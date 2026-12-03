import type {
  CostAllocationMethod,
  ExpenseCategory,
  LandedCostSheet,
  POLine,
  QuantityBasis,
  SFRecord,
  SellingPriceTarget,
  ShipmentAllocation,
  ShipmentExpense,
  SkuLandedCostHistoryEntry,
  Supplier,
  SupplierCreditRecord,
} from './types';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Sea Freight',
  'Air Freight',
  'China Domestic Transportation',
  'Freight Forwarder Charges',
  'Marine Insurance',
  'Customs Duty',
  'Customs Clearance',
  'MPI Inspection',
  'Biosecurity Charges',
  'Port Charges',
  'Container Unloading',
  'Local Transportation',
  'Warehouse Handling',
  'Bank Transfer Fees',
  'Currency Conversion Fees',
  'Quality Inspection',
  'Fumigation',
  'Demurrage',
  'Detention',
  'Other Expenses',
];

export const COST_ALLOCATION_METHODS: CostAllocationMethod[] = [
  'CBM',
  'Gross Weight',
  'Product Quantity',
  'Product Purchase Value',
  'Carton Quantity',
  'Specific SKU',
  'Custom Percentage',
  'Manual Allocation',
];

export const SUPPORTED_CURRENCIES: string[] = ['NZD', 'USD', 'CNY', 'AUD', 'EUR', 'GBP'];

// NZD per 1 unit of foreign currency (e.g. 1 USD = 1.68 NZD, 1 CNY = 0.235 NZD)
export const DEFAULT_FX_RATES_TO_NZD: Record<string, number> = {
  NZD: 1.0,
  USD: 1.68,
  CNY: 0.235,
  AUD: 1.09,
  EUR: 1.82,
  GBP: 2.13,
};

export function getDefaultAllocationMethod(category: ExpenseCategory): CostAllocationMethod {
  switch (category) {
    case 'Sea Freight':
    case 'Port Charges':
    case 'Container Unloading':
    case 'Fumigation':
    case 'Demurrage':
    case 'Detention':
      return 'CBM';
    case 'Air Freight':
      return 'Gross Weight';
    case 'Marine Insurance':
    case 'Bank Transfer Fees':
    case 'Currency Conversion Fees':
      return 'Product Purchase Value';
    case 'Customs Duty':
      return 'Specific SKU';
    case 'China Domestic Transportation':
    case 'Freight Forwarder Charges':
    case 'Customs Clearance':
    case 'MPI Inspection':
    case 'Biosecurity Charges':
    case 'Local Transportation':
    case 'Warehouse Handling':
    case 'Quality Inspection':
    case 'Other Expenses':
    default:
      return 'CBM';
  }
}

export type ExpenseBucket =
  | 'freight'
  | 'customsDuty'
  | 'insurance'
  | 'clearance'
  | 'transport'
  | 'other';

export function getExpenseBucket(category: ExpenseCategory): ExpenseBucket {
  switch (category) {
    case 'Sea Freight':
    case 'Air Freight':
    case 'Freight Forwarder Charges':
      return 'freight';
    case 'Customs Duty':
      return 'customsDuty';
    case 'Marine Insurance':
      return 'insurance';
    case 'Customs Clearance':
    case 'MPI Inspection':
    case 'Biosecurity Charges':
    case 'Port Charges':
    case 'Fumigation':
      return 'clearance';
    case 'China Domestic Transportation':
    case 'Container Unloading':
    case 'Local Transportation':
    case 'Warehouse Handling':
      return 'transport';
    case 'Bank Transfer Fees':
    case 'Currency Conversion Fees':
    case 'Quality Inspection':
    case 'Demurrage':
    case 'Detention':
    case 'Other Expenses':
    default:
      return 'other';
  }
}

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

export function safeNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string') {
    const cleaned = value.replace(/,/g, '').trim();
    if (!cleaned) return fallback;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

export function getFxRateToNzd(
  currency: string,
  fxMap?: Record<string, number>,
  overrideRate?: number,
): number {
  const code = (currency || 'NZD').trim().toUpperCase();
  if (code === 'NZD') return 1;
  if (overrideRate !== undefined && Number.isFinite(overrideRate) && overrideRate > 0) {
    return overrideRate;
  }
  if (fxMap && Number.isFinite(fxMap[code]) && fxMap[code] > 0) {
    return fxMap[code];
  }
  if (DEFAULT_FX_RATES_TO_NZD[code]) {
    return DEFAULT_FX_RATES_TO_NZD[code];
  }
  return 1;
}

export function getExpenseEffectiveNzd(expense: ShipmentExpense): number {
  // Inventory landed cost = ex-GST NZD amount + non-recoverable GST.
  // Recoverable GST is strictly excluded from inventory landed cost.
  const baseNzd =
    safeNum(expense.nzd_amount, 0) > 0
      ? safeNum(expense.nzd_amount, 0)
      : round2(safeNum(expense.amount, 0) * Math.max(0, safeNum(expense.exchange_rate, 1)));
  const nonRecGst = Math.max(0, safeNum(expense.non_recoverable_gst, 0));
  return round2(baseNzd + nonRecGst);
}

export function findDuplicateExpense(
  candidate: {
    id?: string;
    shipment_id: string;
    stage: ShipmentExpense['stage'];
    category: ExpenseCategory;
    custom_category?: string;
    invoice_ref?: string;
    amount: string;
    currency: string;
  },
  existingExpenses: ShipmentExpense[],
): ShipmentExpense | null {
  const candInv = (candidate.invoice_ref || '').trim().toLowerCase();
  const candAmt = round2(safeNum(candidate.amount, 0));
  const candCat =
    candidate.category === 'Other Expenses' && candidate.custom_category
      ? candidate.custom_category.trim().toLowerCase()
      : candidate.category.trim().toLowerCase();
  const candCurr = (candidate.currency || 'NZD').trim().toUpperCase();

  for (const exp of existingExpenses) {
    if (candidate.id && exp.id === candidate.id) continue;
    if (exp.shipment_id !== candidate.shipment_id) continue;
    if (exp.stage !== candidate.stage) continue;

    const expCat =
      exp.category === 'Other Expenses' && exp.custom_category
        ? exp.custom_category.trim().toLowerCase()
        : exp.category.trim().toLowerCase();
    const expInv = (exp.invoice_ref || '').trim().toLowerCase();
    const expAmt = round2(safeNum(exp.amount, 0));
    const expCurr = (exp.currency || 'NZD').trim().toUpperCase();

    if (candInv && expInv && candInv === expInv && candCat === expCat && Math.abs(candAmt - expAmt) < 0.01 && candCurr === expCurr) {
      return exp;
    }
  }
  return null;
}

export function isPotentialPurchaseDoubleCount(description: string, customCategory?: string): boolean {
  const text = `${description || ''} ${customCategory || ''}`.toLowerCase();
  const patterns = [
    'product purchase cost',
    'po goods value',
    'goods purchase price',
    'supplier merchandise',
    'inventory purchase',
    'commercial invoice goods',
  ];
  return patterns.some((p) => text.includes(p));
}

export interface ShipmentProductSourceLine {
  allocation_id: string;
  shipment_id: string;
  container_id: string | null;
  container_no: string;
  supplier_id: string;
  supplier_name: string;
  po_id: string;
  po_reference: string;
  po_line_id: string;
  internal_sku: string;
  supplier_sku: string;
  product_name: string;
  product_photo_url: string | null;
  unit: string;
  shipped_qty: number;
  received_qty: number;
  damaged_qty: number;
  missing_qty: number;
  wrong_item_qty: number;
  sellable_qty: number;
  original_unit_price: number;
  original_currency: string;
  total_purchase_value_orig: number;
  cartons: number;
  total_cbm: number;
  total_gross_kg: number;
  total_net_kg: number;
}

export function buildShipmentProductSourceLines(params: {
  shipment: SFRecord;
  allocations: ShipmentAllocation[];
  purchaseOrders: SFRecord[];
  suppliers: Supplier[];
}): ShipmentProductSourceLine[] {
  const { shipment, allocations, purchaseOrders, suppliers } = params;
  const poById = new Map(purchaseOrders.map((p) => [p.id, p]));
  const supplierById = new Map(suppliers.map((s) => [s.id, s]));
  const containerNoById = new Map(
    (shipment.containers || []).map((c) => [c.id, c.container_no || c.size || shipment.container_type || 'Container']),
  );

  const shipmentAllocs = allocations.filter((a) => a.shipment_id === shipment.id);

  return shipmentAllocs.map((alloc) => {
    const po = poById.get(alloc.po_id);
    const poLine: POLine | undefined = (po?.po_lines || []).find((l) => l.id === alloc.po_line_id);
    const supplierId = alloc.supplier_id || po?.supplier_id || shipment.supplier_id;
    const supplierName = supplierById.get(supplierId)?.name || supplierId;

    const shippedQty = Math.max(0, safeNum(alloc.allocated_qty, 0));
    const hasReceivingRecorded =
      alloc.received_qty !== undefined &&
      alloc.received_qty !== null &&
      String(alloc.received_qty).trim() !== '';
    const receivedQty = hasReceivingRecorded ? Math.max(0, safeNum(alloc.received_qty, 0)) : shippedQty;
    const damagedQty = Math.max(0, safeNum(alloc.damaged_qty, 0));
    const missingQty = Math.max(0, safeNum(alloc.missing_qty, 0));
    const wrongItemQty = Math.max(0, safeNum(alloc.wrong_item_qty, 0));
    const sellableQty = hasReceivingRecorded
      ? Math.max(0, receivedQty - damagedQty - wrongItemQty)
      : shippedQty;

    const unitPrice = Math.max(0, safeNum(poLine?.unit_price, 0));
    const currency = (po?.currency || shipment.currency || 'USD').toUpperCase();
    const totalPurchaseOrig = round2(shippedQty * unitPrice);

    const cartons = Math.max(0, Number(alloc.cartons || 0));
    const totalCbm = Math.max(0, safeNum(alloc.cbm, 0));
    const totalGrossKg = Math.max(0, safeNum(alloc.gross_kg, 0));
    const totalNetKg = Math.max(0, safeNum(alloc.net_kg, 0));

    const containerNo =
      (alloc.container_id ? containerNoById.get(alloc.container_id) : undefined) ||
      (shipment.containers?.[0]?.container_no) ||
      shipment.container_type ||
      shipment.freight_mode ||
      'Pending Container';

    return {
      allocation_id: alloc.id,
      shipment_id: shipment.id,
      container_id: alloc.container_id || null,
      container_no: containerNo,
      supplier_id: supplierId,
      supplier_name: supplierName,
      po_id: alloc.po_id,
      po_reference: po?.reference || alloc.po_id,
      po_line_id: alloc.po_line_id,
      internal_sku: poLine?.internal_sku || 'UNKNOWN-SKU',
      supplier_sku: poLine?.supplier_sku || '',
      product_name: poLine?.name || 'Allocated Product',
      product_photo_url: poLine?.product_image?.url || null,
      unit: poLine?.unit || 'pcs',
      shipped_qty: shippedQty,
      received_qty: receivedQty,
      damaged_qty: damagedQty,
      missing_qty: missingQty,
      wrong_item_qty: wrongItemQty,
      sellable_qty: sellableQty,
      original_unit_price: unitPrice,
      original_currency: currency,
      total_purchase_value_orig: totalPurchaseOrig,
      cartons,
      total_cbm: totalCbm,
      total_gross_kg: totalGrossKg,
      total_net_kg: totalNetKg,
    };
  });
}

export interface AllocationLineInput {
  allocation_id: string;
  internal_sku: string;
  shipped_qty: number;
  purchase_value_nzd: number;
  cartons: number;
  total_cbm: number;
  total_gross_kg: number;
}

export interface ExpenseAllocationOutput {
  byAllocationId: Record<string, number>; // exact NZD allocated per allocation_id
  totalAllocated: number;
  warnings: string[];
}

/**
 * Reconciles rounded line allocations so the sum equals `totalAmount` to the exact cent.
 */
function reconcileCents(
  rawShares: Array<{ id: string; raw: number; weight: number }>,
  totalAmount: number,
): Record<string, number> {
  const targetCents = Math.round(totalAmount * 100);
  const result: Record<string, number> = {};
  if (rawShares.length === 0) return result;

  const roundedCents = rawShares.map((item) => ({
    id: item.id,
    cents: Math.round(item.raw * 100),
    weight: item.weight,
  }));

  const currentSumCents = roundedCents.reduce((s, x) => s + x.cents, 0);
  let diffCents = targetCents - currentSumCents;

  if (diffCents !== 0) {
    // Sort indices by largest weight (descending) so rounding residual adjusts the largest eligible line
    const sorted = [...roundedCents].sort((a, b) => b.weight - a.weight);
    const step = diffCents > 0 ? 1 : -1;
    let idx = 0;
    while (diffCents !== 0 && sorted.length > 0) {
      const target = sorted[idx % sorted.length];
      target.cents += step;
      diffCents -= step;
      idx += 1;
    }
  }

  for (const item of roundedCents) {
    result[item.id] = item.cents / 100;
  }
  return result;
}

/**
 * Allocates a single ShipmentExpense across eligible SKU lines using any of the 8 allocation methods,
 * with exact penny reconciliation and safe zero-measurement fallback.
 */
export function allocateExpenseAcrossLines(
  expense: ShipmentExpense,
  lines: AllocationLineInput[],
): ExpenseAllocationOutput {
  const warnings: string[] = [];
  const totalAmount = getExpenseEffectiveNzd(expense);
  const byAllocationId: Record<string, number> = {};
  for (const l of lines) byAllocationId[l.allocation_id] = 0;

  if (lines.length === 0 || totalAmount === 0) {
    return { byAllocationId, totalAllocated: 0, warnings };
  }

  const label =
    expense.category === 'Other Expenses' && expense.custom_category
      ? expense.custom_category
      : expense.category;

  // 1. Manual Allocation
  if (expense.allocation_method === 'Manual Allocation') {
    const manual = expense.manual_allocations || {};
    let manualSum = 0;
    for (const l of lines) {
      const val = Math.max(0, round2(safeNum(manual[l.allocation_id], 0)));
      byAllocationId[l.allocation_id] = val;
      manualSum = round2(manualSum + val);
    }
    if (Math.abs(manualSum - totalAmount) > 0.01) {
      warnings.push(
        `${label} (${expense.description || 'Manual'}): Manual allocation sum (NZD ${manualSum.toFixed(2)}) differs from expense total (NZD ${totalAmount.toFixed(2)}).`,
      );
    }
    return { byAllocationId, totalAllocated: manualSum, warnings };
  }

  // 2. Custom Percentage
  if (expense.allocation_method === 'Custom Percentage') {
    const pcts = expense.custom_percentages || {};
    const totalPct = lines.reduce((sum, l) => sum + Math.max(0, safeNum(pcts[l.allocation_id], 0)), 0);
    if (totalPct <= 0) {
      warnings.push(
        `${label}: Custom percentages sum to 0%. Fell back to equal allocation across ${lines.length} SKU(s).`,
      );
      const rawShares = lines.map((l) => ({
        id: l.allocation_id,
        raw: totalAmount / lines.length,
        weight: 1,
      }));
      const reconciled = reconcileCents(rawShares, totalAmount);
      return { byAllocationId: reconciled, totalAllocated: totalAmount, warnings };
    }
    if (Math.abs(totalPct - 100) > 0.05) {
      warnings.push(
        `${label}: Custom percentages sum to ${totalPct.toFixed(2)}% (normalized to 100% for reconciliation).`,
      );
    }
    const rawShares = lines.map((l) => {
      const pct = Math.max(0, safeNum(pcts[l.allocation_id], 0));
      return {
        id: l.allocation_id,
        raw: (pct / totalPct) * totalAmount,
        weight: pct,
      };
    });
    const reconciled = reconcileCents(rawShares, totalAmount);
    return { byAllocationId: reconciled, totalAllocated: totalAmount, warnings };
  }

  // 3. Specific SKU (if multiple SKUs picked, prorate by Purchase Value among those SKUs; if 1 SKU, 100% to it)
  if (expense.allocation_method === 'Specific SKU') {
    const targetIds = new Set(expense.specific_sku_ids || []);
    const eligible = lines.filter((l) => targetIds.has(l.allocation_id) || targetIds.has(l.internal_sku));
    if (eligible.length === 0) {
      warnings.push(
        `${label}: Specific SKU selected but no matching SKU in this shipment was chosen. Fell back to Purchase Value allocation.`,
      );
      return allocateByDriver(lines, totalAmount, 'Product Purchase Value', label, warnings);
    }
    if (eligible.length === 1) {
      byAllocationId[eligible[0].allocation_id] = totalAmount;
      return { byAllocationId, totalAllocated: totalAmount, warnings };
    }
    const driverSum = eligible.reduce((s, l) => s + Math.max(0, l.purchase_value_nzd), 0);
    const rawShares = eligible.map((l) => {
      const w = driverSum > 0 ? Math.max(0, l.purchase_value_nzd) : 1;
      const denom = driverSum > 0 ? driverSum : eligible.length;
      return { id: l.allocation_id, raw: (w / denom) * totalAmount, weight: w };
    });
    const reconciled = reconcileCents(rawShares, totalAmount);
    for (const [id, amt] of Object.entries(reconciled)) byAllocationId[id] = amt;
    return { byAllocationId, totalAllocated: totalAmount, warnings };
  }

  // 4. Standard Proportional Drivers (CBM, Gross Weight, Product Quantity, Product Purchase Value, Carton Quantity)
  return allocateByDriver(lines, totalAmount, expense.allocation_method, label, warnings);
}

function allocateByDriver(
  lines: AllocationLineInput[],
  totalAmount: number,
  method: CostAllocationMethod,
  label: string,
  warnings: string[],
): ExpenseAllocationOutput {
  const getWeight = (l: AllocationLineInput): number => {
    switch (method) {
      case 'CBM':
        return Math.max(0, l.total_cbm);
      case 'Gross Weight':
        return Math.max(0, l.total_gross_kg);
      case 'Product Quantity':
        return Math.max(0, l.shipped_qty);
      case 'Product Purchase Value':
        return Math.max(0, l.purchase_value_nzd);
      case 'Carton Quantity':
        return Math.max(0, l.cartons);
      default:
        return Math.max(0, l.purchase_value_nzd);
    }
  };

  const totalWeight = lines.reduce((sum, l) => sum + getWeight(l), 0);
  if (totalWeight <= 0) {
    warnings.push(
      `${label}: Total eligible ${method} is 0. Safely fell back to equal allocation across ${lines.length} SKU(s).`,
    );
    const rawShares = lines.map((l) => ({
      id: l.allocation_id,
      raw: totalAmount / lines.length,
      weight: 1,
    }));
    const reconciled = reconcileCents(rawShares, totalAmount);
    return { byAllocationId: reconciled, totalAllocated: totalAmount, warnings };
  }

  const rawShares = lines.map((l) => {
    const w = getWeight(l);
    return {
      id: l.allocation_id,
      raw: (w / totalWeight) * totalAmount,
      weight: w,
    };
  });
  const reconciled = reconcileCents(rawShares, totalAmount);
  return { byAllocationId: reconciled, totalAllocated: totalAmount, warnings };
}

export interface CalculatedLandedCostLine {
  allocation_id: string;
  shipment_id: string;
  container_no: string;
  supplier_id: string;
  supplier_name: string;
  po_id: string;
  po_reference: string;
  internal_sku: string;
  supplier_sku: string;
  product_name: string;
  product_photo_url: string | null;
  unit: string;
  shipped_qty: number;
  received_qty: number;
  damaged_qty: number;
  missing_qty: number;
  wrong_item_qty: number;
  sellable_qty: number;
  applicable_qty: number;
  original_unit_price: number;
  original_currency: string;
  estimated_fx_rate: number;
  final_fx_rate: number;
  estimated_purchase_unit_cost_nzd: number;
  final_purchase_unit_cost_nzd: number;
  estimated_purchase_total_nzd: number;
  final_purchase_total_nzd: number;
  cartons: number;
  total_cbm: number;
  total_gross_kg: number;
  // Final stage allocated bucket totals (NZD)
  freight_total_nzd: number;
  customs_duty_total_nzd: number;
  insurance_total_nzd: number;
  clearance_total_nzd: number;
  transport_total_nzd: number;
  other_total_nzd: number;
  supplier_credit_total_nzd: number;
  // Estimated stage allocated bucket totals (NZD)
  est_freight_total_nzd: number;
  est_customs_duty_total_nzd: number;
  est_insurance_total_nzd: number;
  est_clearance_total_nzd: number;
  est_transport_total_nzd: number;
  est_other_total_nzd: number;
  // Per-unit metrics (based on applicable_qty for Final, shipped_qty for Estimated)
  freight_per_unit: number;
  customs_duty_per_unit: number;
  insurance_per_unit: number;
  clearance_per_unit: number;
  transport_per_unit: number;
  other_per_unit: number;
  supplier_credit_per_unit: number;
  estimated_landed_unit_cost: number;
  final_landed_unit_cost: number;
  previous_landed_unit_cost: number | null;
  cost_diff_pct: number | null;
  total_estimated_landed_cost: number;
  total_final_landed_cost: number;
  // Separate GST reporting (NOT included in landed cost)
  recoverable_gst_nzd: number;
}

export interface ShipmentLandedCostSummary {
  shipment_id: string;
  shipment_ref: string;
  quantity_basis: QuantityBasis;
  lines: CalculatedLandedCostLine[];
  total_shipped_qty: number;
  total_received_qty: number;
  total_sellable_qty: number;
  total_cartons: number;
  total_cbm: number;
  total_gross_kg: number;
  total_estimated_purchase_nzd: number;
  total_final_purchase_nzd: number;
  total_estimated_expenses_nzd: number;
  total_final_expenses_nzd: number;
  total_estimated_recoverable_gst_nzd: number;
  total_final_recoverable_gst_nzd: number;
  total_final_non_recoverable_gst_nzd: number;
  total_credits_nzd: number;
  total_estimated_landed_nzd: number;
  total_final_landed_nzd: number;
  bucket_totals_final: Record<ExpenseBucket, number>;
  bucket_totals_estimated: Record<ExpenseBucket, number>;
  reconciliation_delta_nzd: number;
  warnings: string[];
  currencies_present: string[];
}

export function calculateShipmentLandedCost(params: {
  shipment: SFRecord;
  allocations: ShipmentAllocation[];
  purchaseOrders: SFRecord[];
  suppliers: Supplier[];
  expenses: ShipmentExpense[];
  sheet?: LandedCostSheet | null;
  supplierCredits?: SupplierCreditRecord[];
  skuCostHistory?: SkuLandedCostHistoryEntry[];
}): ShipmentLandedCostSummary {
  const {
    shipment,
    allocations,
    purchaseOrders,
    suppliers,
    expenses,
    sheet,
    supplierCredits = [],
    skuCostHistory = [],
  } = params;

  const quantityBasis: QuantityBasis = sheet?.quantity_basis || 'shipped';
  const estFxMap = { ...DEFAULT_FX_RATES_TO_NZD, ...(sheet?.estimated_fx_rates || {}) };
  const finalFxMap = { ...DEFAULT_FX_RATES_TO_NZD, ...(sheet?.final_fx_rates || sheet?.estimated_fx_rates || {}) };
  const poFxOverrides = sheet?.po_fx_overrides || {};

  const sourceLines = buildShipmentProductSourceLines({
    shipment,
    allocations,
    purchaseOrders,
    suppliers,
  });

  const warnings: string[] = [];

  // Previous historical landed unit cost lookup (latest entry from an earlier shipment)
  const latestPrevBySku = new Map<string, number>();
  const sortedHistory = [...skuCostHistory]
    .filter((h) => h.shipment_id !== shipment.id)
    .sort((a, b) => (b.recorded_at || '').localeCompare(a.recorded_at || ''));
  for (const h of sortedHistory) {
    const key = h.internal_sku.trim().toUpperCase();
    if (!latestPrevBySku.has(key)) {
      const val = safeNum(h.final_landed_unit_cost_nzd, 0);
      if (val > 0) latestPrevBySku.set(key, val);
    }
  }

  // Build AllocationLineInputs for Estimated & Final stages
  const estAllocInputs: AllocationLineInput[] = sourceLines.map((s) => {
    const fx = getFxRateToNzd(s.original_currency, estFxMap);
    return {
      allocation_id: s.allocation_id,
      internal_sku: s.internal_sku,
      shipped_qty: s.shipped_qty,
      purchase_value_nzd: round2(s.total_purchase_value_orig * fx),
      cartons: s.cartons,
      total_cbm: s.total_cbm,
      total_gross_kg: s.total_gross_kg,
    };
  });

  const finalAllocInputs: AllocationLineInput[] = sourceLines.map((s) => {
    const fx = getFxRateToNzd(s.original_currency, finalFxMap, poFxOverrides[s.po_id]);
    return {
      allocation_id: s.allocation_id,
      internal_sku: s.internal_sku,
      shipped_qty: s.shipped_qty,
      purchase_value_nzd: round2(s.total_purchase_value_orig * fx),
      cartons: s.cartons,
      total_cbm: s.total_cbm,
      total_gross_kg: s.total_gross_kg,
    };
  });

  const shipmentExpenses = expenses.filter((e) => e.shipment_id === shipment.id);
  const estimatedExpenses = shipmentExpenses.filter((e) => e.stage === 'Estimated');
  const finalExpenses = shipmentExpenses.filter((e) => e.stage === 'Final');
  // If user has entered Estimated expenses but hasn't entered Final expenses yet, keep Final stage strictly using Final expenses
  // so Estimated vs Final variance is always transparent.

  const emptyBucket = (): Record<ExpenseBucket, number> => ({
    freight: 0,
    customsDuty: 0,
    insurance: 0,
    clearance: 0,
    transport: 0,
    other: 0,
  });

  const estPerLineBuckets = new Map<string, Record<ExpenseBucket, number>>();
  const finalPerLineBuckets = new Map<string, Record<ExpenseBucket, number>>();
  const finalRecGstPerLine = new Map<string, number>();

  for (const s of sourceLines) {
    estPerLineBuckets.set(s.allocation_id, emptyBucket());
    finalPerLineBuckets.set(s.allocation_id, emptyBucket());
    finalRecGstPerLine.set(s.allocation_id, 0);
  }

  const bucketTotalsEst = emptyBucket();
  const bucketTotalsFinal = emptyBucket();

  let totalEstExpensesNzd = 0;
  let totalFinalExpensesNzd = 0;
  let totalEstRecGstNzd = 0;
  let totalFinalRecGstNzd = 0;
  let totalFinalNonRecGstNzd = 0;
  let totalFinalAllocatedSum = 0;

  // Allocate Estimated Expenses
  for (const exp of estimatedExpenses) {
    const bucket = getExpenseBucket(exp.category);
    const effective = getExpenseEffectiveNzd(exp);
    totalEstExpensesNzd = round2(totalEstExpensesNzd + effective);
    totalEstRecGstNzd = round2(totalEstRecGstNzd + Math.max(0, safeNum(exp.recoverable_gst, 0)));
    bucketTotalsEst[bucket] = round2(bucketTotalsEst[bucket] + effective);

    const out = allocateExpenseAcrossLines(exp, estAllocInputs);
    warnings.push(...out.warnings);
    for (const [allocId, share] of Object.entries(out.byAllocationId)) {
      const b = estPerLineBuckets.get(allocId);
      if (b) b[bucket] = round2(b[bucket] + share);
    }
  }

  // Allocate Final Expenses
  for (const exp of finalExpenses) {
    const bucket = getExpenseBucket(exp.category);
    const effective = getExpenseEffectiveNzd(exp);
    const recGst = Math.max(0, safeNum(exp.recoverable_gst, 0));
    const nonRecGst = Math.max(0, safeNum(exp.non_recoverable_gst, 0));

    totalFinalExpensesNzd = round2(totalFinalExpensesNzd + effective);
    totalFinalRecGstNzd = round2(totalFinalRecGstNzd + recGst);
    totalFinalNonRecGstNzd = round2(totalFinalNonRecGstNzd + nonRecGst);
    bucketTotalsFinal[bucket] = round2(bucketTotalsFinal[bucket] + effective);

    const out = allocateExpenseAcrossLines(exp, finalAllocInputs);
    warnings.push(...out.warnings);
    totalFinalAllocatedSum = round2(totalFinalAllocatedSum + out.totalAllocated);
    for (const [allocId, share] of Object.entries(out.byAllocationId)) {
      const b = finalPerLineBuckets.get(allocId);
      if (b) b[bucket] = round2(b[bucket] + share);
    }

    // Track recoverable GST share separately (not added to landed cost)
    if (recGst > 0 && sourceLines.length > 0) {
      const gstRaw = finalAllocInputs.map((l) => ({
        id: l.allocation_id,
        raw:
          effective > 0
            ? ((out.byAllocationId[l.allocation_id] || 0) / effective) * recGst
            : recGst / sourceLines.length,
        weight: out.byAllocationId[l.allocation_id] || 1,
      }));
      const gstReconciled = reconcileCents(gstRaw, recGst);
      for (const [allocId, gShare] of Object.entries(gstReconciled)) {
        finalRecGstPerLine.set(allocId, round2((finalRecGstPerLine.get(allocId) || 0) + gShare));
      }
    }
  }

  // Allocate applicable cost-reducing Supplier Credits
  const appliedCreditIds = new Set(sheet?.applied_credit_ids || []);
  const appliedCredits = supplierCredits.filter(
    (c) =>
      appliedCreditIds.has(c.id) &&
      (c.status === 'Confirmed' || c.status === 'Applied' || c.status === 'Pending Confirmation'),
  );
  const creditPerLine = new Map<string, number>();
  for (const s of sourceLines) creditPerLine.set(s.allocation_id, 0);

  let totalCreditsNzd = 0;
  for (const cred of appliedCredits) {
    const fx = getFxRateToNzd(cred.currency, finalFxMap);
    const credNzd = round2(Math.max(0, safeNum(cred.amount, 0)) * fx);
    if (credNzd <= 0 || sourceLines.length === 0) continue;

    // Match by SKU + supplier first, then by supplier, else across entire shipment
    let eligible = sourceLines.filter(
      (s) =>
        s.supplier_id === cred.supplier_id &&
        cred.internal_sku &&
        s.internal_sku.toUpperCase() === cred.internal_sku.toUpperCase(),
    );
    if (eligible.length === 0) {
      eligible = sourceLines.filter((s) => s.supplier_id === cred.supplier_id);
    }
    if (eligible.length === 0) {
      eligible = sourceLines;
    }

    const totalEligibleVal = eligible.reduce((sum, s) => {
      const inp = finalAllocInputs.find((x) => x.allocation_id === s.allocation_id);
      return sum + (inp?.purchase_value_nzd || 0);
    }, 0);

    const rawShares = eligible.map((s) => {
      const inp = finalAllocInputs.find((x) => x.allocation_id === s.allocation_id);
      const w = totalEligibleVal > 0 ? inp?.purchase_value_nzd || 0 : 1;
      const denom = totalEligibleVal > 0 ? totalEligibleVal : eligible.length;
      return { id: s.allocation_id, raw: (w / denom) * credNzd, weight: w };
    });
    const reconciled = reconcileCents(rawShares, credNzd);
    for (const [allocId, share] of Object.entries(reconciled)) {
      creditPerLine.set(allocId, round2((creditPerLine.get(allocId) || 0) + share));
    }
    totalCreditsNzd = round2(totalCreditsNzd + credNzd);
  }

  // Assemble CalculatedLandedCostLine rows
  let totalEstPurchaseNzd = 0;
  let totalFinalPurchaseNzd = 0;
  let totalEstLandedNzd = 0;
  let totalFinalLandedNzd = 0;

  const currenciesSet = new Set<string>(['NZD']);
  for (const s of sourceLines) currenciesSet.add(s.original_currency);
  for (const e of shipmentExpenses) currenciesSet.add((e.currency || 'NZD').toUpperCase());

  const lines: CalculatedLandedCostLine[] = sourceLines.map((s) => {
    const estFx = getFxRateToNzd(s.original_currency, estFxMap);
    const finalFx = getFxRateToNzd(s.original_currency, finalFxMap, poFxOverrides[s.po_id]);

    const estPurchaseTotal = round2(s.total_purchase_value_orig * estFx);
    const finalPurchaseTotal = round2(s.total_purchase_value_orig * finalFx);
    const estPurchaseUnit = round4(s.original_unit_price * estFx);
    const finalPurchaseUnit = round4(s.original_unit_price * finalFx);

    const estB = estPerLineBuckets.get(s.allocation_id) || emptyBucket();
    const finB = finalPerLineBuckets.get(s.allocation_id) || emptyBucket();
    const creditTotal = creditPerLine.get(s.allocation_id) || 0;

    const estExpenseTotal = round2(
      estB.freight + estB.customsDuty + estB.insurance + estB.clearance + estB.transport + estB.other,
    );
    const finExpenseTotal = round2(
      finB.freight + finB.customsDuty + finB.insurance + finB.clearance + finB.transport + finB.other,
    );

    const totalEstLine = round2(estPurchaseTotal + estExpenseTotal);
    const totalFinalLine = round2(Math.max(0, finalPurchaseTotal + finExpenseTotal - creditTotal));

    const applicableQty =
      quantityBasis === 'received'
        ? s.received_qty
        : quantityBasis === 'sellable'
          ? s.sellable_qty
          : s.shipped_qty;

    if (applicableQty <= 0 && s.shipped_qty > 0) {
      warnings.push(
        `SKU ${s.internal_sku}: Applicable quantity (${quantityBasis}) is 0. Unit landed cost safely defaults to $0.00.`,
      );
    }

    const estUnitDenom = s.shipped_qty > 0 ? s.shipped_qty : 0;
    const finUnitDenom = applicableQty > 0 ? applicableQty : 0;

    const estimatedLandedUnitCost = estUnitDenom > 0 ? round4(totalEstLine / estUnitDenom) : 0;
    const finalLandedUnitCost = finUnitDenom > 0 ? round4(totalFinalLine / finUnitDenom) : 0;

    const prevCost = latestPrevBySku.get(s.internal_sku.trim().toUpperCase()) ?? null;
    const activeUnitForDiff = finalLandedUnitCost > 0 ? finalLandedUnitCost : estimatedLandedUnitCost;
    const costDiffPct =
      prevCost !== null && prevCost > 0 && activeUnitForDiff > 0
        ? round2(((activeUnitForDiff - prevCost) / prevCost) * 100)
        : null;

    totalEstPurchaseNzd = round2(totalEstPurchaseNzd + estPurchaseTotal);
    totalFinalPurchaseNzd = round2(totalFinalPurchaseNzd + finalPurchaseTotal);
    totalEstLandedNzd = round2(totalEstLandedNzd + totalEstLine);
    totalFinalLandedNzd = round2(totalFinalLandedNzd + totalFinalLine);

    return {
      allocation_id: s.allocation_id,
      shipment_id: s.shipment_id,
      container_no: s.container_no,
      supplier_id: s.supplier_id,
      supplier_name: s.supplier_name,
      po_id: s.po_id,
      po_reference: s.po_reference,
      internal_sku: s.internal_sku,
      supplier_sku: s.supplier_sku,
      product_name: s.product_name,
      product_photo_url: s.product_photo_url,
      unit: s.unit,
      shipped_qty: s.shipped_qty,
      received_qty: s.received_qty,
      damaged_qty: s.damaged_qty,
      missing_qty: s.missing_qty,
      wrong_item_qty: s.wrong_item_qty,
      sellable_qty: s.sellable_qty,
      applicable_qty: applicableQty,
      original_unit_price: s.original_unit_price,
      original_currency: s.original_currency,
      estimated_fx_rate: estFx,
      final_fx_rate: finalFx,
      estimated_purchase_unit_cost_nzd: estPurchaseUnit,
      final_purchase_unit_cost_nzd: finalPurchaseUnit,
      estimated_purchase_total_nzd: estPurchaseTotal,
      final_purchase_total_nzd: finalPurchaseTotal,
      cartons: s.cartons,
      total_cbm: s.total_cbm,
      total_gross_kg: s.total_gross_kg,
      freight_total_nzd: finB.freight,
      customs_duty_total_nzd: finB.customsDuty,
      insurance_total_nzd: finB.insurance,
      clearance_total_nzd: finB.clearance,
      transport_total_nzd: finB.transport,
      other_total_nzd: finB.other,
      supplier_credit_total_nzd: creditTotal,
      est_freight_total_nzd: estB.freight,
      est_customs_duty_total_nzd: estB.customsDuty,
      est_insurance_total_nzd: estB.insurance,
      est_clearance_total_nzd: estB.clearance,
      est_transport_total_nzd: estB.transport,
      est_other_total_nzd: estB.other,
      freight_per_unit: finUnitDenom > 0 ? round4(finB.freight / finUnitDenom) : 0,
      customs_duty_per_unit: finUnitDenom > 0 ? round4(finB.customsDuty / finUnitDenom) : 0,
      insurance_per_unit: finUnitDenom > 0 ? round4(finB.insurance / finUnitDenom) : 0,
      clearance_per_unit: finUnitDenom > 0 ? round4(finB.clearance / finUnitDenom) : 0,
      transport_per_unit: finUnitDenom > 0 ? round4(finB.transport / finUnitDenom) : 0,
      other_per_unit: finUnitDenom > 0 ? round4(finB.other / finUnitDenom) : 0,
      supplier_credit_per_unit: finUnitDenom > 0 ? round4(creditTotal / finUnitDenom) : 0,
      estimated_landed_unit_cost: estimatedLandedUnitCost,
      final_landed_unit_cost: finalLandedUnitCost,
      previous_landed_unit_cost: prevCost,
      cost_diff_pct: costDiffPct,
      total_estimated_landed_cost: totalEstLine,
      total_final_landed_cost: totalFinalLine,
      recoverable_gst_nzd: finalRecGstPerLine.get(s.allocation_id) || 0,
    };
  });

  const expectedFinalTotal = round2(
    Math.max(0, totalFinalPurchaseNzd + totalFinalExpensesNzd - totalCreditsNzd),
  );
  const reconciliationDeltaNzd = round2(totalFinalLandedNzd - expectedFinalTotal);

  if (Math.abs(totalFinalAllocatedSum - totalFinalExpensesNzd) > 0.01 && finalExpenses.length > 0) {
    warnings.push(
      `Total allocated final expenses (NZD ${totalFinalAllocatedSum.toFixed(2)}) differs from entered final expenses (NZD ${totalFinalExpensesNzd.toFixed(2)}). Check manual allocations.`,
    );
  }

  return {
    shipment_id: shipment.id,
    shipment_ref: shipment.reference,
    quantity_basis: quantityBasis,
    lines,
    total_shipped_qty: lines.reduce((s, l) => s + l.shipped_qty, 0),
    total_received_qty: lines.reduce((s, l) => s + l.received_qty, 0),
    total_sellable_qty: lines.reduce((s, l) => s + l.sellable_qty, 0),
    total_cartons: lines.reduce((s, l) => s + l.cartons, 0),
    total_cbm: round4(lines.reduce((s, l) => s + l.total_cbm, 0)),
    total_gross_kg: round2(lines.reduce((s, l) => s + l.total_gross_kg, 0)),
    total_estimated_purchase_nzd: totalEstPurchaseNzd,
    total_final_purchase_nzd: totalFinalPurchaseNzd,
    total_estimated_expenses_nzd: totalEstExpensesNzd,
    total_final_expenses_nzd: totalFinalExpensesNzd,
    total_estimated_recoverable_gst_nzd: totalEstRecGstNzd,
    total_final_recoverable_gst_nzd: totalFinalRecGstNzd,
    total_final_non_recoverable_gst_nzd: totalFinalNonRecGstNzd,
    total_credits_nzd: totalCreditsNzd,
    total_estimated_landed_nzd: totalEstLandedNzd,
    total_final_landed_nzd: totalFinalLandedNzd,
    bucket_totals_final: bucketTotalsFinal,
    bucket_totals_estimated: bucketTotalsEst,
    reconciliation_delta_nzd: reconciliationDeltaNzd,
    warnings: Array.from(new Set(warnings)),
    currencies_present: Array.from(currenciesSet),
  };
}

export interface SellingPriceMetrics {
  landed_unit_cost: number;
  wholesale_ex_gst: number;
  retail_inc_gst: number;
  retail_ex_gst: number;
  gst_component: number;
  gross_profit_per_unit: number;
  gross_margin_pct: number;
  markup_pct: number;
  projected_revenue_ex_gst: number;
  projected_gross_profit: number;
}

export function calculateSellingPriceMetrics(
  landedUnitCost: number,
  sellableQty: number,
  target?: SellingPriceTarget | null,
): SellingPriceMetrics {
  const cost = Math.max(0, landedUnitCost);
  const gstRate = (target?.gst_rate_pct ?? 15) / 100;
  const targetMarginPct = Math.min(95, Math.max(0, target?.target_margin_pct ?? 40));

  let wholesaleExGst =
    target?.wholesale_price_ex_gst !== undefined &&
    target?.wholesale_price_ex_gst !== null &&
    target.wholesale_price_ex_gst > 0
      ? round2(target.wholesale_price_ex_gst)
      : targetMarginPct < 100
        ? round2(cost / (1 - targetMarginPct / 100))
        : round2(cost * 2);

  let retailIncGst =
    target?.retail_price_inc_gst !== undefined &&
    target?.retail_price_inc_gst !== null &&
    target.retail_price_inc_gst > 0
      ? round2(target.retail_price_inc_gst)
      : round2(wholesaleExGst * (1 + gstRate));

  // If user specified retail_price_inc_gst without wholesale_price_ex_gst, back-calculate ex-GST price
  if (
    target?.retail_price_inc_gst &&
    target.retail_price_inc_gst > 0 &&
    (!target.wholesale_price_ex_gst || target.wholesale_price_ex_gst <= 0)
  ) {
    wholesaleExGst = round2(retailIncGst / (1 + gstRate));
  }

  const retailExGst = round2(retailIncGst / (1 + gstRate));
  const gstComponent = round2(retailIncGst - retailExGst);
  const grossProfitPerUnit = round2(wholesaleExGst - cost);
  const grossMarginPct = wholesaleExGst > 0 ? round2((grossProfitPerUnit / wholesaleExGst) * 100) : 0;
  const markupPct = cost > 0 ? round2((grossProfitPerUnit / cost) * 100) : 0;

  return {
    landed_unit_cost: cost,
    wholesale_ex_gst: wholesaleExGst,
    retail_inc_gst: retailIncGst,
    retail_ex_gst: retailExGst,
    gst_component: gstComponent,
    gross_profit_per_unit: grossProfitPerUnit,
    gross_margin_pct: grossMarginPct,
    markup_pct: markupPct,
    projected_revenue_ex_gst: round2(wholesaleExGst * sellableQty),
    projected_gross_profit: round2(grossProfitPerUnit * sellableQty),
  };
}
