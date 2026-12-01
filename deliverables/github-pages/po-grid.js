import { calculateFreightConsolidationSummary, calculateLineMetrics, formatPlainScaled, moneyText, summarizePOLines } from './calculations.js';
import { exportCommercialInvoicePDF, exportPackingListPDF, exportPOLinesCSV } from './exports.js';

export function mountPOGrid({
  root,
  po,
  supplier,
  lines,
  staff,
  canConfirm,
  db,
  checked,
  action,
  note,
  esc,
  onReload,
}) {
  const PAGE_SIZE = 50;
  let currentPage = 0;
  let filterTerm = '';
  const selectedIds = new Set();
  let freightPanelOpen = false;
  let freightMode = 'Container';

  function filteredLines() {
    const t = filterTerm.toLowerCase().trim();
    if (!t) return lines;
    return lines.filter(l =>
      [l.internal_sku, l.supplier_sku, l.name, l.source_rfq_ref].some(v => String(v || '').toLowerCase().includes(t))
    );
  }

  function render() {
    const filtered = filteredLines();
    const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (currentPage >= pageCount) currentPage = pageCount - 1;
    const slice = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
    const summary = summarizePOLines(lines);
    const selected = lines.filter(l => selectedIds.has(l.id));
    const exportLines = selected.length ? selected : lines;
    const freightLines = selected.length ? selected : lines;
    const cargo = calculateFreightConsolidationSummary(freightLines);

    root.innerHTML = `
      <div class="head">
        <div>
          <h3>PO Product Lines (${lines.length} lines · Supports 100+ lines)</h3>
          <p class="mono">
            Total: ${moneyText(summary.totalAmountCents, po.currency)} ·
            Qty: ${summary.totalQty} ·
            Cartons: ${summary.totalCartons} ·
            CBM: ${formatPlainScaled(summary.totalCbmScaled4, 4)} ·
            GW: ${formatPlainScaled(summary.totalGrossKgScaled2, 2)} kg
          </p>
        </div>
        <div class="toolbar">
          <button type="button" id="po-csv">Export ${selected.length ? `Selected (${selected.length})` : 'All'} CSV</button>
          <button type="button" id="po-ci">Commercial Invoice PDF</button>
          <button type="button" id="po-pl">Packing List PDF</button>
          ${staff && lines.length ? `<button type="button" class="primary" id="po-consolidate-freight">Consolidate to Container / Air Freight (${freightLines.length})</button>` : ''}
        </div>
      </div>
      ${freightPanelOpen && staff ? `
        <form id="po-freight-form" class="panel" style="margin-bottom:12px">
          <div class="head">
            <div>
              <h3>Consolidate ${freightLines.length} PO Item(s) to Container or Air Freight</h3>
              <p class="mono">
                Auto Cargo Calculation: <b>${cargo.totalUnits}</b> units ·
                <b>${cargo.totalCartons}</b> cartons ·
                <b>${cargo.grossKgText}</b> kg GW / ${cargo.netKgText} kg NW ·
                <b>${cargo.cbmText}</b> CBM
                ${freightMode === 'Air Freight' ? ` · Volumetric ${cargo.volumetricKgText} kg · Chargeable <b>${cargo.chargeableKgText}</b> kg` : ''}
              </p>
            </div>
            <button type="button" id="po-freight-cancel">Close</button>
          </div>
          <div class="row">
            <label>Freight Mode
              <select name="freight_mode" id="po-freight-mode">
                <option value="Container" ${freightMode === 'Container' ? 'selected' : ''}>Sea Container</option>
                <option value="Air Freight" ${freightMode === 'Air Freight' ? 'selected' : ''}>Air Freight</option>
              </select>
            </label>
            <label>New Shipment Ref<input name="reference" required placeholder="${freightMode === 'Air Freight' ? 'SHP-2026-AIR-01' : 'SHP-2026-SEA-01'}"></label>
            <label>Shipment Title<input name="title" required value="${esc(po.title)} (${freightMode})"></label>
          </div>
          <div class="row">
            ${freightMode === 'Container' ? `
              <label>Container No.<input name="container_no" required placeholder="MSCU9011223"></label>
              <label>Container Size<select name="container_size"><option>40HQ</option><option>40GP</option><option>20GP</option><option>45HQ</option></select></label>
              <label>Vessel Name<input name="vessel_name" placeholder="Maersk Tasman"></label>
            ` : `
              <label>Air Carrier Name<input name="carrier_name" required placeholder="Air New Zealand Cargo"></label>
              <label>Tracking No. / AWB<input name="tracking_number" required placeholder="AWB-086-77492011"></label>
              <label>Flight No.<input name="flight_number" placeholder="NZ1088"></label>
            `}
            <label>ETA<input type="date" name="eta"></label>
          </div>
          <div class="row">
            <label>Origin (POL / Airport)<input name="pol" value="${esc(po.pol || '')}" placeholder="Ningbo / PVG"></label>
            <label>Destination (POD / Airport)<input name="pod" value="${esc(po.pod || 'Auckland, NZ')}" placeholder="Auckland, NZ"></label>
          </div>
          <button type="submit" class="primary">Confirm Consolidation to ${freightMode}</button>
        </form>
      ` : ''}
      <div class="toolbar">
        <input id="po-filter" value="${esc(filterTerm)}" placeholder="Filter 100+ lines by Internal SKU, Supplier SKU, or name" style="max-width:360px">
        <button type="button" id="po-sel-page">Select page (${slice.length})</button>
        <button type="button" id="po-sel-all">Select all (${filtered.length})</button>
        <button type="button" id="po-clear">Clear</button>
        ${canConfirm ? `<button type="button" class="primary" id="po-confirm" ${selected.length ? '' : 'disabled'}>${staff ? 'Importer Confirm Selected' : 'Supplier Confirm Selected'} (${selected.length})</button>` : ''}
      </div>
      <div class="panel">
        <table>
          <thead>
            <tr>
              <th><input type="checkbox" id="po-master-cb" ${slice.length && slice.every(l => selectedIds.has(l.id)) ? 'checked' : ''}></th>
              <th>#</th>
              <th>Internal SKU</th>
              <th>Supplier SKU</th>
              <th>Product</th>
              <th class="num">Qty</th>
              <th class="num">Unit Price</th>
              <th class="num">Total</th>
              <th class="num">Ctns</th>
              <th class="num">CBM</th>
              <th class="num">GW kg</th>
              <th>Supplier</th>
              <th>Importer</th>
            </tr>
          </thead>
          <tbody>
            ${slice.map(l => {
              const m = calculateLineMetrics(l);
              return `
                <tr>
                  <td><input type="checkbox" data-line-cb="${l.id}" ${selectedIds.has(l.id) ? 'checked' : ''}></td>
                  <td class="mono">${l.line_no}</td>
                  <td class="mono"><b>${esc(l.internal_sku)}</b></td>
                  <td class="mono">${esc(l.supplier_sku || '—')}</td>
                  <td>${esc(l.name)}${l.source_rfq_ref ? `<br><small>${esc(l.source_rfq_ref)}</small>` : ''}</td>
                  <td class="num mono">${esc(l.quantity)} ${esc(l.unit)}</td>
                  <td class="num mono">${Number(l.unit_price).toFixed(2)}</td>
                  <td class="num mono">${moneyText(m.lineTotalCents, po.currency)}</td>
                  <td class="num mono">${m.cartons}</td>
                  <td class="num mono">${m.cbmText}</td>
                  <td class="num mono">${m.grossKgText}</td>
                  <td>${l.supplier_confirmed ? '<span class="status-ok">Confirmed</span>' : '<span class="status-warn">Pending</span>'}</td>
                  <td>${l.importer_confirmed ? '<span class="status-ok">Confirmed</span>' : '<span class="status-warn">Pending</span>'}</td>
                </tr>`;
            }).join('') || '<tr><td colspan="13">No PO lines yet.</td></tr>'}
          </tbody>
        </table>
      </div>
      ${pageCount > 1 ? `
        <div class="toolbar">
          <button type="button" id="po-prev" ${currentPage === 0 ? 'disabled' : ''}>Previous</button>
          <span class="mono">Page ${currentPage + 1} of ${pageCount}</span>
          <button type="button" id="po-next" ${currentPage >= pageCount - 1 ? 'disabled' : ''}>Next</button>
        </div>` : ''}
    `;

    root.querySelector('#po-filter').oninput = e => { filterTerm = e.target.value; currentPage = 0; render(); };
    root.querySelector('#po-prev')?.addEventListener('click', () => { currentPage--; render(); });
    root.querySelector('#po-next')?.addEventListener('click', () => { currentPage++; render(); });

    root.querySelector('#po-consolidate-freight')?.addEventListener('click', () => {
      freightPanelOpen = !freightPanelOpen;
      render();
    });
    root.querySelector('#po-freight-cancel')?.addEventListener('click', () => {
      freightPanelOpen = false;
      render();
    });
    root.querySelector('#po-freight-mode')?.addEventListener('change', e => {
      freightMode = e.target.value;
      render();
    });
    root.querySelector('#po-freight-form')?.addEventListener('submit', action(async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const items = freightLines.map(l => ({ po_line_id: l.id, quantity: Number(l.quantity) }));
      await checked(db.rpc('sf22_consolidate_po_items_to_freight', {
        p_freight_mode: fd.get('freight_mode'),
        p_supplier_id: po.supplier_id,
        p_new_reference: String(fd.get('reference') || '').trim(),
        p_new_title: String(fd.get('title') || '').trim(),
        p_eta: fd.get('eta') || null,
        p_pol: String(fd.get('pol') || '').trim(),
        p_pod: String(fd.get('pod') || '').trim(),
        p_vessel_name: String(fd.get('vessel_name') || '').trim(),
        p_container_no: String(fd.get('container_no') || '').trim(),
        p_container_size: String(fd.get('container_size') || '40HQ').trim(),
        p_carrier_name: String(fd.get('carrier_name') || '').trim(),
        p_tracking_number: String(fd.get('tracking_number') || '').trim(),
        p_flight_number: String(fd.get('flight_number') || '').trim(),
        p_items: items,
      }));
      freightPanelOpen = false;
      note(`Consolidated ${items.length} PO line(s) into ${fd.get('freight_mode')} ${fd.get('reference')}.`);
      if (onReload) await onReload();
    }));

    root.querySelector('#po-master-cb').onchange = e => {
      if (e.target.checked) slice.forEach(l => selectedIds.add(l.id));
      else slice.forEach(l => selectedIds.delete(l.id));
      render();
    };
    root.querySelector('#po-sel-page').onclick = () => { slice.forEach(l => selectedIds.add(l.id)); render(); };
    root.querySelector('#po-sel-all').onclick = () => { filtered.forEach(l => selectedIds.add(l.id)); render(); };
    root.querySelector('#po-clear').onclick = () => { selectedIds.clear(); render(); };

    for (const cb of root.querySelectorAll('[data-line-cb]')) {
      cb.onchange = () => {
        if (cb.checked) selectedIds.add(cb.dataset.lineCb);
        else selectedIds.delete(cb.dataset.lineCb);
        render();
      };
    }

    root.querySelector('#po-csv').onclick = () => exportPOLinesCSV(po, exportLines, selected.length ? 'selected' : 'all');
    const meta = {
      invoice_no: `CI-${po.reference}`,
      invoice_date: new Date().toISOString().slice(0, 10),
      incoterms: po.incoterms || 'FOB',
      payment_terms: '30% Deposit / 70% Balance against B/L',
      pol: po.pol || 'Origin Port',
      pod: po.pod || 'Auckland, NZ',
      consignee: 'Global Waves Limited',
    };
    root.querySelector('#po-ci').onclick = () => exportCommercialInvoicePDF(po, exportLines, supplier, meta);
    root.querySelector('#po-pl').onclick = () => {
      const packed = exportLines.map(l => {
        const m = calculateLineMetrics(l);
        return {
          internal_sku: l.internal_sku,
          supplier_sku: l.supplier_sku,
          name: l.name,
          quantity: l.quantity,
          unit: l.unit,
          cartons: m.cartons,
          cbm: m.cbmText,
          gross_kg: m.grossKgText,
          net_kg: m.netKgText,
        };
      });
      exportPackingListPDF(po.reference, packed, supplier, meta);
    };

    root.querySelector('#po-confirm')?.addEventListener('click', action(async () => {
      const ids = [...selectedIds];
      if (!ids.length) return;
      await checked(db.rpc('sf22_confirm_po_lines', {
        p_po_id: po.id,
        p_line_ids: ids,
        p_party: staff ? 'importer' : 'supplier',
        p_confirmed: true,
      }));
      note(`Confirmed ${ids.length} PO line(s).`);
      if (onReload) await onReload();
    }));
  }

  render();
}
