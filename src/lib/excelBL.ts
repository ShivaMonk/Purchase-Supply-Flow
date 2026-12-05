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
type RowKind = 'title' | 'section' | 'header' | 'kv' | 'table' | 'total' | 'blank';

interface StyledRow {
  cells: CellValue[];
  kind?: RowKind;
  height?: number;
}

type SheetRow = CellValue[] | StyledRow;

interface SheetSpec {
  name: string;
  rows: SheetRow[];
  colWidths?: number[];
}

function normalizeRow(row: SheetRow, rIdx: number): StyledRow {
  if (Array.isArray(row)) {
    const isHeader = rIdx === 0 || row[0] === 'SECTION' || row[0] === 'Container No';
    return { cells: row, kind: isHeader ? 'header' : 'table' };
  }
  return row;
}

function resolveCellStyle(kind: RowKind | undefined, cIdx: number, isNumeric: boolean): number {
  switch (kind) {
    case 'title':
      return 1;
    case 'section':
      return 2;
    case 'header':
      return 3;
    case 'total':
      return isNumeric ? 5 : 4;
    case 'kv':
      // Even columns (0, 2, 4...) are field labels; odd columns (1, 3, 5...) are values
      return cIdx % 2 === 0 ? 3 : isNumeric ? 7 : 6;
    case 'table':
      return isNumeric ? 7 : 6;
    case 'blank':
    default:
      return 0;
  }
}

function buildWorksheetXml(spec: SheetSpec): string {
  const colsXml = spec.colWidths
    ? `<cols>${spec.colWidths
        .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
        .join('')}</cols>`
    : '';

  const rowsXml = spec.rows
    .map((rawRow, rIdx) => {
      const row = normalizeRow(rawRow, rIdx);
      const rowNum = rIdx + 1;
      const htAttr = row.height ? ` ht="${row.height}" customHeight="1"` : '';
      if (row.kind === 'blank' || row.cells.length === 0) {
        return `<row r="${rowNum}"${htAttr}/>`;
      }
      const cellsXml = row.cells
        .map((val, cIdx) => {
          const isEmpty = val === null || val === undefined || val === '';
          // Keep styled fill across full title/section/header/total rows even on empty filler cells
          if (isEmpty && row.kind !== 'title' && row.kind !== 'section' && row.kind !== 'total') {
            return '';
          }
          const ref = `${colLetter(cIdx)}${rowNum}`;
          const isNum = typeof val === 'number' && Number.isFinite(val);
          const styleIdx = resolveCellStyle(row.kind, cIdx, isNum);
          if (isEmpty) {
            return `<c r="${ref}" s="${styleIdx}"/>`;
          }
          if (isNum) {
            return `<c r="${ref}" t="n" s="${styleIdx}"><v>${val}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t>${xmlEscape(val)}</t></is></c>`;
        })
        .filter(Boolean)
        .join('');
      return `<row r="${rowNum}"${htAttr}>${cellsXml}</row>`;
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

  // Styles:
  // 0: default
  // 1: title banner (white bold on navy #0F172A)
  // 2: section header (bold #0F172A on light blue #DBEAFE)
  // 3: label / column header (bold #1E293B on slate #E2E8F0 with thin border)
  // 4: totals text (bold #0F172A on #F1F5F9 with top/bottom border)
  // 5: totals numeric (bold #0F172A on #F1F5F9, right aligned)
  // 6: body text with thin border & wrap
  // 7: body numeric with thin border, right aligned
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="4">
    <font><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E293B"/><name val="Calibri"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FF94A3B8"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="medium"><color rgb="FF0F172A"/></top>
      <bottom style="medium"><color rgb="FF0F172A"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="8">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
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

interface NormalizedContainerRow {
  id: string;
  containerNo: string;
  sizeType: string;
  sealNo: string;
  bookingRef: string;
  blNo: string;
  maxKg: number | '';
  maxCbm: number | '';
  units: number;
  cartons: number;
  grossKg: number;
  netKg: number;
  cbm: number;
  weightUtilPct: string;
  cbmUtilPct: string;
  poRefs: string;
  hsCodes: string;
  cargoSummary: string;
}

export async function buildDraftBillOfLadingXlsx(params: {
  shipment: SFRecord;
  supplier: Supplier | undefined;
  suppliers?: Supplier[];
  containers: ContainerRecord[];
  allocations: ShipmentAllocation[];
  poLines: POLine[];
  purchaseOrders: SFRecord[];
}): Promise<{ filename: string; bytes: Uint8Array; dataUrl: string; blNumber: string }> {
  const { shipment, supplier, suppliers = [], containers, allocations, poLines, purchaseOrders } = params;
  const lineById = new Map(poLines.map((l) => [l.id, l]));
  const poById = new Map(purchaseOrders.map((p) => [p.id, p]));
  const containerById = new Map(containers.map((c) => [c.id, c]));
  const supplierById = new Map<string, Supplier>(suppliers.map((s) => [s.id, s]));
  if (supplier) supplierById.set(supplier.id, supplier);

  const primarySupplier = supplier || supplierById.get(shipment.supplier_id);
  const isAirFreight = shipment.freight_mode === 'Air Freight';
  const blNumber = shipment.draft_bl_number || `DRAFT-BL-${shipment.reference}`;
  const bookingRef = shipment.booking_ref || shipment.reference;
  const consigneeName = shipment.consignee?.trim() || 'Global Waves Limited';
  const notifyPartyName = shipment.notify_party?.trim() || 'Global Waves Limited (Import Logistics)';
  const finalDestination = shipment.final_destination?.trim() || shipment.pod || 'Auckland, NZ';
  const bothConfirmed = Boolean(shipment.importer_confirmed && shipment.supplier_confirmed);

  // Collect all involved shippers (primary + any multi-supplier allocations)
  const extraSupplierIds = new Set<string>();
  (shipment.multi_supplier_ids || []).forEach((sid) => {
    if (sid && sid !== shipment.supplier_id) extraSupplierIds.add(sid);
  });
  allocations.forEach((a) => {
    const po = poById.get(a.po_id);
    const sid = a.supplier_id || po?.supplier_id;
    if (sid && sid !== shipment.supplier_id) extraSupplierIds.add(sid);
  });
  const additionalShippersText = Array.from(extraSupplierIds)
    .map((sid) => {
      const s = supplierById.get(sid);
      return s ? `${s.name}${s.country ? ` (${s.country})` : ''}${s.email ? ` · ${s.email}` : ''}` : sid;
    })
    .join('; ');

  const linkedPoRefs = Array.from(
    new Set(allocations.map((a) => poById.get(a.po_id)?.reference || a.po_id).filter(Boolean)),
  ).join(', ');

  // Build normalized container rows so single-container shipments with null container_id
  // and Air Freight / no-container shipments always display complete Container Details.
  const summarizeContainer = (
    id: string,
    containerNo: string,
    sizeType: string,
    sealNo: string,
    cntBookingRef: string,
    cntBlNo: string,
    maxKgVal: number | undefined,
    maxCbmVal: number | undefined,
    cAllocs: ShipmentAllocation[],
  ): NormalizedContainerRow => {
    const units = cAllocs.reduce((s, a) => s + Number(a.allocated_qty || 0), 0);
    const cartons = cAllocs.reduce((s, a) => s + Number(a.cartons || 0), 0);
    const grossKg = Number(cAllocs.reduce((s, a) => s + Number(a.gross_kg || 0), 0).toFixed(2));
    const netKg = Number(cAllocs.reduce((s, a) => s + Number(a.net_kg || 0), 0).toFixed(2));
    const cbm = Number(cAllocs.reduce((s, a) => s + Number(a.cbm || 0), 0).toFixed(4));
    const maxKg = typeof maxKgVal === 'number' && maxKgVal > 0 ? maxKgVal : '';
    const maxCbm = typeof maxCbmVal === 'number' && maxCbmVal > 0 ? maxCbmVal : '';
    const weightUtilPct = typeof maxKg === 'number' ? `${((grossKg / maxKg) * 100).toFixed(1)}%` : '—';
    const cbmUtilPct = typeof maxCbm === 'number' ? `${((cbm / maxCbm) * 100).toFixed(1)}%` : '—';
    const poRefs = Array.from(new Set(cAllocs.map((a) => poById.get(a.po_id)?.reference || a.po_id).filter(Boolean))).join(', ');
    const hsCodes = Array.from(
      new Set(cAllocs.map((a) => lineById.get(a.po_line_id)?.hs_code?.trim()).filter(Boolean)),
    ).join(', ');
    const productNames = Array.from(
      new Set(cAllocs.map((a) => lineById.get(a.po_line_id)?.name?.trim()).filter(Boolean)),
    );
    const cargoSummary =
      productNames.length > 0
        ? `${productNames.slice(0, 4).join(', ')}${productNames.length > 4 ? ` (+${productNames.length - 4} more)` : ''}${
            hsCodes ? ` | HS: ${hsCodes}` : ''
          }`
        : '—';

    return {
      id,
      containerNo,
      sizeType,
      sealNo,
      bookingRef: cntBookingRef,
      blNo: cntBlNo,
      maxKg,
      maxCbm,
      units,
      cartons,
      grossKg,
      netKg,
      cbm,
      weightUtilPct,
      cbmUtilPct,
      poRefs: poRefs || '—',
      hsCodes: hsCodes || '—',
      cargoSummary,
    };
  };

  const containerRows: NormalizedContainerRow[] = [];
  if (containers.length > 0) {
    const matchedAllocIds = new Set<string>();
    containers.forEach((c) => {
      const cAllocs = allocations.filter((a) =>
        containers.length === 1 ? a.container_id === c.id || !a.container_id : a.container_id === c.id,
      );
      cAllocs.forEach((a) => matchedAllocIds.add(a.id));
      containerRows.push(
        summarizeContainer(
          c.id,
          c.container_no || shipment.reference,
          c.container_type || c.size || shipment.container_type || 'Container',
          c.seal_no || (containers.length === 1 ? shipment.seal_no || '' : ''),
          c.booking_no || bookingRef,
          c.bill_of_lading || shipment.bill_of_lading || blNumber,
          c.max_kg || shipment.max_kg,
          c.max_cbm || shipment.max_cbm,
          cAllocs,
        ),
      );
    });
    const unassignedAllocs = allocations.filter((a) => !matchedAllocIds.has(a.id));
    if (unassignedAllocs.length > 0) {
      containerRows.push(
        summarizeContainer(
          'unassigned',
          isAirFreight ? shipment.tracking_number || 'Air Freight' : 'Unassigned Container',
          isAirFreight ? 'Air Freight' : shipment.container_type || 'Unassigned',
          shipment.seal_no || '',
          bookingRef,
          shipment.bill_of_lading || blNumber,
          shipment.max_kg,
          shipment.max_cbm,
          unassignedAllocs,
        ),
      );
    }
  } else {
    containerRows.push(
      summarizeContainer(
        'primary',
        isAirFreight
          ? shipment.tracking_number || shipment.flight_number || `${shipment.reference} (Air)`
          : shipment.reference,
        isAirFreight ? 'Air Freight' : shipment.container_type || 'Container',
        shipment.seal_no || '',
        bookingRef,
        shipment.bill_of_lading || blNumber,
        shipment.max_kg,
        shipment.max_cbm,
        allocations,
      ),
    );
  }

  const totalUnits = allocations.reduce((s, a) => s + Number(a.allocated_qty || 0), 0);
  const totalCartons = allocations.reduce((s, a) => s + Number(a.cartons || 0), 0);
  const totalCbm = Number(allocations.reduce((s, a) => s + Number(a.cbm || 0), 0).toFixed(4));
  const totalGrossKg = Number(allocations.reduce((s, a) => s + Number(a.gross_kg || 0), 0).toFixed(2));
  const totalNetKg = Number(allocations.reduce((s, a) => s + Number(a.net_kg || 0), 0).toFixed(2));

  const generatedAt = new Date().toISOString();
  const vesselOrFlight = isAirFreight
    ? [shipment.carrier_name, shipment.flight_number].filter(Boolean).join(' / ') || 'TBD'
    : shipment.vessel || 'TBD';
  const voyageOrAwb = isAirFreight
    ? shipment.tracking_number || 'Pending AWB'
    : shipment.voyage || 'TBD';

  const padRow = (cells: CellValue[], width: number): CellValue[] => {
    const out = [...cells];
    while (out.length < width) out.push('');
    return out;
  };

  // =========================================================================
  // SHEET 1: DRAFT BILL OF LADING (Shipper, Consignee, Notify Party, Routing, Containers)
  // =========================================================================
  const BL_COLS = 12;
  const blRows: StyledRow[] = [
    {
      kind: 'title',
      height: 28,
      cells: padRow(
        [
          'DRAFT BILL OF LADING — GLOBAL WAVES LIMITED',
          '',
          '',
          bothConfirmed ? 'STATUS: BOTH PARTIES CONFIRMED' : `STATUS: ${shipment.status || 'DRAFT'}`,
        ],
        BL_COLS,
      ),
    },
    {
      kind: 'kv',
      cells: [
        'Draft B/L Number',
        blNumber,
        'Shipment Reference',
        shipment.reference,
        'B/L Number',
        shipment.bill_of_lading || 'Pending Final B/L',
      ],
    },
    {
      kind: 'kv',
      cells: [
        'Generated By',
        'SupplyFlow – Global Waves Limited',
        'Generated At (UTC)',
        generatedAt,
        'Workflow Status',
        shipment.status || 'Confirmed',
      ],
    },
    { kind: 'blank', cells: [] },

    // SECTION 1: SHIPPER INFORMATION
    { kind: 'section', height: 22, cells: padRow(['1. SHIPPER INFORMATION'], BL_COLS) },
    {
      kind: 'kv',
      cells: [
        'Shipper / Exporter Name',
        primarySupplier?.name || 'Supplier',
        'Shipper Country / Origin',
        primarySupplier?.country || '—',
        'Shipper Contact Email',
        primarySupplier?.email || '—',
      ],
    },
    {
      kind: 'kv',
      cells: [
        'Shipper Reference ID',
        shipment.supplier_id || '—',
        'Booking Reference',
        bookingRef,
        'Shipping Method',
        shipment.shipping_method || (isAirFreight ? 'Air Freight' : 'Sea Freight (FCL)'),
      ],
    },
    {
      kind: 'kv',
      cells: [
        'Shipping Line / Carrier',
        shipment.shipping_line || shipment.carrier_name || '—',
        'Freight Forwarder',
        shipment.freight_forwarder || '—',
        'Incoterms',
        shipment.incoterms || 'FOB',
      ],
    },
    ...(additionalShippersText
      ? [
          {
            kind: 'kv' as const,
            cells: ['Additional Shipper(s)', additionalShippersText],
          },
        ]
      : []),
    { kind: 'blank', cells: [] },

    // SECTION 2: CONSIGNEE INFORMATION
    { kind: 'section', height: 22, cells: padRow(['2. CONSIGNEE INFORMATION'], BL_COLS) },
    {
      kind: 'kv',
      cells: [
        'Consignee / Importer',
        consigneeName,
        'Final Delivery Destination',
        finalDestination,
        'Importer Confirmation',
        shipment.importer_confirmed
          ? `Confirmed by ${shipment.importer_confirmed_by || 'Importer'}${
              shipment.importer_confirmed_at ? ` (${shipment.importer_confirmed_at})` : ''
            }`
          : 'Pending',
      ],
    },
    { kind: 'blank', cells: [] },

    // SECTION 3: NOTIFY PARTY INFORMATION
    { kind: 'section', height: 22, cells: padRow(['3. NOTIFY PARTY INFORMATION'], BL_COLS) },
    {
      kind: 'kv',
      cells: [
        'Notify Party',
        notifyPartyName,
        'Port of Discharge (POD)',
        shipment.pod || 'Auckland, NZ',
        'Supplier Confirmation',
        shipment.supplier_confirmed
          ? `Confirmed by ${shipment.supplier_confirmed_by || 'Supplier'}${
              shipment.supplier_confirmed_at ? ` (${shipment.supplier_confirmed_at})` : ''
            }`
          : 'Pending',
      ],
    },
    { kind: 'blank', cells: [] },

    // SECTION 4: VESSEL / VOYAGE & ROUTING DETAILS
    { kind: 'section', height: 22, cells: padRow(['4. VESSEL, VOYAGE & ROUTING DETAILS'], BL_COLS) },
    {
      kind: 'kv',
      cells: [
        'Freight Mode',
        shipment.freight_mode || 'Container',
        'Container / Load Type',
        shipment.container_type || containers[0]?.container_type || containers[0]?.size || (isAirFreight ? 'Air Freight' : 'Container'),
        isAirFreight ? 'Air Carrier / Flight' : 'Vessel Name',
        vesselOrFlight,
      ],
    },
    {
      kind: 'kv',
      cells: [
        isAirFreight ? 'AWB / Tracking No.' : 'Voyage No.',
        voyageOrAwb,
        'Port of Loading (POL)',
        shipment.pol || 'Origin Port',
        'Port of Discharge (POD)',
        shipment.pod || 'Auckland, NZ',
      ],
    },
    {
      kind: 'kv',
      cells: [
        'ETD (Estimated Departure)',
        shipment.etd || 'TBD',
        'ATD (Actual Departure)',
        shipment.atd || '—',
        'ETA (Estimated Arrival)',
        shipment.eta || 'TBD',
      ],
    },
    {
      kind: 'kv',
      cells: [
        'Vessel IMO / MMSI',
        [shipment.vessel_imo ? `IMO ${shipment.vessel_imo}` : '', shipment.vessel_mmsi ? `MMSI ${shipment.vessel_mmsi}` : '']
          .filter(Boolean)
          .join(' / ') || '—',
        'Linked PO Reference(s)',
        linkedPoRefs || '—',
        'Freight Cost',
        shipment.freight_cost ? `${shipment.currency || 'USD'} ${shipment.freight_cost}` : '—',
      ],
    },
    ...(shipment.details
      ? [
          {
            kind: 'kv' as const,
            cells: ['Shipping / Booking Notes', shipment.details],
          },
        ]
      : []),
    { kind: 'blank', cells: [] },

    // SECTION 5: CONTAINER DETAILS
    { kind: 'section', height: 22, cells: padRow(['5. CONTAINER DETAILS'], BL_COLS) },
    {
      kind: 'header',
      height: 22,
      cells: [
        'Container No',
        'Size / Type',
        'Seal No',
        'Booking Ref',
        'Max Payload (kg)',
        'Max Volume (CBM)',
        'Total Units',
        'Cartons',
        'Gross Weight (kg)',
        'Net Weight (kg)',
        'Volume (CBM)',
        'Cargo Summary / HS Codes',
      ],
    },
    ...containerRows.map((c) => ({
      kind: 'table' as const,
      cells: [
        c.containerNo,
        c.sizeType,
        c.sealNo,
        c.bookingRef,
        c.maxKg,
        c.maxCbm,
        c.units,
        c.cartons,
        c.grossKg,
        c.netKg,
        c.cbm,
        c.cargoSummary,
      ],
    })),
    {
      kind: 'total',
      height: 22,
      cells: [
        'TOTAL DECLARED CARGO',
        `${containerRows.length} ${isAirFreight ? 'Consignment(s)' : 'Container(s)'}`,
        '',
        bookingRef,
        '',
        '',
        totalUnits,
        totalCartons,
        totalGrossKg,
        totalNetKg,
        totalCbm,
        linkedPoRefs ? `POs: ${linkedPoRefs}` : '',
      ],
    },
  ];

  // =========================================================================
  // SHEET 2: CONTAINER DETAILS (Flat table with Shipper / Consignee / Notify Party)
  // =========================================================================
  const containerDetailRows: StyledRow[] = [
    {
      kind: 'title',
      height: 26,
      cells: padRow([`CONTAINER DETAILS — ${blNumber} (${shipment.reference})`], 23),
    },
    {
      kind: 'header',
      height: 22,
      cells: [
        'Container No',
        'Size / Type',
        'Seal No',
        'Booking Ref',
        'B/L Number',
        'Shipper',
        'Shipper Country',
        'Consignee',
        'Notify Party',
        'POL',
        'POD',
        'Vessel / Flight',
        'Voyage / Tracking',
        'Max Payload (kg)',
        'Max Volume (CBM)',
        'Loaded Units',
        'Cartons',
        'Gross Weight (kg)',
        'Net Weight (kg)',
        'Volume (CBM)',
        'Weight Util (%)',
        'Volume Util (%)',
        'PO References',
      ],
    },
    ...containerRows.map((c) => ({
      kind: 'table' as const,
      cells: [
        c.containerNo,
        c.sizeType,
        c.sealNo,
        c.bookingRef,
        c.blNo,
        primarySupplier?.name || 'Supplier',
        primarySupplier?.country || '',
        consigneeName,
        notifyPartyName,
        shipment.pol || 'Origin Port',
        shipment.pod || 'Auckland, NZ',
        vesselOrFlight,
        voyageOrAwb,
        c.maxKg,
        c.maxCbm,
        c.units,
        c.cartons,
        c.grossKg,
        c.netKg,
        c.cbm,
        c.weightUtilPct,
        c.cbmUtilPct,
        c.poRefs,
      ],
    })),
    {
      kind: 'total',
      height: 22,
      cells: [
        'TOTAL',
        `${containerRows.length} ${isAirFreight ? 'Consignment(s)' : 'Container(s)'}`,
        '',
        bookingRef,
        blNumber,
        primarySupplier?.name || 'Supplier',
        primarySupplier?.country || '',
        consigneeName,
        notifyPartyName,
        shipment.pol || '',
        shipment.pod || '',
        vesselOrFlight,
        voyageOrAwb,
        '',
        '',
        totalUnits,
        totalCartons,
        totalGrossKg,
        totalNetKg,
        totalCbm,
        '',
        '',
        linkedPoRefs || '',
      ],
    },
  ];

  // =========================================================================
  // SHEET 3: CONTAINER CARGO MANIFEST (SKU-level packing breakdown)
  // =========================================================================
  const manifestRows: StyledRow[] = [
    {
      kind: 'title',
      height: 26,
      cells: padRow([`CONTAINER CARGO MANIFEST — ${blNumber} (${shipment.reference})`], 15),
    },
    {
      kind: 'header',
      height: 22,
      cells: [
        'Container No',
        'Seal No',
        'Shipper / Supplier',
        'PO Reference',
        'Internal SKU',
        'Supplier SKU',
        'Product Description',
        'HS Code',
        'Country of Origin',
        'Allocated Qty',
        'Unit',
        'Cartons',
        'Gross Weight (kg)',
        'Net Weight (kg)',
        'Volume (CBM)',
      ],
    },
    ...allocations.map((a) => {
      const l = lineById.get(a.po_line_id);
      const po = poById.get(a.po_id);
      const cnt = a.container_id
        ? containerById.get(a.container_id)
        : containers.length === 1
        ? containers[0]
        : undefined;
      const allocSup = supplierById.get(a.supplier_id || po?.supplier_id || shipment.supplier_id);
      return {
        kind: 'table' as const,
        cells: [
          cnt?.container_no ||
            (a.freight_mode === 'Air Freight' || isAirFreight
              ? shipment.tracking_number || 'Air Freight'
              : a.container_id || shipment.reference),
          cnt?.seal_no || shipment.seal_no || '',
          allocSup?.name || primarySupplier?.name || 'Supplier',
          po?.reference || a.po_id,
          l?.internal_sku || '',
          l?.supplier_sku || '',
          l?.name || '',
          l?.hs_code || '',
          l?.country_of_origin || allocSup?.country || '',
          Number(a.allocated_qty || 0),
          l?.unit || 'pcs',
          Number(a.cartons || 0),
          Number(Number(a.gross_kg || 0).toFixed(2)),
          Number(Number(a.net_kg || 0).toFixed(2)),
          Number(Number(a.cbm || 0).toFixed(4)),
        ],
      };
    }),
    {
      kind: 'total',
      height: 22,
      cells: [
        'TOTAL',
        '',
        '',
        `${allocations.length} Line(s)`,
        '',
        '',
        '',
        '',
        '',
        totalUnits,
        '',
        totalCartons,
        totalGrossKg,
        totalNetKg,
        totalCbm,
      ],
    },
  ];

  const bytes = await generateXlsxWorkbook([
    {
      name: 'Draft Bill of Lading',
      rows: blRows,
      colWidths: [26, 30, 26, 30, 24, 28, 14, 12, 18, 18, 16, 40],
    },
    {
      name: 'Container Details',
      rows: containerDetailRows,
      colWidths: [20, 16, 16, 18, 22, 26, 18, 26, 28, 18, 18, 20, 18, 16, 16, 14, 12, 16, 16, 14, 14, 14, 24],
    },
    {
      name: 'Container Cargo Manifest',
      rows: manifestRows,
      colWidths: [20, 16, 26, 18, 18, 18, 36, 14, 18, 14, 10, 12, 18, 18, 14],
    },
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
