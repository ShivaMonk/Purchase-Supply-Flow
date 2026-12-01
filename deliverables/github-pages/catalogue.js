import { buildCSV, downloadTextFile, parseCSV } from './exports.js';
import { jsPDF } from 'https://esm.sh/jspdf@2.5.2';

export function mountCatalogue({ root, db, products, suppliers, staff, canEdit, esc, checked, action, note, onReload }) {
  const selectedIds = new Set();
  let searchTerm = '';

  const supplierName = id => suppliers.find(s => s.id === id)?.name || 'Unassigned';

  function filtered() {
    const t = searchTerm.toLowerCase().trim();
    if (!t) return products;
    return products.filter(p =>
      [p.internal_sku, p.supplier_sku, p.name, supplierName(p.supplier_id)].some(v => String(v || '').toLowerCase().includes(t))
    );
  }

  function render() {
    const rows = filtered();
    const selectedProducts = products.filter(p => selectedIds.has(p.id));
    root.innerHTML = `
      <div class="head">
        <div>
          <h1>Master Product Catalogue</h1>
          <p>Separate Internal & Supplier SKUs with packing specs and automatic price history.</p>
        </div>
        <div class="toolbar">
          ${staff && canEdit ? `<button class="primary" id="cat-add">+ Add product</button><button id="cat-import">Bulk CSV Import</button>` : ''}
          <button id="cat-csv-sel" ${selectedProducts.length ? '' : 'disabled'}>Export Selected CSV (${selectedProducts.length})</button>
          <button id="cat-csv-all">Export All CSV</button>
          <button id="cat-pdf-all">Export PDF</button>
        </div>
      </div>
      <div class="toolbar">
        <input id="cat-search" value="${esc(searchTerm)}" placeholder="Search Internal SKU, Supplier SKU, product name or supplier" style="max-width:440px">
        <button id="cat-sel-all">Select filtered (${rows.length})</button>
        <button id="cat-clear">Clear selection</button>
      </div>
      <div id="cat-importer" hidden class="panel">
        <h2>Bulk CSV Product Import</h2>
        <p>Expected columns: internal_sku, supplier_sku, name, supplier_name, unit, default_currency, last_unit_price, units_per_carton, carton_cbm, carton_gross_kg, carton_net_kg</p>
        <input type="file" id="cat-file" accept=".csv,text/csv">
        <div id="cat-preview"></div>
      </div>
      <div class="panel">
        <table>
          <thead>
            <tr>
              <th><input type="checkbox" id="cat-master-cb" ${rows.length && rows.every(r => selectedIds.has(r.id)) ? 'checked' : ''}></th>
              <th>Internal SKU</th>
              <th>Supplier SKU</th>
              <th>Product Name</th>
              <th>Supplier</th>
              <th class="num">Last Price</th>
              <th class="num">Units/Ctn</th>
              <th class="num">CBM/Ctn</th>
              <th class="num">GW/Ctn kg</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map(p => `
              <tr>
                <td><input type="checkbox" data-cb="${p.id}" ${selectedIds.has(p.id) ? 'checked' : ''}></td>
                <td class="mono"><b>${esc(p.internal_sku)}</b></td>
                <td class="mono">${esc(p.supplier_sku || '—')}</td>
                <td>${esc(p.name)}</td>
                <td>${esc(supplierName(p.supplier_id))}</td>
                <td class="num mono">${esc(p.default_currency)} ${Number(p.last_unit_price || 0).toFixed(2)}</td>
                <td class="num mono">${p.units_per_carton}</td>
                <td class="num mono">${Number(p.carton_cbm || 0).toFixed(4)}</td>
                <td class="num mono">${Number(p.carton_gross_kg || 0).toFixed(2)}</td>
                <td>${esc(p.status)}</td>
              </tr>`).join('') || '<tr><td colspan="10">No catalogue products match.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;

    const searchInput = root.querySelector('#cat-search');
    searchInput.oninput = e => { searchTerm = e.target.value; render(); };

    root.querySelector('#cat-master-cb').onchange = e => {
      if (e.target.checked) rows.forEach(r => selectedIds.add(r.id));
      else rows.forEach(r => selectedIds.delete(r.id));
      render();
    };
    root.querySelector('#cat-sel-all').onclick = () => { rows.forEach(r => selectedIds.add(r.id)); render(); };
    root.querySelector('#cat-clear').onclick = () => { selectedIds.clear(); render(); };

    for (const cb of root.querySelectorAll('[data-cb]')) {
      cb.onchange = () => {
        if (cb.checked) selectedIds.add(cb.dataset.cb);
        else selectedIds.delete(cb.dataset.cb);
        render();
      };
    }

    const doCSV = (list, label) => {
      const headers = ['Internal SKU','Supplier SKU','Name','Supplier','Unit','Currency','Last Unit Price','Units/Carton','Carton CBM','Carton Gross KG','Carton Net KG','Status'];
      const data = list.map(p => [p.internal_sku, p.supplier_sku, p.name, supplierName(p.supplier_id), p.unit, p.default_currency, p.last_unit_price, p.units_per_carton, p.carton_cbm, p.carton_gross_kg, p.carton_net_kg, p.status]);
      downloadTextFile(`SupplyFlow-Catalogue-${label}.csv`, buildCSV(headers, data));
    };

    root.querySelector('#cat-csv-sel').onclick = () => doCSV(selectedProducts, 'selected');
    root.querySelector('#cat-csv-all').onclick = () => doCSV(rows, 'all');
    root.querySelector('#cat-pdf-all').onclick = () => {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      doc.setFontSize(13);
      doc.text('Global Waves Limited — Master Product Catalogue', 14, 18);
      doc.setFontSize(8);
      let y = 26;
      const list = selectedProducts.length ? selectedProducts : rows;
      list.forEach((p, idx) => {
        if (y > 280) { doc.addPage(); y = 16; }
        doc.text(`${idx + 1}. ${p.internal_sku} | Sup: ${p.supplier_sku || '-'} | ${p.name} | ${p.default_currency} ${p.last_unit_price} | ${p.units_per_carton}/ctn | ${p.carton_cbm} CBM`, 14, y);
        y += 5.5;
      });
      doc.save('SupplyFlow-Catalogue.pdf');
    };

    root.querySelector('#cat-import')?.addEventListener('click', () => {
      const box = root.querySelector('#cat-importer');
      box.hidden = !box.hidden;
    });

    root.querySelector('#cat-file')?.addEventListener('change', action(async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      const parsed = parseCSV(text);
      const items = parsed.rows.map(r => {
        const supName = (r.supplier_name || r.supplier || '').toLowerCase();
        const sup = suppliers.find(s => s.name.toLowerCase() === supName);
        return {
          internal_sku: r.internal_sku || r.sku || '',
          supplier_sku: r.supplier_sku || '',
          name: r.name || r.product_name || '',
          supplier_id: sup?.id || '',
          unit: r.unit || 'pcs',
          default_currency: r.default_currency || r.currency || 'USD',
          last_unit_price: Number(r.last_unit_price || r.unit_price || 0),
          units_per_carton: Number(r.units_per_carton || 1),
          carton_cbm: Number(r.carton_cbm || 0),
          carton_gross_kg: Number(r.carton_gross_kg || 0),
          carton_net_kg: Number(r.carton_net_kg || 0),
        };
      }).filter(item => item.internal_sku && item.name);

      if (!items.length) throw Error('No valid rows found (requires internal_sku and name).');
      const count = await checked(db.rpc('sf22_upsert_products_bulk', { p_items: items }));
      note(`Imported ${count} catalogue products.`);
      await onReload();
    }));
  }

  render();
}
