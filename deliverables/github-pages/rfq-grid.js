import { calculateLineMetrics, formatPlainScaled, moneyText, roundedCents } from './calculations.js';

export function mountRFQGrid({
  root,
  lines,
  currency,
  mode,
  importer,
  canApprove,
  catalogue = [],
  priceHistory = [],
  rfqId = null,
  db = null,
  checked = null,
  action = null,
  note = null,
  esc,
  onReload = null,
}) {
  const lineList = root.querySelector('[data-rfq-lines]');
  const totals = root.querySelector('[data-rfq-totals]');
  const add = root.querySelector('[data-rfq-add]');
  const bulkBar = root.querySelector('[data-rfq-bulk]');
  const working = lines.map(line => ({ ...line }));
  const selectedIndexes = new Set();

  const pending = () => ({
    id: null,
    internal_sku: '',
    supplier_sku: '',
    product_id: null,
    description: '',
    quantity: '',
    unit: 'pcs',
    target: '',
    price: '',
    units_per_carton: 1,
    carton_cbm: '0',
    carton_gross_kg: '0',
    carton_net_kg: '0',
    approval_status: 'Pending',
  });

  if (mode === 'request' && !working.length) working.push(pending());

  function lookupPreviousPrice(sku) {
    const clean = String(sku || '').trim().toLowerCase();
    if (!clean) return null;
    return priceHistory.find(h => h.internal_sku?.toLowerCase() === clean) || null;
  }

  function summarize() {
    let targetCents = 0n;
    let quoteCents = 0n;
    let priced = 0;
    let cartons = 0;
    let cbm = 0n;
    let grossKg = 0n;

    working.forEach((line, idx) => {
      const t = roundedCents(line.quantity, line.target);
      const q = roundedCents(line.quantity, line.price);
      if (t !== null) targetCents += t;
      if (q !== null) { quoteCents += q; priced++; }
      const m = calculateLineMetrics({
        quantity: line.quantity,
        unit_price: line.price || '0',
        units_per_carton: line.units_per_carton || 1,
        carton_cbm: line.carton_cbm || '0',
        carton_gross_kg: line.carton_gross_kg || '0',
        carton_net_kg: line.carton_net_kg || '0',
      });
      cartons += m.cartons;
      cbm += m.cbmScaled4;
      grossKg += m.grossKgScaled2;

      const row = lineList.children[idx];
      if (row) {
        const lineTotalEl = row.querySelector('[data-line-total]');
        if (lineTotalEl) {
          lineTotalEl.textContent = [
            ...(importer ? [`Target ${moneyText(t, currency.value)}`] : []),
            `Quote ${moneyText(q, currency.value)}`,
            `${m.cartons} ctns · ${m.cbmText} CBM · ${m.grossKgText} kg`,
          ].join(' · ');
        }
      }
    });

    totals.textContent = [
      `${working.length} line(s)`,
      ...(importer ? [`Target total ${moneyText(targetCents, currency.value)}`] : []),
      `Quoted total ${priced ? moneyText(quoteCents, currency.value) : '—'} (${priced}/${working.length} priced)`,
      `Packing: ${cartons} ctns · ${formatPlainScaled(cbm, 4)} CBM · ${formatPlainScaled(grossKg, 2)} kg`,
    ].join('  |  ');
  }

  function renderBulkBar() {
    if (!bulkBar) return;
    const savedSelectedIds = [...selectedIndexes].map(i => working[i]?.id).filter(Boolean);
    if (!importer || !canApprove || !rfqId) {
      bulkBar.innerHTML = '';
      return;
    }
    bulkBar.innerHTML = `
      <div class="toolbar">
        <button type="button" data-sel-all>Select all lines</button>
        <button type="button" data-sel-clear>Clear</button>
        <input type="text" data-neg-note placeholder="Optional negotiation note..." style="max-width:200px">
        <button type="button" class="primary" data-bulk-approve ${savedSelectedIds.length ? '' : 'disabled'}>Approve selected (${savedSelectedIds.length})</button>
        <button type="button" data-bulk-negotiate ${savedSelectedIds.length ? '' : 'disabled'}>Negotiate selected (${savedSelectedIds.length})</button>
        <button type="button" class="danger" data-bulk-reject ${savedSelectedIds.length ? '' : 'disabled'}>Reject selected (${savedSelectedIds.length})</button>
      </div>
    `;
    bulkBar.querySelector('[data-sel-all]').onclick = () => { working.forEach((_, i) => selectedIndexes.add(i)); render(); };
    bulkBar.querySelector('[data-sel-clear]').onclick = () => { selectedIndexes.clear(); render(); };

    const handleDecision = decision => action(async () => {
      if (!savedSelectedIds.length) return;
      const negNote = bulkBar.querySelector('[data-neg-note]')?.value?.trim() || '';
      await checked(db.rpc('sf22_approve_rfq_lines', { p_rfq_id: rfqId, p_line_ids: savedSelectedIds, p_decision: decision, p_negotiation_note: negNote }));
      note(`${savedSelectedIds.length} RFQ line(s) ${decision.toLowerCase()}.`);
      if (onReload) await onReload();
    });
    bulkBar.querySelector('[data-bulk-approve]').onclick = handleDecision('Approved');
    bulkBar.querySelector('[data-bulk-negotiate]').onclick = handleDecision('Negotiate');
    bulkBar.querySelector('[data-bulk-reject]').onclick = handleDecision('Rejected');
  }

  function render() {
    const input = (label, key, line, editable, type = 'text', rules = '') =>
      `<label>${label}<input data-field="${key}" type="${type}" value="${esc(line[key])}" ${editable ? rules : 'readonly'}></label>`;

    lineList.innerHTML = working.map((line, index) => {
      const unlocked = mode === 'request' && (line.price == null || line.price === '');
      const prev = lookupPreviousPrice(line.internal_sku);
      return `
        <fieldset data-product-row="${index}">
          <legend>
            ${importer && canApprove && line.id ? `<input type="checkbox" data-line-cb="${index}" ${selectedIndexes.has(index) ? 'checked' : ''}> ` : ''}
            Line ${index + 1} · Status: ${esc(line.approval_status || 'Pending')}
            ${line.negotiation_note ? ` · Note: ${esc(line.negotiation_note)}` : ''}
            ${prev ? ` · Previous price: ${esc(prev.currency)} ${esc(prev.unit_price)} (${esc(prev.source_ref)})` : ''}
          </legend>
          <div class="row">
            ${input('Internal SKU', 'internal_sku', line, unlocked, 'text', 'required maxlength="200"')}
            ${input('Supplier SKU', 'supplier_sku', line, unlocked, 'text', 'maxlength="200"')}
            ${input('Product name', 'description', line, unlocked, 'text', 'required maxlength="1000"')}
          </div>
          <div class="sku-suggest" data-suggest="${index}" hidden></div>
          <div class="row">
            ${input('Quantity', 'quantity', line, unlocked, 'number', 'required min="0.0001" step="any"')}
            ${input('Unit', 'unit', line, unlocked, 'text', 'required maxlength="50"')}
            ${input('Units/Carton', 'units_per_carton', line, unlocked, 'number', 'min="1" step="1"')}
            ${input('Carton CBM', 'carton_cbm', line, unlocked, 'number', 'min="0" step="any"')}
            ${input('Gross KG/Ctn', 'carton_gross_kg', line, unlocked, 'number', 'min="0" step="any"')}
          </div>
          <div class="row">
            ${importer ? input('Private target unit price', 'target', line, mode === 'request', 'number', 'min="0" step="any"') : ''}
            ${input('Supplier unit price', 'price', line, mode === 'quote', 'number', 'min="0" step="any"')}
            <div><p data-line-total class="mono"></p></div>
          </div>
          <div class="row" style="align-items:center;margin-top:6px">
            <div>
              ${line.product_image?.url ? `<img src="${esc(line.product_image.url)}" alt="${esc(line.description || 'Product')}" style="width:52px;height:52px;object-fit:cover;border-radius:6px;border:1px solid #cbd5e1">` : '<small>No product image</small>'}
              ${line.product_image?.name ? `<br><small class="mono">${esc(line.product_image.name)}</small>` : ''}
            </div>
            ${mode === 'request' ? `
              <label>New Product Photo (JPEG / PNG)
                <input type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" data-img-upload="${index}">
              </label>
              ${line.product_image ? `<button type="button" data-img-remove="${index}">Remove Photo</button>` : ''}
            ` : ''}
          </div>
          <div class="toolbar">
            ${unlocked ? '<button type="button" data-remove-product>Remove</button>' : ''}
            ${importer && canApprove && line.id ? `<button type="button" data-approve-one="${line.id}">Approve</button><button type="button" data-negotiate-one="${line.id}">Negotiate</button><button type="button" data-reject-one="${line.id}">Reject</button>` : ''}
          </div>
        </fieldset>`;
    }).join('') || '<p>No structured products have been added.</p>';

    [...lineList.children].forEach((row, index) => {
      if (!working[index]) return;
      row.querySelector('[data-img-upload]')?.addEventListener('change', e => {
        const file = e.target.files?.[0];
        if (!file) return;
        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        const ok = file.type === 'image/jpeg' || file.type === 'image/png' || ['jpg', 'jpeg', 'png'].includes(ext);
        if (!ok) {
          if (note) note('Upload a valid JPEG (.jpg/.jpeg) or PNG (.png) image file.');
          e.target.value = '';
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          working[index].product_image = {
            name: file.name,
            mime_type: file.type || (ext === 'png' ? 'image/png' : 'image/jpeg'),
            size_bytes: file.size,
            url: String(reader.result || ''),
          };
          render();
        };
        reader.readAsDataURL(file);
      });
      row.querySelector('[data-img-remove]')?.addEventListener('click', () => {
        working[index].product_image = null;
        render();
      });
      row.querySelector('[data-line-cb]')?.addEventListener('change', e => {
        if (e.target.checked) selectedIndexes.add(index);
        else selectedIndexes.delete(index);
        renderBulkBar();
      });
      row.addEventListener('input', event => {
        const field = event.target.dataset.field;
        if (!field) return;
        working[index][field] = event.target.value;
        if (field === 'internal_sku' || field === 'supplier_sku') {
          const q = event.target.value.trim().toLowerCase();
          const suggestBox = row.querySelector(`[data-suggest="${index}"]`);
          const matches = q ? catalogue.filter(p => [p.internal_sku, p.supplier_sku, p.name].some(v => String(v || '').toLowerCase().includes(q))).slice(0, 6) : [];
          if (matches.length && suggestBox) {
            suggestBox.hidden = false;
            suggestBox.innerHTML = matches.map(m => `<button type="button" data-pick="${m.id}"><b>${esc(m.internal_sku)}</b> · ${esc(m.supplier_sku || 'No sup SKU')} · ${esc(m.name)} (Last: ${esc(m.default_currency)} ${esc(m.last_unit_price)})</button>`).join('');
            for (const btn of suggestBox.querySelectorAll('[data-pick]')) {
              btn.onclick = () => {
                const chosen = catalogue.find(p => p.id === btn.dataset.pick);
                if (!chosen) return;
                working[index].product_id = chosen.id;
                working[index].internal_sku = chosen.internal_sku;
                working[index].supplier_sku = chosen.supplier_sku;
                working[index].description = chosen.name;
                working[index].unit = chosen.unit;
                working[index].units_per_carton = chosen.units_per_carton;
                working[index].carton_cbm = String(chosen.carton_cbm);
                working[index].carton_gross_kg = String(chosen.carton_gross_kg);
                working[index].carton_net_kg = String(chosen.carton_net_kg);
                if (!working[index].target && chosen.last_unit_price) {
                  working[index].target = String(chosen.last_unit_price);
                }
                render();
              };
            }
          } else if (suggestBox) {
            suggestBox.hidden = true;
          }
        }
        summarize();
      });

      row.querySelector('[data-remove-product]')?.addEventListener('click', () => {
        working.splice(index, 1);
        if (!working.length) working.push(pending());
        render();
      });
      row.querySelector('[data-approve-one]')?.addEventListener('click', action(async () => {
        await checked(db.rpc('sf22_approve_rfq_lines', { p_rfq_id: rfqId, p_line_ids: [working[index].id], p_decision: 'Approved' }));
        note(`Approved ${working[index].internal_sku}`);
        if (onReload) await onReload();
      }));
      row.querySelector('[data-negotiate-one]')?.addEventListener('click', action(async () => {
        const negNote = bulkBar?.querySelector('[data-neg-note]')?.value?.trim() || '';
        await checked(db.rpc('sf22_approve_rfq_lines', { p_rfq_id: rfqId, p_line_ids: [working[index].id], p_decision: 'Negotiate', p_negotiation_note: negNote }));
        note(`Marked ${working[index].internal_sku} for negotiation`);
        if (onReload) await onReload();
      }));
      row.querySelector('[data-reject-one]')?.addEventListener('click', action(async () => {
        await checked(db.rpc('sf22_approve_rfq_lines', { p_rfq_id: rfqId, p_line_ids: [working[index].id], p_decision: 'Rejected' }));
        note(`Rejected ${working[index].internal_sku}`);
        if (onReload) await onReload();
      }));
    });

    renderBulkBar();
    summarize();
  }

  if (add) add.onclick = () => { working.push(pending()); render(); };
  currency.addEventListener('change', summarize);
  render();

  return () => working;
}
