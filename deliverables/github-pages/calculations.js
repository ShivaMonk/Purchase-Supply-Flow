export function parseDecimal(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const match = s.match(/^(\d*)(?:\.(\d*))?$/);
  if (!match || !(match[1] || match[2])) return null;
  return {
    value: BigInt((match[1] || '0') + (match[2] || '')),
    places: (match[2] || '').length,
  };
}

export function multiplyScaled(a, b, targetPlaces) {
  if (!a || !b) return null;
  const scaleFactor = 10n ** BigInt(a.places + b.places);
  const multiplier = 10n ** BigInt(targetPlaces);
  return (a.value * b.value * multiplier + scaleFactor / 2n) / scaleFactor;
}

export function roundedCents(qty, price) {
  return multiplyScaled(parseDecimal(qty), parseDecimal(price), 2);
}

export function formatScaled(value, places) {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const digits = String(abs).padStart(places + 1, '0');
  const whole = places ? digits.slice(0, -places) : digits;
  const formattedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const suffix = places ? `.${digits.slice(-places)}` : '';
  return `${neg ? '-' : ''}${formattedWhole}${suffix}`;
}

export function formatPlainScaled(value, places) {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const digits = String(abs).padStart(places + 1, '0');
  const whole = places ? digits.slice(0, -places) : digits;
  const suffix = places ? `.${digits.slice(-places)}` : '';
  return `${neg ? '-' : ''}${whole}${suffix}`;
}

export function moneyText(centsValue, currency) {
  if (centsValue === null || centsValue === undefined) return '—';
  const num = formatScaled(centsValue, 2);
  return currency ? `${currency} ${num}` : num;
}

export function computeCartons(quantityRaw, unitsPerCartonRaw, override) {
  if (override != null && Number.isFinite(Number(override)) && Number(override) >= 0) {
    return Math.round(Number(override));
  }
  const qty = Number(quantityRaw);
  const upc = Number(unitsPerCartonRaw);
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  if (!Number.isFinite(upc) || upc <= 0) return Math.ceil(qty);
  return Math.ceil(qty / upc);
}

export function calculateLineMetrics(input) {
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

export function summarizePOLines(lines) {
  let totalQty = 0;
  let totalAmountCents = 0n;
  let totalCartons = 0;
  let totalCbmScaled4 = 0n;
  let totalGrossKgScaled2 = 0n;
  let totalNetKgScaled2 = 0n;
  for (const line of lines) {
    const q = Number(line.quantity);
    if (Number.isFinite(q)) totalQty += q;
    const m = calculateLineMetrics(line);
    totalAmountCents += m.lineTotalCents;
    totalCartons += m.cartons;
    totalCbmScaled4 += m.cbmScaled4;
    totalGrossKgScaled2 += m.grossKgScaled2;
    totalNetKgScaled2 += m.netKgScaled2;
  }
  return {
    lineCount: lines.length,
    totalQty,
    totalAmountCents,
    totalCartons,
    totalCbmScaled4,
    totalGrossKgScaled2,
    totalNetKgScaled2,
  };
}

export function calculateFreightConsolidationSummary(items) {
  let totalUnits = 0;
  let totalCartons = 0;
  let totalCbmScaled4 = 0n;
  let totalGrossKgScaled2 = 0n;
  let totalNetKgScaled2 = 0n;
  for (const item of items) {
    const q = Number(item.quantity);
    if (Number.isFinite(q) && q > 0) totalUnits += q;
    const m = calculateLineMetrics({ ...item, unit_price: '0' });
    totalCartons += m.cartons;
    totalCbmScaled4 += m.cbmScaled4;
    totalGrossKgScaled2 += m.grossKgScaled2;
    totalNetKgScaled2 += m.netKgScaled2;
  }
  const cbmDec = parseDecimal(formatPlainScaled(totalCbmScaled4, 4));
  const volumetricKgScaled2 = multiplyScaled(cbmDec, parseDecimal('166.67'), 2) ?? 0n;
  const chargeableKgScaled2 = volumetricKgScaled2 > totalGrossKgScaled2 ? volumetricKgScaled2 : totalGrossKgScaled2;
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
