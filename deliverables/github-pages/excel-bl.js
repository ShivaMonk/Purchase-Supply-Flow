import JSZip from 'https://esm.sh/jszip@3.10.1';

function xmlEscape(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(idx) {
  let s = '';
  let n = idx;
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

function buildWorksheetXml(spec) {
  const colsXml = spec.colWidths
    ? `<cols>${spec.colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const rowsXml = spec.rows
    .map((row, rIdx) => {
      const rowNum = rIdx + 1;
      const isHeader = rIdx === 0 || row[0] === 'Container No';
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
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${colsXml}<sheetData>${rowsXml}</sheetData></worksheet>`;
}

export async function buildDraftBillOfLadingXlsx({
  shipment,
  supplier,
  confirmation,
  containers = [],
  allocations = [],
  poLines = [],
  purchaseOrders = [],
  vesselMeta = {},
}) {
  const lineById = new Map(poLines.map(l => [l.id, l]));
  const poById = new Map(purchaseOrders.map(p => [p.id, p]));
  const cntById = new Map(containers.map(c => [c.id, c]));

  const blNumber = confirmation?.draft_bl_number || `DRAFT-BL-${shipment.reference}`;
  const totalCtns = allocations.reduce((s, a) => s + Number(a.cartons || 0), 0);
  const totalCbm = allocations.reduce((s, a) => s + Number(a.cbm || 0), 0);
  const totalGw = allocations.reduce((s, a) => s + Number(a.gross_kg || 0), 0);
  const totalNw = allocations.reduce((s, a) => s + Number(a.net_kg || 0), 0);

  const blRows = [
    ['DRAFT BILL OF LADING — GLOBAL WAVES LIMITED', '', '', 'STATUS: BOTH PARTIES CONFIRMED'],
    ['Draft B/L Number', blNumber, 'Shipment Reference', shipment.reference],
    ['Shipper / Exporter', supplier?.name || 'Supplier', 'Country', supplier?.country || ''],
    ['Consignee / Importer', confirmation?.consignee || 'Global Waves Limited', 'Notify Party', confirmation?.notify_party || 'Global Waves Limited'],
    ['Vessel Name & Voyage', vesselMeta?.vessel || 'TBD', 'ETA', vesselMeta?.eta || shipment.eta || 'TBD'],
    ['Port of Loading', vesselMeta?.pol || 'Origin Port', 'Port of Discharge', vesselMeta?.pod || 'Auckland, NZ'],
    ['Importer Confirmation', confirmation?.importer_confirmed ? `Confirmed by ${confirmation.importer_confirmed_by_name}` : 'Pending', 'Supplier Confirmation', confirmation?.supplier_confirmed ? `Confirmed by ${confirmation.supplier_confirmed_by_name}` : 'Pending'],
    [],
    ['Container No', 'Size / Type', 'Booking No', 'Seal No', 'Cartons', 'Gross Weight (kg)', 'Net Weight (kg)', 'CBM'],
    ...containers.map(c => {
      const cAllocs = allocations.filter(a => a.container_id === c.id);
      return [
        c.entry_key,
        c.data?.size || '',
        c.data?.booking || '',
        c.data?.seal || '',
        cAllocs.reduce((s, a) => s + Number(a.cartons || 0), 0),
        Number(cAllocs.reduce((s, a) => s + Number(a.gross_kg || 0), 0).toFixed(2)),
        Number(cAllocs.reduce((s, a) => s + Number(a.net_kg || 0), 0).toFixed(2)),
        Number(cAllocs.reduce((s, a) => s + Number(a.cbm || 0), 0).toFixed(4)),
      ];
    }),
    [],
    ['TOTAL DECLARED CARGO', `${containers.length} Container(s)`, '', '', totalCtns, Number(totalGw.toFixed(2)), Number(totalNw.toFixed(2)), Number(totalCbm.toFixed(4))],
  ];

  const manifestRows = [
    ['Container No', 'PO Reference', 'Internal SKU', 'Supplier SKU', 'Product Description', 'Allocated Qty', 'Unit', 'Cartons', 'CBM', 'Gross Weight (kg)', 'Net Weight (kg)'],
    ...allocations.map(a => {
      const l = lineById.get(a.po_line_id);
      const po = poById.get(a.po_id);
      const cnt = cntById.get(a.container_id);
      return [
        cnt?.entry_key || a.container_id,
        po?.reference || a.po_id,
        l?.internal_sku || '',
        l?.supplier_sku || '',
        l?.name || '',
        Number(a.allocated_qty),
        l?.unit || 'pcs',
        Number(a.cartons || 0),
        Number(Number(a.cbm || 0).toFixed(4)),
        Number(Number(a.gross_kg || 0).toFixed(2)),
        Number(Number(a.net_kg || 0).toFixed(2)),
      ];
    }),
  ];

  const sheets = [
    { name: 'Draft Bill of Lading', rows: blRows, colWidths: [26, 30, 24, 30, 12, 18, 18, 14] },
    { name: 'Container Cargo Manifest', rows: manifestRows, colWidths: [18, 18, 18, 18, 34, 14, 10, 12, 12, 18, 18] },
  ];

  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs></styleSheet>`);
  sheets.forEach((s, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, buildWorksheetXml(s)));

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const filename = `${shipment.reference}-Draft-Bill-of-Lading.xlsx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1200);
  return { filename, blNumber, size: blob.size };
}
