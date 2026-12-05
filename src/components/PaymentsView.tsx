import React, { useMemo, useState } from 'react';
import { BadgeDollarSign, CheckCircle2, CreditCard, Download, FileImage, Plus, Search, X } from 'lucide-react';
import { uploadFilesAsMediaAttachments } from '../lib/fileUpload';
import { detectBrowserTimeZone, formatDateTimeInTimezone } from '../lib/timezone';
import type { CurrencyCode, MediaAttachment, PaymentInstallment, SFRecord, Supplier } from '../lib/types';
import { AuthorizedDownloadButton, AuthorizedImage } from './AuthorizedMedia';

interface PaymentsViewProps {
  payments: SFRecord[];
  purchaseOrders: SFRecord[];
  claims?: SFRecord[];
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
  onOpenSupplierCredits?: () => void;
}

export const PaymentsView: React.FC<PaymentsViewProps> = ({
  payments,
  purchaseOrders,
  claims = [],
  suppliers,
  installments,
  isStaff,
  canWritePayment,
  canConfirmPayment,
  viewerTimezone = detectBrowserTimeZone(),
  onRecordPayment,
  onConfirmPaymentReceipt,
  onOpenSupplierCredits,
}) => {
  const [search, setSearch] = useState('');
  const [activePaymentId, setActivePaymentId] = useState<string | null>(null);
  const [showRecordModal, setShowRecordModal] = useState(false);
  const [lightboxImg, setLightboxImg] = useState<MediaAttachment | null>(null);
  const [slipUploadStatus, setSlipUploadStatus] = useState('');
  const [slipUploadError, setSlipUploadError] = useState('');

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

  const availableCreditBySupplierCurrency = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of claims) {
      if (c.claim_outcome === 'Credit Added') {
        const amt = Number(c.claim_outcome_amount || c.amount || 0);
        if (Number.isFinite(amt) && amt > 0) {
          const key = `${c.supplier_id}::${c.currency}`;
          map.set(key, (map.get(key) || 0) + amt);
        }
      }
    }
    for (const i of installments) {
      if (i.method === 'Credit Note Offset') {
        const amt = Number(i.amount || 0);
        if (Number.isFinite(amt) && amt > 0) {
          const key = `${i.supplier_id}::${i.currency}`;
          map.set(key, (map.get(key) || 0) - amt);
        }
      }
    }
    const clean = new Map<string, number>();
    for (const [k, v] of map.entries()) {
      const rounded = Math.round((v + Number.EPSILON) * 100) / 100;
      if (rounded > 0) clean.set(k, rounded);
    }
    return clean;
  }, [claims, installments]);

  const totalCreditSummaryByCurrency = useMemo(() => {
    const map = new Map<CurrencyCode, number>();
    for (const [key, val] of availableCreditBySupplierCurrency.entries()) {
      const cur = key.split('::')[1] as CurrencyCode;
      map.set(cur, Math.round(((map.get(cur) || 0) + val + Number.EPSILON) * 100) / 100);
    }
    return Array.from(map.entries());
  }, [availableCreditBySupplierCurrency]);

  const activeModalCredit = useMemo(() => {
    const existing = targetMode === 'existing' ? payments.find((p) => p.id === paymentRecordId) : null;
    const sup = existing?.supplier_id || supplierId;
    const cur = existing?.currency || currency;
    if (!sup || !cur) return 0;
    return availableCreditBySupplierCurrency.get(`${sup}::${cur}`) || 0;
  }, [targetMode, payments, paymentRecordId, supplierId, currency, availableCreditBySupplierCurrency]);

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
          <h1 className="text-2xl font-bold text-[#0F172A]">Payments &amp; Remittance Confirmation</h1>
          <p className="text-sm text-[#475569]">
            Record full or partial supplier payments, attach bank wire confirmation images, and track supplier receipt confirmations.
          </p>
        </div>
        {isStaff && canWritePayment && (
          <button
            type="button"
            onClick={() => openModalForRecord()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#174CD0]"
          >
            <Plus className="h-3.5 w-3.5" /> Record Payment
          </button>
        )}
      </div>

      {!isStaff && (() => {
        const pendingReceipts = installments.filter((i) => !i.supplier_confirmed);
        if (pendingReceipts.length === 0) return null;
        return (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-950">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-amber-600 px-1.5 text-[11px] font-bold font-mono-tabular text-white">
                {pendingReceipts.length}
              </span>
              <span>
                <strong>
                  {pendingReceipts.length} payment{pendingReceipts.length === 1 ? '' : 's'} recorded by importer
                </strong>{' '}
                awaiting your receipt confirmation below.
              </span>
            </div>
          </div>
        );
      })()}

      {totalCreditSummaryByCurrency.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-emerald-900">
            <BadgeDollarSign className="h-4 w-4 shrink-0 text-emerald-700" />
            <span className="font-semibold">
              {isStaff ? 'Available Supplier Credits:' : 'Available Account Credit Balance:'}
            </span>
            {totalCreditSummaryByCurrency.map(([cur, amt]) => (
              <span
                key={cur}
                className="rounded border border-emerald-200 bg-white px-2 py-0.5 font-mono-tabular font-bold text-emerald-800"
              >
                {cur} {amt.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </span>
            ))}
          </div>
          {onOpenSupplierCredits && (
            <button
              type="button"
              onClick={onOpenSupplierCredits}
              className="rounded-lg border border-emerald-300 bg-white px-3 py-1 font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
            >
              Open Supplier Credits →
            </button>
          )}
        </div>
      )}

      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search payment reference, title, supplier..."
          className="w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 py-2 text-sm"
        />
      </div>

      {/* Payments Summary Table */}
      <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white">
        <table className="w-full text-left border-collapse text-[13px]">
          <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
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
          <tbody className="divide-y divide-[#F1F5F9]">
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
                    <div className="font-medium text-[#0F172A]">{p.title}</div>
                    {po && <div className="font-mono-tabular text-xs text-[#64748B]">PO: {po.reference}</div>}
                  </td>
                  <td className="px-4 py-2.5 text-[#475569]">{supplierName(p.supplier_id)}</td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular">
                    {p.currency} {total.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular text-emerald-700 font-medium">
                    {p.currency} {paid.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular text-[#0F172A]">
                    {p.currency} {due.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-2.5 font-medium">{p.status}</td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                    <button
                      type="button"
                      onClick={() => setActivePaymentId(p.id)}
                      className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium hover:bg-[#F8FAFC]"
                    >
                      Ledger ({entryCount})
                    </button>
                    {isStaff && canWritePayment && (
                      <button
                        type="button"
                        onClick={() => openModalForRecord(p)}
                        className="rounded-lg bg-[#1D5CF0] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#174CD0]"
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
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
          <CreditCard className="h-4 w-4 text-[#1D5CF0]" />
          <h2 className="text-base font-semibold text-[#0F172A]">
            Recorded Payment Transactions &amp; Confirmation Slips ({installments.length})
          </h2>
        </div>

        <div className="space-y-3">
          {installments.map((inst) => {
            const parent = payments.find((p) => p.id === inst.payment_record_id);
            return (
              <div key={inst.id} className="rounded-xl border border-[#E2E8F0] bg-slate-50/70 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono-tabular font-bold text-[#0F172A]">{inst.payment_ref}</span>
                      <span>·</span>
                      <span className="font-medium text-[#0F172A]">{parent?.reference || inst.payment_record_id}</span>
                      <span>·</span>
                      <span className="text-[#475569]">{supplierName(inst.supplier_id)}</span>
                      <span>·</span>
                      <span className="font-mono-tabular text-[#475569]">{inst.paid_on}</span>
                      <span>·</span>
                      <span className="text-[#475569]">{inst.method}</span>
                    </div>
                    <div className="mt-1 text-sm font-bold font-mono-tabular text-[#0F172A]">
                      {inst.currency} {Number(inst.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      {inst.notes && <span className="ml-2 font-sans text-xs font-normal text-[#475569]">— {inst.notes}</span>}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#64748B]">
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
                      <div key={img.id} className="rounded-lg border border-[#E2E8F0] bg-white p-1.5 space-y-1">
                        {img.kind === 'image' ? (
                          <button type="button" onClick={() => setLightboxImg(img)} className="block w-full cursor-pointer">
                            <AuthorizedImage
                              url={img.url}
                              recordId={inst.payment_record_id}
                              alt={img.name}
                              className="h-24 w-full rounded object-cover"
                            />
                          </button>
                        ) : (
                          <div className="flex h-24 items-center justify-center rounded bg-[#F1F5F9] text-xs text-[#475569] p-2 text-center">
                            {img.name}
                          </div>
                        )}
                        <div className="flex items-center justify-between text-[11px] text-[#475569] px-0.5">
                          <span className="truncate">{img.name}</span>
                          <AuthorizedDownloadButton
                            url={img.url}
                            filename={img.name}
                            recordId={inst.payment_record_id}
                            className="text-[#1D5CF0] hover:underline shrink-0 ml-1 cursor-pointer"
                          >
                            <Download className="h-3 w-3" />
                          </AuthorizedDownloadButton>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {installments.length === 0 && (
            <p className="text-xs text-[#64748B] py-4 text-center">No payment transactions recorded yet.</p>
          )}
        </div>
      </div>

      {/* Record Payment Modal */}
      {showRecordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <h2 className="text-lg font-bold text-[#0F172A]">Record Payment &amp; Confirmation Image</h2>
              <button
                type="button"
                onClick={() => setShowRecordModal(false)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A]"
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
              <div className="flex rounded-lg bg-[#F1F5F9] p-1 text-xs font-medium">
                <button
                  type="button"
                  disabled={payments.length === 0}
                  onClick={() => setTargetMode('existing')}
                  className={`flex-1 rounded-md py-1.5 ${targetMode === 'existing' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'} disabled:opacity-40`}
                >
                  Add to Existing Payment Record
                </button>
                <button
                  type="button"
                  onClick={() => setTargetMode('new')}
                  className={`flex-1 rounded-md py-1.5 ${targetMode === 'new' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'}`}
                >
                  Create New Payment Record
                </button>
              </div>

              {targetMode === 'existing' ? (
                <label className="block text-xs font-medium text-[#334155]">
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
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                  >
                    {payments.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.reference} · {p.title} ({p.currency} {p.amount})
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <label className="block text-xs font-medium text-[#334155]">
                    New Payment Ref *
                    <input
                      required
                      value={newRef}
                      onChange={(e) => setNewRef(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-sm font-mono-tabular"
                    />
                  </label>
                  <label className="block text-xs font-medium text-[#334155]">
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
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs"
                    >
                      {purchaseOrders.map((po) => (
                        <option key={po.id} value={po.id}>
                          {po.reference} · {supplierName(po.supplier_id)} ({po.currency} {po.amount})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-[#334155] sm:col-span-2">
                    Payment Title *
                    <input
                      required
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="e.g. 70% Balance against B/L — PO-2026-091"
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-sm"
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Bank / Wire Reference *
                  <input
                    required
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="TT-ANZ-20261201-01"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Payment Date *
                  <input
                    type="date"
                    required
                    value={paidOn}
                    onChange={(e) => setPaidOn(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Payment Method
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                  >
                    <option>TT Wire Transfer</option>
                    <option>Letter of Credit (L/C)</option>
                    <option>Credit Note Offset</option>
                    <option>Other</option>
                  </select>
                </label>
              </div>

              {activeModalCredit > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <BadgeDollarSign className="h-4 w-4 text-emerald-700" />
                    Available supplier credit:{' '}
                    <strong className="font-mono-tabular">
                      {currency} {activeModalCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setMethod('Credit Note Offset');
                      const curAmt = Number(amount || 0);
                      const useAmt = curAmt > 0 ? Math.min(curAmt, activeModalCredit) : activeModalCredit;
                      setAmount(useAmt.toFixed(2));
                      setPaymentRef(
                        `CN-OFFSET-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(100 + Math.random() * 899)}`,
                      );
                    }}
                    className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    Use Credit Note Offset
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Amount Paid ({currency}) *
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Remarks / Notes
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. 70% balance transfer upon Draft B/L"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-3 space-y-2">
                <label className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#334155]">
                  <span className="inline-flex items-center gap-1.5">
                    <FileImage className="h-4 w-4 text-[#1D5CF0]" />
                    Attach Payment Confirmation Image / Bank Slip * (up to 50 MB)
                  </span>
                  <input
                    type="file"
                    multiple
                    disabled={Boolean(slipUploadStatus)}
                    accept="image/*,application/pdf"
                    onChange={async (e) => {
                      const files = e.target.files ? Array.from(e.target.files) : [];
                      e.target.value = '';
                      if (!files.length) return;
                      setSlipUploadError('');
                      setSlipUploadStatus('Starting upload...');
                      try {
                        const existingTarget =
                          targetMode === 'existing' ? payments.find((p) => p.id === paymentRecordId) : null;
                        const uploadSupplierId = existingTarget?.supplier_id || supplierId || undefined;
                        const uploadRecordId = existingTarget?.id || poId || undefined;
                        const atts = await uploadFilesAsMediaAttachments(
                          files,
                          (label) => setSlipUploadStatus(`Uploading ${label}`),
                          'payimg',
                          {
                            supplierId: uploadSupplierId,
                            recordId: uploadRecordId,
                            scope: 'payment',
                          },
                        );
                        setConfirmationImages((prev) => [...prev, ...atts]);
                      } catch (err) {
                        setSlipUploadError(err instanceof Error ? err.message : 'Upload failed.');
                      } finally {
                        setSlipUploadStatus('');
                      }
                    }}
                    className="text-xs"
                  />
                </label>
                {slipUploadStatus && (
                  <p className="text-xs font-medium text-[#1D5CF0] font-mono-tabular">{slipUploadStatus}</p>
                )}
                {slipUploadError && <p className="text-xs font-medium text-red-600">{slipUploadError}</p>}
                {confirmationImages.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {confirmationImages.map((img) => (
                      <div key={img.id} className="rounded border border-[#E2E8F0] bg-white p-1.5 text-xs">
                        {img.kind === 'image' ? (
                          <AuthorizedImage url={img.url} alt={img.name} className="h-20 w-full rounded object-cover" />
                        ) : (
                          <div className="flex h-20 items-center justify-center bg-[#F1F5F9] text-[11px]">{img.name}</div>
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
                  className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0]"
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
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <div className="font-mono-tabular text-xs font-semibold text-[#1D5CF0]">{activePayment.reference}</div>
                <h2 className="text-lg font-bold text-[#0F172A]">{activePayment.title}</h2>
              </div>
              <button
                type="button"
                onClick={() => setActivePaymentId(null)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              {activeInstallments.map((inst) => (
                <div key={inst.id} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-tabular font-bold text-[#0F172A]">
                      {inst.payment_ref} · {inst.currency} {inst.amount}
                    </span>
                    <span className="font-mono-tabular text-[#64748B]">{inst.paid_on}</span>
                  </div>
                  {inst.notes && <p className="text-[#334155]">{inst.notes}</p>}
                  {inst.confirmation_images.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {inst.confirmation_images.map((img) => (
                        <button
                          key={img.id}
                          type="button"
                          onClick={() => setLightboxImg(img)}
                          className="rounded border border-[#E2E8F0] bg-white p-1 cursor-pointer"
                        >
                          {img.kind === 'image' ? (
                            <AuthorizedImage
                              url={img.url}
                              recordId={activePayment.id}
                              alt={img.name}
                              className="h-20 w-28 rounded object-cover"
                            />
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
                <p className="text-xs text-[#64748B]">No installments recorded on this payment yet.</p>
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
            <AuthorizedImage
              url={lightboxImg.url}
              alt={lightboxImg.name}
              className="max-h-[80vh] rounded-lg object-contain mx-auto"
            />
            <div className="flex items-center justify-center gap-3 text-xs text-white">
              <span>{lightboxImg.name}</span>
              <AuthorizedDownloadButton
                url={lightboxImg.url}
                filename={lightboxImg.name}
                className="underline cursor-pointer"
              >
                Download
              </AuthorizedDownloadButton>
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
