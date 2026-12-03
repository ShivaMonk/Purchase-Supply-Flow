import { jsPDF } from 'jspdf';
import { calculateLineMetrics, formatPlainScaled, formatScaled, moneyText, summarizePOLines } from './calculations';
import type { ComputedProductMetrics } from './catalogueEngine';
import { buildCSV, downloadTextFile } from './csv';
import { generateXlsxWorkbook } from './excelBL';
import type { CatalogueProduct, InvoiceMeta, POLine, SFRecord, SellingPriceTarget, ShipmentAllocation, ShipmentExpense, Supplier } from './types';
import { calculateSellingPriceMetrics, type CalculatedLandedCostLine, type ShipmentLandedCostSummary } from './landedCostEngine';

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
  addHeaderBlock(doc, 'COMMERCIAL INVOICE', 'SupplyFlow – Global Waves Limited · Import Procurement & Trade Operations', [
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

export function exportCatalogueCSV(
  products: CatalogueProduct[],
  suppliers: Supplier[],
  scopeLabel: string,
  options?: {
    metricsByProductId?: Map<string, ComputedProductMetrics>;
    isStaff?: boolean;
  },
) {
  const supplierName = (id: string | null) => suppliers.find((s) => s.id === id)?.name || 'Unassigned';
  const isStaff = options?.isStaff !== false;
  const headers = [
    'Internal SKU',
    'Supplier SKU(s)',
    'Product Name',
    'Category',
    'Available Suppliers',
    'Unit',
    'Currency',
    'Latest Purchase Price',
    'Previous Purchase Price',
    'Price Diff %',
    ...(isStaff ? ['Latest Landed Cost (NZD)', 'Previous Landed Cost (NZD)'] : []),
    'Last Purchased Date',
    'Total Purchased Qty',
    'Units/Carton',
    'Carton Dimensions',
    'Carton CBM',
    'Carton Gross KG',
    'Carton Net KG',
    'Creation Source',
    'Status',
  ];
  const rows = products.map((p) => {
    const m = options?.metricsByProductId?.get(p.id);
    const mappedSupSkus = Array.from(
      new Set([p.supplier_sku, ...(p.supplier_sku_mappings || []).map((x) => x.supplier_sku)].filter(Boolean)),
    ).join(' | ');
    const availSuppliers = Array.from(
      new Set(
        [
          p.supplier_id ? supplierName(p.supplier_id) : '',
          ...(p.supplier_ids || []).map((id) => supplierName(id)),
          ...(p.supplier_sku_mappings || []).map((x) => x.supplier_name || supplierName(x.supplier_id)),
        ].filter(Boolean),
      ),
    ).join(' | ');
    const latestPrice = m?.summary.latest_purchase_price || p.purchase_summary?.latest_purchase_price || p.last_unit_price;
    const prevPrice = m?.summary.previous_purchase_price || p.purchase_summary?.previous_purchase_price || '';
    const diffStr = m?.priceDiffPct != null ? `${m.priceDiffPct >= 0 ? '+' : ''}${m.priceDiffPct.toFixed(1)}%` : '';
    const lastDate = (m?.summary.latest_purchase_date || p.purchase_summary?.latest_purchase_date || p.last_price_date || '').slice(0, 10);
    const totalQty = m?.summary.total_purchased_qty ?? p.purchase_summary?.total_purchased_qty ?? 0;

    return [
      p.internal_sku,
      mappedSupSkus,
      p.name,
      p.category || '',
      availSuppliers || 'Unassigned',
      p.unit,
      m?.summary.purchase_currency || p.default_currency,
      latestPrice,
      prevPrice,
      diffStr,
      ...(isStaff
        ? [
            m?.latestLandedCostNzd != null ? m.latestLandedCostNzd.toFixed(2) : '',
            m?.previousLandedCostNzd != null ? m.previousLandedCostNzd.toFixed(2) : '',
          ]
        : []),
      lastDate,
      totalQty,
      p.units_per_carton,
      p.carton_dimensions || '',
      p.carton_cbm,
      p.carton_gross_kg,
      p.carton_net_kg,
      p.creation_source || 'Manual',
      p.status,
    ];
  });
  downloadTextFile(`SupplyFlow-Catalogue-${scopeLabel}.csv`, buildCSV(headers, rows));
}

export async function exportCatalogueXlsx(
  products: CatalogueProduct[],
  suppliers: Supplier[],
  scopeLabel: string,
  options?: {
    metricsByProductId?: Map<string, ComputedProductMetrics>;
    isStaff?: boolean;
  },
) {
  const supplierName = (id: string | null) => suppliers.find((s) => s.id === id)?.name || 'Unassigned';
  const isStaff = options?.isStaff !== false;
  const header = [
    'Internal SKU',
    'Supplier SKU(s)',
    'Product Name',
    'Category',
    'Available Suppliers',
    'Currency',
    'Latest Price',
    'Previous Price',
    'Price Diff %',
    ...(isStaff ? ['Latest Landed Cost NZD'] : []),
    'Last Purchased Date',
    'Total Purchased Qty',
    'Units/Carton',
    'Carton CBM',
    'Carton GW (kg)',
    'Creation Source',
    'Status',
  ];

  const rows: Array<Array<string | number>> = [
    header,
    ...products.map((p) => {
      const m = options?.metricsByProductId?.get(p.id);
      const mappedSupSkus = Array.from(
        new Set([p.supplier_sku, ...(p.supplier_sku_mappings || []).map((x) => x.supplier_sku)].filter(Boolean)),
      ).join(' | ');
      const availSuppliers = Array.from(
        new Set(
          [
            p.supplier_id ? supplierName(p.supplier_id) : '',
            ...(p.supplier_ids || []).map((id) => supplierName(id)),
            ...(p.supplier_sku_mappings || []).map((x) => x.supplier_name || supplierName(x.supplier_id)),
          ].filter(Boolean),
        ),
      ).join(' | ');
      const latestPrice = Number(m?.summary.latest_purchase_price || p.purchase_summary?.latest_purchase_price || p.last_unit_price || 0);
      const prevPriceRaw = m?.summary.previous_purchase_price || p.purchase_summary?.previous_purchase_price;
      const diffStr = m?.priceDiffPct != null ? `${m.priceDiffPct >= 0 ? '+' : ''}${m.priceDiffPct.toFixed(1)}%` : '';
      const lastDate = (m?.summary.latest_purchase_date || p.purchase_summary?.latest_purchase_date || p.last_price_date || '').slice(0, 10);
      const totalQty = Number(m?.summary.total_purchased_qty ?? p.purchase_summary?.total_purchased_qty ?? 0);

      return [
        p.internal_sku,
        mappedSupSkus,
        p.name,
        p.category || '',
        availSuppliers || 'Unassigned',
        m?.summary.purchase_currency || p.default_currency,
        latestPrice,
        prevPriceRaw ? Number(prevPriceRaw) : '',
        diffStr,
        ...(isStaff ? [m?.latestLandedCostNzd != null ? Number(m.latestLandedCostNzd.toFixed(2)) : ''] : []),
        lastDate,
        totalQty,
        p.units_per_carton,
        Number(p.carton_cbm || 0),
        Number(p.carton_gross_kg || 0),
        p.creation_source || 'Manual',
        p.status,
      ];
    }),
  ];

  const bytes = await generateXlsxWorkbook([
    {
      name: 'Product Catalogue',
      rows,
      colWidths: [18, 22, 34, 16, 28, 10, 14, 14, 12, ...(isStaff ? [18] : []), 16, 16, 12, 12, 14, 16, 12],
    },
  ]);

  const blob = new Blob([bytes as unknown as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `SupplyFlow-Catalogue-${scopeLabel}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportCataloguePDF(
  products: CatalogueProduct[],
  suppliers: Supplier[],
  scopeLabel: string,
  options?: {
    metricsByProductId?: Map<string, ComputedProductMetrics>;
    isStaff?: boolean;
  },
) {
  const supplierName = (id: string | null) => suppliers.find((s) => s.id === id)?.name || 'Unassigned';
  const isStaff = options?.isStaff !== false;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  addHeaderBlock(doc, 'MASTER PRODUCT CATALOGUE', `SupplyFlow – Global Waves Limited · ${scopeLabel}`, [
    `Products: ${products.length}`,
    `Generated: ${new Date().toISOString().slice(0, 10)}`,
  ]);
  const rows = products.map((p, idx) => {
    const m = options?.metricsByProductId?.get(p.id);
    const latestPrice = m?.summary.latest_purchase_price || p.purchase_summary?.latest_purchase_price || p.last_unit_price;
    const lcStr = isStaff && m?.latestLandedCostNzd != null ? `NZD ${m.latestLandedCostNzd.toFixed(2)}` : '—';
    return [
      String(idx + 1),
      p.internal_sku,
      p.supplier_sku || '—',
      p.name,
      supplierName(p.supplier_id),
      `${m?.summary.purchase_currency || p.default_currency} ${latestPrice}`,
      isStaff ? lcStr : String(p.units_per_carton),
      String(m?.summary.total_purchased_qty ?? p.purchase_summary?.total_purchased_qty ?? 0),
      p.status,
    ];
  });
  drawTable(
    doc,
    40,
    [
      { header: '#', width: 7 },
      { header: 'Internal SKU', width: 22 },
      { header: 'Supplier SKU', width: 21 },
      { header: 'Product Name', width: 42 },
      { header: 'Supplier', width: 26 },
      { header: 'Latest Buy', width: 20, align: 'right' },
      { header: isStaff ? 'Landed NZD' : 'U/Ctn', width: 18, align: 'right' },
      { header: 'Total Qty', width: 13, align: 'right' },
      { header: 'Status', width: 13 },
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

export interface ShipmentInvoiceLineRow {
  po_reference: string;
  internal_sku: string;
  supplier_sku: string;
  name: string;
  hs_code?: string;
  country_of_origin?: string;
  allocated_qty: number;
  unit: string;
  unit_price: number;
  line_total: number;
  cartons: number;
  cbm: number;
  gross_kg: number;
  net_kg: number;
  container_no?: string;
}

export function exportShipmentCommercialInvoicePDF(params: {
  invoiceNo: string;
  invoiceDate: string;
  shipment: SFRecord;
  supplier: Supplier | undefined;
  currency: string;
  lines: ShipmentInvoiceLineRow[];
  saveFile?: boolean;
}): { filename: string; dataUrl: string } {
  const { invoiceNo, invoiceDate, shipment, supplier, currency, lines, saveFile = true } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  addHeaderBlock(doc, 'COMMERCIAL INVOICE', 'SupplyFlow – Global Waves Limited · Confirmed Container / Shipment Invoice', [
    `Invoice: ${invoiceNo}`,
    `Date: ${invoiceDate}`,
  ]);

  const containerNos = (shipment.containers || []).map((c) => c.container_no).filter(Boolean).join(', ') || 'Pending';
  const sealNo = shipment.seal_no || (shipment.containers || []).map((c) => c.seal_no).filter(Boolean).join(', ') || 'Pending';
  const poRefs = Array.from(new Set(lines.map((l) => l.po_reference))).join(', ');

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('EXPORTER / SUPPLIER', 14, 41);
  doc.text('CONSIGNEE / IMPORTER', 108, 41);
  doc.setFont('helvetica', 'normal');
  doc.text(supplier?.name || 'Supplier', 14, 46);
  doc.text(`${supplier?.country || ''} · ${supplier?.email || ''}`, 14, 50.5);
  doc.text(shipment.consignee || 'Global Waves Limited (New Zealand)', 108, 46);
  doc.text(`Shipment Ref: ${shipment.reference} · Incoterms: ${shipment.incoterms || 'FOB'}`, 108, 50.5);
  doc.text(`Container: ${containerNos} · Seal: ${sealNo}`, 14, 56);
  doc.text(`POL: ${shipment.pol || 'TBD'} -> POD: ${shipment.pod || 'Auckland, NZ'}`, 108, 56);
  doc.text(`Vessel/Voyage: ${shipment.vessel || 'TBD'} / ${shipment.voyage || 'TBD'} · B/L: ${shipment.bill_of_lading || shipment.draft_bl_number || 'Pending'}`, 14, 61);
  doc.text(`PO Ref(s): ${poRefs.slice(0, 52)} · Currency: ${currency}`, 108, 61);

  let totalQty = 0;
  let totalValue = 0;
  let totalCartons = 0;
  let totalCbm = 0;
  let totalGross = 0;

  const rows = lines.map((l, idx) => {
    totalQty += l.allocated_qty;
    totalValue += l.line_total;
    totalCartons += l.cartons;
    totalCbm += l.cbm;
    totalGross += l.gross_kg;
    return [
      String(idx + 1),
      l.po_reference,
      l.internal_sku,
      l.name,
      l.hs_code || '—',
      `${l.allocated_qty} ${l.unit}`,
      l.unit_price.toFixed(2),
      l.line_total.toFixed(2),
    ];
  });

  const endY = drawTable(
    doc,
    67,
    [
      { header: '#', width: 7 },
      { header: 'PO Ref', width: 22 },
      { header: 'SKU', width: 22 },
      { header: 'Description', width: 51 },
      { header: 'HS Code', width: 18 },
      { header: 'Shipped Qty', width: 20, align: 'right' },
      { header: `Unit (${currency})`, width: 20, align: 'right' },
      { header: `Total (${currency})`, width: 22, align: 'right' },
    ],
    rows,
    [
      '',
      '',
      '',
      `TOTAL (${lines.length} allocated SKU lines)`,
      '',
      String(totalQty),
      '',
      `${currency} ${totalValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    ],
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(
    `Total Cartons: ${totalCartons}  ·  Total Volume: ${totalCbm.toFixed(4)} CBM  ·  Total Gross Weight: ${totalGross.toFixed(2)} kg  ·  ETD: ${shipment.etd || 'TBD'}  ·  ETA: ${shipment.eta || 'TBD'}`,
    14,
    Math.min(276, endY + 6),
  );

  const filename = `${invoiceNo}-${shipment.reference}-Commercial-Invoice.pdf`;
  const dataUrl = doc.output('datauristring');
  if (saveFile) {
    doc.save(filename);
  }
  return { filename, dataUrl };
}

export function exportShipmentCommercialInvoiceCSV(params: {
  invoiceNo: string;
  invoiceDate: string;
  shipment: SFRecord;
  supplierName: string;
  currency: string;
  lines: ShipmentInvoiceLineRow[];
}) {
  const { invoiceNo, invoiceDate, shipment, supplierName, currency, lines } = params;
  const headers = [
    'Invoice No',
    'Invoice Date',
    'Shipment Ref',
    'Supplier',
    'PO Reference',
    'Internal SKU',
    'Supplier SKU',
    'Product Description',
    'HS Code',
    'Origin',
    'Shipped Qty',
    'Unit',
    'Currency',
    'Unit Price',
    'Line Total',
    'Cartons',
    'CBM',
    'Gross Weight (kg)',
    'Net Weight (kg)',
  ];
  const rows = lines.map((l) => [
    invoiceNo,
    invoiceDate,
    shipment.reference,
    supplierName,
    l.po_reference,
    l.internal_sku,
    l.supplier_sku,
    l.name,
    l.hs_code || '',
    l.country_of_origin || '',
    l.allocated_qty,
    l.unit,
    currency,
    l.unit_price.toFixed(2),
    l.line_total.toFixed(2),
    l.cartons,
    l.cbm.toFixed(4),
    l.gross_kg.toFixed(2),
    l.net_kg.toFixed(2),
  ]);
  downloadTextFile(`${invoiceNo}-${shipment.reference}-Commercial-Invoice.csv`, buildCSV(headers, rows));
}

export function exportShipmentPackingListPDF(params: {
  shipment: SFRecord;
  supplierLabel: string;
  lines: ShipmentInvoiceLineRow[];
  saveFile?: boolean;
}): { filename: string; dataUrl: string } {
  const { shipment, supplierLabel, lines, saveFile = true } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const today = new Date().toISOString().slice(0, 10);
  addHeaderBlock(doc, 'PACKING LIST', 'Global Waves Limited · Confirmed Container Packing Specification', [
    `Shipment: ${shipment.reference}`,
    `Date: ${today}`,
  ]);

  const containerNos = (shipment.containers || []).map((c) => c.container_no).filter(Boolean).join(', ') || 'Pending';
  const sealNo = shipment.seal_no || (shipment.containers || []).map((c) => c.seal_no).filter(Boolean).join(', ') || 'Pending';

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('SHIPPER / SUPPLIER(S)', 14, 41);
  doc.text('CONSIGNEE', 108, 41);
  doc.setFont('helvetica', 'normal');
  doc.text(supplierLabel.slice(0, 56), 14, 46);
  doc.text(shipment.consignee || 'Global Waves Limited (New Zealand)', 108, 46);
  doc.text(`Container (${shipment.container_type || shipment.freight_mode || '40ft HQ'}): ${containerNos} · Seal: ${sealNo}`, 14, 52);
  doc.text(`POL: ${shipment.pol || 'TBD'} -> POD: ${shipment.pod || 'Auckland, NZ'}`, 108, 52);
  doc.text(
    `Vessel/Voyage: ${shipment.vessel || 'TBD'} / ${shipment.voyage || 'TBD'} · Packing Verified: ${shipment.packing_verified_by_supplier ? 'Yes (Supplier Verified)' : 'Pending Verification'}`,
    14,
    58,
  );

  let totalQty = 0;
  let totalCartons = 0;
  let totalCbm = 0;
  let totalGross = 0;
  let totalNet = 0;

  const rows = lines.map((l, idx) => {
    totalQty += l.allocated_qty;
    totalCartons += l.cartons;
    totalCbm += l.cbm;
    totalGross += l.gross_kg;
    totalNet += l.net_kg;
    return [
      String(idx + 1),
      l.po_reference,
      l.internal_sku,
      l.supplier_sku || '—',
      l.name,
      `${l.allocated_qty} ${l.unit}`,
      String(l.cartons),
      l.cbm.toFixed(4),
      l.gross_kg.toFixed(2),
      l.net_kg.toFixed(2),
    ];
  });

  drawTable(
    doc,
    64,
    [
      { header: '#', width: 7 },
      { header: 'PO Ref', width: 20 },
      { header: 'Int. SKU', width: 21 },
      { header: 'Sup. SKU', width: 20 },
      { header: 'Description', width: 42 },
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
      `TOTAL (${lines.length} allocated lines)`,
      String(totalQty),
      String(totalCartons),
      totalCbm.toFixed(4),
      totalGross.toFixed(2),
      totalNet.toFixed(2),
    ],
  );

  const filename = `${shipment.reference}-Packing-List.pdf`;
  const dataUrl = doc.output('datauristring');
  if (saveFile) {
    doc.save(filename);
  }
  return { filename, dataUrl };
}

// =============================================================================
// LANDED COST EXPORTS (IMPORTER PORTAL ONLY — CONFIDENTIAL)
// =============================================================================

export function exportLandedCostCSV(
  summary: ShipmentLandedCostSummary,
  lines: CalculatedLandedCostLine[],
  scopeLabel = 'All',
) {
  const headers = [
    'Internal SKU',
    'Supplier SKU',
    'Product Name',
    'Supplier',
    'PO Reference',
    'Container Reference',
    'Shipment Qty',
    'Received Qty',
    'Sellable Qty',
    'Applicable Qty',
    'Original Unit Price',
    'Original Currency',
    'Exchange Rate (NZD)',
    'Purchase Unit Cost NZD',
    'Total CBM',
    'Freight Cost / Unit NZD',
    'Customs Duty / Unit NZD',
    'Insurance / Unit NZD',
    'Clearance / Unit NZD',
    'Transport / Unit NZD',
    'Other Expenses / Unit NZD',
    'Supplier Credit / Unit NZD',
    'Estimated Landed Unit Cost NZD',
    'Final Landed Unit Cost NZD',
    'Previous Landed Unit Cost NZD',
    'Cost Diff %',
    'Total Landed Cost NZD',
    'Recoverable GST (Excluded) NZD',
  ];

  const rows = lines.map((l) => [
    l.internal_sku,
    l.supplier_sku,
    l.product_name,
    l.supplier_name,
    l.po_reference,
    l.container_no,
    l.shipped_qty,
    l.received_qty,
    l.sellable_qty,
    l.applicable_qty,
    l.original_unit_price.toFixed(4),
    l.original_currency,
    l.final_fx_rate.toFixed(4),
    l.final_purchase_unit_cost_nzd.toFixed(4),
    l.total_cbm.toFixed(4),
    l.freight_per_unit.toFixed(4),
    l.customs_duty_per_unit.toFixed(4),
    l.insurance_per_unit.toFixed(4),
    l.clearance_per_unit.toFixed(4),
    l.transport_per_unit.toFixed(4),
    l.other_per_unit.toFixed(4),
    l.supplier_credit_per_unit.toFixed(4),
    l.estimated_landed_unit_cost.toFixed(4),
    l.final_landed_unit_cost.toFixed(4),
    l.previous_landed_unit_cost !== null ? l.previous_landed_unit_cost.toFixed(4) : '',
    l.cost_diff_pct !== null ? `${l.cost_diff_pct.toFixed(2)}%` : '',
    l.total_final_landed_cost.toFixed(2),
    l.recoverable_gst_nzd.toFixed(2),
  ]);

  downloadTextFile(
    `${summary.shipment_ref}-Landed-Cost-${scopeLabel}.csv`,
    buildCSV(headers, rows),
  );
}

export function exportShipmentExpensesCSV(
  shipmentRef: string,
  expenses: ShipmentExpense[],
) {
  const headers = [
    'Shipment Ref',
    'Stage',
    'Category',
    'Custom Category',
    'Description',
    'Invoice Ref',
    'Invoice Date',
    'Currency',
    'Amount (Ex-GST)',
    'Exchange Rate (NZD)',
    'NZD Amount (Ex-GST)',
    'Total GST NZD',
    'Recoverable GST NZD (Excluded)',
    'Non-Recoverable GST NZD (Included)',
    'Allocation Method',
    'Payment Status',
    'Notes',
  ];

  const rows = expenses.map((e) => [
    shipmentRef,
    e.stage,
    e.category,
    e.custom_category || '',
    e.description,
    e.invoice_ref || '',
    e.invoice_date || '',
    e.currency,
    e.amount,
    e.exchange_rate,
    e.nzd_amount,
    e.gst_amount,
    e.recoverable_gst,
    e.non_recoverable_gst,
    e.allocation_method,
    e.payment_status,
    e.notes || '',
  ]);

  downloadTextFile(`${shipmentRef}-Shipment-Expenses.csv`, buildCSV(headers, rows));
}

export function exportSellingPriceCSV(
  summary: ShipmentLandedCostSummary,
  lines: CalculatedLandedCostLine[],
  targets: Record<string, SellingPriceTarget>,
) {
  const headers = [
    'Internal SKU',
    'Product Name',
    'Supplier',
    'Sellable Qty',
    'Final Landed Unit Cost NZD',
    'Wholesale Price (Ex-GST) NZD',
    'Retail Price (Inc-15% GST) NZD',
    'GST Component NZD',
    'Gross Profit / Unit NZD',
    'Gross Margin %',
    'Markup %',
    'Projected Revenue (Ex-GST) NZD',
    'Projected Gross Profit NZD',
  ];

  const rows = lines.map((l) => {
    const unitCost = l.final_landed_unit_cost > 0 ? l.final_landed_unit_cost : l.estimated_landed_unit_cost;
    const m = calculateSellingPriceMetrics(unitCost, l.sellable_qty, targets[l.internal_sku]);
    return [
      l.internal_sku,
      l.product_name,
      l.supplier_name,
      l.sellable_qty,
      m.landed_unit_cost.toFixed(4),
      m.wholesale_ex_gst.toFixed(2),
      m.retail_inc_gst.toFixed(2),
      m.gst_component.toFixed(2),
      m.gross_profit_per_unit.toFixed(2),
      `${m.gross_margin_pct.toFixed(2)}%`,
      `${m.markup_pct.toFixed(2)}%`,
      m.projected_revenue_ex_gst.toFixed(2),
      m.projected_gross_profit.toFixed(2),
    ];
  });

  downloadTextFile(`${summary.shipment_ref}-Selling-Prices-Margins.csv`, buildCSV(headers, rows));
}

export function exportLandedCostReportPDF(params: {
  shipment: SFRecord;
  summary: ShipmentLandedCostSummary;
  lines: CalculatedLandedCostLine[];
  expenses: ShipmentExpense[];
  stageLabel: string;
}) {
  const { shipment, summary, lines, expenses, stageLabel } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  doc.setFillColor(15, 23, 42);
  doc.rect(12, 10, 273, 20, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('GLOBAL WAVES LIMITED — CONFIDENTIAL LANDED COST VALUATION', 16, 18.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Shipment: ${shipment.reference}  ·  Status: ${stageLabel}  ·  Qty Basis: ${summary.quantity_basis.toUpperCase()}  ·  Generated: ${new Date().toISOString().slice(0, 10)}`,
    16,
    25.5,
  );
  doc.setTextColor(15, 23, 42);

  // KPI strip
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.text(`Purchase Value (NZD): $${summary.total_final_purchase_nzd.toLocaleString('en-NZ', { minimumFractionDigits: 2 })}`, 14, 37);
  doc.text(`Allocated Expenses (NZD): $${summary.total_final_expenses_nzd.toLocaleString('en-NZ', { minimumFractionDigits: 2 })}`, 82, 37);
  doc.text(`Supplier Credits (NZD): -$${summary.total_credits_nzd.toLocaleString('en-NZ', { minimumFractionDigits: 2 })}`, 152, 37);
  doc.text(`Total Landed Cost (NZD): $${summary.total_final_landed_nzd.toLocaleString('en-NZ', { minimumFractionDigits: 2 })}`, 218, 37);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Recoverable GST (Excluded from Inventory Valuation): NZD $${summary.total_final_recoverable_gst_nzd.toFixed(2)}   |   Non-Recoverable GST (Included): NZD $${summary.total_final_non_recoverable_gst_nzd.toFixed(2)}   |   Expenses Recorded: ${expenses.length}`,
    14,
    42.5,
  );

  // Landscape table
  const cols = [
    { header: 'Internal SKU', width: 25, align: 'left' as const },
    { header: 'Product', width: 46, align: 'left' as const },
    { header: 'PO Ref', width: 22, align: 'left' as const },
    { header: 'Qty', width: 14, align: 'right' as const },
    { header: 'CBM', width: 14, align: 'right' as const },
    { header: 'Orig Unit', width: 20, align: 'right' as const },
    { header: 'FX', width: 13, align: 'right' as const },
    { header: 'Buy NZD', width: 18, align: 'right' as const },
    { header: 'Frt/u', width: 14, align: 'right' as const },
    { header: 'Duty/u', width: 14, align: 'right' as const },
    { header: 'Ins+Clr/u', width: 17, align: 'right' as const },
    { header: 'Trn+Oth/u', width: 17, align: 'right' as const },
    { header: 'Final/u', width: 19, align: 'right' as const },
    { header: 'Total NZD', width: 20, align: 'right' as const },
  ];

  let y = 47;
  const pageHeight = 196;
  const drawHead = () => {
    doc.setFillColor(241, 245, 249);
    doc.rect(12, y, 273, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    let x = 13;
    for (const c of cols) {
      doc.text(c.header, c.align === 'right' ? x + c.width - 1 : x + 0.5, y + 4.7, { align: c.align });
      x += c.width;
    }
    y += 7;
  };

  drawHead();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);

  lines.forEach((l, idx) => {
    if (y + 6 > pageHeight) {
      doc.addPage();
      y = 14;
      drawHead();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
    }
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(12, y, 273, 5.8, 'F');
    }
    const vals = [
      l.internal_sku,
      l.product_name,
      l.po_reference,
      String(l.applicable_qty),
      l.total_cbm.toFixed(2),
      `${l.original_currency} ${l.original_unit_price.toFixed(2)}`,
      l.final_fx_rate.toFixed(3),
      l.final_purchase_unit_cost_nzd.toFixed(2),
      l.freight_per_unit.toFixed(2),
      l.customs_duty_per_unit.toFixed(2),
      (l.insurance_per_unit + l.clearance_per_unit).toFixed(2),
      (l.transport_per_unit + l.other_per_unit).toFixed(2),
      l.final_landed_unit_cost.toFixed(2),
      l.total_final_landed_cost.toFixed(2),
    ];
    let x = 13;
    cols.forEach((c, ci) => {
      const text = String(vals[ci]).slice(0, Math.max(8, Math.floor(c.width * 0.6)));
      doc.text(text, c.align === 'right' ? x + c.width - 1 : x + 0.5, y + 4.1, { align: c.align });
      x += c.width;
    });
    y += 5.8;
  });

  doc.save(`${shipment.reference}-Landed-Cost-Report.pdf`);
}


