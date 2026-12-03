import JSZip from 'jszip';
import type { ContainerRecord, POLine, SFRecord, ShipmentAllocation, Supplier } from './types';

function xmlEscape(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(idx: number): string {
  let s = '';
  let n = idx;
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

type CellValue = string | number | boolean | null | undefined;

interface SheetSpec {
  name: string;
  rows: CellValue[][];
  colWidths?: number[];
}

function buildWorksheetXml(spec: SheetSpec): string {
  const colsXml = spec.colWidths
    ? `<cols>${spec.colWidths
        .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
        .join('')}</cols>`
    : '';

  const rowsXml = spec.rows
    .map((row, rIdx) => {
      const rowNum = rIdx + 1;
      const isHeader = rIdx === 0 || row[0] === 'SECTION' || row[0] === 'Container No';
      const cellsXml = row
        .map((val, cIdx) => {
          if (val === null || val === undefined || val === '') return '';
          const ref = `${colLetter(cIdx)}${rowNum}`;
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}" t="n"${isHeader ? ' s="1"' : ''}><v>${val}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"${isHeader ? ' s="1"' : ''}><is><t>${xmlEscape(val)}</t></is></c>`;
        })
        .filter(Boolean)
        .join('');
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
}

export async function generateXlsxWorkbook(sheets: SheetSpec[]): Promise<Uint8Array> {
  const zip = new JSZip();

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('\n  ')}
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  ${sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join('\n  ')}
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets
      .map(
        (s, i) =>
          `<sheet name="${xmlEscape(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join('\n    ')}
  </sheets>
</workbook>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;

  zip.file('[Content_Types].xml', contentTypes);
  zip.file('_rels/.rels', rootRels);
  zip.file('xl/_rels/workbook.xml.rels', workbookRels);
  zip.file('xl/workbook.xml', workbookXml);
  zip.file('xl/styles.xml', stylesXml);
  sheets.forEach((s, i) => {
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, buildWorksheetXml(s));
  });

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function buildDraftBillOfLadingXlsx(params: {
  shipment: SFRecord;
  supplier: Supplier | undefined;
  containers: ContainerRecord[];
  allocations: ShipmentAllocation[];
  poLines: POLine[];
  purchaseOrders: SFRecord[];
}): Promise<{ filename: string; bytes: Uint8Array; dataUrl: string; blNumber: string }> {
  const { shipment, supplier, containers, allocations, poLines, purchaseOrders } = params;
  const lineById = new Map(poLines.map((l) => [l.id, l]));
  const poById = new Map(purchaseOrders.map((p) => [p.id, p]));
  const containerById = new Map(containers.map((c) => [c.id, c]));

  const blNumber = shipment.draft_bl_number || `DRAFT-BL-${shipment.reference}`;
  const totalCartons = allocations.reduce((s, a) => s + a.cartons, 0);
  const totalCbm = allocations.reduce((s, a) => s + Number(a.cbm || 0), 0);
  const totalGrossKg = allocations.reduce((s, a) => s + Number(a.gross_kg || 0), 0);
  const totalNetKg = allocations.reduce((s, a) => s + Number(a.net_kg || 0), 0);

  const blRows: CellValue[][] = [
    ['DRAFT BILL OF LADING — GLOBAL WAVES LIMITED', '', '', 'STATUS: BOTH PARTIES CONFIRMED'],
    ['Generated By', 'SupplyFlow – Global Waves Limited', 'Generated At', new Date().toISOString()],
    ['Draft B/L Number', blNumber, 'Shipment Reference', shipment.reference],
    ['Shipper / Exporter', supplier?.name || 'Supplier', 'Shipper Country', supplier?.country || ''],
    ['Consignee / Importer', shipment.consignee || 'Global Waves Limited', 'Notify Party', shipment.notify_party || 'Global Waves Limited (Import Logistics)'],
    ['Vessel Name & Voyage', shipment.vessel || 'TBD', 'Estimated Time of Arrival (ETA)', shipment.eta || 'TBD'],
    ['Port of Loading (POL)', shipment.pol || 'Origin Port', 'Port of Discharge (POD)', shipment.pod || 'Auckland, NZ'],
    ['Importer Confirmation', shipment.importer_confirmed ? `Confirmed by ${shipment.importer_confirmed_by || 'Importer'} (${shipment.importer_confirmed_at || ''})` : 'Pending', 'Supplier Confirmation', shipment.supplier_confirmed ? `Confirmed by ${shipment.supplier_confirmed_by || 'Supplier'} (${shipment.supplier_confirmed_at || ''})` : 'Pending'],
    [],
    ['Container No', 'Size / Type', 'Booking No', 'Seal No', 'Cartons', 'Gross Weight (kg)', 'Net Weight (kg)', 'Volume (CBM)'],
    ...containers.map((c) => {
      const cAllocs = allocations.filter((a) => a.container_id === c.id);
      return [
        c.container_no,
        c.size,
        c.booking_no || '',
        c.seal_no || '',
        cAllocs.reduce((s, a) => s + a.cartons, 0),
        Number(cAllocs.reduce((s, a) => s + Number(a.gross_kg || 0), 0).toFixed(2)),
        Number(cAllocs.reduce((s, a) => s + Number(a.net_kg || 0), 0).toFixed(2)),
        Number(cAllocs.reduce((s, a) => s + Number(a.cbm || 0), 0).toFixed(4)),
      ];
    }),
    [],
    ['TOTAL DECLARED CARGO', `${containers.length} Container(s)`, '', '', totalCartons, Number(totalGrossKg.toFixed(2)), Number(totalNetKg.toFixed(2)), Number(totalCbm.toFixed(4))],
  ];

  const manifestRows: CellValue[][] = [
    ['Container No', 'PO Reference', 'Internal SKU', 'Supplier SKU', 'Product Description', 'Allocated Qty', 'Unit', 'Cartons', 'CBM', 'Gross Weight (kg)', 'Net Weight (kg)'],
    ...allocations.map((a) => {
      const l = lineById.get(a.po_line_id);
      const po = poById.get(a.po_id);
      const cnt = a.container_id ? containerById.get(a.container_id) : undefined;
      return [
        cnt?.container_no || (a.freight_mode === 'Air Freight' ? shipment.tracking_number || 'Air Freight' : a.container_id || 'Unassigned'),
        po?.reference || a.po_id,
        l?.internal_sku || '',
        l?.supplier_sku || '',
        l?.name || '',
        Number(a.allocated_qty),
        l?.unit || 'pcs',
        a.cartons,
        Number(Number(a.cbm).toFixed(4)),
        Number(Number(a.gross_kg).toFixed(2)),
        Number(Number(a.net_kg).toFixed(2)),
      ];
    }),
  ];

  const bytes = await generateXlsxWorkbook([
    { name: 'Draft Bill of Lading', rows: blRows, colWidths: [26, 32, 26, 32, 14, 18, 18, 16] },
    { name: 'Container Cargo Manifest', rows: manifestRows, colWidths: [18, 18, 18, 18, 36, 14, 10, 12, 12, 18, 18] },
  ]);

  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  const dataUrl = `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${btoa(binary)}`;
  const filename = `${shipment.reference}-Draft-Bill-of-Lading.xlsx`;
  return { filename, bytes, dataUrl, blNumber };
}

export function triggerBytesDownload(filename: string, bytes: Uint8Array, mimeType: string) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}
