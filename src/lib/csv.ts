export interface ParsedCSVResult {
  headers: string[];
  rows: Record<string, string>[];
}

export function parseCSV(text: string): ParsedCSVResult {
  const clean = text.replace(/^\uFEFF/, '');
  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) matrix.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) matrix.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== '')) matrix.push(row);
  }

  if (matrix.length === 0) return { headers: [], rows: [] };
  const headers = matrix[0].map((h) => h.trim());
  const rows = matrix.slice(1).map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = (r[idx] ?? '').trim();
    });
    return obj;
  });
  return { headers, rows };
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR)
 * before RFC-4180 CSV quoting.
 */
export function sanitizeCSVCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCSV(headers: string[], rows: unknown[][]): string {
  const lines = [
    headers.map(sanitizeCSVCell).join(','),
    ...rows.map((r) => r.map(sanitizeCSVCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

export function downloadTextFile(filename: string, content: string, mime = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const CATALOGUE_HEADER_ALIASES: Record<string, string[]> = {
  internal_sku: ['internal_sku', 'internal sku', 'sku', 'gw_sku', 'our_sku', 'item_code'],
  supplier_sku: ['supplier_sku', 'supplier sku', 'vendor_sku', 'factory_sku', 'mfg_sku'],
  name: ['name', 'product_name', 'product name', 'title', 'description', 'item_name'],
  supplier_name: ['supplier', 'supplier_name', 'supplier name', 'vendor'],
  unit: ['unit', 'uom', 'unit_of_measure'],
  default_currency: ['currency', 'default_currency'],
  last_unit_price: ['unit_price', 'price', 'last_unit_price', 'unit price'],
  units_per_carton: ['units_per_carton', 'units/ctn', 'pcs_per_ctn', 'qty_per_carton', 'pack_qty'],
  carton_cbm: ['carton_cbm', 'cbm', 'cbm_per_carton', 'cbm/ctn'],
  carton_gross_kg: ['carton_gross_kg', 'gross_kg', 'gross_weight', 'gw_kg'],
  carton_net_kg: ['carton_net_kg', 'net_kg', 'net_weight', 'nw_kg'],
};

export function resolveCatalogueField(row: Record<string, string>, canonical: string): string {
  const aliases = CATALOGUE_HEADER_ALIASES[canonical] || [canonical];
  for (const key of Object.keys(row)) {
    const normalized = key.toLowerCase().trim();
    if (aliases.includes(normalized)) {
      return row[key];
    }
  }
  return '';
}
