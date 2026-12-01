import { mountPOGrid } from './po-grid.js';
import { mountShippingAllocations } from './shipping-alloc.js';
import { formatDateTimeInTimezone, resolveUserLocation } from './timezone.js';

const fields = {
  item: [['description','Description'], ['quantity','Quantity','number'], ['unit','Unit of measure'], ['unit_price','Unit price','number',true]],
  price: [['unit_price','Unit price','number'], ['lead_time','Lead time / terms','text',true]],
  vessel: [['vessel','Vessel'], ['voyage','Voyage','text',true], ['carrier','Carrier','text',true], ['pol','Port of loading','text',true], ['pod','Port of discharge','text',true], ['etd','Departure','date',true], ['eta','Arrival','date',true]],
  container: [['size','Size / type'], ['booking','Booking number','text',true], ['seal','Seal','text',true], ['bill_of_lading','Bill of lading','text',true]],
  freight: [['forwarder','Forwarder'], ['amount','Quote total','number'], ['currency','Currency','currency'],
    ['ocean_freight','Ocean freight','number',true], ['origin_fees','Origin fees','number',true], ['destination_fees','Destination fees','number',true],
    ['other_fees','Other fees','number',true], ['shipping_line','Shipping line','text',true], ['transit_days','Transit days','number',true],
    ['valid_until','Valid until','date',true], ['terms','Terms','text',true]],
  claim: [['quantity','Affected quantity','number'], ['issue','Issue'], ['requested_resolution','Requested resolution','text',true]],
  payment: [['amount','Amount received','number'], ['paid_on','Payment date','date']],
  payment_confirm: [],
};

const names = {
  item:'Order lines', price:'Supplier prices', vessel:'Vessel and voyage', container:'Containers',
  freight:'Freight quotes', claim:'Claimed SKUs', payment:'Payment ledger', payment_confirm:'Supplier confirmations',
};

const labels = {
  team:'Manage users', suppliers:'Manage suppliers', orders:'Edit PO and RFQ', approve:'Approve and convert RFQs',
  production:'Update production', confirm:'Confirm purchase orders', shipping:'Manage shipments', customs:'Upload customs documents',
  payment_view:'View payment records', payment_write:'Record payments', receipt:'Access payment receipts',
  payment_confirm:'Confirm receipt of payment', claims:'Manage or respond to claims', quote:'Submit supplier prices',
  chat:'Send messages', files:'Upload general attachments',
};

const roleNames = {admin:'Administrator', purchasing:'Purchase Manager', accounts:'Accounts & Logistics', sales:'Sales Manager', logistics:'Production & Logistics'};
const currencies = ['USD','NZD','CNY'];
const cents = number => {
  const [whole, decimals = ''] = String(number).split('.');
  return BigInt(whole || '0') * 100n + BigInt(decimals.padEnd(2,'0').slice(0,2));
};
const money = amount => `${amount / 100n}.${String(amount % 100n).padStart(2,'0')}`;

export function workflows({db, tus, url, esc, checked, action, note, current, show}) {
  const one = (selector, root = document) => root.querySelector(selector);
  const permitted = cap => current().permissions.includes(cap);
  const staff = () => current().profile.role !== 'supplier';
  const viewerLoc = () => {
    const cur = current();
    return resolveUserLocation(
      { ...cur.profile, country: cur.userLocation?.country || cur.profile?.country, timezone: cur.userLocation?.timezone || cur.profile?.timezone },
      cur.suppliers || [],
    );
  };
  const timestamp = value => formatDateTimeInTimezone(value, viewerLoc().timezone);
  const rpc = (name, args) => checked(db.rpc(name, args));
  const option = (value, label = value, chosen) => `<option value="${esc(value)}" ${value===chosen?'selected':''}>${esc(label)}</option>`;
  const editable = (r, c) => ({
    item:staff() && permitted('orders') && !r.sf21_source && (r.kind!=='RFQ' || ['Open','Quoted'].includes(r.status)),
    price:!staff() && permitted('quote') && ['Open','Quoted'].includes(r.status),
    vessel:permitted('shipping'), container:permitted('shipping'), freight:permitted('shipping'),
    claim:staff() && permitted('claims'), payment:staff() && permitted('payment_write'),
    payment_confirm:!staff() && permitted('payment_confirm'),
  }[c]);

  function entryEditor(section, r, category, entries, entry, refresh) {
    const editor = one('[data-editor]', section);
    const matching = entries.filter(e => e.category === (category==='price'?'item':'payment'));
    const keyLabel = ({item:'SKU',price:'SKU',claim:'SKU',container:'Container number',freight:'Freight quote reference',payment:'Payment reference',payment_confirm:'Payment reference'})[category];
    const keyInput = category==='vessel' ? '<input name="key" type="hidden" value="VESSEL">'
      : entry ? `<p>${esc(keyLabel)} · ${esc(entry.entry_key)}</p><input name="key" type="hidden" value="${esc(entry.entry_key)}">`
      : ['price','payment_confirm'].includes(category) ? `<label>${keyLabel}<select name="key" required><option value="">Select</option>${matching.map(e=>option(e.entry_key)).join('')}</select></label>`
      : `<label>${keyLabel}<input name="key" maxlength="200" required></label>`;
    editor.innerHTML = `<form>${keyInput}${fields[category].filter(([key])=>!(category==='item' && r.kind==='RFQ' && key==='unit_price')).map(([key,label,type='text',optional])=>{
      const value = entry?.data[key];
      const control = type==='currency' ? `<select name="${key}">${currencies.map(c=>option(c,c,value||r.currency)).join('')}</select>`
        : `<input type="${type}" name="${key}" value="${esc(value)}" ${type==='number'?'min="0" step="any"':''} ${optional?'':'required'}>`;
      return `<label>${label}${control}</label>`;
    }).join('')}<button class="primary">Save</button> <button type="button" data-cancel>Cancel</button></form>`;
    one('[data-cancel]',editor).onclick=()=>{editor.innerHTML='';};
    if(category==='freight') {
      const form=one('form',editor);
      const components=['ocean_freight','origin_fees','destination_fees','other_fees'].map(name=>form.elements[name]);
      const sum=()=>{
        const hasBreakdown=components.some(input=>input.value!=='');
        form.elements.amount.readOnly=hasBreakdown;
        if(hasBreakdown && components.every(input=>input.value===''||/^\d+(\.\d{0,2})?$/.test(input.value))) {
          form.elements.amount.value=money(components.reduce((total,input)=>total+cents(input.value||'0'),0n));
          form.elements.amount.setCustomValidity('');
        } else form.elements.amount.setCustomValidity(hasBreakdown?'Use up to two decimal places for each charge.':'');
      };
      for(const control of components) control.addEventListener('input',sum);
      sum();
    }
    one('form', editor).onsubmit = action(async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const {key,...data} = Object.fromEntries(new FormData(form));
      for (const k of Object.keys(data)) if (!data[k]) delete data[k];
      if (category==='price') data.currency=r.currency;
      const button=one('button',form);
      button.disabled=true;
      try {
        await rpc('sf21_save_entry',{r:r.id,c:category,k:key,v:data,expected:entry?.updated_at||null});
        await refresh();
        note('Saved');
      } finally {button.disabled=false;}
    });
  }

  function renderEntries(root, r, category, entries, refresh) {
    const rows = entries.filter(e=>e.category===category);
    const canEdit = editable(r,category);
    const canChange = canEdit && !['payment','payment_confirm'].includes(category);
    const section=document.createElement('section');
    section.innerHTML=`<h3>${names[category]}</h3>${rows.map(e=>{
      const values=fields[category].filter(([key])=>e.data[key]!=null).map(([key,label])=>`${label} ${esc(e.data[key])}`);
      return `<p><strong>${esc(e.entry_key)}</strong> ${values.join(' · ')} <small>${esc(timestamp(e.updated_at))}</small>${canChange?` <button type="button" data-edit="${e.id}">Edit</button>`:''}</p>`;
    }).join('') || '<p>No entries yet.</p>'}${canEdit && (category!=='vessel'||!rows.length)?'<button type="button" data-add>Add entry</button>':''}<div data-editor></div>`;
    root.append(section);
    one('[data-add]',section)?.addEventListener('click',()=>entryEditor(section,r,category,entries,null,refresh));
    for (const button of section.querySelectorAll('[data-edit]')) button.onclick=()=>entryEditor(section,r,category,entries,rows.find(e=>e.id===button.dataset.edit),refresh);
  }

  const list = (table,column,value)=>checked(db.from(table).select('*').eq(column,value));
  const refreshRecord = async (r,root)=>record(await checked(db.from('records').select('*').eq('id',r.id).single()),root);
  const sectionFor = (root,html)=>{
    const section=document.createElement('section');
    section.innerHTML=html;
    root.append(section);
    return section;
  };
  const bindForm = (form,fn)=>{
    if(!form)return;
    form.onsubmit=action(async event=>{
      event.preventDefault();
      const button=one('button',form);
      button.disabled=true;
      try {await fn(new FormData(form));}
      finally {button.disabled=false;}
    });
  };

  async function freight(r,supplier) {
    show(`<div class="head"><div><h2>Freight Quotations</h2><p>${esc(r.reference)} · ${esc(supplier)}</p></div><button data-close>Close</button></div><div id="freight-results">Loading quotes…</div>`);
    const root=one('#freight-results');
    async function refresh() {
      const [entries,approvals]=await Promise.all([checked(db.from('sf21_entries').select('*').eq('record_id',r.id).eq('category','freight').order('created_at')),list('sf21_freight_approvals','shipment_id',r.id)]);
      if(!root.isConnected)return;
      const approved=approvals[0];
      const comparisons=entries.map(e=>`<tr><td>${esc(e.entry_key)} · ${esc(e.data.forwarder)}</td><td>${esc(e.data.ocean_freight??'—')}</td><td>${esc(e.data.origin_fees??'—')}</td><td>${esc(e.data.destination_fees??'—')}</td><td>${esc(e.data.other_fees??'—')}</td><td>${esc(e.data.currency)} ${esc(e.data.amount)}</td><td>${approved?.quote_id===e.id?'Approved':staff()&&permitted('shipping')&&!approved?`<button data-approve-quote="${e.id}">Approve quote</button>`:'Submitted'}</td></tr>`).join('');
      root.innerHTML=`<div class="panel"><table><thead><tr><th>Quotation</th><th>Ocean freight</th><th>Origin</th><th>Destination</th><th>Other</th><th>Total</th><th>Status</th></tr></thead><tbody>${comparisons||'<tr><td colspan="7">No quotes yet.</td></tr>'}</tbody></table></div>
        ${approved?`<p>Approved ${esc(timestamp(approved.approved_at))}. Select this quote when saving a container booking in Shipments.</p>`:''}`;
      for(const button of root.querySelectorAll('[data-approve-quote]')) button.onclick=action(async()=>{
        button.disabled=true;
        try {await rpc('sf21_approve_freight',{quote:button.dataset.approveQuote});await refresh();note('Freight quotation approved');}
        finally {button.disabled=false;}
      });
      renderEntries(root,r,'freight',entries,refresh);
      if(approved) one(`[data-edit="${approved.quote_id}"]`,root)?.remove();
    }
    await refresh();
  }

  async function bookings(root,r,entries) {
    const containers=entries.filter(e=>e.category==='container');
    if(!containers.length)return;
    const [booked,approvals]=await Promise.all([list('sf21_bookings','shipment_id',r.id),list('sf21_freight_approvals','shipment_id',r.id)]);
    if(!root.isConnected)return;
    const purchaseOrders=current().records.filter(po=>po.kind==='PO'&&po.supplier_id===r.supplier_id);
    const approval=approvals[0];
    const section=sectionFor(root,`<h3>Container bookings</h3>${containers.map(c=>{
      const booking=booked.find(b=>b.container_id===c.id);
      const linked=booking?.po_ids||[];
      const canEdit=staff()&&permitted('shipping')&&purchaseOrders.length;
      return `<details><summary>${esc(c.entry_key)} · ${linked.length} linked purchase orders</summary>
        ${linked.length?`<p>${linked.map(id=>esc(purchaseOrders.find(po=>po.id===id)?.reference||id)).join(', ')}</p>`:''}
        ${booking?.freight_quote_id?`<p>Approved freight quote linked · ${esc(timestamp(booking.updated_at))}</p>`:''}
        ${canEdit?`<form data-booking="${c.id}"><fieldset><legend>Purchase orders</legend>${purchaseOrders.map(po=>`<label><input type="checkbox" name="po" value="${po.id}" ${linked.includes(po.id)?'checked':''} style="width:auto"> ${esc(po.reference)} · ${esc(po.title)}</label>`).join('')}</fieldset>
          <label>Freight quotation<select name="quote"><option value="">No quotation linked</option>${approval?option(approval.quote_id,'Approved quotation',booking?.freight_quote_id):''}</select></label><button>Save booking</button></form>`:''}</details>`;
    }).join('')}`);
    for(const form of section.querySelectorAll('[data-booking]')) bindForm(form,async data=>{
      const id=form.dataset.booking;
      await rpc('sf21_save_booking',{container:id,orders:data.getAll('po'),approved_quote:data.get('quote')||null,
        expected:booked.find(b=>b.container_id===id)?.updated_at||null});
      await refreshRecord(r,root);note('Container booking saved');
    });
  }

  async function settlements(root,r,entries) {
    const lines=entries.filter(e=>e.category==='claim');
    if(!lines.length)return;
    const rows=await list('sf21_claim_settlements','claim_id',r.id);
    if(!root.isConnected)return;
    const importer=staff()&&permitted('claims');
    const section=sectionFor(root,`<h3>Claim settlements</h3>${rows.map(s=>{
      const sku=lines.find(line=>line.id===s.claim_line_id)?.entry_key;
      const value=s.kind==='Credit'?`${s.currency} ${s.amount}`:`${s.quantity} replacement units`;
      return `<p><strong>${esc(s.reference)}</strong> · ${esc(sku)} · ${esc(value)} · ${s.received_at?`Received ${esc(timestamp(s.received_at))}`:`Outstanding${s.due_on?` · Due ${esc(s.due_on)}`:''}`}
        ${importer&&!s.received_at?` <button data-receive="${s.id}">Mark received</button>`:''}${s.notes?`<br>${esc(s.notes)}`:''}</p>`;
    }).join('')||'<p>No credits or replacements recorded.</p>'}
    ${importer&&!['Resolved','Closed'].includes(r.status)?`<form data-settlement><label>Claimed SKU<select name="line">${lines.map(line=>option(line.id,line.entry_key)).join('')}</select></label>
      <label>Settlement type<select name="kind"><option>Credit</option><option>Replacement</option></select></label>
      <label>Credit amount (${esc(r.currency)}) or replacement quantity<input name="value" type="number" step="any" min="0.000001" required></label>
      <label>Reference<input name="reference" maxlength="200" required></label><label>Due date<input name="due" type="date"></label>
      <label>Notes<textarea name="notes" maxlength="2000"></textarea></label><button>Record settlement</button></form>`:''}`);
    bindForm(one('[data-settlement]',section),async data=>{
      await rpc('sf21_add_settlement',{line:data.get('line'),settlement_kind:data.get('kind'),reference:data.get('reference'),value:data.get('value'),due_on:data.get('due')||null,notes:data.get('notes')});
      await refreshRecord(r,root);note('Settlement recorded');
    });
    for(const button of section.querySelectorAll('[data-receive]')) button.onclick=action(async()=>{
      button.disabled=true;
      try {await rpc('sf21_receive_settlement',{settlement:button.dataset.receive});await refreshRecord(r,root);note('Marked received');}
      finally {button.disabled=false;}
    });
  }

  async function upload(entry, file, status) {
    const configured = new URL(url);
    if (/^[^.]+\.supabase\.co$/.test(configured.hostname)) configured.hostname=configured.hostname.replace('.supabase.co','.storage.supabase.co');
    const transfer=await new Promise((resolve,reject)=>{
      const uploader=new tus.Upload(file,{
        endpoint:new URL('/storage/v1/upload/resumable',configured).href,
        onBeforeRequest:async request=>{
          const session=await checked(db.auth.getSession());
          if (!session.session) throw Error('Sign in again before uploading');
          request.setHeader('authorization',`Bearer ${session.session.access_token}`);
        },
        metadata:{bucketName:'record-files',objectName:entry.data.path,contentType:'application/octet-stream'},
        fingerprint:async ()=>`supplyflow:${configured.host}:${entry.data.path}:${file.lastModified}`,
        chunkSize:6*1024*1024, retryDelays:[0,1000,3000,5000,10000], removeFingerprintOnSuccess:true,
        onProgress:(sent,total)=>{status.textContent=`Uploading ${Math.round(sent/total*100)}%`;},
        onError:reject,onSuccess:resolve,
      });
      uploader.findPreviousUploads().then(previous=>{
        if (previous.length) uploader.resumeFromPreviousUpload(previous[0]);
        uploader.start();
      }).catch(reject);
    }).catch(error=>error);
    try {await rpc('sf21_finish_file',{file_id:entry.id});}
    catch (error) {throw transfer instanceof Error?transfer:error;}
  }

  function renderFiles(root,r,entries,messages,categories,refresh) {
    for (const category of categories) {
      const rows=entries.filter(e=>e.category===category);
      const canUpload=category==='receipt'?staff()&&permitted('receipt'):(category==='customs'?(!staff()||permitted('customs')||permitted('shipping')):permitted('files'));
      const title={receipt:'Payment receipts',customs:'Customs documents',attachment:'Private attachments'}[category];
      const section=document.createElement('section');
      section.innerHTML=`<h3>${title}</h3>${rows.filter(e=>e.data.state==='ready').map(e=>{
        const related=category==='receipt'?entries.find(p=>p.id===e.data.related)?.entry_key:messages.find(m=>m.id===e.data.related)?.body?.slice(0,80);
        return `<p>${category==='customs'?`${esc(e.entry_key)} · `:''}${esc(e.data.filename)}${related?` · ${esc(related)}`:''} · ${esc(timestamp(e.updated_at))} <button data-file="${e.id}">Download</button></p>`;
      }).join('')}${canUpload?`<form><label>File<input name="file" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,video/mp4,video/webm,video/quicktime,video/mpeg,video/x-m4v,application/pdf" required></label>
        ${category==='customs'?'<label>Document type and reference<input name="key" maxlength="200" placeholder="Bill of lading, packing list or declaration" required></label>':''}
        ${category==='receipt'||category==='attachment'?`<label>${category==='receipt'?'Payment':'Attach to your message (optional)'}<select name="related">${category==='receipt'?'':'<option value="">General attachment</option>'}
          ${(category==='receipt'?entries.filter(e=>e.category==='payment'):messages.filter(m=>m.author===current().user.id)).map(item=>option(item.id,category==='receipt'?item.entry_key:item.body.slice(0,80))).join('')}</select></label>`:''}
        <button>Upload</button> <span role="status"></span></form>`:''}`;
      root.append(section);
      for (const button of section.querySelectorAll('[data-file]')) button.onclick=action(async()=>{
        const entry=rows.find(e=>e.id===button.dataset.file);
        const signed=await checked(db.storage.from('record-files').createSignedUrl(entry.data.path,60,{download:entry.data.filename}));
        const link=document.createElement('a');link.href=signed.signedUrl;link.download=entry.data.filename;link.click();
      });
      const form=one('form',section);
      if (form) form.onsubmit=action(async event=>{
        event.preventDefault();
        const file=form.elements.file.files[0], key=form.elements.key?.value, related=form.elements.related?.value||null;
        const button=one('button',form), status=one('[role=status]',form);
        if (!file) throw Error('Select a file');
        button.disabled=true;status.textContent='Preparing upload…';
        try {
          const entry=await rpc('sf21_start_file',{r:r.id,c:category,k:key||file.name,filename:file.name,mime_type:file.type||'application/octet-stream',size:file.size,related});
          await upload(entry,file,status);
          await refresh();
          note('File uploaded');
        } finally {button.disabled=false;status.textContent='';}
      });
    }
  }

  async function record(r, root, showMessages = true) {
    const [entries,history,messages,v22Activity]=await Promise.all([
      checked(db.from('sf21_entries').select('*').eq('record_id',r.id).order('created_at')),
      checked(db.from('sf21_history').select('*').eq('record_id',r.id).order('happened_at',{ascending:false}).limit(100)),
      showMessages?checked(db.from('messages').select('*').eq('record_id',r.id).order('created_at')):[],
      checked(db.from('sf22_activity_log').select('*').eq('entity_id',r.id).order('happened_at',{ascending:false}).limit(100)),
    ]);
    if (!root.isConnected) return;
    root.innerHTML=`<hr><p><small>Created ${esc(timestamp(r.created_at))} · Last changed ${esc(timestamp(r.updated_at))}</small></p>`;

    // V2.2: Normalized 100+ line PO grid & dual confirmation
    if (r.kind === 'PO') {
      const poLines = await checked(db.from('sf22_po_lines').select('*').eq('po_id', r.id).order('line_no'));
      const poBox = sectionFor(root, '');
      const supplier = current().suppliers?.find(s => s.id === r.supplier_id);
      mountPOGrid({
        root: poBox,
        po: r,
        supplier,
        lines: poLines,
        staff: staff(),
        canConfirm: permitted('confirm') || (staff() && permitted('orders')),
        db, checked, action, note, esc,
        onReload: () => refreshRecord(r, root),
      });
    }

    // V2.2: Partial Shipments, Both-Party Confirmation & Draft Excel B/L
    if (r.kind === 'Shipment') {
      const containers = entries.filter(e => e.category === 'container');
      const vesselEntry = entries.find(e => e.category === 'vessel');
      const supplierPOs = current().records.filter(po => po.kind === 'PO' && po.supplier_id === r.supplier_id);
      const poIds = supplierPOs.map(p => p.id);
      const [poLines, allocations, confirmation, trackingMeta] = await Promise.all([
        poIds.length ? checked(db.from('sf22_po_lines').select('*').in('po_id', poIds).order('line_no')) : Promise.resolve([]),
        poIds.length ? checked(db.from('sf22_shipment_allocations').select('*').in('po_id', poIds)) : Promise.resolve([]),
        checked(db.from('sf22_shipment_confirmations').select('*').eq('shipment_id', r.id).maybeSingle()),
        checked(db.from('sf22_shipment_tracking').select('*').eq('shipment_id', r.id).maybeSingle()),
      ]);
      const allocBox = sectionFor(root, '');
      const supplier = current().suppliers?.find(s => s.id === r.supplier_id);
      mountShippingAllocations({
        root: allocBox,
        shipment: r,
        supplier,
        containers,
        vesselMeta: vesselEntry?.data || {},
        trackingMeta,
        confirmation,
        poLines,
        allocations,
        purchaseOrders: supplierPOs,
        staff: staff(),
        canShip: permitted('shipping'),
        canConfirm: permitted('confirm') || (staff() && permitted('shipping')),
        db, checked, action, note, esc,
        onReload: () => refreshRecord(r, root),
      });
    }

    if (r.kind==='Payment') {
      const installments = await checked(db.from('sf22_payment_installments').select('*').eq('payment_record_id', r.id).order('created_at', { ascending: false }));
      const payments=entries.filter(e=>e.category==='payment');
      const instPaid = installments.reduce((sum, i) => sum + Number(i.amount || 0), 0);
      const legacyPaid = payments.reduce((sum, e) => sum + Number(e.data?.amount || 0), 0);
      const totalPaid = instPaid + legacyPaid;
      const paySection = sectionFor(root, `
        <h3>Payment Ledger &amp; Confirmation Images</h3>
        <p>${esc(r.currency)} ${totalPaid.toFixed(2)} paid · ${Math.max(0, Number(r.amount) - totalPaid).toFixed(2)} due</p>
        <div id="pay-installments">${installments.map(inst => `
          <div class="panel" style="margin-top:8px">
            <b>${esc(inst.payment_ref)}</b> · ${esc(inst.currency)} ${Number(inst.amount).toFixed(2)} · ${esc(inst.paid_on)} · ${esc(inst.method)}
            <br><small>Recorded by ${esc(inst.recorded_by_name)} · ${inst.supplier_confirmed ? `Confirmed by supplier (${esc(timestamp(inst.supplier_confirmed_at))})` : 'Awaiting supplier confirmation'}</small>
            ${inst.notes ? `<p>${esc(inst.notes)}</p>` : ''}
            <div data-pay-imgs="${inst.id}"></div>
            ${!staff() && permitted('payment_confirm') && !inst.supplier_confirmed ? `<button type="button" data-confirm-pay="${inst.id}">Confirm receipt of payment</button>` : ''}
          </div>
        `).join('') || '<p>No recorded payment transactions with confirmation images yet.</p>'}</div>
        ${staff() && permitted('payment_write') ? `
          <form id="record-pay-form" class="panel" style="margin-top:10px">
            <h4>Record Payment &amp; Attach Confirmation Image</h4>
            <div class="row">
              <label>Bank / Wire Reference<input name="payment_ref" required placeholder="TT-ANZ-20261201-01"></label>
              <label>Payment Date<input name="paid_on" type="date" required value="${new Date().toISOString().slice(0, 10)}"></label>
              <label>Method<select name="method"><option>TT Wire Transfer</option><option>Letter of Credit (L/C)</option><option>Credit Note Offset</option><option>Other</option></select></label>
              <label>Amount (${esc(r.currency)})<input name="amount" type="number" step="0.01" min="0.01" required></label>
            </div>
            <label>Notes<input name="notes" placeholder="Payment milestone / remarks"></label>
            <label>Payment Confirmation Image(s)<input name="images" type="file" multiple accept="image/*,application/pdf"></label>
            <button class="primary">Record payment &amp; confirmation</button>
          </form>
        ` : ''}
      `);
      for (const inst of installments) {
        const box = paySection.querySelector(`[data-pay-imgs="${inst.id}"]`);
        if (box && Array.isArray(inst.confirmation_images) && inst.confirmation_images.length) {
          for (const img of inst.confirmation_images) {
            if (img.path) {
              db.storage.from('record-files').createSignedUrl(img.path, 300).then(({ data }) => {
                if (!data?.signedUrl || !box.isConnected) return;
                if (String(img.mime_type || '').startsWith('image/')) {
                  box.insertAdjacentHTML('beforeend', `<a href="${esc(data.signedUrl)}" target="_blank" rel="noopener"><img src="${esc(data.signedUrl)}" alt="${esc(img.name)}" style="max-height:110px;border-radius:6px;margin:4px 6px 0 0"></a>`);
                } else {
                  box.insertAdjacentHTML('beforeend', `<a href="${esc(data.signedUrl)}" download="${esc(img.name)}">${esc(img.name)}</a> `);
                }
              });
            }
          }
        }
      }
      for (const btn of paySection.querySelectorAll('[data-confirm-pay]')) {
        btn.onclick = action(async () => {
          await rpc('sf22_confirm_payment_receipt', { p_installment_id: btn.dataset.confirmPay });
          note('Payment receipt confirmed.');
          await refreshRecord(r, root);
        });
      }
      const payForm = paySection.querySelector('#record-pay-form');
      if (payForm) payForm.onsubmit = action(async e => {
        e.preventDefault();
        const fd = new FormData(payForm);
        const files = [...(payForm.elements.images?.files || [])];
        const uploadedImgs = [];
        for (const f of files) {
          const entry = await rpc('sf21_start_file', { r: r.id, c: 'receipt', k: fd.get('payment_ref'), filename: f.name, mime_type: f.type || 'image/png', size: f.size, related: null });
          await upload(entry, f, { textContent: '' });
          uploadedImgs.push({ name: f.name, mime_type: f.type || 'image/png', path: entry.data.path, kind: String(f.type || '').startsWith('image/') ? 'image' : 'file' });
        }
        await checked(db.from('sf22_payment_installments').insert({
          payment_record_id: r.id,
          po_id: r.sf21_purchase_order || null,
          supplier_id: r.supplier_id,
          payment_ref: fd.get('payment_ref'),
          paid_on: fd.get('paid_on'),
          method: fd.get('method'),
          currency: r.currency,
          amount: Number(fd.get('amount')),
          notes: fd.get('notes') || '',
          confirmation_images: uploadedImgs,
          recorded_by_name: current().profile.name,
        }));
        await rpc('sf22_log_activity', { p_entity_type: 'Payment', p_entity_id: r.id, p_entity_ref: r.reference, p_action: 'PAYMENT_RECORDED', p_summary: `Recorded ${r.currency} ${fd.get('amount')} (${fd.get('payment_ref')}).` });
        note('Payment and confirmation image recorded.');
        await refreshRecord(r, root);
      });
    }

    const categories={PO:['item'],Shipment:['vessel','container'],Claim:['claim'],Payment:['payment','payment_confirm']}[r.kind]||[];
    for (const c of categories) renderEntries(root,r,c,entries,()=>refreshRecord(r,root));
    if(r.kind==='Shipment') await bookings(root,r,entries);
    if(r.kind==='Claim') {
      const isClosedClaim = ['Closed', 'Resolved'].includes(r.status);
      const claimCtrlSec = sectionFor(root, `
        <div class="panel" style="display:flex;justify-content:space-between;align-items:center;gap:12px">
          <span><b>Ticket Case Status:</b> ${esc(r.status)} · ${isClosedClaim ? 'Archived under Closed Cases' : 'Active in Open Claims'}</span>
          ${staff() && permitted('claims') ? (!isClosedClaim ? `<button type="button" class="primary" id="close-claim-case-btn">Close Case (Move to Closed Cases)</button>` : `<button type="button" id="reopen-claim-case-btn">Reopen Claim</button>`) : ''}
        </div>
      `);
      const closeCaseBtn = claimCtrlSec.querySelector('#close-claim-case-btn');
      if (closeCaseBtn) closeCaseBtn.onclick = action(async () => {
        await checked(db.from('records').update({ status: 'Closed', progress: 100 }).eq('id', r.id));
        await rpc('sf22_log_activity', { p_entity_type: 'Claim', p_entity_id: r.id, p_entity_ref: r.reference, p_action: 'CLAIM_CLOSED', p_summary: `Closed claim ${r.reference} and moved to Closed Cases.` });
        note('Claim closed and moved to Closed Cases.');
        await refreshRecord(r, root);
      });
      const reopenCaseBtn = claimCtrlSec.querySelector('#reopen-claim-case-btn');
      if (reopenCaseBtn) reopenCaseBtn.onclick = action(async () => {
        await checked(db.from('records').update({ status: 'Open', progress: 15 }).eq('id', r.id));
        await rpc('sf22_log_activity', { p_entity_type: 'Claim', p_entity_id: r.id, p_entity_ref: r.reference, p_action: 'CLAIM_REOPENED', p_summary: `Reopened claim ${r.reference} back to Open Claims.` });
        note('Claim reopened to Open Claims.');
        await refreshRecord(r, root);
      });
      await settlements(root,r,entries);
      const claimMsgs = await checked(db.from('sf22_claim_messages').select('*').eq('claim_id', r.id).order('created_at'));
      const ticketSec = sectionFor(root, `
        <h3>Claim Ticket Messages &amp; Image / Video Evidence (${claimMsgs.length})</h3>
        <div id="claim-thread">${claimMsgs.map(m => `
          <div class="panel" style="margin-top:8px">
            <b>${esc(m.author_name)}</b> · <small>${esc(timestamp(m.created_at))}</small>
            <p>${esc(m.body)}</p>
            <div data-claim-media="${m.id}"></div>
          </div>
        `).join('') || '<p>No claim ticket messages yet.</p>'}</div>
        ${permitted('chat') ? `
          <form id="claim-reply-form" class="panel" style="margin-top:10px">
            <label>Reply<textarea name="body" maxlength="5000"></textarea></label>
            <label>Attach Image / Video Evidence<input name="media" type="file" multiple accept="image/*,video/*"></label>
            <button class="primary">Post claim reply</button>
          </form>
        ` : ''}
      `);
      for (const m of claimMsgs) {
        const mBox = ticketSec.querySelector(`[data-claim-media="${m.id}"]`);
        if (mBox && Array.isArray(m.attachments)) {
          for (const att of m.attachments) {
            if (att.path) {
              db.storage.from('record-files').createSignedUrl(att.path, 300).then(({ data }) => {
                if (!data?.signedUrl || !mBox.isConnected) return;
                if (att.kind === 'image') {
                  mBox.insertAdjacentHTML('beforeend', `<img src="${esc(data.signedUrl)}" alt="${esc(att.name)}" style="max-height:140px;border-radius:6px;margin:4px 6px 0 0">`);
                } else if (att.kind === 'video') {
                  mBox.insertAdjacentHTML('beforeend', `<video src="${esc(data.signedUrl)}" controls style="max-height:180px;border-radius:6px;margin:4px 6px 0 0"></video>`);
                }
              });
            }
          }
        }
      }
      const replyForm = ticketSec.querySelector('#claim-reply-form');
      if (replyForm) replyForm.onsubmit = action(async e => {
        e.preventDefault();
        const fd = new FormData(replyForm);
        const files = [...(replyForm.elements.media?.files || [])];
        const mediaOut = [];
        for (const f of files) {
          const entry = await rpc('sf21_start_file', { r: r.id, c: 'attachment', k: f.name, filename: f.name, mime_type: f.type || 'application/octet-stream', size: f.size, related: null });
          await upload(entry, f, { textContent: '' });
          mediaOut.push({ name: f.name, mime_type: f.type, path: entry.data.path, kind: String(f.type || '').startsWith('video/') ? 'video' : 'image' });
        }
        await checked(db.from('sf22_claim_messages').insert({
          claim_id: r.id,
          author_id: current().user.id,
          author_name: current().profile.name,
          body: String(fd.get('body') || '').trim() || `Attached ${mediaOut.length} media file(s)`,
          attachments: mediaOut,
        }));
        note('Claim reply posted.');
        await refreshRecord(r, root);
      });
    }
    const items=entries.filter(e=>e.category==='item');
    if(r.kind==='RFQ' && r.status==='Quoted' && staff() && permitted('approve') &&
        items.length && items.every(item=>entries.some(e=>e.category==='price'&&e.entry_key===item.entry_key))) {
      root.insertAdjacentHTML('beforeend','<form data-convert><label>New PO reference<input name="reference" required></label><button class="primary">Accept and create PO (V2.1 legacy)</button></form>');
      one('[data-convert]',root).onsubmit=action(async e=>{
        e.preventDefault();
        const form=e.currentTarget;const button=one('button',form);button.disabled=true;
        try {await rpc('sf21_convert',{r:r.id,po_reference:new FormData(form).get('reference')});
          await record(await checked(db.from('records').select('*').eq('id',r.id).single()),root);
          note('PO created. Refresh the purchase order list to open it.');
        } finally {button.disabled=false;}
      });
    }
    const fileCategories = r.kind==='Payment' ? (permitted('receipt')?['receipt']:[]) : ['attachment'];
    renderFiles(root,r,entries,messages,fileCategories,()=>record(r,root));
    const combinedHistory = [
      ...v22Activity.map(a => `<p><span class="mono">${esc(timestamp(a.happened_at))}</span> · <b>${esc(a.actor_name)}</b> (${esc(a.actor_role)})${a.actor_country ? ` · ${esc(a.actor_country)}${a.actor_local_datetime ? ` (${esc(a.actor_local_datetime)})` : ''}` : ''} · ${esc(a.action)} · ${esc(a.summary)}</p>`),
      ...history.map(h => `<p><span class="mono">${esc(timestamp(h.happened_at))}</span> · ${esc(h.source)} · ${esc(h.event)} · ${h.actor===current().user.id?'You':esc(h.actor||'System')}</p>`),
    ].join('');
    root.insertAdjacentHTML('beforeend',`<details open><summary>Activity History (${v22Activity.length + history.length})</summary>${combinedHistory||'<p>No activity recorded yet.</p>'}</details>`);
  }

  async function customs(r, supplier) {
    show(`<div class="head"><div><h2>Customs documents</h2><p>${esc(r.reference)} · ${esc(r.title)} · ${esc(supplier)}</p></div><button data-close>Close</button></div><div id="customs-files" aria-live="polite">Loading documents…</div>`);
    const root=one('#customs-files');
    async function refresh() {
      const [entries,reviews]=await Promise.all([
        checked(db.from('sf21_entries').select('*').eq('record_id',r.id).eq('category','customs').order('created_at')),
        checked(db.from('sf21_customs_reviews').select('*').eq('record_id',r.id).order('id',{ascending:false})),
      ]);
      if (!root.isConnected) return;
      root.innerHTML=entries.some(e=>e.data.state==='ready')?'':'<p>No customs documents uploaded yet.</p>';
      renderFiles(root,r,entries,[],['customs'],refresh);
      const ready=entries.filter(e=>e.data.state==='ready');
      if(!ready.length)return;
      const section=sectionFor(root,`<h3>Document review</h3>${ready.map(e=>{
        const history=reviews.filter(review=>review.document_id===e.id);
        return `<details><summary>${esc(e.entry_key)} · ${esc(history[0]?.decision||'Awaiting review')}</summary>
          ${history.map(h=>`<p>${esc(timestamp(h.reviewed_at))} · ${esc(h.decision)}${h.comments?` · ${esc(h.comments)}`:''}</p>`).join('')}
          ${staff()&&permitted('customs')?`<form data-review="${e.id}"><label>Decision<select name="decision"><option>Under review</option><option>Approved</option><option>Corrections requested</option></select></label>
          <label>Comments<textarea name="comments" maxlength="2000"></textarea></label><button>Save review</button></form>`:''}</details>`;
      }).join('')}`);
      for(const form of section.querySelectorAll('[data-review]')) bindForm(form,async data=>{
        await rpc('sf21_review_customs',{document:form.dataset.review,decision:data.get('decision'),comments:data.get('comments'),expected:reviews.find(h=>h.document_id===form.dataset.review)?.id||null});
        await refresh();note('Document review saved');
      });
    }
    try {await refresh();}
    catch(error) {if(root.isConnected)root.textContent=error.message;throw error;}
  }

  async function team(suppliers) {
    const [members, pendingApprovals] = await Promise.all([
      rpc('sf21_team'),
      db.from('sf22_account_approvals').select('*').eq('approval_status', 'pending').order('created_at', { ascending: false }).then(({ data }) => data || []),
    ]);
    const isImporterAdmin = current().profile?.role === 'importer' || permitted('team');
    const importerCount = members.filter(m => m.role !== 'supplier').length;
    const supplierCount = members.filter(m => m.role === 'supplier').length;
    const validRoles=member=>member.role==='supplier'?['sales','logistics']:['purchasing','accounts'];
    show(`<div class="head"><h2>Team and permissions</h2><button data-close>Close</button></div>
      <div class="panel" style="margin-bottom:12px">
        <b>Seat Quotas:</b> Importer Side <b>${importerCount} / 5</b> · Exporter / Supplier Side <b>${supplierCount} / 5</b>
        <br><small>Login email approval authority remains with Importer Administration. Invited emails are pre-approved; self-registered emails require Importer Admin approval below.</small>
      </div>
      ${pendingApprovals.length ? `<div class="panel" style="margin-bottom:12px">
        <h3>Pending Account Login Email Approvals (${pendingApprovals.length})</h3>
        ${pendingApprovals.map(req => `
          <div style="border-top:1px solid #e2e8f0;padding:8px 0;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <div>
              <b>${esc(req.full_name)}</b> · <span class="mono">${esc(req.email)}</span><br>
              <small>${esc(req.requested_side === 'supplier' ? 'Exporter / Supplier Side' : 'Importer Side')} · Role: ${esc(roleNames[req.requested_team_role] || req.requested_team_role)}</small>
            </div>
            ${isImporterAdmin ? `<div style="display:flex;gap:6px">
              <button type="button" class="primary" data-approve-email="${req.user_id}">Approve Login Email</button>
              <button type="button" data-reject-email="${req.user_id}">Decline</button>
            </div>` : '<small>Requires Importer Administration</small>'}
          </div>`).join('')}
      </div>` : ''}
      <form id="invite"><label>Name<input name="name" required maxlength="120"></label><label>Email<input name="email" type="email" required></label>
      <label>Role<select name="role">${Object.keys(roleNames).slice(1).map(key=>option(key,roleNames[key])).join('')}</select></label>
      <label id="invite-supplier">Supplier<select name="supplier"><option value="">Select supplier</option>${suppliers.map(s=>option(s.id,s.name)).join('')}</select></label>
      <button class="primary">Pre-approve &amp; Send Email Invitation</button> <p role="status"></p></form><hr>
      ${members.map(m=>`<details><summary>${esc(m.name)} · ${esc(roleNames[m.team_role])}</summary><p>${esc(m.email)} · ${esc(suppliers.find(s=>s.id===m.supplier_id)?.name||'Importer')}</p>
      ${m.role==='importer'?'<p>Existing administrator</p>':`<form data-member="${m.id}"><label>Role<select name="role">${validRoles(m).map(key=>option(key,roleNames[key],m.team_role)).join('')}</select></label>
      ${Object.keys(labels).filter(key=>key!=='team').map(key=>`<label>${labels[key]}<select name="${key}">${[['','Role default'],['true','Allow'],['false','Deny']].map(([v,l])=>option(v,l,m.permissions[key]===undefined?'':String(m.permissions[key]))).join('')}</select></label>`).join('')}
      <button>Save permissions</button><small> Last changed ${esc(timestamp(m.updated_at))}</small></form>`}</details>`).join('')}`);
    for (const btn of document.querySelectorAll('[data-approve-email]')) btn.onclick=action(async()=>{
      await rpc('sf22_review_account_approval',{p_user_id:btn.dataset.approveEmail,p_decision:'approved'});
      await team(suppliers);note('Login email approved by Importer Administration.');
    });
    for (const btn of document.querySelectorAll('[data-reject-email]')) btn.onclick=action(async()=>{
      await rpc('sf22_review_account_approval',{p_user_id:btn.dataset.rejectEmail,p_decision:'rejected'});
      await team(suppliers);note('Login email request declined.');
    });
    const invite=one('#invite');
    const select=one('[name=role]',invite);
    const supplier=one('[name=supplier]',invite);
    const toggle=()=>{supplier.disabled=!['sales','logistics'].includes(select.value);supplier.required=!supplier.disabled;one('#invite-supplier').hidden=supplier.disabled;};
    toggle();select.onchange=toggle;
    invite.onsubmit=action(async e=>{
      e.preventDefault();
      const body=Object.fromEntries(new FormData(invite));
      const isSupplierSide = ['sales','logistics'].includes(body.role);
      if (!isSupplierSide && importerCount >= 5) throw Error('Maximum 5 importer side users reached (5/5).');
      if (isSupplierSide && supplierCount >= 5) throw Error('Maximum 5 exporter / supplier side users reached (5/5).');
      const button=one('button',invite);button.disabled=true;
      try {
        const {error}=await db.functions.invoke('invite-user',{body});
        if(error){const response=await error.context?.json?.().catch(()=>null);throw Error(response?.error||error.message);}
        await team(suppliers);note('Email invitation sent. User will create their own password.');
      } finally {button.disabled=false;}
    });
    for (const form of document.querySelectorAll('[data-member]')) form.onsubmit=action(async e=>{
      e.preventDefault();
      const {role,...values}=Object.fromEntries(new FormData(form));
      const overrides=Object.fromEntries(Object.entries(values).filter(([,v])=>v!=='').map(([key,value])=>[key,value==='true']));
      await rpc('sf21_set_access',{member_id:form.dataset.member,team_role:role,overrides});
      const loc = viewerLoc();
      await rpc('sf22_log_activity', {
        p_entity_type: 'Team',
        p_entity_id: form.dataset.member,
        p_entity_ref: role,
        p_action: 'USER_PERMISSIONS_UPDATED',
        p_summary: `Updated team permissions and role to ${roleNames[role] || role}.`,
        p_metadata: { actor_country: loc.country, actor_timezone: loc.timezone, actor_local_datetime: formatDateTimeInTimezone(new Date().toISOString(), loc.timezone) },
      });
      note('Permissions saved');
    });
  }

  async function uploadRecordFile(recordId, category, key, file, statusEl = { textContent: '' }) {
    const entry = await rpc('sf21_start_file', {
      r: recordId,
      c: category,
      k: key || file.name,
      filename: file.name,
      mime_type: file.type || 'application/octet-stream',
      size: file.size,
      related: null,
    });
    await upload(entry, file, statusEl);
    return entry;
  }

  return {record,team,customs,freight,uploadRecordFile};
}
