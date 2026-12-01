import type { POLine, RFQLine } from './types';

export interface ParsedDecimal {
  value: bigint;
  places: number;
}

export function parseDecimal(raw: unknown): ParsedDecimal | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const match = s.match(/^(\d*)(?:\.(\d*))?$/);
  if (!match || !(match[1] || match[2])) return null;
  return {
    value: BigInt((match[1] || '0') + (match[2] || '')),
    places: (match[2] || '').length,
  };
}

export function multiplyScaled(a: ParsedDecimal | null, b: ParsedDecimal | null, targetPlaces: number): bigint | null {
  if (!a || !b) return null;
  const scaleFactor = 10n ** BigInt(a.places + b.places);
  const multiplier = 10n ** BigInt(targetPlaces);
  return (a.value * b.value * multiplier + scaleFactor / 2n) / scaleFactor;
}

export function roundedCents(qty: unknown, price: unknown): bigint | null {
  return multiplyScaled(parseDecimal(qty), parseDecimal(price), 2);
}

export function formatScaled(value: bigint, places: number): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const digits = String(abs).padStart(places + 1, '0');
  const whole = places ? digits.slice(0, -places) : digits;
  const formattedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const suffix = places ? `.${digits.slice(-places)}` : '';
  return `${neg ? '-' : ''}${formattedWhole}${suffix}`;
}

export function formatPlainScaled(value: bigint, places: number): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const digits = String(abs).padStart(places + 1, '0');
  const whole = places ? digits.slice(0, -places) : digits;
  const suffix = places ? `.${digits.slice(-places)}` : '';
  return `${neg ? '-' : ''}${whole}${suffix}`;
}

export function moneyText(centsValue: bigint | null, currency?: string): string {
  if (centsValue === null) return '—';
  const num = formatScaled(centsValue, 2);
  return currency ? `${currency} ${num}` : num;
}

export function computeCartons(quantityRaw: unknown, unitsPerCartonRaw: unknown, override?: number | null): number {
  if (override != null && Number.isFinite(override) && override >= 0) {
    return Math.round(override);
  }
  const qty = Number(quantityRaw);
  const upc = Number(unitsPerCartonRaw);
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  if (!Number.isFinite(upc) || upc <= 0) return Math.ceil(qty);
  return Math.ceil(qty / upc);
}

export interface LineLogisticsMetrics {
  lineTotalCents: bigint;
  cartons: number;
  cbmScaled4: bigint;
  grossKgScaled2: bigint;
  netKgScaled2: bigint;
  cbmText: string;
  grossKgText: string;
  netKgText: string;
}

export function calculateLineMetrics(input: {
  quantity: string | number;
  unit_price: string | number;
  units_per_carton: number;
  cartons_override?: number | null;
  carton_cbm: string | number;
  carton_gross_kg: string | number;
  carton_net_kg: string | number;
}): LineLogisticsMetrics {
  const lineTotalCents = roundedCents(input.quantity, input.unit_price) ?? 0n;
  const cartons = computeCartons(input.quantity, input.units_per_carton, input.cartons_override);
  const cartonDec = parseDecimal(String(cartons));
  const cbmScaled4 = multiplyScaled(cartonDec, parseDecimal(input.carton_cbm), 4) ?? 0n;
  const grossKgScaled2 = multiplyScaled(cartonDec, parseDecimal(input.carton_gross_kg), 2) ?? 0n;
  const netKgScaled2 = multiplyScaled(cartonDec, parseDecimal(input.carton_net_kg), 2) ?? 0n;

  return {
    lineTotalCents,
    cartons,
    cbmScaled4,
    grossKgScaled2,
    netKgScaled2,
    cbmText: formatPlainScaled(cbmScaled4, 4),
    grossKgText: formatPlainScaled(grossKgScaled2, 2),
    netKgText: formatPlainScaled(netKgScaled2, 2),
  };
}

export interface POTotalsSummary {
  lineCount: number;
  totalQty: number;
  totalAmountCents: bigint;
  totalCartons: number;
  totalCbmScaled4: bigint;
  totalGrossKgScaled2: bigint;
  totalNetKgScaled2: bigint;
  supplierConfirmedCount: number;
  importerConfirmedCount: number;
}

export function summarizePOLines(lines: POLine[]): POTotalsSummary {
  let totalQty = 0;
  let totalAmountCents = 0n;
  let totalCartons = 0;
  let totalCbmScaled4 = 0n;
  let totalGrossKgScaled2 = 0n;
  let totalNetKgScaled2 = 0n;
  let supplierConfirmedCount = 0;
  let importerConfirmedCount = 0;

  for (const line of lines) {
    const q = Number(line.quantity);
    if (Number.isFinite(q)) totalQty += q;
    const m = calculateLineMetrics(line);
    totalAmountCents += m.lineTotalCents;
    totalCartons += m.cartons;
    totalCbmScaled4 += m.cbmScaled4;
    totalGrossKgScaled2 += m.grossKgScaled2;
    totalNetKgScaled2 += m.netKgScaled2;
    if (line.supplier_confirmed) supplierConfirmedCount++;
    if (line.importer_confirmed) importerConfirmedCount++;
  }

  return {
    lineCount: lines.length,
    totalQty,
    totalAmountCents,
    totalCartons,
    totalCbmScaled4,
    totalGrossKgScaled2,
    totalNetKgScaled2,
    supplierConfirmedCount,
    importerConfirmedCount,
  };
}

export function summarizeRFQLines(lines: RFQLine[]) {
  let targetCents = 0n;
  let quoteCents = 0n;
  let pricedCount = 0;
  let approvedCount = 0;
  let totalCartons = 0;
  let totalCbmScaled4 = 0n;
  let totalGrossKgScaled2 = 0n;
  const qtyByUnit = new Map<string, number>();

  for (const line of lines) {
    const qtyNum = Number(line.quantity);
    if (Number.isFinite(qtyNum) && qtyNum > 0) {
      const unit = line.unit?.trim() || 'each';
      qtyByUnit.set(unit, (qtyByUnit.get(unit) ?? 0) + qtyNum);
    }
    const t = roundedCents(line.quantity, line.target);
    if (t !== null) targetCents += t;
    const q = roundedCents(line.quantity, line.price);
    if (q !== null) {
      quoteCents += q;
      pricedCount++;
    }
    if (line.approval_status === 'Approved') approvedCount++;
    const m = calculateLineMetrics({
      quantity: line.quantity,
      unit_price: line.price || '0',
      units_per_carton: line.units_per_carton || 1,
      carton_cbm: line.carton_cbm || '0',
      carton_gross_kg: line.carton_gross_kg || '0',
      carton_net_kg: line.carton_net_kg || '0',
    });
    totalCartons += m.cartons;
    totalCbmScaled4 += m.cbmScaled4;
    totalGrossKgScaled2 += m.grossKgScaled2;
  }

  const quantitySummary = [...qtyByUnit.entries()]
    .map(([unit, sum]) => `${sum.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${unit}`)
    .join(' · ');

  return {
    targetCents,
    quoteCents,
    pricedCount,
    approvedCount,
    totalCartons,
    totalCbmScaled4,
    totalGrossKgScaled2,
    quantitySummary: quantitySummary || '—',
  };
}

export interface FreightConsolidationSummary {
  lineCount: number;
  totalUnits: number;
  totalCartons: number;
  totalCbmScaled4: bigint;
  totalGrossKgScaled2: bigint;
  totalNetKgScaled2: bigint;
  volumetricKgScaled2: bigint;
  chargeableKgScaled2: bigint;
  cbmText: string;
  grossKgText: string;
  netKgText: string;
  volumetricKgText: string;
  chargeableKgText: string;
}

export function calculateFreightConsolidationSummary(
  items: Array<{
    quantity: string | number;
    units_per_carton: number;
    cartons_override?: number | null;
    carton_cbm: string | number;
    carton_gross_kg: string | number;
    carton_net_kg: string | number;
  }>,
): FreightConsolidationSummary {
  let totalUnits = 0;
  let totalCartons = 0;
  let totalCbmScaled4 = 0n;
  let totalGrossKgScaled2 = 0n;
  let totalNetKgScaled2 = 0n;

  for (const item of items) {
    const q = Number(item.quantity);
    if (Number.isFinite(q) && q > 0) {
      totalUnits += q;
    }
    const m = calculateLineMetrics({
      quantity: item.quantity,
      unit_price: '0',
      units_per_carton: item.units_per_carton,
      cartons_override: item.cartons_override,
      carton_cbm: item.carton_cbm,
      carton_gross_kg: item.carton_gross_kg,
      carton_net_kg: item.carton_net_kg,
    });
    totalCartons += m.cartons;
    totalCbmScaled4 += m.cbmScaled4;
    totalGrossKgScaled2 += m.grossKgScaled2;
    totalNetKgScaled2 += m.netKgScaled2;
  }

  // Standard IATA air freight volumetric weight factor: 1 CBM = 166.67 kg
  const cbmDec = parseDecimal(formatPlainScaled(totalCbmScaled4, 4));
  const volumetricKgScaled2 = multiplyScaled(cbmDec, parseDecimal('166.67'), 2) ?? 0n;
  const chargeableKgScaled2 =
    volumetricKgScaled2 > totalGrossKgScaled2 ? volumetricKgScaled2 : totalGrossKgScaled2;

  return {
    lineCount: items.length,
    totalUnits,
    totalCartons,
    totalCbmScaled4,
    totalGrossKgScaled2,
    totalNetKgScaled2,
    volumetricKgScaled2,
    chargeableKgScaled2,
    cbmText: formatPlainScaled(totalCbmScaled4, 4),
    grossKgText: formatPlainScaled(totalGrossKgScaled2, 2),
    netKgText: formatPlainScaled(totalNetKgScaled2, 2),
    volumetricKgText: formatPlainScaled(volumetricKgScaled2, 2),
    chargeableKgText: formatPlainScaled(chargeableKgScaled2, 2),
  };
}
