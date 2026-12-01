import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import * as tus from 'https://esm.sh/tus-js-client@4.3.1';
import {SUPABASE_URL,SUPABASE_KEY} from './config.js';
import {workflows} from './workflows.js';
import {mountRFQGrid} from './rfq-grid.js';
import {mountCatalogue} from './catalogue.js';
import {buildDraftBillOfLadingXlsx} from './excel-bl.js';
import {
  COUNTRY_LOCATIONS,
  formatDateTimeInTimezone,
  resolveUserLocation,
  timezoneForCountry,
} from './timezone.js';

const inviteLink = new URLSearchParams(location.hash.slice(1));
const invitation = new URLSearchParams(location.search).get('setup')==='1' || inviteLink.get('type')==='recovery';
const app=document.querySelector('#app'), modal=document.querySelector('#modal'), toast=document.querySelector('#toast');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const db=createClient(SUPABASE_URL,SUPABASE_KEY);

let user,profile,userLocation=null,permissions=[],records=[],suppliers=[],alerts=[],recentMessages=[],shipmentEntries=[],shipmentAllocations=[],shipmentTracking=[],customDocs=[],shipmentConfirmations=[],products=[],priceHistory=[],activityLog=[],page='Dashboard',filter=null,query='',channel,refreshTimer;
const kinds={'Purchase Orders':'PO','RFQs':'RFQ','Shipments':'Shipment','Payments':'Payment','Claims':'Claim'};
const statuses={
  PO:['Draft','Confirmed','In Production','QC','Ready to Ship','In Transit','Received','Completed','Cancelled'],
  RFQ:['Open','Quoted','Accepted','Closed'],
  Shipment:['Planned','Booked','In Transit','Arrived','Received'],
  Payment:['Due','Part Paid','Paid'],
  Claim:['Open','Reviewing','Resolved','Closed'],
};

const staff=()=>['importer','employee'].includes(profile?.role);
const has=cap=>permissions.includes(cap);
const writeKind=kind=>staff()&&has(({Shipment:'shipping',Payment:'payment_write',Claim:'claims'})[kind]||'orders')&&(kind!=='Payment'||has('payment_view'));
const viewerLocation=()=>resolveUserLocation({...profile,country:userLocation?.country||profile?.country,timezone:userLocation?.timezone||profile?.timezone},suppliers);
const fmtTime=val=>formatDateTimeInTimezone(val,viewerLocation().timezone);
const extra=workflows({db,tus,url:SUPABASE_URL,esc,checked,action,note,current:()=>({profile,user,userLocation,permissions,records,suppliers}),show});
const supplierName=id=>suppliers.find(s=>s.id===id)?.name||'Unknown';

async function logActivityWithLocation(entityType, entityId, entityRef, actionName, summary) {
  const loc = viewerLocation();
  const nowIso = new Date().toISOString();
  await checked(db.rpc('sf22_log_activity', {
    p_entity_type: entityType,
    p_entity_id: entityId || null,
    p_entity_ref: entityRef || '',
    p_action: actionName,
    p_summary: summary,
    p_metadata: {
      actor_country: loc.country,
      actor_timezone: loc.timezone,
      actor_local_datetime: formatDateTimeInTimezone(nowIso, loc.timezone),
    },
  }));
}

function note(t){toast.textContent=t;setTimeout(()=>{if(toast.textContent===t)toast.textContent=''},5000)}
async function checked(p){const {data,error}=await p;if(error)throw Error(error.message);return data}
function action(fn){return async e=>{try{await fn(e)}catch(err){note(err.message)}}}
function bind(id,fn){document.getElementById(id)?.addEventListener('click',action(fn))}

function login(message=''){
  app.innerHTML=`
    <div class="login">
      <h1>SupplyFlow V2.2</h1>
      <p>Global Waves Limited · Max 5 importer users &amp; 5 exporter/supplier users</p>
      <p>${esc(message)}</p>
      <form id="login">
        <h3>Sign In</h3>
        <label>Email<input type="email" name="email" required></label>
        <label>Password<input type="password" name="password" required></label>
        <button class="primary">Sign in</button>
      </form>
      <hr>
      <details>
        <summary><b>Create Account / Set Your Own Password by Email</b></summary>
        <form id="signup" style="margin-top:10px">
          <label>Account Side
            <select name="side">
              <option value="importer">Importer Side (max 5 users)</option>
              <option value="supplier">Exporter / Supplier Side (max 5 users)</option>
            </select>
          </label>
          <label>Country Location &amp; Timezone
            <select name="country">
              ${COUNTRY_LOCATIONS.map(c=>`<option value="${esc(c.country)}">${esc(c.label)}</option>`).join('')}
            </select>
          </label>
          <label>Full Name<input name="name" required maxlength="120"></label>
          <label>Email<input type="email" name="email" required></label>
          <label>Create Password (min 8 chars)<input type="password" name="password" minlength="8" required></label>
          <label>Confirm Password<input type="password" name="confirmation" minlength="8" required></label>
          <button class="primary">Create account &amp; set password</button>
        </form>
      </details>
    </div>`;
  document.querySelector('#login').onsubmit=action(async e=>{
    e.preventDefault();
    const f=new FormData(e.target);
    await checked(db.auth.signInWithPassword({email:f.get('email'),password:f.get('password')}));
    await start();
  });
  const signupForm=document.querySelector('#signup');
  const sideSel=signupForm.elements.side;
  const countrySel=signupForm.elements.country;
  sideSel.onchange=()=>{countrySel.value=sideSel.value==='supplier'?'China (Yiwu)':'New Zealand';};
  signupForm.onsubmit=action(async e=>{
    e.preventDefault();
    const f=new FormData(e.target);
    const pwd=String(f.get('password')||''), conf=String(f.get('confirmation')||'');
    if (pwd !== conf) throw Error('Passwords do not match.');
    const side=String(f.get('side')||'importer');
    const country=String(f.get('country')||(side==='supplier'?'China (Yiwu)':'New Zealand'));
    const tz=timezoneForCountry(country, side==='supplier'?'supplier':'employee');
    const counts=await checked(db.rpc('sf22_user_seat_counts'));
    if (side==='importer' && Number(counts?.importer_count||0) >= 5) throw Error('Maximum 5 importer side users reached (5/5).');
    if (side==='supplier' && Number(counts?.supplier_count||0) >= 5) throw Error('Maximum 5 exporter / supplier side users reached (5/5).');
    const { data, error } = await db.auth.signUp({
      email: String(f.get('email')||'').trim(),
      password: pwd,
      options: { data: { name: String(f.get('name')||'').trim(), side, country, timezone: tz } },
    });
    if (error) throw Error(error.message);
    if (data?.session) {
      await checked(db.rpc('sf22_register_user_by_email', {
        p_name: String(f.get('name')||'').trim(),
        p_side: side,
        p_country: country,
        p_timezone: tz,
      }));
      await db.auth.signOut().catch(()=>{});
      login('Account created with your password. Your login email is awaiting approval from Importer Administration.');
    } else {
      login('Verification email sent. After confirming your email, Importer Administration will review and approve your login email.');
    }
  });
}

async function allRows(makeQuery){
  const rows=[];
  for(let from=0;;from+=200){
    const chunk=await checked(makeQuery().range(from,from+199));
    rows.push(...chunk);
    if(chunk.length<200)return rows;
  }
}

async function load(){
  permissions=await checked(db.rpc('sf21_context'));
  [userLocation,records,suppliers,alerts,recentMessages,shipmentEntries,shipmentAllocations,shipmentTracking,customDocs,shipmentConfirmations,products,priceHistory,activityLog]=await Promise.all([
    db.from('sf22_user_locations').select('*').eq('user_id',user.id).maybeSingle().then(r=>r.data||null),
    allRows(()=>db.from('records').select('*').order('created_at',{ascending:false}).order('id')),
    allRows(()=>db.from('suppliers').select('*').order('name').order('id')),
    checked(db.from('alerts').select('*').order('created_at',{ascending:false}).limit(200)),
    checked(db.from('messages').select('*').order('created_at',{ascending:false}).limit(25)),
    checked(db.from('sf21_entries').select('*').in('category',['vessel','container'])),
    checked(db.from('sf22_shipment_allocations').select('shipment_id,freight_mode,container_id,po_id,allocated_qty,cartons,cbm,gross_kg,net_kg')),
    checked(db.from('sf22_shipment_tracking').select('*')),
    checked(db.from('sf22_custom_docs').select('*').order('created_at',{ascending:false}).limit(300)),
    checked(db.from('sf22_shipment_confirmations').select('*')),
    allRows(()=>db.from('sf22_products').select('*').order('internal_sku')),
    checked(db.from('sf22_product_price_history').select('*').order('recorded_at',{ascending:false}).limit(300)),
    checked(db.from('sf22_activity_log').select('*').order('happened_at',{ascending:false}).limit(200)),
  ]);
  render();
}

async function start(){
  const session=(await db.auth.getSession()).data.session;
  if(!session){login();return}
  user=session.user;
  profile=await checked(db.from('profiles').select('*').eq('id',user.id).maybeSingle());
  if(!profile){
    const { data: approval } = await db.from('sf22_account_approvals').select('approval_status,review_note').eq('user_id',user.id).maybeSingle();
    await db.auth.signOut();
    if (approval?.approval_status === 'rejected') {
      login(approval.review_note ? `Login email declined by Importer Administration: ${approval.review_note}` : 'Your login email was declined by Importer Administration.');
    } else {
      login('Your login email is awaiting approval from Importer Administration.');
    }
    return;
  }
  await load();
  if(channel)await db.removeChannel(channel);
  channel=db.channel('portal')
    .on('postgres_changes',{event:'*',schema:'public',table:'records'},schedule)
    .on('postgres_changes',{event:'*',schema:'public',table:'alerts'},schedule)
    .on('postgres_changes',{event:'*',schema:'public',table:'suppliers'},schedule)
    .on('postgres_changes',{event:'*',schema:'public',table:'sf22_po_lines'},schedule)
    .subscribe();
}

function schedule(){clearTimeout(refreshTimer);refreshTimer=setTimeout(action(load),300)}

const metrics=[
  ['Open orders',r=>r.kind==='PO'&&!['Completed','Cancelled','Received'].includes(r.status)],
  ['In production',r=>r.kind==='PO'&&r.status==='In Production'],
  ['Ready to ship',r=>r.kind==='PO'&&r.status==='Ready to Ship'],
  ['In transit',r=>r.kind==='Shipment'&&r.status==='In Transit'],
  ['Payments due',r=>r.kind==='Payment'&&r.status!=='Paid'],
  ['Open claims',r=>r.kind==='Claim'&&!['Resolved','Closed'].includes(r.status)],
];

function go(p,f=null){page=p;filter=f;query='';render()}

function table(rows){
  return `<div class="panel"><table><thead><tr><th>Reference</th><th>Title</th><th>Supplier</th><th>Status</th><th class="num">Amount</th><th>ETA / Due</th><th class="num">Progress</th><th></th></tr></thead><tbody>${rows.map(r=>`<tr><td class="mono"><b>${esc(r.reference)}</b></td><td>${esc(r.title)}</td><td>${esc(supplierName(r.supplier_id))}</td><td>${esc(r.status)}</td><td class="num mono">${esc(r.currency)} ${Number(r.amount).toLocaleString()}</td><td class="mono">${esc(r.eta||r.due||'—')}</td><td class="num mono">${r.progress}%</td><td><button data-record="${r.id}">Open</button></td></tr>`).join('')||'<tr><td colspan="8">No records yet.</td></tr>'}</tbody></table></div>`;
}

async function openConsolidator() {
  const approvedLines = await checked(db.from('sf22_rfq_lines').select('*').eq('approval_status', 'Approved').is('consolidated_po_id', null));
  const rfqs = records.filter(r => r.kind === 'RFQ');
  show(`
    <div class="head">
      <div><h2>Consolidate Approved RFQs into Purchase Order</h2><p>Transfer approved products from multiple RFQs into one unified PO.</p></div>
      <button data-close>Close</button>
    </div>
    <form id="consolidate-form">
      <div class="row">
        <label>Supplier<select name="supplier_id" required>${suppliers.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
        <label>New PO Reference<input name="reference" required placeholder="PO-2026-095"></label>
        <label>Currency<select name="currency"><option>USD</option><option>NZD</option><option>CNY</option></select></label>
      </div>
      <label>PO Title<input name="title" required placeholder="Consolidated Procurement Order"></label>
      <div id="consolidate-lines" class="panel"></div>
      <div class="toolbar"><button class="primary" type="submit">Create Consolidated PO</button></div>
    </form>
  `);

  const form = modal.querySelector('#consolidate-form');
  const linesBox = modal.querySelector('#consolidate-lines');

  function renderApproved() {
    const supId = form.elements.supplier_id.value;
    const supRfqIds = new Set(rfqs.filter(r => r.supplier_id === supId).map(r => r.id));
    const matching = approvedLines.filter(l => supRfqIds.has(l.rfq_id));
    if (!matching.length) {
      linesBox.innerHTML = '<p>No un-consolidated approved RFQ lines for this supplier. Approve lines inside an RFQ first.</p>';
      return;
    }
    linesBox.innerHTML = `<table><thead><tr><th>Pick</th><th>Source RFQ</th><th>Internal SKU</th><th>Supplier SKU</th><th>Product</th><th class="num">Qty</th><th class="num">Unit Price</th></tr></thead><tbody>
      ${matching.map(l => {
        const rfq = rfqs.find(r => r.id === l.rfq_id);
        return `<tr>
          <td><input type="checkbox" name="pick" value="${l.id}" checked></td>
          <td class="mono">${esc(rfq?.reference || '')}</td>
          <td class="mono">${esc(l.internal_sku)}</td>
          <td class="mono">${esc(l.supplier_sku)}</td>
          <td>${esc(l.description)}</td>
          <td class="num"><input type="number" data-qty="${l.id}" value="${esc(l.approved_qty || l.quantity)}" min="0.0001" step="any" style="width:90px"></td>
          <td class="num mono">${Number(l.quoted_unit_price || l.target_unit_price || 0).toFixed(2)}</td>
        </tr>`;
      }).join('')}
    </tbody></table>`;
  }

  form.elements.supplier_id.onchange = renderApproved;
  renderApproved();

  form.onsubmit = action(async e => {
    e.preventDefault();
    const pickedIds = [...form.querySelectorAll('input[name=pick]:checked')].map(cb => cb.value);
    if (!pickedIds.length) throw Error('Select at least one approved RFQ line.');
    const payload = pickedIds.map(id => {
      const l = approvedLines.find(x => x.id === id);
      const qtyInput = form.querySelector(`[data-qty="${id}"]`);
      return {
        source_rfq_id: l.rfq_id,
        source_rfq_line_id: l.id,
        product_id: l.product_id || '',
        internal_sku: l.internal_sku,
        supplier_sku: l.supplier_sku || '',
        name: l.description,
        quantity: Number(qtyInput?.value || l.approved_qty || l.quantity),
        unit: l.unit,
        unit_price: Number(l.quoted_unit_price || l.target_unit_price || 0),
        units_per_carton: l.units_per_carton || 1,
        carton_cbm: l.carton_cbm || 0,
        carton_gross_kg: l.carton_gross_kg || 0,
        carton_net_kg: l.carton_net_kg || 0,
      };
    });
    await checked(db.rpc('sf22_consolidate_rfqs_to_po', {
      p_supplier_id: form.elements.supplier_id.value,
      p_po_reference: form.elements.reference.value,
      p_po_title: form.elements.title.value,
      p_currency: form.elements.currency.value,
      p_lines: payload,
    }));
    modal.close();
    await load();
    note(`Created consolidated PO ${form.elements.reference.value}.`);
  });
}

function shipmentsTable(rows){
  return `<div class="panel"><table><thead><tr><th>Reference &amp; Mode</th><th>Title</th><th>Supplier</th><th>Container / Air Tracking</th><th>Vessel / Carrier</th><th>Cargo Totals</th><th>ETA</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(r=>{
    const trk=shipmentTracking.find(t=>t.shipment_id===r.id)||{};
    const isAir=trk.freight_mode==='Air Freight'||r.sf21_source==='air-freight';
    const containers=shipmentEntries.filter(e=>e.record_id===r.id&&e.category==='container');
    const vesselEntry=shipmentEntries.find(e=>e.record_id===r.id&&e.category==='vessel');
    const vesselName=trk.vessel_name||vesselEntry?.data?.vessel||'TBD';
    const etaVal=trk.eta||vesselEntry?.data?.eta||r.eta||'—';
    const allocs=shipmentAllocations.filter(a=>a.shipment_id===r.id);
    const unitsSum=allocs.reduce((s,a)=>s+Number(a.allocated_qty||0),0);
    const ctnsSum=allocs.reduce((s,a)=>s+(Number(a.cartons)||0),0);
    const cbmSum=allocs.reduce((s,a)=>s+Number(a.cbm||0),0);
    const gwSum=allocs.reduce((s,a)=>s+Number(a.gross_kg||0),0);
    const trackingCell = isAir
      ? `<b>${esc(trk.carrier_name||'Carrier TBD')}</b><br><small class="mono">AWB: ${esc(trk.tracking_number||'Pending')}${trk.flight_number?` · ${esc(trk.flight_number)}`:''}</small>`
      : containers.map(c=>`${esc(c.entry_key)} (${esc(c.data?.size||'Container')}) <a href="https://www.marinetraffic.com/en/ais/index/search/all/keyword:${encodeURIComponent(c.entry_key)}" target="_blank" rel="noopener noreferrer">MarineTraffic ↗</a>`).join('<br>')||'No containers';
    const vesselUrl = !isAir && trk.vessel_mmsi
      ? `https://www.marinetraffic.com/en/ais/details/ships/mmsi:${encodeURIComponent(trk.vessel_mmsi)}`
      : !isAir && trk.vessel_imo
      ? `https://www.marinetraffic.com/en/ais/details/ships/imo:${encodeURIComponent(trk.vessel_imo)}`
      : !isAir && vesselName && vesselName!=='TBD'
      ? `https://www.marinetraffic.com/en/ais/index/search/all/keyword:${encodeURIComponent(vesselName)}`
      : '';
    return `<tr><td class="mono"><b>${esc(r.reference)}</b><br><small>${isAir?'Air Freight':'Sea Container'}</small></td><td>${esc(r.title)}</td><td>${esc(supplierName(r.supplier_id))}</td><td class="mono">${trackingCell}</td><td>${isAir?esc(trk.carrier_name||'Air Cargo'):`${esc(vesselName)}${vesselUrl?` <a href="${vesselUrl}" target="_blank" rel="noopener noreferrer">AIS ↗</a>`:''}`}</td><td class="mono">${allocs.length?`${unitsSum} u · ${ctnsSum} ctns<br><small>${gwSum.toFixed(2)} kg · ${cbmSum.toFixed(4)} CBM</small>`:'—'}</td><td class="mono">${esc(etaVal)}</td><td>${esc(r.status)}</td><td><button data-record="${r.id}">Open</button></td></tr>`;
  }).join('')||'<tr><td colspan="9">No shipments yet.</td></tr>'}</tbody></table></div>`;
}

function openRaiseClaimModal() {
  const mySuppliers = staff() ? suppliers : suppliers.filter(s => s.id === profile.supplier_id);
  const linkable = records.filter(r => ['PO', 'Shipment'].includes(r.kind));
  show(`
    <div class="head">
      <div><h2>Raise Claim Ticket</h2><p>Create a quality, shortage, damage or delay claim ticket with image &amp; video attachments.</p></div>
      <button data-close>Close</button>
    </div>
    <form id="raise-claim-form">
      <div class="row">
        <label>Claim Reference<input name="reference" required placeholder="CLM-2026-019"></label>
        <label>Supplier<select name="supplier_id" required ${!staff() ? 'disabled' : ''}>${mySuppliers.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
      </div>
      <div class="row">
        <label>Category<select name="category"><option>Damaged Goods</option><option>Shortage</option><option>Quality Defect</option><option>Shipping Delay</option><option>Other</option></select></label>
        <label>Priority<select name="priority"><option>Medium</option><option>High</option><option>Urgent</option><option>Low</option></select></label>
      </div>
      <div class="row">
        <label>Linked PO / Shipment<select name="linked_id"><option value="">None</option>${linkable.map(r => `<option value="${r.id}">${esc(r.reference)} (${esc(r.kind)})</option>`).join('')}</select></label>
        <label>Claim Amount<input name="amount" type="number" step="0.01" min="0" value="0"></label>
        <label>Currency<select name="currency"><option>USD</option><option>NZD</option><option>CNY</option></select></label>
      </div>
      <label>Claim Title<input name="title" required placeholder="Moisture damage inside container"></label>
      <label>Issue Details<textarea name="details" required placeholder="Describe defective items, batch/carton marks, and requested resolution..."></textarea></label>
      <label>Image &amp; Video Evidence Attachments<input name="media" type="file" multiple accept="image/*,video/*"></label>
      <span id="claim-upload-status" role="status"></span>
      <div class="toolbar"><button class="primary" type="submit">Submit Claim Ticket</button></div>
    </form>
  `);
  const form = modal.querySelector('#raise-claim-form');
  form.onsubmit = action(async e => {
    e.preventDefault();
    const fd = new FormData(form);
    const supplierId = staff() ? fd.get('supplier_id') : profile.supplier_id;
    const statusEl = modal.querySelector('#claim-upload-status');
    const files = [...(form.elements.media?.files || [])];
    const claimId = await checked(db.rpc('sf22_raise_claim_ticket', {
      p_reference: fd.get('reference'),
      p_title: fd.get('title'),
      p_supplier_id: supplierId,
      p_linked_record_id: fd.get('linked_id') || null,
      p_category: fd.get('category'),
      p_priority: fd.get('priority'),
      p_currency: fd.get('currency'),
      p_amount: Number(fd.get('amount') || 0),
      p_details: fd.get('details'),
      p_attachments: [],
    }));
    if (files.length && claimId) {
      const uploadedMedia = [];
      for (const f of files) {
        const entry = await extra.uploadRecordFile(claimId, 'attachment', f.name, f, statusEl);
        uploadedMedia.push({
          name: f.name,
          mime_type: f.type || 'application/octet-stream',
          path: entry.data.path,
          kind: String(f.type || '').startsWith('video/') ? 'video' : 'image',
        });
      }
      await checked(db.from('sf22_claim_messages').insert({
        claim_id: claimId,
        author_id: user.id,
        author_name: profile.name,
        body: `Attached ${uploadedMedia.length} evidence file(s) for claim ${fd.get('reference')}.`,
        attachments: uploadedMedia,
      }));
    }
    modal.close();
    note(`Raised claim ticket ${fd.get('reference')}.`);
    await load();
  });
}

async function downloadDraftBLForShipment(shipmentId) {
  const shipment = records.find(r => r.id === shipmentId && r.kind === 'Shipment');
  if (!shipment) throw Error('Shipment not found.');
  const containers = shipmentEntries.filter(e => e.record_id === shipment.id && e.category === 'container');
  const vesselEntry = shipmentEntries.find(e => e.record_id === shipment.id && e.category === 'vessel');
  const conf = shipmentConfirmations.find(c => c.shipment_id === shipment.id) || {};
  const sup = suppliers.find(s => s.id === shipment.supplier_id);
  const supPOs = records.filter(po => po.kind === 'PO' && po.supplier_id === shipment.supplier_id);
  const poIds = supPOs.map(p => p.id);
  const [poLines, allocations] = await Promise.all([
    poIds.length ? checked(db.from('sf22_po_lines').select('*').in('po_id', poIds).order('line_no')) : Promise.resolve([]),
    checked(db.from('sf22_shipment_allocations').select('*').eq('shipment_id', shipment.id)),
  ]);
  const res = await buildDraftBillOfLadingXlsx({
    shipment: { ...shipment, ...(vesselEntry?.data || {}), ...conf },
    supplier: sup,
    containers,
    allocations,
    poLines,
    purchaseOrders: supPOs,
  });
  const blob = new Blob([res.bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = res.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}

function render(){
  const showPayments = has('payment_view') || has('payment_write') || (!staff() && has('payment_confirm'));
  const nav=['Dashboard',...(staff()&&has('suppliers')?['Suppliers']:[]),'Products','Purchase Orders','RFQs','Shipments','Freight Quotations','Custom Docs',...Object.keys(kinds).slice(3).filter(n=>n!=='Payments'||showPayments),'Activity History','Alerts'];
  const portalTitle=staff()?'Operations overview':`${supplierName(profile.supplier_id)} Portal`;
  let body='';
  if(page==='Dashboard'){
    const recById=id=>records.find(r=>r.id===id);
    body=`<div class="head"><div><h1>${esc(portalTitle)}</h1><p>${staff()?'Live purchasing, production, catalogue and partial shipping.':'Review assigned RFQs, confirm PO lines, track container ETAs and send messages.'}</p></div><div class="toolbar">${writeKind('PO')?'<button class="primary" id="new">+ New purchase order</button>':''}${staff()&&has('approve')?'<button id="consolidate-btn">Consolidate Approved RFQs</button>':''}</div></div>
      <div class="metrics">${metrics.map(([n,f],i)=>`<button class="metric" data-metric="${i}">${n}<b>${records.filter(f).length}</b><span>View records →</span></button>`).join('')}</div>
      <div class="row" style="align-items:stretch;margin-top:16px">
        <div class="panel" style="margin-top:0"><h2>Needs attention (${alerts.filter(a=>!a.seen).length})</h2>${alerts.filter(a=>!a.seen).slice(0,6).map(a=>`<p>${esc(a.body)} <button data-record="${a.record_id}">Open</button></p>`).join('')||'<p>No unread alerts.</p>'}</div>
        <div class="panel" style="margin-top:0"><h2>Recent messages (${recentMessages.length})</h2>${recentMessages.slice(0,5).map(m=>{const rec=recById(m.record_id);return `<p><b>${esc(rec?.reference||'Record')}</b> · ${esc(m.body.slice(0,90))} <small class="mono">${esc(fmtTime(m.created_at))}</small> ${rec?`<button data-record="${rec.id}">Open</button>`:''}</p>`;}).join('')||'<p>No messages yet.</p>'}
          ${has('chat')&&records.length?`<form id="dashMsgForm" class="toolbar"><select name="record_id" style="max-width:190px">${records.slice(0,30).map(r=>`<option value="${r.id}">${esc(r.reference)} (${esc(r.kind)})</option>`).join('')}</select><input name="body" required placeholder="Send quick message..." style="flex:1"><button class="primary">Send</button></form>`:''}
        </div>
      </div>
      <h2 style="margin-top:18px">Recent purchase orders</h2>${table(records.filter(r=>r.kind==='PO').slice(0,8))}`;
  } else if(page==='Products') {
    body = `<div id="catalogue-mount"></div>`;
  } else if(page==='Activity History') {
    const vLoc = viewerLocation();
    body = `<div class="head"><div><h1>Activity History</h1><p>Every edit saves user name, date, time, and respective country location. Currently displaying <strong>${esc(vLoc.timingName)}</strong>.</p></div></div>
      <div class="panel"><table><thead><tr><th>${staff() ? 'NZ Timing' : 'China Yiwu Timing'}</th><th>User</th><th>Saved Country &amp; Local Time</th><th>Role</th><th>Entity</th><th>Action</th><th>Summary</th></tr></thead><tbody>
      ${activityLog.map(a => `<tr><td class="mono">${esc(fmtTime(a.happened_at))}</td><td><b>${esc(a.actor_name)}</b></td><td>${esc(a.actor_country || '—')}<br><small class="mono">${esc(a.actor_local_datetime || (a.actor_timezone ? formatDateTimeInTimezone(a.happened_at, a.actor_timezone) : fmtTime(a.happened_at)))}</small></td><td>${esc(a.actor_role)}</td><td class="mono">${esc(a.entity_ref || a.entity_type)}</td><td class="mono">${esc(a.action)}</td><td>${esc(a.summary)}</td></tr>`).join('') || '<tr><td colspan="7">No activity recorded yet.</td></tr>'}
      </tbody></table></div>`;
  } else if(page==='Suppliers'){
    body=`<div class="head"><h1>Suppliers</h1>${staff()&&has('suppliers')?'<button id="addSupplier" class="primary">+ Add supplier</button>':''}</div><div class="panel"><table><thead><tr><th>Name</th><th>Country</th><th>Email</th><th></th></tr></thead><tbody>${suppliers.map(s=>`<tr><td>${esc(s.name)}</td><td>${esc(s.country)}</td><td>${esc(s.email)}${s.updated_at?`<br><small class="mono">${esc(fmtTime(s.updated_at))}</small>`:''}</td><td>${staff()&&has('suppliers')?`<button data-supplier="${s.id}">Edit</button>`:''}</td></tr>`).join('')||'<tr><td colspan="4">No suppliers yet.</td></tr>'}</tbody></table></div>`;
  } else if(page==='Alerts'){
    body=`<div class="head"><h1>Notifications</h1><button id="readAll">Mark all read</button></div><div class="panel">${alerts.map(a=>`<p>${a.seen?'':'<b>Unread · </b>'}${esc(a.body)} · <small class="mono">${esc(fmtTime(a.created_at))}</small> <button data-record="${a.record_id}">Open</button></p>`).join('')||'<p>No alerts yet.</p>'}</div>`;
  } else if(page==='Custom Docs') {
    const linkable = records.filter(r => ['Shipment', 'PO'].includes(r.kind));
    const confirmedShipments = records.filter(r => {
      if (r.kind !== 'Shipment') return false;
      const conf = shipmentConfirmations.find(c => c.shipment_id === r.id);
      return conf?.importer_confirmed && conf?.supplier_confirmed;
    });
    const docMeta = d => {
      const rec = records.find(r => r.id === d.record_id);
      const containerSet = new Set();
      const poSet = new Set();
      if (rec?.kind === 'Shipment') {
        for (const c of shipmentEntries) {
          if (c.record_id === rec.id && c.category === 'container' && c.entry_key) containerSet.add(c.entry_key);
        }
        if (rec.sf21_purchase_order) {
          const po = records.find(r => r.id === rec.sf21_purchase_order);
          if (po?.reference) poSet.add(po.reference);
        }
        for (const a of shipmentAllocations) {
          if (a.shipment_id === rec.id) {
            const po = records.find(r => r.id === a.po_id);
            if (po?.reference) poSet.add(po.reference);
          }
        }
      } else if (rec?.kind === 'PO') {
        poSet.add(rec.reference);
        for (const a of shipmentAllocations) {
          if (a.po_id === rec.id) {
            const cEntry = shipmentEntries.find(c => c.id === a.container_id && c.category === 'container');
            if (cEntry?.entry_key) containerSet.add(cEntry.entry_key);
          }
        }
      }
      return { rec, containers: [...containerSet], pos: [...poSet] };
    };
    const term = query.trim().toLowerCase();
    const docRows = customDocs.filter(d => {
      if (!term) return true;
      const meta = docMeta(d);
      return [d.doc_category, d.doc_title, d.filename, d.uploaded_by_name, meta.rec?.reference, supplierName(d.supplier_id), ...meta.containers, ...meta.pos].some(v => String(v || '').toLowerCase().includes(term));
    });
    const docCats = ['Draft Bill of Lading','Final Bill of Lading','Commercial Invoice','Packing List','Certificate of Origin','Fumigation Certificate','Inspection / Phytosanitary','Export Customs Declaration','Insurance Certificate','Other'];
    body = `
      <div class="head"><div><h1>Custom Docs &amp; Draft Bills of Lading</h1><p>Suppliers and logistics teams can upload all export &amp; customs documents and download auto-generated Draft Excel Bills of Lading.</p></div></div>
      ${confirmedShipments.length ? `<div class="panel"><h3>Both-Party Confirmed Shipments — Draft Excel B/L Available</h3>${confirmedShipments.map(s => {
        const conf = shipmentConfirmations.find(c => c.shipment_id === s.id);
        return `<p><b class="mono">${esc(conf?.draft_bl_number || `DRAFT-BL-${s.reference}`)}</b> · ${esc(s.reference)} (${esc(supplierName(s.supplier_id))}) <button type="button" class="primary" data-dl-bl="${s.id}">Download Draft Excel B/L (.xlsx)</button></p>`;
      }).join('')}</div>` : ''}
      ${linkable.length ? `
        <form id="customDocForm" class="panel" style="margin-top:12px">
          <h3>Upload Custom Document (Supplier &amp; Staff Access)</h3>
          <div class="row">
            <label>Linked Shipment / PO<select name="record_id" required>${linkable.map(r => `<option value="${r.id}">${esc(r.reference)} (${esc(r.kind)}) — ${esc(supplierName(r.supplier_id))}</option>`).join('')}</select></label>
            <label>Document Category<select name="doc_category">${docCats.map(c => `<option>${esc(c)}</option>`).join('')}</select></label>
            <label>Document Title / Reference<input name="doc_title" placeholder="e.g. COO #CN-99281 / Final B/L"></label>
            <label>File(s)<input name="files" type="file" multiple required accept=".pdf,.xlsx,.xls,.csv,.doc,.docx,.jpg,.jpeg,.png,.webp,image/*,application/pdf"></label>
          </div>
          <button class="primary" type="submit">Upload Custom Document(s)</button> <span id="custom-doc-status" role="status"></span>
        </form>
      ` : ''}
      <form id="searchForm" class="row" style="margin-top:12px"><input name="q" value="${esc(query)}" placeholder="Search by container no., PO number, shipment ref, filename..."><button>Search</button></form>
      <div class="panel"><table><thead><tr><th>Category</th><th>Title &amp; File</th><th>Shipment / PO</th><th>Supplier</th><th>Uploaded By</th><th>Review Status</th><th>Actions</th></tr></thead><tbody>
        ${docRows.map(d => {
          const meta = docMeta(d);
          return `<tr>
            <td>${esc(d.doc_category)}${d.auto_generated ? '<br><small>Auto-generated</small>' : ''}</td>
            <td><b>${esc(d.doc_title)}</b><br><small class="mono">${esc(d.filename)}</small></td>
            <td class="mono">${esc(meta.rec ? `${meta.rec.reference} (${meta.rec.kind})` : d.record_id)}${meta.containers.length ? `<br><small>Container: ${esc(meta.containers.join(', '))}</small>` : ''}${meta.pos.length ? `<br><small>PO: ${esc(meta.pos.join(', '))}</small>` : ''}</td>
            <td>${esc(supplierName(d.supplier_id))}</td>
            <td>${esc(d.uploaded_by_name)}<br><small class="mono">${esc(fmtTime(d.created_at))}</small></td>
            <td>${esc(d.review_status)}${d.review_notes ? `<br><small class="status-warn">Correction needed: ${esc(d.review_notes)}</small>` : ''}</td>
            <td class="toolbar">
              <button type="button" data-dl-doc="${d.id}">Download</button>
              ${staff() && d.review_status !== 'Approved' ? `<button type="button" data-review-doc="${d.id}" data-decision="Approved">Approve</button>` : ''}
              ${staff() && d.review_status !== 'Corrections Requested' ? `<button type="button" data-review-doc="${d.id}" data-decision="Corrections Requested">Request Fix</button>` : ''}
            </td>
          </tr>`;
        }).join('') || '<tr><td colspan="7">No custom documents uploaded yet.</td></tr>'}
      </tbody></table></div>`;
  } else if(page==='Freight Quotations'){
    const term=query.toLowerCase();
    const rows=records.filter(r=>r.kind==='Shipment'&&[r.reference,r.title,supplierName(r.supplier_id)].some(v=>String(v).toLowerCase().includes(term)));
    body=`<div class="head"><div><h1>${esc(page)}</h1><p>Choose a shipment to compare its quotes.</p></div></div>
      <form id="searchForm" class="row"><input name="q" value="${esc(query)}" placeholder="Search reference, title or supplier" aria-label="Search records"><button>Search</button></form>
      <div class="panel"><table><thead><tr><th>Reference</th><th>Type</th><th>Title</th><th>Supplier</th><th></th></tr></thead><tbody>${rows.map(r=>
        `<tr><td><b>${esc(r.reference)}</b></td><td>Shipment</td><td>${esc(r.title)}</td><td>${esc(supplierName(r.supplier_id))}</td><td><button data-workflow-record="${r.id}">Open quotes</button></td></tr>`).join('')||'<tr><td colspan="5">No matching records.</td></tr>'}</tbody></table></div>`;
  } else if (page === 'Claims') {
    const rows = records.filter(filter || (r => r.kind === 'Claim')).filter(r => [r.reference, r.title, r.status, supplierName(r.supplier_id)].some(v => String(v || '').toLowerCase().includes(query.toLowerCase())));
    const isClosedCase = status => status === 'Closed' || status === 'Resolved';
    const openClaims = rows.filter(r => !isClosedCase(r.status));
    const closedCases = rows.filter(r => isClosedCase(r.status));
    const canCloseClaim = staff() && has('claims');
    const claimsGrid = (list, allowClose) => `<div class="panel"><table><thead><tr><th>Reference</th><th>Title</th><th>Supplier</th><th>Status</th><th class="num">Amount</th><th>ETA / Due</th><th class="num">Progress</th><th></th></tr></thead><tbody>${list.map(r => `<tr><td class="mono"><b>${esc(r.reference)}</b></td><td>${esc(r.title)}</td><td>${esc(supplierName(r.supplier_id))}</td><td>${esc(r.status)}</td><td class="num mono">${esc(r.currency)} ${Number(r.amount).toLocaleString()}</td><td class="mono">${esc(r.eta || r.due || '—')}</td><td class="num mono">${r.progress}%</td><td class="toolbar"><button data-record="${r.id}">Open</button>${allowClose && canCloseClaim ? `<button type="button" data-close-claim="${r.id}">Close Case</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8">No records in this section.</td></tr>'}</tbody></table></div>`;
    body = `
      <div class="head"><h1>Claims</h1><div class="toolbar"><button class="primary" id="raise-claim-btn">+ Raise Claim Ticket</button></div></div>
      <form id="searchForm" class="row"><input name="q" value="${esc(query)}" placeholder="Search claim reference, title, status or supplier"><button>Search</button></form>
      <h2 style="margin-top:14px">Open Claims (${openClaims.length})</h2>
      ${claimsGrid(openClaims, true)}
      <h2 style="margin-top:22px">Closed Cases (${closedCases.length})</h2>
      ${claimsGrid(closedCases, false)}
    `;
  } else {
    const qLower = query.toLowerCase().trim();
    const rows=records.filter(filter||(r=>r.kind===kinds[page])).filter(r=>{
      if (!qLower) return true;
      const trk = r.kind === 'Shipment' ? shipmentTracking.find(t => t.shipment_id === r.id) : null;
      const cntKeys = r.kind === 'Shipment' ? shipmentEntries.filter(e => e.record_id === r.id && e.category === 'container').map(c => c.entry_key) : [];
      return [r.reference,r.title,r.status,supplierName(r.supplier_id),trk?.carrier_name,trk?.tracking_number,trk?.flight_number,trk?.vessel_name,trk?.vessel_imo,trk?.vessel_mmsi,...cntKeys].some(v=>String(v||'').toLowerCase().includes(qLower));
    });
    const createBtnLabel = page === 'RFQs' ? '+ New RFQ' : page === 'Payments' ? '+ Record Payment' : '+ Create record';
    const gridHtml = page === 'Shipments' ? shipmentsTable(rows) : table(rows);
    body=`<div class="head"><h1>${esc(page)}</h1><div class="toolbar">${page==='Purchase Orders'&&staff()&&has('approve')?'<button id="consolidate-btn">Consolidate Approved RFQs</button>':''}${kinds[page]&&writeKind(kinds[page])?`<button class="primary" id="new">${createBtnLabel}</button>`:''}</div></div><form id="searchForm" class="row"><input name="q" value="${esc(query)}" placeholder="Search records, containers, carrier, AWB..."><button>Search</button></form>${gridHtml}`;
  }

  const brandSubtitle = staff() ? 'GLOBAL WAVES LIMITED' : supplierName(profile.supplier_id).toUpperCase();
  const vLocHeader = viewerLocation();
  const timingLabel = staff() ? 'NZ Timing' : 'China Yiwu Timing';
  const timingNow = formatDateTimeInTimezone(new Date().toISOString(), vLocHeader.timezone);
  app.innerHTML=`<div class="layout"><aside><h2>SupplyFlow <span style="color:#c5a059">V2.2</span></h2><small>${esc(brandSubtitle)}</small><nav>${nav.map(n=>`<button data-page="${n}" class="${page===n?'active':''}">${n}</button>`).join('')}</nav></aside><div><header><b>${esc(profile.name)} · ${esc(profile.role)}${profile.supplier_id?` (${esc(supplierName(profile.supplier_id))})`:''}</b><div class="toolbar"><span class="timing-readout"><strong>${timingLabel}:</strong> <span class="mono">${esc(timingNow)}</span></span>${has('team')?'<button id="team">Team</button>':''}<button id="alerts">Alerts (${alerts.filter(a=>!a.seen).length})</button><button id="refresh">Refresh</button><button id="logout">Sign out</button></div></header><main>${body}</main></div></div>`;

  if (page === 'Products') {
    mountCatalogue({
      root: document.getElementById('catalogue-mount'),
      db, products, suppliers,
      staff: staff(),
      canEdit: has('orders') || has('suppliers'),
      esc, checked, action, note,
      onReload: load,
    });
  }

  for(const button of app.querySelectorAll('[data-dl-bl]')) button.onclick=action(()=>downloadDraftBLForShipment(button.dataset.dlBl));
  for(const button of app.querySelectorAll('[data-dl-doc]')) button.onclick=action(async()=>{
    const d = customDocs.find(x => x.id === button.dataset.dlDoc);
    if (!d) return;
    if (d.auto_generated && d.doc_category === 'Draft Bill of Lading') {
      await downloadDraftBLForShipment(d.record_id);
      return;
    }
    if (d.storage_path) {
      const signed = await checked(db.storage.from('record-files').createSignedUrl(d.storage_path, 60, { download: d.filename }));
      const link = document.createElement('a');
      link.href = signed.signedUrl;
      link.download = d.filename;
      link.click();
    }
  });
  for(const button of app.querySelectorAll('[data-review-doc]')) button.onclick=action(async()=>{
    const docId = button.dataset.reviewDoc;
    const decision = button.dataset.decision;
    const targetDoc = customDocs.find(x => x.id === docId);
    if (decision === 'Corrections Requested') {
      show(`
        <div class="head">
          <div><h2>Request Custom Document Correction</h2><p>${esc(targetDoc?.doc_title || targetDoc?.filename || 'Document')}</p></div>
          <button data-close>Close</button>
        </div>
        <form id="docFixForm">
          <label>What correction is needed? *
            <textarea name="review_notes" required placeholder="Describe the exact correction required (e.g., HS code, consignee address, carton count, seal number)...">${esc(targetDoc?.review_notes || '')}</textarea>
          </label>
          <div class="toolbar">
            <button type="submit" class="primary">Submit Correction Request</button>
          </div>
        </form>
      `);
      document.querySelector('#docFixForm').onsubmit = action(async e => {
        e.preventDefault();
        const noteText = String(new FormData(e.target).get('review_notes') || '').trim();
        if (!noteText) throw Error('Please describe what correction is needed.');
        await checked(db.from('sf22_custom_docs').update({
          review_status: 'Corrections Requested',
          review_notes: noteText,
          updated_at: new Date().toISOString(),
        }).eq('id', docId));
        await logActivityWithLocation(
          'Document',
          targetDoc?.record_id || null,
          targetDoc?.filename || 'Custom Doc',
          'CUSTOM_DOC_CORRECTION_REQUESTED',
          `Requested correction on ${targetDoc?.doc_category || 'Custom Doc'} (${targetDoc?.filename || ''}): ${noteText}`,
        );
        modal.close();
        note('Correction request saved and logged.');
        await load();
      });
      return;
    }
    await checked(db.from('sf22_custom_docs').update({
      review_status: decision,
      review_notes: '',
      updated_at: new Date().toISOString(),
    }).eq('id', docId));
    await logActivityWithLocation(
      'Document',
      targetDoc?.record_id || null,
      targetDoc?.filename || 'Custom Doc',
      'CUSTOM_DOC_APPROVED',
      `Approved ${targetDoc?.doc_category || 'Custom Doc'} (${targetDoc?.filename || ''}).`,
    );
    note(`Document marked ${decision}`);
    await load();
  });
  const customDocForm = document.querySelector('#customDocForm');
  if (customDocForm) customDocForm.onsubmit = action(async e => {
    e.preventDefault();
    const fd = new FormData(customDocForm);
    const rec = records.find(r => r.id === fd.get('record_id'));
    if (!rec) throw Error('Select a valid Shipment or Purchase Order.');
    const files = [...(customDocForm.elements.files?.files || [])];
    if (!files.length) throw Error('Select one or more custom documents to upload.');
    const statusEl = document.querySelector('#custom-doc-status');
    for (const f of files) {
      const cat = String(fd.get('doc_category') || 'Other');
      const title = String(fd.get('doc_title') || '').trim() || `${cat} — ${rec.reference}`;
      const entry = await extra.uploadRecordFile(rec.id, 'customs', `${cat}: ${title}`, f, statusEl);
      await checked(db.from('sf22_custom_docs').insert({
        record_id: rec.id,
        supplier_id: rec.supplier_id,
        doc_category: cat,
        doc_title: title,
        filename: f.name,
        storage_path: entry.data.path,
        mime_type: f.type || 'application/octet-stream',
        size_bytes: f.size,
        review_status: 'Uploaded',
        uploaded_by: user.id,
        uploaded_by_name: profile.name,
      }));
      await checked(db.rpc('sf22_log_activity', { p_entity_type: rec.kind, p_entity_id: rec.id, p_entity_ref: rec.reference, p_action: 'CUSTOM_DOC_UPLOADED', p_summary: `Uploaded ${cat} (${f.name}).` }));
    }
    note(`Uploaded ${files.length} custom document(s).`);
    await load();
  });

  for(const button of app.querySelectorAll('[data-close-claim]')) button.onclick=action(async()=>{
    const claimRec = records.find(r => r.id === button.dataset.closeClaim);
    await checked(db.from('records').update({ status: 'Closed', progress: 100 }).eq('id', button.dataset.closeClaim));
    if (claimRec) {
      await checked(db.rpc('sf22_log_activity', { p_entity_type: 'Claim', p_entity_id: claimRec.id, p_entity_ref: claimRec.reference, p_action: 'CLAIM_CLOSED', p_summary: `Closed claim ${claimRec.reference} and moved to Closed Cases.` }));
    }
    note('Claim closed and moved to Closed Cases.');
    await load();
  });
  for(const button of app.querySelectorAll('[data-workflow-record]')) button.onclick=action(()=>{
    const record=records.find(r=>r.id===button.dataset.workflowRecord);
    if(!record)throw Error('This record is no longer available. Refresh and try again.');
    return (page==='Freight Quotations'?extra.freight:extra.customs)(record,supplierName(record.supplier_id));
  });
  app.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>go(b.dataset.page));
  app.querySelectorAll('[data-metric]').forEach(b=>b.onclick=()=>{const [n,f]=metrics[Number(b.dataset.metric)];go(n,f)});
  app.querySelectorAll('[data-record]').forEach(b=>b.onclick=action(()=>openRecord(records.find(r=>r.id===b.dataset.record))));
  app.querySelectorAll('[data-supplier]').forEach(b=>b.onclick=()=>editSupplier(suppliers.find(s=>s.id===b.dataset.supplier)));
  bind('new',()=>openRecord(null,kinds[page]||'PO'));
  bind('raise-claim-btn', openRaiseClaimModal);
  bind('consolidate-btn', openConsolidator);
  bind('addSupplier',()=>editSupplier());
  bind('team',()=>extra.team(suppliers));
  bind('alerts',()=>go('Alerts'));
  bind('refresh',load);
  bind('logout',async()=>{if(channel)await db.removeChannel(channel);clearTimeout(refreshTimer);await checked(db.auth.signOut());records=[];suppliers=[];alerts=[];profile=null;page='Dashboard';login()});
  bind('readAll',async()=>{await checked(db.from('alerts').update({seen:true}).eq('user_id',user.id).eq('seen',false));await load()});
  const dashMsgForm=document.querySelector('#dashMsgForm');
  if(dashMsgForm) dashMsgForm.onsubmit=action(async e=>{
    e.preventDefault();
    const fd=new FormData(dashMsgForm);
    const bodyText=String(fd.get('body')||'').trim();
    if(!bodyText)return;
    await checked(db.from('messages').insert({record_id:fd.get('record_id'),author:user.id,body:bodyText}));
    note('Message sent');
    await load();
  });
  const sf=document.querySelector('#searchForm');if(sf)sf.onsubmit=e=>{e.preventDefault();query=new FormData(sf).get('q');render()};
}

function show(html){modal.innerHTML=html;modal.querySelector('[data-close]').onclick=()=>modal.close();if(!modal.open)modal.showModal()}

function editSupplier(s={}){
  show(`<div class="head"><h2>Supplier details</h2><button data-close>Close</button></div><form id="supplierForm"><label>Name<input required name="name" value="${esc(s.name)}"></label><label>Country<input name="country" value="${esc(s.country || 'China (Yiwu)')}"></label><label>Email<input type="email" name="email" value="${esc(s.email)}"></label><button class="primary">Save</button></form>`);
  document.querySelector('#supplierForm').onsubmit=action(async e=>{
    e.preventDefault();
    const v=Object.fromEntries(new FormData(e.target));
    const saved = await checked(s.id?db.from('suppliers').update(v).eq('id',s.id).select('id').single():db.from('suppliers').insert(v).select('id').single());
    await logActivityWithLocation('Team', saved?.id || s.id || null, v.name, s.id ? 'SUPPLIER_UPDATED' : 'SUPPLIER_ADDED', `${s.id ? 'Updated' : 'Added'} supplier ${v.name} (${v.country || 'Unspecified'}).`);
    modal.close();await load();
  });
}

async function openRecord(record, kind=record?.kind) {
  if (!kind) throw Error('This record is no longer available. Refresh and try again.');
  if (!record && !writeKind(kind)) throw Error('Permission required');
  if (!record && !suppliers.length) { go('Suppliers'); throw Error('Add a supplier first'); }
  const row = record || {kind,status:statuses[kind][0],currency:'USD',progress:0,amount:0};
  const canWrite = writeKind(kind);
  const isRFQ = kind==='RFQ';
  const rfqLines = isRFQ&&record ? await checked(db.from('sf22_rfq_lines').select('*').eq('rfq_id', row.id).order('line_no')) : [];
  const mappedLines = rfqLines.map(l => ({ ...l, price: l.quoted_unit_price, target: staff() ? l.target_unit_price : undefined }));
  const requestEdit=isRFQ&&canWrite&&['Open','Quoted'].includes(row.status);
  const quoteEdit=isRFQ&&!staff()&&has('quote')&&['Open','Quoted'].includes(row.status)&&mappedLines.length>0;
  const headerEdit=isRFQ?requestEdit:canWrite;
  const supplierStatuses = {
    PO:[...(has('confirm')?['Confirmed']:[]),...(has('production')?['In Production','QC','Ready to Ship']:[])],
    Shipment:has('shipping')?['Booked','In Transit']:[], Claim:has('claims')?['Reviewing']:[],
  }[kind] || [];
  const allowed = canWrite ? statuses[kind].filter(s=>!['Accepted','Part Paid','Paid'].includes(s)) : supplierStatuses;
  const canUpdateStatus = kind==='Payment' ? !record : (kind!=='RFQ' || row.status!=='Accepted');
  const editable = isRFQ ? requestEdit||quoteEdit : canWrite || (!staff() && supplierStatuses.length>0);
  const touchesProduction = kind!=='PO' || !canWrite || !record || has('production');
  const hasParent = ['Shipment','Payment','Claim'].includes(kind);
  const field=(name,type='text',disabled=false,attrs='')=>`<input name="${name}" type="${type}" value="${esc(row[name])}" ${disabled?'disabled':''} ${attrs}>`;
  const select=(name,values,current,disabled=false)=>`<select name="${name}" ${disabled?'disabled':''}>${values.map(v=>`<option ${v===current?'selected':''}>${esc(v)}</option>`).join('')}</select>`;
  const viewLegacy=record && (kind!=='Payment'||has('receipt'));

  show(`<div class="head"><h2>${esc(record?`${kind} · ${row.reference}`:`New ${kind}`)}</h2><button data-close>Close</button></div>
    <form id="recordForm"><div class="row"><label>Reference${field('reference','text',!headerEdit,'required')}</label>
    <label>Supplier<select name="supplier_id" ${record?'disabled':''}>${suppliers.map(s=>`<option value="${s.id}" ${s.id===row.supplier_id?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label></div>
    <label>Title${field('title','text',!headerEdit,'required')}</label>
    ${isRFQ?`<div class="row"><label>Currency${select('currency',['USD','NZD','CNY'],row.currency,!headerEdit)}</label>
    <label>Respond by${field('due','date',!headerEdit)}</label></div><p>Status <strong>${esc(row.status)}</strong></p>
    <label>Notes<textarea name="details" ${headerEdit?'':'disabled'}>${esc(row.details)}</textarea></label>
    <section class="rfq-products" id="rfq-grid"><h3>Product line items</h3><div data-rfq-bulk></div><div data-rfq-lines></div>
    ${requestEdit?'<button type="button" data-rfq-add>+ Add product</button>':''}<p data-rfq-totals></p></section>`:
    `${hasParent?`<label>Linked purchase order<select name="sf21_purchase_order" ${canWrite?'':'disabled'}></select></label>`:''}<div class="row">
    <label>Status${select('status',[...new Set([row.status,...allowed])],row.status,!editable||!canUpdateStatus||!touchesProduction)}</label>
    <label>Progress %${field('progress','number',!editable||!touchesProduction,'min="0" max="100" required')}</label></div>
    <div class="row"><label>Amount${field('amount','number',!canWrite||Boolean(row.sf21_source),'min="0" step="0.01" required')}</label>
    <label>Currency${select('currency',['USD','NZD','CNY'],row.currency,!canWrite||Boolean(row.sf21_source))}</label></div>
    <div class="row"><label>Due date${field('due','date',!canWrite)}</label><label>ETA / Ready date${field('eta','date',!editable)}</label></div>
    <label>Notes<textarea name="details" ${editable?'':'disabled'}>${esc(row.details)}</textarea></label>`}
    ${editable?`<button type="submit" class="primary">${requestEdit?'Save RFQ':quoteEdit?'Save quotation':'Save record'}</button>`:''}
    ${isRFQ&&record&&canWrite&&row.status!=='Accepted'?` <button type="button" id="rfq-status">${row.status==='Closed'?'Reopen RFQ':'Close RFQ'}</button>`:''}</form>
    ${record?`<hr><h3>Messages</h3><div id="messages"></div>${has('chat')?'<form id="messageForm"><label>Message<textarea name="body" required maxlength="10000"></textarea></label><button class="primary">Send</button></form>':''}
    <button id="reloadMessages">Refresh messages</button>${viewLegacy?` <button id="legacyDownload">Download V2 attachment</button>`:''}
    <div id="workflows"></div>`:''}`);

  const form=modal.querySelector('#recordForm');
  const getRFQLines=isRFQ?mountRFQGrid({
    root:modal.querySelector('#rfq-grid'),
    lines:mappedLines,
    currency:form.elements.currency,
    mode:requestEdit?'request':quoteEdit?'quote':'read',
    importer:staff(),
    canApprove:has('approve'),
    catalogue:products,
    priceHistory,
    rfqId:record?.id||null,
    db, checked, action, note, esc,
    onReload: async () => { await load(); await openRecord(records.find(x => x.id === row.id), 'RFQ'); },
  }):null;

  bind('rfq-status',async()=>{
    const status=row.status==='Closed'?(mappedLines.some(line=>line.price!=null)?'Quoted':'Open'):'Closed';
    let update=db.from('records').update({status}).eq('id',row.id);
    update=row.updated_at?update.eq('updated_at',row.updated_at):update.is('updated_at',null);
    if(!await checked(update.select('id').maybeSingle()))throw Error('The RFQ changed. Close and reopen it before saving');
    await logActivityWithLocation('RFQ', row.id, row.reference, 'RFQ_STATUS_UPDATED', `Updated RFQ ${row.reference} status to ${status}.`);
    modal.close();await load();note(`RFQ ${status.toLowerCase()}`);
  });

  if (hasParent) {
    const supplier=form.elements.supplier_id, order=form.elements.sf21_purchase_order;
    const showOrders=()=>{
      const selected=order.value||row.sf21_purchase_order;
      order.innerHTML='<option value="">No linked purchase order</option>';
      for(const po of records.filter(item=>item.kind==='PO'&&item.supplier_id===supplier.value)) {
        order.add(new Option(`${po.reference} · ${po.title}`,po.id,false,po.id===selected));
      }
    };
    showOrders();supplier.onchange=showOrders;
  }

  form.onsubmit=action(async event=>{
    event.preventDefault();
    if (!editable) return;
    const button=form.querySelector('[type=submit]');
    button.disabled=true;
    try {
      const values=Object.fromEntries(new FormData(form));
      if(isRFQ) {
        const linesPayload = getRFQLines();
        let savedId = row.id;
        if (requestEdit) {
          const recPayload = {
            reference: values.reference,
            supplier_id: values.supplier_id || row.supplier_id,
            title: values.title,
            currency: form.elements.currency.value,
            due: values.due || null,
            details: values.details || '',
            kind: 'RFQ',
            status: row.status || 'Open',
          };
          if (record) {
            await checked(db.from('records').update(recPayload).eq('id', row.id));
            await checked(db.from('sf22_rfq_lines').delete().eq('rfq_id', row.id));
          } else {
            const ins = await checked(db.from('records').insert(recPayload).select('id').single());
            savedId = ins.id;
          }
          await checked(db.from('sf22_rfq_lines').insert(linesPayload.map((l, idx) => ({
            rfq_id: savedId,
            line_no: idx + 1,
            product_id: l.product_id || null,
            internal_sku: l.internal_sku,
            supplier_sku: l.supplier_sku || '',
            description: l.description,
            quantity: Number(l.quantity),
            unit: l.unit || 'pcs',
            target_unit_price: l.target !== '' ? Number(l.target) : null,
            units_per_carton: Number(l.units_per_carton || 1),
            carton_cbm: Number(l.carton_cbm || 0),
            carton_gross_kg: Number(l.carton_gross_kg || 0),
            carton_net_kg: Number(l.carton_net_kg || 0),
            product_image: l.product_image || null,
          }))));
          await logActivityWithLocation('RFQ', savedId, values.reference, 'RFQ_SAVED', `Saved ${linesPayload.length} product line(s).`);
        } else if (quoteEdit) {
          for (const l of linesPayload) {
            if (l.id && l.price !== '' && l.price != null) {
              await checked(db.from('sf22_rfq_lines').update({ quoted_unit_price: Number(l.price), lead_time: l.lead_time || '' }).eq('id', l.id));
            }
          }
          await checked(db.from('records').update({ status: 'Quoted' }).eq('id', row.id));
          await logActivityWithLocation('RFQ', row.id, row.reference, 'SUPPLIER_QUOTED', 'Supplier submitted RFQ quotation.');
        }
        await load();
        await openRecord(records.find(item=>item.id===savedId),'RFQ');
        note(quoteEdit?'Quotation saved':'RFQ saved');
        return;
      }
      if (canWrite) {
        if ('amount' in values) values.amount ||= '0';
        if ('progress' in values) values.progress=Number(values.progress);
        if ('due' in values) values.due ||= null;
        if ('eta' in values) values.eta ||= null;
        if ('sf21_purchase_order' in values) values.sf21_purchase_order ||= null;
        if (record) {
          let update=db.from('records').update(values).eq('id',row.id);
          update=row.updated_at?update.eq('updated_at',row.updated_at):update.is('updated_at',null);
          const saved=await checked(update.select('id').maybeSingle());
          if (!saved) throw Error('The record changed. Close and reopen it before saving');
          await logActivityWithLocation(kind, row.id, values.reference || row.reference, `${kind.toUpperCase()}_UPDATED`, `Updated ${kind} ${values.reference || row.reference}.`);
        } else {
          const ins = await checked(db.from('records').insert({...values,kind,status:values.status||row.status}).select('id').single());
          await logActivityWithLocation(kind, ins?.id || null, values.reference || kind, `${kind.toUpperCase()}_CREATED`, `Created ${kind} ${values.reference || ''}.`);
        }
      } else {
        await checked(db.rpc('supplier_update',{r:row.id,new_status:values.status,new_progress:Number(values.progress),new_eta:values.eta||null,new_details:values.details}));
        await logActivityWithLocation(kind, row.id, row.reference, 'SUPPLIER_RECORD_UPDATED', `Supplier updated ${kind} ${row.reference} (${values.status}, ${values.progress}%).`);
      }
      modal.close();await load();note('Saved');
    } finally {button.disabled=false;}
  });

  if (!record) return;
  const messageBox=modal.querySelector('#messages');
  const workflowRoot=modal.querySelector('#workflows');
  async function refreshDetails() {
    const [messages,latest]=await Promise.all([
      allRows(()=>db.from('messages').select('*').eq('record_id',row.id).order('created_at').order('id')),
      checked(db.from('records').select('*').eq('id',row.id).single()),
    ]);
    messageBox.innerHTML=messages.map(m=>`<div class="message"><b>${m.author===user.id?'You':'Team / supplier'}</b> · <span class="mono">${esc(fmtTime(m.created_at))}</span><br>${esc(m.body)}</div>`).join('')||'<p>No messages yet.</p>';
    await extra.record(latest,workflowRoot);
  }
  bind('reloadMessages',refreshDetails);
  const messageForm=modal.querySelector('#messageForm');
  if (messageForm) messageForm.onsubmit=action(async e=>{
    e.preventDefault();
    const body=new FormData(messageForm).get('body').trim();
    if (!body) return;
    const button=messageForm.querySelector('button');button.disabled=true;
    try {
      await checked(db.from('messages').insert({record_id:row.id,author:user.id,body}));
      messageForm.reset();
      await refreshDetails();
    } finally {button.disabled=false;}
  });
  bind('legacyDownload',async()=>{
    const file=await checked(db.storage.from('record-files').createSignedUrl(row.id,60,{download:true}));
    const link=document.createElement('a');link.href=file.signedUrl;link.click();
  });
  await refreshDetails();
  await checked(db.from('alerts').update({seen:true}).eq('record_id',row.id).eq('user_id',user.id).eq('seen',false));
  await load();
}

async function setInvitationPassword() {
  const session=await checked(db.auth.getSession());
  if (!['invite','recovery'].includes(inviteLink.get('type'))||!inviteLink.get('access_token')||!session.session
    || session.session.access_token!==inviteLink.get('access_token')) {
    login('This invitation is missing, expired or already used. Ask your administrator for a new setup link.');
    return;
  }
  app.innerHTML='<div class="login"><h1>Set your password</h1><form><label>New password<input type="password" name="password" autocomplete="new-password" minlength="12" required></label><label>Confirm password<input type="password" name="confirmation" autocomplete="new-password" minlength="12" required></label><button class="primary">Save password</button></form></div>';
  const form=app.querySelector('form');
  form.onsubmit=action(async e=>{
    e.preventDefault();
    const values=new FormData(form),password=values.get('password');
    if(password!==values.get('confirmation'))throw Error('Passwords do not match');
    const button=form.querySelector('button');button.disabled=true;
    try {
      await checked(db.auth.updateUser({password}));
      history.replaceState(null,'',location.pathname);
      await start();
    } finally {button.disabled=false;}
  });
}

if(SUPABASE_URL.includes('YOUR-PROJECT')) login('Configure Supabase in config.js before signing in.');
else (invitation?setInvitationPassword():start()).catch(e=>login(e.message));
