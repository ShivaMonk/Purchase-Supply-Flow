import { calculateFreightConsolidationSummary, calculateLineMetrics } from './calculations.js';
import { buildDraftBillOfLadingXlsx } from './excel-bl.js';
import { buildCSV, downloadTextFile, exportPackingListPDF } from './exports.js';

function getMarineTrafficContainerUrl(containerNo) {
  const clean = String(containerNo || '').trim().toUpperCase();
  return clean ? `https://www.marinetraffic.com/en/ais/index/search/all/keyword:${encodeURIComponent(clean)}` : '';
}

function getMarineTrafficVesselUrl({ vessel, mmsi, imo }) {
  const cleanMmsi = String(mmsi || '').replace(/\D/g, '');
  if (cleanMmsi) return `https://www.marinetraffic.com/en/ais/details/ships/mmsi:${cleanMmsi}`;
  const cleanImo = String(imo || '').replace(/\D/g, '');
  if (cleanImo) return `https://www.marinetraffic.com/en/ais/details/ships/imo:${cleanImo}`;
  const cleanVessel = String(vessel || '').trim();
  if (cleanVessel && cleanVessel.toUpperCase() !== 'TBD') {
    return `https://www.marinetraffic.com/en/ais/index/search/all/keyword:${encodeURIComponent(cleanVessel)}`;
  }
  return '';
}

function getMarineTrafficEmbedUrl({ mmsi }) {
  const cleanMmsi = String(mmsi || '').replace(/\D/g, '') || '0';
  const zoom = cleanMmsi !== '0' ? 6 : 3;
  return `https://www.marinetraffic.com/en/ais/embed/zoom:${zoom}/centery:-12.5/centerx:145/maptype:0/shownames:true/mmsi:${cleanMmsi}/shipid:0/fleet:/fleet_id:/vtypes:/showmenu:true/remember:false`;
}

export function mountShippingAllocations({
  root,
  shipment,
  supplier,
  containers,
  vesselMeta,
  trackingMeta = null,
  confirmation,
  poLines,
  allocations,
  purchaseOrders,
  staff,
  canShip,
  canConfirm,
  db,
  checked,
  action,
  note,
  esc,
  onReload,
}) {
  const allocatedByLine = new Map();
  for (const a of allocations) {
    allocatedByLine.set(a.po_line_id, (allocatedByLine.get(a.po_line_id) || 0) + Number(a.allocated_qty || 0));
  }

  const poById = new Map(purchaseOrders.map(p => [p.id, p]));
  const lineById = new Map(poLines.map(l => [l.id, l]));
  const containerById = new Map(containers.map(c => [c.id, c]));

  const shipmentAllocs = allocations.filter(a => a.shipment_id === shipment.id);
  const freightMode = trackingMeta?.freight_mode || (shipment.sf21_source === 'air-freight' ? 'Air Freight' : 'Container');
  const isAirFreight = freightMode === 'Air Freight';
  const bothConfirmed = Boolean(confirmation?.importer_confirmed && confirmation?.supplier_confirmed);

  const cargoSummary = calculateFreightConsolidationSummary(
    shipmentAllocs.map(a => {
      const l = lineById.get(a.po_line_id);
      return {
        quantity: a.allocated_qty,
        units_per_carton: l?.units_per_carton || 1,
        cartons_override: a.cartons,
        carton_cbm: l?.carton_cbm || (a.cartons ? Number(a.cbm) / a.cartons : 0),
        carton_gross_kg: l?.carton_gross_kg || (a.cartons ? Number(a.gross_kg) / a.cartons : 0),
        carton_net_kg: l?.carton_net_kg || (a.cartons ? Number(a.net_kg) / a.cartons : 0),
      };
    })
  );

  const vesselName = trackingMeta?.vessel_name || vesselMeta?.vessel || '';
  const vesselUrl = getMarineTrafficVesselUrl({
    vessel: vesselName,
    mmsi: trackingMeta?.vessel_mmsi,
    imo: trackingMeta?.vessel_imo,
  });

  root.innerHTML = `
    <div class="panel" style="margin-bottom:14px">
      <div class="head">
        <div>
          <h3>${isAirFreight ? 'Air Freight Carrier & AWB Tracking' : 'Sea Container & MarineTraffic Live AIS Tracking'}</h3>
          <p class="mono">
            Auto Cargo Summary: <b>${cargoSummary.totalUnits}</b> units ·
            <b>${cargoSummary.totalCartons}</b> cartons ·
            <b>${cargoSummary.grossKgText}</b> kg GW / ${cargoSummary.netKgText} kg NW ·
            <b>${cargoSummary.cbmText}</b> CBM
            ${isAirFreight ? ` · Volumetric ${cargoSummary.volumetricKgText} kg · Chargeable <b>${cargoSummary.chargeableKgText}</b> kg` : ''}
          </p>
        </div>
        ${!isAirFreight && vesselUrl ? `<a class="primary" href="${vesselUrl}" target="_blank" rel="noopener noreferrer" style="padding:8px 12px;text-decoration:none;border-radius:6px">Open MarineTraffic Live Map ↗</a>` : ''}
      </div>
      ${staff && canShip ? `
        <form id="shp-tracking-form">
          <div class="row">
            <label>Freight Mode
              <select name="freight_mode">
                <option value="Container" ${!isAirFreight ? 'selected' : ''}>Container</option>
                <option value="Air Freight" ${isAirFreight ? 'selected' : ''}>Air Freight</option>
              </select>
            </label>
            <label>Carrier Name<input name="carrier_name" value="${esc(trackingMeta?.carrier_name || '')}" placeholder="Maersk Line / Air NZ Cargo"></label>
            <label>Tracking No. / AWB<input name="tracking_number" value="${esc(trackingMeta?.tracking_number || '')}" placeholder="AWB-086-77492011"></label>
            <label>Flight No.<input name="flight_number" value="${esc(trackingMeta?.flight_number || '')}" placeholder="NZ1088"></label>
          </div>
          <div class="row">
            <label>Vessel Name<input name="vessel_name" value="${esc(vesselName)}" placeholder="Maersk Tasman"></label>
            <label>Vessel IMO<input name="vessel_imo" value="${esc(trackingMeta?.vessel_imo || '')}" placeholder="9632179"></label>
            <label>Vessel MMSI<input name="vessel_mmsi" value="${esc(trackingMeta?.vessel_mmsi || '')}" placeholder="219022481"></label>
            <label>ETA<input type="date" name="eta" value="${esc(trackingMeta?.eta || shipment.eta || '')}"></label>
          </div>
          <div class="row">
            <label>Origin (POL)<input name="pol" value="${esc(trackingMeta?.pol || vesselMeta?.pol || '')}" placeholder="Ningbo, CN"></label>
            <label>Destination (POD)<input name="pod" value="${esc(trackingMeta?.pod || vesselMeta?.pod || 'Auckland, NZ')}" placeholder="Auckland, NZ"></label>
          </div>
          <button type="submit" class="primary">Save Tracking &amp; Route</button>
        </form>
      ` : `
        <p class="mono">
          Mode: <b>${esc(freightMode)}</b> ·
          Carrier: <b>${esc(trackingMeta?.carrier_name || 'TBD')}</b> ·
          Tracking / AWB: <b>${esc(trackingMeta?.tracking_number || 'Pending')}</b>
          ${trackingMeta?.flight_number ? ` · Flight: <b>${esc(trackingMeta.flight_number)}</b>` : ''}
          ${vesselName ? ` · Vessel: <b>${esc(vesselName)}</b>` : ''}
        </p>
      `}
      ${!isAirFreight ? `
        <div style="margin-top:10px">
          ${containers.map(c => {
            const cUrl = getMarineTrafficContainerUrl(c.entry_key);
            return `<a href="${cUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-right:8px;margin-bottom:6px">Track Container ${esc(c.entry_key)} on MarineTraffic ↗</a>`;
          }).join('')}
          <div><button type="button" id="toggle-ais-map">Show / Hide MarineTraffic Live AIS Map</button></div>
          <div id="ais-map-wrap" hidden style="margin-top:8px">
            <iframe title="MarineTraffic Live Vessel AIS Map" src="${getMarineTrafficEmbedUrl({ mmsi: trackingMeta?.vessel_mmsi, imo: trackingMeta?.vessel_imo })}" style="width:100%;height:320px;border:1px solid #cbd5e1;border-radius:8px" loading="lazy"></iframe>
          </div>
        </div>
      ` : ''}
    </div>

    ${!isAirFreight ? `
      <div class="panel" style="margin-bottom:14px">
        <div class="head">
          <div>
            <h3>Both-Party Container Confirmation &amp; Draft Excel B/L</h3>
            <p>When both importer and supplier confirm container details, a Draft Excel Bill of Lading (.xlsx) is unlocked and recorded in Custom Docs.</p>
          </div>
          ${bothConfirmed ? '<button type="button" class="primary" id="download-draft-bl">Download Draft Excel B/L (.xlsx)</button>' : ''}
        </div>
        <div class="row">
          <div>
            <b>Importer Confirmation:</b> ${confirmation?.importer_confirmed ? `Confirmed by ${esc(confirmation.importer_confirmed_by_name)}` : 'Pending'}
            ${staff && (canShip || canConfirm) ? `<button type="button" id="confirm-imp-shp">${confirmation?.importer_confirmed ? 'Undo' : 'Confirm Importer Side'}</button>` : ''}
          </div>
          <div>
            <b>Supplier Confirmation:</b> ${confirmation?.supplier_confirmed ? `Confirmed by ${esc(confirmation.supplier_confirmed_by_name)}` : 'Pending'}
            ${!staff ? `<button type="button" id="confirm-sup-shp">${confirmation?.supplier_confirmed ? 'Undo' : 'Confirm Supplier Side'}</button>` : ''}
          </div>
        </div>
      </div>
    ` : ''}

    <div class="head">
      <div>
        <h3>Partial Shipments &amp; ${isAirFreight ? 'Air Freight' : 'Container'} Allocation</h3>
        <p>Allocate partial PO line quantities with live carton, CBM, and weight calculations.</p>
      </div>
      <div class="toolbar">
        <button type="button" id="alloc-csv">Export Allocation CSV</button>
        <button type="button" id="alloc-pl">Packing List PDF</button>
      </div>
    </div>
    ${staff && canShip && (isAirFreight || containers.length) && poLines.length ? `
      <form id="alloc-form" class="panel">
        <div class="row">
          ${!isAirFreight ? `
            <label>Container
              <select name="container_id" required>
                ${containers.map(c => `<option value="${c.id}">${esc(c.entry_key)} (${esc(c.data?.size || 'Container')})</option>`).join('')}
              </select>
            </label>
          ` : ''}
          <label>PO Line (Remaining Qty)
            <select name="po_line_id" required>
              ${poLines.map(l => {
                const rem = Math.max(0, Number(l.quantity) - (allocatedByLine.get(l.id) || 0));
                const poRef = poById.get(l.po_id)?.reference || '';
                return `<option value="${l.id}" ${rem <= 0 ? 'disabled' : ''}>${esc(poRef)} · ${esc(l.internal_sku)} (${rem} ${esc(l.unit)} remaining)</option>`;
              }).join('')}
            </select>
          </label>
          <label>Allocate Qty
            <input type="number" name="qty" min="0.0001" step="any" required>
          </label>
        </div>
        <button class="primary">Allocate to ${isAirFreight ? 'Air Freight' : 'Container'}</button>
      </form>` : ''}
    <div class="panel">
      <table>
        <thead>
          <tr>
            <th>Container / Waybill</th>
            <th>PO Ref</th>
            <th>Internal SKU</th>
            <th>Supplier SKU</th>
            <th>Product</th>
            <th class="num">Allocated Qty</th>
            <th class="num">Cartons</th>
            <th class="num">CBM</th>
            <th class="num">Gross kg</th>
          </tr>
        </thead>
        <tbody>
          ${shipmentAllocs.map(a => {
            const line = lineById.get(a.po_line_id);
            const po = poById.get(a.po_id);
            const cnt = a.container_id ? containerById.get(a.container_id) : null;
            const unitLabel = cnt?.entry_key || (a.freight_mode === 'Air Freight' || isAirFreight ? trackingMeta?.tracking_number || 'Air Freight' : a.container_id || '—');
            return `
              <tr>
                <td class="mono"><b>${esc(unitLabel)}</b></td>
                <td class="mono">${esc(po?.reference || a.po_id)}</td>
                <td class="mono">${esc(line?.internal_sku || '—')}</td>
                <td class="mono">${esc(line?.supplier_sku || '—')}</td>
                <td>${esc(line?.name || '—')}</td>
                <td class="num mono">${esc(a.allocated_qty)} ${esc(line?.unit || '')}</td>
                <td class="num mono">${a.cartons}</td>
                <td class="num mono">${Number(a.cbm).toFixed(4)}</td>
                <td class="num mono">${Number(a.gross_kg).toFixed(2)}</td>
              </tr>`;
          }).join('') || '<tr><td colspan="9">No partial allocations recorded on this shipment yet.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;

  root.querySelector('#toggle-ais-map')?.addEventListener('click', () => {
    const wrap = root.querySelector('#ais-map-wrap');
    if (wrap) wrap.hidden = !wrap.hidden;
  });

  root.querySelector('#shp-tracking-form')?.addEventListener('submit', action(async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await checked(db.from('sf22_shipment_tracking').upsert({
      shipment_id: shipment.id,
      freight_mode: fd.get('freight_mode'),
      carrier_name: String(fd.get('carrier_name') || '').trim(),
      tracking_number: String(fd.get('tracking_number') || '').trim(),
      flight_number: String(fd.get('flight_number') || '').trim(),
      vessel_name: String(fd.get('vessel_name') || '').trim(),
      vessel_imo: String(fd.get('vessel_imo') || '').trim(),
      vessel_mmsi: String(fd.get('vessel_mmsi') || '').trim(),
      eta: fd.get('eta') || null,
      pol: String(fd.get('pol') || '').trim(),
      pod: String(fd.get('pod') || '').trim(),
      updated_at: new Date().toISOString(),
    }));
    note('Shipment tracking details saved.');
    await onReload();
  }));

  const handleConfirmParty = party => action(async () => {
    const currently = party === 'importer' ? confirmation?.importer_confirmed : confirmation?.supplier_confirmed;
    const nextConf = await checked(db.rpc('sf22_confirm_shipment_details', {
      p_shipment_id: shipment.id,
      p_party: party,
      p_confirmed: !currently,
    }));
    if (nextConf?.importer_confirmed && nextConf?.supplier_confirmed) {
      const bl = await buildDraftBillOfLadingXlsx({
        shipment,
        supplier,
        confirmation: nextConf,
        containers,
        allocations: shipmentAllocs,
        poLines,
        purchaseOrders,
        vesselMeta,
      });
      await checked(db.from('sf22_custom_docs').insert({
        record_id: shipment.id,
        supplier_id: shipment.supplier_id,
        doc_category: 'Draft Bill of Lading',
        doc_title: `${bl.blNumber} (Both-Party Confirmed)`,
        filename: bl.filename,
        mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size_bytes: bl.size,
        review_status: 'Approved',
        auto_generated: true,
        uploaded_by_name: staff ? 'Importer Confirmed' : 'Supplier Confirmed',
      }));
      note(`Both parties confirmed! Draft Excel B/L (${bl.filename}) generated.`);
    } else {
      note('Container confirmation updated.');
    }
    await onReload();
  });

  root.querySelector('#confirm-imp-shp')?.addEventListener('click', handleConfirmParty('importer'));
  root.querySelector('#confirm-sup-shp')?.addEventListener('click', handleConfirmParty('supplier'));
  root.querySelector('#download-draft-bl')?.addEventListener('click', action(async () => {
    const bl = await buildDraftBillOfLadingXlsx({
      shipment,
      supplier,
      confirmation,
      containers,
      allocations: shipmentAllocs,
      poLines,
      purchaseOrders,
      vesselMeta,
    });
    note(`Downloaded ${bl.filename}`);
  }));

  root.querySelector('#alloc-form')?.addEventListener('submit', action(async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const poLineId = fd.get('po_line_id');
    const containerId = isAirFreight ? null : fd.get('container_id');
    const qty = Number(fd.get('qty'));
    const line = lineById.get(poLineId);
    if (!line) throw Error('PO line not found.');
    const remaining = Number(line.quantity) - (allocatedByLine.get(poLineId) || 0);
    if (qty > remaining) throw Error(`Cannot allocate ${qty}; only ${remaining} remaining on ${line.internal_sku}.`);
    const m = calculateLineMetrics({ ...line, quantity: qty, cartons_override: null });
    await checked(db.from('sf22_shipment_allocations').insert({
      shipment_id: shipment.id,
      freight_mode: freightMode,
      container_id: containerId,
      po_id: line.po_id,
      po_line_id: line.id,
      allocated_qty: qty,
      cartons: m.cartons,
      cbm: Number(m.cbmText),
      gross_kg: Number(m.grossKgText),
      net_kg: Number(m.netKgText),
    }));
    await checked(db.rpc('sf22_log_activity', {
      p_entity_type: 'Shipment',
      p_entity_id: shipment.id,
      p_entity_ref: shipment.reference,
      p_action: isAirFreight ? 'AIR_FREIGHT_ALLOCATED' : 'CONTAINER_ALLOCATED',
      p_summary: `Allocated ${qty} ${line.unit} of ${line.internal_sku} to ${freightMode}.`,
    }));
    note(`${freightMode} allocation saved.`);
    await onReload();
  }));

  root.querySelector('#alloc-csv').onclick = () => {
    const headers = ['Shipment','Container / Mode','PO Ref','Internal SKU','Supplier SKU','Product','Allocated Qty','Cartons','CBM','Gross KG'];
    const rows = shipmentAllocs.map(a => {
      const line = lineById.get(a.po_line_id);
      const cLabel = (a.container_id ? containerById.get(a.container_id)?.entry_key : '') || a.freight_mode || 'Air Freight';
      return [shipment.reference, cLabel, poById.get(a.po_id)?.reference || '', line?.internal_sku || '', line?.supplier_sku || '', line?.name || '', a.allocated_qty, a.cartons, a.cbm, a.gross_kg];
    });
    downloadTextFile(`${shipment.reference}-freight-allocations.csv`, buildCSV(headers, rows));
  };

  root.querySelector('#alloc-pl').onclick = () => {
    const packed = shipmentAllocs.map(a => {
      const line = lineById.get(a.po_line_id);
      return {
        container_no: (a.container_id ? containerById.get(a.container_id)?.entry_key : '') || a.freight_mode || 'Air Freight',
        internal_sku: line?.internal_sku || '',
        supplier_sku: line?.supplier_sku || '',
        name: line?.name || '',
        quantity: String(a.allocated_qty),
        unit: line?.unit || '',
        cartons: a.cartons,
        cbm: Number(a.cbm).toFixed(4),
        gross_kg: Number(a.gross_kg).toFixed(2),
        net_kg: Number(a.net_kg).toFixed(2),
      };
    });
    exportPackingListPDF(shipment.reference, packed, supplier, {
      invoice_date: new Date().toISOString().slice(0, 10),
      consignee: 'Global Waves Limited',
    });
  };
}
