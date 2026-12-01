import React, { useMemo, useState } from 'react';
import { CheckCircle2, CreditCard, Download, FileImage, Plus, Search, X } from 'lucide-react';
import { formatDateTimeInTimezone, NZ_TIMEZONE } from '../lib/timezone';
import type { CurrencyCode, MediaAttachment, PaymentInstallment, SFRecord, Supplier } from '../lib/types';

interface PaymentsViewProps {
  payments: SFRecord[];
  purchaseOrders: SFRecord[];
  suppliers: Supplier[];
  installments: PaymentInstallment[];
  isStaff: boolean;
  canWritePayment: boolean;
  canConfirmPayment: boolean;
  viewerTimezone?: string;
  onRecordPayment: (payload: {
    payment_record_id?: string;
    create_new_record?: boolean;
    new_reference?: string;
    new_title?: string;
    po_id?: string;
    supplier_id: string;
    total_due_amount?: string;
    payment_ref: string;
    paid_on: string;
    method: string;
    currency: CurrencyCode;
    amount: string;
    notes: string;
    confirmation_images: MediaAttachment[];
  }) => void;
  onConfirmPaymentReceipt: (installmentId: string) => void;
}

async function filesToAttachments(files: File[]): Promise<MediaAttachment[]> {
  const readUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
      reader.readAsDataURL(file);
    });

  const out: MediaAttachment[] = [];
  for (const f of files) {
    const url = await readUrl(f);
    out.push({
      id: `payimg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: f.name,
      mime_type: f.type || 'image/png',
      kind: f.type.startsWith('image/') ? 'image' : 'file',
      size_bytes: f.size,
      url,
    });
  }
  return out;
}

export const PaymentsView: React.FC<PaymentsViewProps> = ({
  payments,
  purchaseOrders,
  suppliers,
  installments,
  isStaff,
  canWritePayment,
  canConfirmPayment,
  viewerTimezone = NZ_TIMEZONE,
  onRecordPayment,
  onConfirmPaymentReceipt,
}) => {
  const [search, setSearch] = useState('');
  const [activePaymentId, setActivePaymentId] = useState<string | null>(null);
  const [showRecordModal, setShowRecordModal] = useState(false);
  const [lightboxImg, setLightboxImg] = useState<MediaAttachment | null>(null);

  // Form state
  const [targetMode, setTargetMode] = useState<'existing' | 'new'>(payments.length ? 'existing' : 'new');
  const [paymentRecordId, setPaymentRecordId] = useState(payments[0]?.id || '');
  const [poId, setPoId] = useState(purchaseOrders[0]?.id || '');
  const [newRef, setNewRef] = useState(`PAY-2026-${Math.floor(65 + Math.random() * 30)}`);
  const [newTitle, setNewTitle] = useState('');
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || '');
  const [totalDueAmount, setTotalDueAmount] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [paidOn, setPaidOn] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState('TT Wire Transfer');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmationImages, setConfirmationImages] = useState<MediaAttachment[]>([]);

  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || 'Unknown';
  const poById = useMemo(() => new Map(purchaseOrders.map((p) => [p.id, p])), [purchaseOrders]);

  const paidByRecord = useMemo(() => {
    const map = new Map<string, number>();
    for (const i of installments) {
      map.set(i.payment_record_id, (map.get(i.payment_record_id) || 0) + Number(i.amount || 0));
    }
    return map;
  }, [installments]);

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter(
      (p) =>
        !q ||
        [p.reference, p.title, p.status, supplierName(p.supplier_id)].some((v) =>
          String(v || '').toLowerCase().includes(q),
        ),
    );
  }, [payments, search, suppliers]);

  const activePayment = useMemo(
    () => payments.find((p) => p.id === activePaymentId) || null,
    [payments, activePaymentId],
  );
  const activeInstallments = useMemo(
    () => (activePayment ? installments.filter((i) => i.payment_record_id === activePayment.id) : []),
    [installments, activePayment],
  );

  const openModalForRecord = (rec?: SFRecord) => {
    if (rec) {
      setTargetMode('existing');
      setPaymentRecordId(rec.id);
      setSupplierId(rec.supplier_id);
      setCurrency(rec.currency);
      const alreadyPaid = paidByRecord.get(rec.id) || 0;
      const remaining = Math.max(0, Number(rec.amount) - alreadyPaid);
      setAmount(remaining > 0 ? remaining.toFixed(2) : '');
    } else {
      setTargetMode(payments.length ? 'existing' : 'new');
      setPaymentRecordId(payments[0]?.id || '');
      const firstPo = purchaseOrders[0];
      if (firstPo) {
        setPoId(firstPo.id);
        setSupplierId(firstPo.supplier_id);
        setCurrency(firstPo.currency);
        setTotalDueAmount(firstPo.amount);
      }
      setAmount('');
    }
    setPaymentRef(`TT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(100 + Math.random() * 899)}`);
    setPaidOn(new Date().toISOString().slice(0, 10));
    setNotes('');
    setConfirmationImages([]);
    setShowRecordModal(true);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1C242B]">Payments &amp; Remittance Confirmation</h1>
          <p className="text-sm text-[#5C584F]">
            Record full or partial supplier payments, attach bank wire confirmation images, and track supplier receipt confirmations.
          </p>
        </div>
        {isStaff && canWritePayment && (
          <button
            type="button"
            onClick={() => openModalForRecord()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#132744]"
          >
            <Plus className="h-3.5 w-3.5" /> Record Payment
          </button>
        )}
      </div>

      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search payment reference, title, supplier..."
          className="w-full rounded-lg border border-[#B8AE9A] bg-white pl-9 pr-3 py-2 text-sm"
        />
      </div>

      {/* Payments Summary Table */}
      <div className="overflow-x-auto rounded-xl border border-[#D5CEBE] bg-white">
        <table className="w-full text-left border-collapse text-[13px]">
          <thead className="bg-[#FAF8F4] text-[11px] font-semibold text-[#5C584F] border-b border-[#D5CEBE]">
            <tr>
              <th className="px-4 py-2.5">Reference</th>
              <th className="px-4 py-2.5">Title &amp; PO</th>
              <th className="px-4 py-2.5">Supplier</th>
              <th className="px-4 py-2.5 text-right">Order Total</th>
              <th className="px-4 py-2.5 text-right">Recorded Paid</th>
              <th className="px-4 py-2.5 text-right">Balance Due</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E6E0D4]">
            {filteredPayments.map((p) => {
              const paid = paidByRecord.get(p.id) || 0;
              const total = Number(p.amount || 0);
              const due = Math.max(0, total - paid);
              const po = p.sf21_purchase_order ? poById.get(p.sf21_purchase_order) : null;
              const entryCount = installments.filter((i) => i.payment_record_id === p.id).length;
              return (
                <tr key={p.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-2.5 font-mono-tabular font-semibold whitespace-nowrap">{p.reference}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-[#1C242B]">{p.title}</div>
                    {po && <div className="font-mono-tabular text-xs text-[#6D675C]">PO: {po.reference}</div>}
                  </td>
                  <td className="px-4 py-2.5 text-[#5C584F]">{supplierName(p.supplier_id)}</td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular">
                    {p.currency} {total.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular text-emerald-700 font-medium">
                    {p.currency} {paid.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular text-[#1C242B]">
                    {p.currency} {due.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-2.5 font-medium">{p.status}</td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                    <button
                      type="button"
                      onClick={() => setActivePaymentId(p.id)}
                      className="rounded-lg border border-[#B8AE9A] bg-white px-2.5 py-1 text-xs font-medium hover:bg-[#FAF8F4]"
                    >
                      Ledger ({entryCount})
                    </button>
                    {isStaff && canWritePayment && (
                      <button
                        type="button"
                        onClick={() => openModalForRecord(p)}
                        className="rounded-lg bg-[#1B365D] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#132744]"
                      >
                        + Pay
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* All Recorded Payments & Confirmation Images Ledger */}
      <div className="rounded-xl border border-[#D5CEBE] bg-white p-5 space-y-3">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
          <CreditCard className="h-4 w-4 text-[#1B365D]" />
          <h2 className="text-base font-semibold text-[#1C242B]">
            Recorded Payment Transactions &amp; Confirmation Slips ({installments.length})
          </h2>
        </div>

        <div className="space-y-3">
          {installments.map((inst) => {
            const parent = payments.find((p) => p.id === inst.payment_record_id);
            return (
              <div key={inst.id} className="rounded-xl border border-[#D5CEBE] bg-slate-50/70 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono-tabular font-bold text-[#1C242B]">{inst.payment_ref}</span>
                      <span>·</span>
                      <span className="font-medium text-[#292621]">{parent?.reference || inst.payment_record_id}</span>
                      <span>·</span>
                      <span className="text-[#5C584F]">{supplierName(inst.supplier_id)}</span>
                      <span>·</span>
                      <span className="font-mono-tabular text-[#5C584F]">{inst.paid_on}</span>
                      <span>·</span>
                      <span className="text-[#5C584F]">{inst.method}</span>
                    </div>
                    <div className="mt-1 text-sm font-bold font-mono-tabular text-[#1C242B]">
                      {inst.currency} {Number(inst.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      {inst.notes && <span className="ml-2 font-sans text-xs font-normal text-[#5C584F]">— {inst.notes}</span>}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#6D675C]">
                      Recorded by {inst.recorded_by} on {formatDateTimeInTimezone(inst.recorded_at, viewerTimezone)}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {inst.supplier_confirmed ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Confirmed by {inst.supplier_confirmed_by || 'Supplier'}
                      </span>
                    ) : !isStaff && canConfirmPayment ? (
                      <button
                        type="button"
                        onClick={() => onConfirmPaymentReceipt(inst.id)}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        Confirm Receipt of Payment
                      </button>
                    ) : (
                      <span className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                        Awaiting Supplier Receipt Confirmation
                      </span>
                    )}
                  </div>
                </div>

                {inst.confirmation_images.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                    {inst.confirmation_images.map((img) => (
                      <div key={img.id} className="rounded-lg border border-[#D5CEBE] bg-white p-1.5 space-y-1">
                        {img.kind === 'image' ? (
                          <button type="button" onClick={() => setLightboxImg(img)} className="block w-full">
                            <img src={img.url} alt={img.name} className="h-24 w-full rounded object-cover" />
                          </button>
                        ) : (
                          <div className="flex h-24 items-center justify-center rounded bg-[#EFECE4] text-xs text-[#5C584F] p-2 text-center">
                            {img.name}
                          </div>
                        )}
                        <div className="flex items-center justify-between text-[11px] text-[#5C584F] px-0.5">
                          <span className="truncate">{img.name}</span>
                          <a href={img.url} download={img.name} className="text-[#1B365D] hover:underline shrink-0 ml-1">
                            <Download className="h-3 w-3" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {installments.length === 0 && (
            <p className="text-xs text-[#6D675C] py-4 text-center">No payment transactions recorded yet.</p>
          )}
        </div>
      </div>

      {/* Record Payment Modal */}
      {showRecordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#D5CEBE] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#D5CEBE] pb-3">
              <h2 className="text-lg font-bold text-[#1C242B]">Record Payment &amp; Confirmation Image</h2>
              <button
                type="button"
                onClick={() => setShowRecordModal(false)}
                className="rounded-lg border border-[#B8AE9A] p-1.5 text-[#6D675C] hover:text-[#1C242B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const existing = targetMode === 'existing' ? payments.find((p) => p.id === paymentRecordId) : null;
                onRecordPayment({
                  payment_record_id: existing?.id,
                  create_new_record: targetMode === 'new',
                  new_reference: newRef.trim(),
                  new_title: newTitle.trim() || `Payment for ${poById.get(poId)?.reference || 'Order'}`,
                  po_id: existing?.sf21_purchase_order || poId || undefined,
                  supplier_id: existing?.supplier_id || supplierId,
                  total_due_amount: totalDueAmount || amount,
                  payment_ref: paymentRef.trim(),
                  paid_on: paidOn,
                  method,
                  currency: existing?.currency || currency,
                  amount,
                  notes: notes.trim(),
                  confirmation_images: confirmationImages,
                });
                setShowRecordModal(false);
              }}
              className="space-y-3.5"
            >
              <div className="flex rounded-lg bg-[#EFECE4] p-1 text-xs font-medium">
                <button
                  type="button"
                  disabled={payments.length === 0}
                  onClick={() => setTargetMode('existing')}
                  className={`flex-1 rounded-md py-1.5 ${targetMode === 'existing' ? 'bg-white text-[#1C242B] shadow-sm' : 'text-[#5C584F]'} disabled:opacity-40`}
                >
                  Add to Existing Payment Record
                </button>
                <button
                  type="button"
                  onClick={() => setTargetMode('new')}
                  className={`flex-1 rounded-md py-1.5 ${targetMode === 'new' ? 'bg-white text-[#1C242B] shadow-sm' : 'text-[#5C584F]'}`}
                >
                  Create New Payment Record
                </button>
              </div>

              {targetMode === 'existing' ? (
                <label className="block text-xs font-medium text-[#36332C]">
                  Payment Record *
                  <select
                    value={paymentRecordId}
                    onChange={(e) => {
                      const rec = payments.find((p) => p.id === e.target.value);
                      setPaymentRecordId(e.target.value);
                      if (rec) {
                        setCurrency(rec.currency);
                        setSupplierId(rec.supplier_id);
                      }
                    }}
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-sm"
                  >
                    {payments.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.reference} · {p.title} ({p.currency} {p.amount})
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-[#D5CEBE] bg-[#FAF8F4] p-3">
                  <label className="block text-xs font-medium text-[#36332C]">
                    New Payment Ref *
                    <input
                      required
                      value={newRef}
                      onChange={(e) => setNewRef(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-1.5 text-sm font-mono-tabular"
                    />
                  </label>
                  <label className="block text-xs font-medium text-[#36332C]">
                    Linked Purchase Order
                    <select
                      value={poId}
                      onChange={(e) => {
                        setPoId(e.target.value);
                        const po = poById.get(e.target.value);
                        if (po) {
                          setSupplierId(po.supplier_id);
                          setCurrency(po.currency);
                          setTotalDueAmount(po.amount);
                        }
                      }}
                      className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-1.5 text-xs"
                    >
                      {purchaseOrders.map((po) => (
                        <option key={po.id} value={po.id}>
                          {po.reference} · {supplierName(po.supplier_id)} ({po.currency} {po.amount})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-[#36332C] sm:col-span-2">
                    Payment Title *
                    <input
                      required
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="e.g. 70% Balance against B/L — PO-2026-091"
                      className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-1.5 text-sm"
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block text-xs font-medium text-[#36332C]">
                  Bank / Wire Reference *
                  <input
                    required
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="TT-ANZ-20261201-01"
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#36332C]">
                  Payment Date *
                  <input
                    type="date"
                    required
                    value={paidOn}
                    onChange={(e) => setPaidOn(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#36332C]">
                  Payment Method
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-sm"
                  >
                    <option>TT Wire Transfer</option>
                    <option>Letter of Credit (L/C)</option>
                    <option>Credit Note Offset</option>
                    <option>Other</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-[#36332C]">
                  Amount Paid ({currency}) *
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#36332C]">
                  Remarks / Notes
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. 70% balance transfer upon Draft B/L"
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <div className="rounded-lg border border-dashed border-[#B8AE9A] bg-[#FAF8F4] p-3 space-y-2">
                <label className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#36332C]">
                  <span className="inline-flex items-center gap-1.5">
                    <FileImage className="h-4 w-4 text-[#1B365D]" />
                    Attach Payment Confirmation Image / Bank Slip *
                  </span>
                  <input
                    type="file"
                    multiple
                    accept="image/*,application/pdf"
                    onChange={async (e) => {
                      if (!e.target.files?.length) return;
                      const atts = await filesToAttachments(Array.from(e.target.files));
                      setConfirmationImages((prev) => [...prev, ...atts]);
                    }}
                    className="text-xs"
                  />
                </label>
                {confirmationImages.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {confirmationImages.map((img) => (
                      <div key={img.id} className="rounded border border-[#D5CEBE] bg-white p-1.5 text-xs">
                        {img.kind === 'image' ? (
                          <img src={img.url} alt={img.name} className="h-20 w-full rounded object-cover" />
                        ) : (
                          <div className="flex h-20 items-center justify-center bg-[#EFECE4] text-[11px]">{img.name}</div>
                        )}
                        <div className="mt-1 truncate font-mono-tabular text-[11px]">{img.name}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRecordModal(false)}
                  className="rounded-lg border border-[#B8AE9A] px-4 py-2 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744]"
                >
                  Save Payment &amp; Confirmation
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Specific Payment Ledger Modal */}
      {activePayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-[#D5CEBE] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-[#D5CEBE] pb-3">
              <div>
                <div className="font-mono-tabular text-xs font-semibold text-[#1B365D]">{activePayment.reference}</div>
                <h2 className="text-lg font-bold text-[#1C242B]">{activePayment.title}</h2>
              </div>
              <button
                type="button"
                onClick={() => setActivePaymentId(null)}
                className="rounded-lg border border-[#B8AE9A] p-1.5 text-[#6D675C] hover:text-[#1C242B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              {activeInstallments.map((inst) => (
                <div key={inst.id} className="rounded-lg border border-[#D5CEBE] bg-[#FAF8F4] p-3 text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-tabular font-bold text-[#1C242B]">
                      {inst.payment_ref} · {inst.currency} {inst.amount}
                    </span>
                    <span className="font-mono-tabular text-[#6D675C]">{inst.paid_on}</span>
                  </div>
                  {inst.notes && <p className="text-[#36332C]">{inst.notes}</p>}
                  {inst.confirmation_images.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {inst.confirmation_images.map((img) => (
                        <button
                          key={img.id}
                          type="button"
                          onClick={() => setLightboxImg(img)}
                          className="rounded border border-[#D5CEBE] bg-white p-1"
                        >
                          {img.kind === 'image' ? (
                            <img src={img.url} alt={img.name} className="h-20 w-28 rounded object-cover" />
                          ) : (
                            <span className="px-2 py-1 text-xs">{img.name}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {activeInstallments.length === 0 && (
                <p className="text-xs text-[#6D675C]">No installments recorded on this payment yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lightbox */}
      {lightboxImg && (
        <div
          onClick={() => setLightboxImg(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 p-6"
        >
          <div className="max-w-4xl space-y-2 text-center" onClick={(e) => e.stopPropagation()}>
            <img src={lightboxImg.url} alt={lightboxImg.name} className="max-h-[80vh] rounded-lg object-contain mx-auto" />
            <div className="flex items-center justify-center gap-3 text-xs text-white">
              <span>{lightboxImg.name}</span>
              <a href={lightboxImg.url} download={lightboxImg.name} className="underline">
                Download
              </a>
              <button
                type="button"
                onClick={() => setLightboxImg(null)}
                className="rounded border border-white/40 px-3 py-1 hover:bg-white/10"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
