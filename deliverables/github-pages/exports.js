import { jsPDF } from 'https://esm.sh/jspdf@2.5.2';
import { calculateLineMetrics, formatPlainScaled, formatScaled, moneyText, summarizePOLines } from './calculations.js';

export function sanitizeCSVCell(value) {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildCSV(headers, rows) {
  return '\uFEFF' + [headers.map(sanitizeCSVCell).join(','), ...rows.map(r => r.map(sanitizeCSVCell).join(','))].join('\r\n');
}

export function downloadTextFile(filename, content, mime = 'text/csv;charset=utf-8;') {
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

export function parseCSV(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const matrix = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field.trim()); field = ''; }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some(c => c !== '')) matrix.push(row);
      row = []; field = '';
    } else field += ch;
  }
  if (field.length || row.length) {
    row.push(field.trim());
    if (row.some(c => c !== '')) matrix.push(row);
  }
  if (!matrix.length) return { headers: [], rows: [] };
  const headers = matrix[0].map(h => h.trim());
  const rows = matrix.slice(1).map(r => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? '').trim()])));
  return { headers, rows };
}

function addHeaderBlock(doc, title, subtitle, rightLines) {
  doc.setFillColor(15, 23, 42);
  doc.rect(14, 12, 182, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('GLOBAL WAVES LIMITED', 18, 21);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(subtitle, 18, 28);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(title, 192, 21, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  rightLines.forEach((line, idx) => doc.text(line, 192, 27 + idx * 4, { align: 'right' }));
  doc.setTextColor(15, 23, 42);
}

function drawTable(doc, startY, columns, rows, footerRow) {
  let y = startY;
  const drawHeader = () => {
    doc.setFillColor(241, 245, 249);
    doc.rect(14, y, 182, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    let x = 15;
    for (const col of columns) {
      doc.text(col.header, col.align === 'right' ? x + col.width - 1.5 : x + 1, y + 5, { align: col.align || 'left' });
      x += col.width;
    }
    y += 7.5;
  };
  drawHeader();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  rows.forEach(row => {
    if (y + 6.5 > 282) { doc.addPage(); y = 16; drawHeader(); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); }
    let x = 15;
    columns.forEach((col, i) => {
      doc.text(String(row[i] ?? '').slice(0, Math.max(8, Math.floor(col.width * 0.55))), col.align === 'right' ? x + col.width - 1.5 : x + 1, y + 4.3, { align: col.align || 'left' });
      x += col.width;
    });
    doc.setDrawColor(226, 232, 240);
    doc.line(14, y + 6.2, 196, y + 6.2);
    y += 6.2;
  });
  if (footerRow) {
    if (y + 8 > 282) { doc.addPage(); y = 16; }
    doc.setFillColor(238, 244, 251);
    doc.rect(14, y, 182, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    let x = 15;
    columns.forEach((col, i) => {
      doc.text(String(footerRow[i] ?? ''), col.align === 'right' ? x + col.width - 1.5 : x + 1, y + 5.1, { align: col.align || 'left' });
      x += col.width;
    });
  }
}

export function exportCommercialInvoicePDF(po, lines, supplier, meta) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  addHeaderBlock(doc, 'COMMERCIAL INVOICE', 'SupplyFlow V2.2 · Import Procurement & Trade Operations', [`Invoice: ${meta.invoice_no}`, `Date: ${meta.invoice_date}`]);
  doc.setFontSize(8.5);
  doc.text(`Shipper: ${supplier?.name || 'Supplier'}  ·  Consignee: ${meta.consignee || 'Global Waves Limited'}`, 14, 43);
  doc.text(`PO Ref: ${po.reference}  ·  Currency: ${po.currency}  ·  Incoterms: ${meta.incoterms || 'FOB'}`, 14, 49);
  const summary = summarizePOLines(lines);
  const rows = lines.map((l, i) => {
    const m = calculateLineMetrics(l);
    return [String(i + 1), l.internal_sku, l.supplier_sku || '—', l.name, `${l.quantity} ${l.unit}`, formatScaled(BigInt(Math.round(Number(l.unit_price) * 100)), 2), formatScaled(m.lineTotalCents, 2)];
  });
  drawTable(doc, 56, [
    { header: '#', width: 8 }, { header: 'Internal SKU', width: 24 }, { header: 'Supplier SKU', width: 24 },
    { header: 'Description', width: 58 }, { header: 'Qty', width: 22, align: 'right' },
    { header: `Unit (${po.currency})`, width: 22, align: 'right' }, { header: `Total (${po.currency})`, width: 24, align: 'right' },
  ], rows, ['', '', '', `TOTAL (${lines.length} lines)`, String(summary.totalQty), '', moneyText(summary.totalAmountCents, po.currency)]);
  doc.save(`${meta.invoice_no}-${po.reference}-Commercial-Invoice.pdf`);
}

export function exportPackingListPDF(titleRef, lines, supplier, meta) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  addHeaderBlock(doc, 'PACKING LIST', 'Global Waves Limited · Container & Carton Specification', [`Reference: ${titleRef}`, `Date: ${meta.invoice_date}`]);
  doc.setFontSize(8.5);
  doc.text(`Shipper: ${supplier?.name || 'Supplier'}  ·  Consignee: ${meta.consignee || 'Global Waves Limited'}`, 14, 43);
  let totalQty = 0, totalCtns = 0, totalCbm = 0, totalGw = 0, totalNw = 0;
  const rows = lines.map((l, i) => {
    totalQty += Number(l.quantity) || 0; totalCtns += l.cartons || 0;
    totalCbm += Number(l.cbm) || 0; totalGw += Number(l.gross_kg) || 0; totalNw += Number(l.net_kg) || 0;
    return [String(i + 1), l.container_no || 'Unassigned', l.internal_sku, l.supplier_sku || '—', l.name, `${l.quantity} ${l.unit}`, String(l.cartons), l.cbm, l.gross_kg, l.net_kg];
  });
  drawTable(doc, 50, [
    { header: '#', width: 7 }, { header: 'Container', width: 20 }, { header: 'Int. SKU', width: 21 },
    { header: 'Sup. SKU', width: 21 }, { header: 'Description', width: 41 }, { header: 'Qty', width: 18, align: 'right' },
    { header: 'Ctns', width: 12, align: 'right' }, { header: 'CBM', width: 14, align: 'right' },
    { header: 'GW(kg)', width: 14, align: 'right' }, { header: 'NW(kg)', width: 14, align: 'right' },
  ], rows, ['', '', '', '', `TOTAL (${lines.length})`, String(totalQty), String(totalCtns), totalCbm.toFixed(4), totalGw.toFixed(2), totalNw.toFixed(2)]);
  doc.save(`${titleRef}-Packing-List.pdf`);
}

export function exportPOLinesCSV(po, lines, scopeLabel) {
  const headers = ['PO Reference','Line No','Source RFQ','Internal SKU','Supplier SKU','Product Name','Quantity','Unit','Currency','Unit Price','Line Total','Units/Carton','Cartons','CBM','Gross Weight kg','Net Weight kg','Supplier Confirmed','Importer Confirmed'];
  const rows = lines.map(l => {
    const m = calculateLineMetrics(l);
    return [po.reference, l.line_no, l.source_rfq_ref || '', l.internal_sku, l.supplier_sku, l.name, l.quantity, l.unit, po.currency, l.unit_price, formatPlainScaled(m.lineTotalCents, 2), l.units_per_carton, m.cartons, m.cbmText, m.grossKgText, m.netKgText, l.supplier_confirmed ? 'Yes' : 'No', l.importer_confirmed ? 'Yes' : 'No'];
  });
  downloadTextFile(`${po.reference}-${scopeLabel}-products.csv`, buildCSV(headers, rows));
}
