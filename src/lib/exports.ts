import { jsPDF } from 'jspdf';
import { calculateLineMetrics, formatPlainScaled, formatScaled, moneyText, summarizePOLines } from './calculations';
import { buildCSV, downloadTextFile } from './csv';
import type { CatalogueProduct, InvoiceMeta, POLine, SFRecord, ShipmentAllocation, Supplier } from './types';

function addHeaderBlock(doc: jsPDF, title: string, subtitle: string, rightLines: string[]) {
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
  rightLines.forEach((line, idx) => {
    doc.text(line, 192, 27 + idx * 4, { align: 'right' });
  });
  doc.setTextColor(15, 23, 42);
}

function drawTable(
  doc: jsPDF,
  startY: number,
  columns: { header: string; width: number; align?: 'left' | 'right' }[],
  rows: string[][],
  footerRow?: string[],
) {
  let y = startY;
  const pageHeight = 282;

  const drawTableHeader = () => {
    doc.setFillColor(241, 245, 249);
    doc.rect(14, y, 182, 7.5, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.line(14, y, 196, y);
    doc.line(14, y + 7.5, 196, y + 7.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    let x = 15;
    for (const col of columns) {
      const tx = col.align === 'right' ? x + col.width - 1.5 : x + 1;
      doc.text(col.header, tx, y + 5, { align: col.align || 'left' });
      x += col.width;
    }
    y += 7.5;
  };

  drawTableHeader();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);

  rows.forEach((row, rIdx) => {
    if (y + 6.5 > pageHeight) {
      doc.addPage();
      y = 16;
      drawTableHeader();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
    }
    if (rIdx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(14, y, 182, 6.2, 'F');
    }
    let x = 15;
    columns.forEach((col, cIdx) => {
      const cellText = String(row[cIdx] ?? '').slice(0, Math.max(8, Math.floor(col.width * 0.55)));
      const tx = col.align === 'right' ? x + col.width - 1.5 : x + 1;
      doc.text(cellText, tx, y + 4.3, { align: col.align || 'left' });
      x += col.width;
    });
    doc.setDrawColor(226, 232, 240);
    doc.line(14, y + 6.2, 196, y + 6.2);
    y += 6.2;
  });

  if (footerRow) {
    if (y + 8 > pageHeight) {
      doc.addPage();
      y = 16;
    }
    doc.setFillColor(238, 244, 251);
    doc.rect(14, y, 182, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    let x = 15;
    columns.forEach((col, cIdx) => {
      const tx = col.align === 'right' ? x + col.width - 1.5 : x + 1;
      doc.text(String(footerRow[cIdx] ?? ''), tx, y + 5.1, { align: col.align || 'left' });
      x += col.width;
    });
    y += 9;
  }

  return y;
}

export function exportCommercialInvoicePDF(
  po: SFRecord,
  lines: POLine[],
  supplier: Supplier | undefined,
  meta: InvoiceMeta,
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  addHeaderBlock(doc, 'COMMERCIAL INVOICE', 'SupplyFlow V2.2 · Import Procurement & Trade Operations', [
    `Invoice: ${meta.invoice_no}`,
    `Date: ${meta.invoice_date}`,
  ]);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('SELLER / SHIPPER', 14, 42);
  doc.text('CONSIGNEE / IMPORTER', 108, 42);
  doc.setFont('helvetica', 'normal');
  doc.text(supplier?.name || 'Supplier', 14, 47);
  doc.text(`${supplier?.country || ''} · ${supplier?.email || ''}`, 14, 51.5);
  doc.text(meta.consignee || 'Global Waves Limited', 108, 47);
  doc.text(`PO Ref: ${po.reference} · Incoterms: ${meta.incoterms}`, 108, 51.5);
  doc.text(`POL: ${meta.pol || 'TBD'}  ->  POD: ${meta.pod || 'Auckland, NZ'}`, 14, 57);
  doc.text(`Payment Terms: ${meta.payment_terms}  ·  Currency: ${po.currency}`, 108, 57);

  const summary = summarizePOLines(lines);
  const rows = lines.map((line, i) => {
    const m = calculateLineMetrics(line);
    return [
      String(i + 1),
      line.internal_sku,
      line.supplier_sku || '—',
      line.name,
      `${line.quantity} ${line.unit}`,
      formatScaled(BigInt(Math.round(Number(line.unit_price) * 100)), 2),
      formatScaled(m.lineTotalCents, 2),
    ];
  });

  const endY = drawTable(
    doc,
    63,
    [
      { header: '#', width: 8 },
      { header: 'Internal SKU', width: 24 },
      { header: 'Supplier SKU', width: 24 },
      { header: 'Product Description', width: 58 },
      { header: 'Quantity', width: 22, align: 'right' },
      { header: `Unit (${po.currency})`, width: 22, align: 'right' },
      { header: `Total (${po.currency})`, width: 24, align: 'right' },
    ],
    rows,
    [
      '',
      '',
      '',
      `TOTAL (${lines.length} product lines)`,
      String(summary.totalQty),
      '',
      moneyText(summary.totalAmountCents, po.currency),
    ],
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Total Cartons: ${summary.totalCartons}  ·  Total Volume: ${formatPlainScaled(summary.totalCbmScaled4, 4)} CBM  ·  Gross Weight: ${formatPlainScaled(summary.totalGrossKgScaled2, 2)} kg`, 14, Math.min(276, endY + 6));
  doc.save(`${meta.invoice_no}-${po.reference}-Commercial-Invoice.pdf`);
}

export function exportPackingListPDF(
  titleRef: string,
  lines: Array<{
    internal_sku: string;
    supplier_sku: string;
    name: string;
    quantity: string;
    unit: string;
    units_per_carton: number;
    cartons: number;
    cbm: string;
    gross_kg: string;
    net_kg: string;
    container_no?: string;
  }>,
  supplier: Supplier | undefined,
  meta: InvoiceMeta,
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  addHeaderBlock(doc, 'PACKING LIST', 'Global Waves Limited · Container & Carton Specification', [
    `Reference: ${titleRef}`,
    `Date: ${meta.invoice_date}`,
  ]);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('SHIPPER', 14, 42);
  doc.text('CONSIGNEE', 108, 42);
  doc.setFont('helvetica', 'normal');
  doc.text(supplier?.name || 'Supplier', 14, 47);
  doc.text(meta.consignee || 'Global Waves Limited', 108, 47);
  doc.text(`POL: ${meta.pol || 'TBD'}  ->  POD: ${meta.pod || 'Auckland, NZ'}`, 14, 53);

  let totalQty = 0;
  let totalCartons = 0;
  let totalCbm = 0;
  let totalGross = 0;
  let totalNet = 0;

  const rows = lines.map((l, idx) => {
    totalQty += Number(l.quantity) || 0;
    totalCartons += l.cartons || 0;
    totalCbm += Number(l.cbm) || 0;
    totalGross += Number(l.gross_kg) || 0;
    totalNet += Number(l.net_kg) || 0;
    return [
      String(idx + 1),
      l.container_no || 'Unassigned',
      l.internal_sku,
      l.supplier_sku || '—',
      l.name,
      `${l.quantity} ${l.unit}`,
      String(l.cartons),
      l.cbm,
      l.gross_kg,
      l.net_kg,
    ];
  });

  drawTable(
    doc,
    60,
    [
      { header: '#', width: 7 },
      { header: 'Container', width: 20 },
      { header: 'Int. SKU', width: 21 },
      { header: 'Sup. SKU', width: 21 },
      { header: 'Description', width: 41 },
      { header: 'Qty', width: 18, align: 'right' },
      { header: 'Ctns', width: 12, align: 'right' },
      { header: 'CBM', width: 14, align: 'right' },
      { header: 'GW(kg)', width: 14, align: 'right' },
      { header: 'NW(kg)', width: 14, align: 'right' },
    ],
    rows,
    [
      '',
      '',
      '',
      '',
      `TOTAL (${lines.length} lines)`,
      String(totalQty),
      String(totalCartons),
      totalCbm.toFixed(4),
      totalGross.toFixed(2),
      totalNet.toFixed(2),
    ],
  );

  doc.save(`${titleRef}-Packing-List.pdf`);
}

export function exportPOLinesCSV(po: SFRecord, lines: POLine[], scopeLabel: string) {
  const headers = [
    'PO Reference',
    'Line No',
    'Source RFQ',
    'Internal SKU',
    'Supplier SKU',
    'Product Name',
    'Quantity',
    'Unit',
    'Currency',
    'Unit Price',
    'Line Total',
    'Units/Carton',
    'Cartons',
    'CBM',
    'Gross Weight (kg)',
    'Net Weight (kg)',
    'Supplier Confirmed',
    'Importer Confirmed',
    'Remarks',
  ];
  const rows = lines.map((l) => {
    const m = calculateLineMetrics(l);
    return [
      po.reference,
      l.line_no,
      l.source_rfq_ref || '',
      l.internal_sku,
      l.supplier_sku,
      l.name,
      l.quantity,
      l.unit,
      po.currency,
      l.unit_price,
      formatPlainScaled(m.lineTotalCents, 2),
      l.units_per_carton,
      m.cartons,
      m.cbmText,
      m.grossKgText,
      m.netKgText,
      l.supplier_confirmed ? 'Yes' : 'No',
      l.importer_confirmed ? 'Yes' : 'No',
      l.remarks || '',
    ];
  });
  downloadTextFile(`${po.reference}-${scopeLabel}-products.csv`, buildCSV(headers, rows));
}

export function exportCatalogueCSV(products: CatalogueProduct[], suppliers: Supplier[], scopeLabel: string) {
  const supplierName = (id: string | null) => suppliers.find((s) => s.id === id)?.name || 'Unassigned';
  const headers = [
    'Internal SKU',
    'Supplier SKU',
    'Product Name',
    'Supplier',
    'Unit',
    'Currency',
    'Last Unit Price',
    'Units/Carton',
    'Carton CBM',
    'Carton Gross KG',
    'Carton Net KG',
    'Status',
  ];
  const rows = products.map((p) => [
    p.internal_sku,
    p.supplier_sku,
    p.name,
    supplierName(p.supplier_id),
    p.unit,
    p.default_currency,
    p.last_unit_price,
    p.units_per_carton,
    p.carton_cbm,
    p.carton_gross_kg,
    p.carton_net_kg,
    p.status,
  ]);
  downloadTextFile(`SupplyFlow-Catalogue-${scopeLabel}.csv`, buildCSV(headers, rows));
}

export function exportCataloguePDF(products: CatalogueProduct[], suppliers: Supplier[], scopeLabel: string) {
  const supplierName = (id: string | null) => suppliers.find((s) => s.id === id)?.name || 'Unassigned';
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  addHeaderBlock(doc, 'MASTER PRODUCT CATALOGUE', `Global Waves Limited · ${scopeLabel} Export`, [
    `Products: ${products.length}`,
    `Generated: ${new Date().toISOString().slice(0, 10)}`,
  ]);
  const rows = products.map((p, idx) => [
    String(idx + 1),
    p.internal_sku,
    p.supplier_sku || '—',
    p.name,
    supplierName(p.supplier_id),
    `${p.default_currency} ${p.last_unit_price}`,
    String(p.units_per_carton),
    p.carton_cbm,
    p.carton_gross_kg,
  ]);
  drawTable(
    doc,
    40,
    [
      { header: '#', width: 7 },
      { header: 'Internal SKU', width: 22 },
      { header: 'Supplier SKU', width: 22 },
      { header: 'Product Name', width: 47 },
      { header: 'Supplier', width: 28 },
      { header: 'Last Price', width: 22, align: 'right' },
      { header: 'U/Ctn', width: 11, align: 'right' },
      { header: 'CBM', width: 12, align: 'right' },
      { header: 'GW kg', width: 11, align: 'right' },
    ],
    rows,
  );
  doc.save(`SupplyFlow-Catalogue-${scopeLabel}.pdf`);
}

export function exportShipmentPackingCSV(
  shipmentRef: string,
  allocations: ShipmentAllocation[],
  poLines: POLine[],
  poById: Map<string, SFRecord>,
  containerNoById: Map<string, string>,
) {
  const lineById = new Map(poLines.map((l) => [l.id, l]));
  const headers = [
    'Shipment Ref',
    'Container',
    'PO Reference',
    'Internal SKU',
    'Supplier SKU',
    'Product Name',
    'Allocated Qty',
    'Unit',
    'Cartons',
    'CBM',
    'Gross Weight (kg)',
    'Net Weight (kg)',
  ];
  const rows = allocations.map((a) => {
    const line = lineById.get(a.po_line_id);
    const po = poById.get(a.po_id);
    return [
      shipmentRef,
      (a.container_id ? containerNoById.get(a.container_id) : undefined) || a.container_id || a.freight_mode || 'Air Freight',
      po?.reference || a.po_id,
      line?.internal_sku || '',
      line?.supplier_sku || '',
      line?.name || '',
      a.allocated_qty,
      line?.unit || '',
      a.cartons,
      a.cbm,
      a.gross_kg,
      a.net_kg,
    ];
  });
  downloadTextFile(`${shipmentRef}-allocation-packing-list.csv`, buildCSV(headers, rows));
}
