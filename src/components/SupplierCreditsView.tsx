import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BadgeDollarSign,
  Building2,
  CheckCircle2,
  CreditCard,
  Filter,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { buildEffectiveSupplierCredits } from '../lib/claimOutcome';
import { detectBrowserTimeZone, formatDateTimeInTimezone } from '../lib/timezone';
import type {
  CurrencyCode,
  MediaAttachment,
  PaymentInstallment,
  SFRecord,
  Supplier,
  SupplierCreditRecord,
} from '../lib/types';

interface SupplierCreditsViewProps {
  claims: SFRecord[];
  supplierCredits?: SupplierCreditRecord[];
  payments: SFRecord[];
  purchaseOrders: SFRecord[];
  suppliers: Supplier[];
  installments: PaymentInstallment[];
  isStaff: boolean;
  canWritePayment: boolean;
  viewerTimezone?: string;
  onApplyCreditPayment: (payload: {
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
  onNavigateToClaims?: () => void;
  onNavigateToPayments?: () => void;
}

interface SupplierCurrencyBalance {
  key: string;
  supplier_id: string;
  supplier_name: string;
  supplier_country: string;
  currency: CurrencyCode;
  creditClaimCount: number;
  offsetCount: number;
  creditAdded: number;
  creditUsed: number;
  availableBalance: number;
  lastActivityAt: string;
}

interface CreditLedgerEntry {
  id: string;
  direction: 'credit' | 'debit';
  dateIso: string;
  supplier_id: string;
  supplier_name: string;
  currency: CurrencyCode;
  amount: number;
  reference: string;
  secondaryRef?: string;
  sku?: string;
  poRef?: string;
  title: string;
  notes?: string;
  recordedBy: string;
  status: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function formatMoney(currency: CurrencyCode, value: number): string {
  return `${currency} ${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const SupplierCreditsView: React.FC<SupplierCreditsViewProps> = ({
  claims,
  supplierCredits = [],
  payments,
  purchaseOrders,
  suppliers,
  installments,
  isStaff,
  canWritePayment,
  viewerTimezone = detectBrowserTimeZone(),
  onApplyCreditPayment,
  onNavigateToClaims,
  onNavigateToPayments,
}) => {
  const [search, setSearch] = useState('');
  const [selectedSupplierFilter, setSelectedSupplierFilter] = useState<string>('ALL');
  const [entryTypeFilter, setEntryTypeFilter] = useState<'ALL' | 'credit' | 'debit'>('ALL');
  const [showZeroSuppliers, setShowZeroSuppliers] = useState(false);

  // Apply Credit Modal state
  const [applyModalAccount, setApplyModalAccount] = useState<SupplierCurrencyBalance | null>(null);
  const [applyTargetMode, setApplyTargetMode] = useState<'existing' | 'new'>('existing');
  const [applyPaymentId, setApplyPaymentId] = useState('');
  const [applyPoId, setApplyPoId] = useState('');
  const [applyNewRef, setApplyNewRef] = useState('');
  const [applyNewTitle, setApplyNewTitle] = useState('');
  const [applyTotalDue, setApplyTotalDue] = useState('');
  const [applyCreditRef, setApplyCreditRef] = useState('');
  const [applyDate, setApplyDate] = useState(new Date().toISOString().slice(0, 10));
  const [applyAmount, setApplyAmount] = useState('');
  const [applyNotes, setApplyNotes] = useState('');
  const [applyError, setApplyError] = useState('');

  const supplierById = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);
  const paymentById = useMemo(() => new Map(payments.map((p) => [p.id, p])), [payments]);
  const poById = useMemo(() => new Map(purchaseOrders.map((p) => [p.id, p])), [purchaseOrders]);

  const paidByPaymentId = useMemo(() => {
    const map = new Map<string, number>();
    for (const inst of installments) {
      map.set(inst.payment_record_id, (map.get(inst.payment_record_id) || 0) + Number(inst.amount || 0));
    }
    return map;
  }, [installments]);

  const effectiveCredits = useMemo(
    () => buildEffectiveSupplierCredits(supplierCredits, claims, purchaseOrders),
    [supplierCredits, claims, purchaseOrders],
  );

  const creditOffsets = useMemo(
    () => installments.filter((i) => i.method === 'Credit Note Offset'),
    [installments],
  );

  // Build per-(supplier, currency) credit accounts
  const supplierBalances = useMemo<SupplierCurrencyBalance[]>(() => {
    const map = new Map<string, SupplierCurrencyBalance>();

    const ensureBucket = (supplierId: string, currency: CurrencyCode): SupplierCurrencyBalance => {
      const key = `${supplierId}::${currency}`;
      const existing = map.get(key);
      if (existing) return existing;
      const sup = supplierById.get(supplierId);
      const created: SupplierCurrencyBalance = {
        key,
        supplier_id: supplierId,
        supplier_name: sup?.name || 'Unknown Supplier',
        supplier_country: sup?.country || '',
        currency,
        creditClaimCount: 0,
        offsetCount: 0,
        creditAdded: 0,
        creditUsed: 0,
        availableBalance: 0,
        lastActivityAt: '',
      };
      map.set(key, created);
      return created;
    };

    for (const c of effectiveCredits) {
      if (!Number.isFinite(c.amount) || c.amount <= 0) continue;
      const bucket = ensureBucket(c.supplier_id, c.currency);
      bucket.creditClaimCount += 1;
      bucket.creditAdded = round2(bucket.creditAdded + c.amount);
      const ts = c.submitted_at || '';
      if (ts > bucket.lastActivityAt) bucket.lastActivityAt = ts;
    }

    for (const inst of creditOffsets) {
      const amt = Number(inst.amount || 0);
      if (!Number.isFinite(amt) || amt <= 0) continue;
      const bucket = ensureBucket(inst.supplier_id, inst.currency);
      bucket.offsetCount += 1;
      bucket.creditUsed = round2(bucket.creditUsed + amt);
      const ts = inst.recorded_at || inst.paid_on || '';
      if (ts > bucket.lastActivityAt) bucket.lastActivityAt = ts;
    }

    for (const bucket of map.values()) {
      bucket.availableBalance = round2(bucket.creditAdded - bucket.creditUsed);
    }

    if (showZeroSuppliers) {
      const seenSuppliers = new Set(Array.from(map.values()).map((b) => b.supplier_id));
      for (const s of suppliers) {
        if (!seenSuppliers.has(s.id)) {
          ensureBucket(s.id, 'USD');
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (b.availableBalance !== a.availableBalance) return b.availableBalance - a.availableBalance;
      return (b.lastActivityAt || '').localeCompare(a.lastActivityAt || '');
    });
  }, [effectiveCredits, creditOffsets, supplierById, suppliers, showZeroSuppliers]);

  // Multi-currency aggregate summary
  const currencyTotals = useMemo(() => {
    const map = new Map<CurrencyCode, { added: number; used: number; available: number }>();
    for (const row of supplierBalances) {
      if (row.creditAdded === 0 && row.creditUsed === 0) continue;
      const cur = map.get(row.currency) || { added: 0, used: 0, available: 0 };
      cur.added = round2(cur.added + row.creditAdded);
      cur.used = round2(cur.used + row.creditUsed);
      cur.available = round2(cur.available + Math.max(0, row.availableBalance));
      map.set(row.currency, cur);
    }
    return Array.from(map.entries());
  }, [supplierBalances]);

  const activeCreditSuppliersCount = useMemo(() => {
    const set = new Set<string>();
    for (const row of supplierBalances) {
      if (row.availableBalance > 0) set.add(row.supplier_id);
    }
    return set.size;
  }, [supplierBalances]);

  const accountsWithPositiveCredit = useMemo(
    () => supplierBalances.filter((b) => b.availableBalance > 0),
    [supplierBalances],
  );

  // Unified chronological ledger of credit additions and credit applications
  const ledgerEntries = useMemo<CreditLedgerEntry[]>(() => {
    const entries: CreditLedgerEntry[] = [];

    for (const c of effectiveCredits) {
      if (!Number.isFinite(c.amount) || c.amount <= 0) continue;
      const sup = supplierById.get(c.supplier_id);
      entries.push({
        id: `cr-${c.id}`,
        direction: 'credit',
        dateIso: c.submitted_at,
        supplier_id: c.supplier_id,
        supplier_name: sup?.name || 'Unknown Supplier',
        currency: c.currency,
        amount: round2(c.amount),
        reference: c.claim_ref,
        secondaryRef: c.credit_ref || undefined,
        sku: c.internal_sku || undefined,
        poRef: c.po_ref || undefined,
        title: c.product_name || `Credit from ${c.claim_ref}`,
        notes: c.notes || 'Claim credit approved by supplier',
        recordedBy: c.submitted_by || 'Supplier',
        status: c.status,
      });
    }

    for (const inst of creditOffsets) {
      const amt = Number(inst.amount || 0);
      if (!Number.isFinite(amt) || amt <= 0) continue;
      const sup = supplierById.get(inst.supplier_id);
      const parentPay = paymentById.get(inst.payment_record_id);
      const linkedPo = inst.po_id ? poById.get(inst.po_id) : parentPay?.sf21_purchase_order ? poById.get(parentPay.sf21_purchase_order) : undefined;
      entries.push({
        id: `db-${inst.id}`,
        direction: 'debit',
        dateIso: inst.recorded_at || inst.paid_on,
        supplier_id: inst.supplier_id,
        supplier_name: sup?.name || 'Unknown Supplier',
        currency: inst.currency,
        amount: round2(amt),
        reference: inst.payment_ref,
        secondaryRef: parentPay?.reference || linkedPo?.reference || undefined,
        poRef: linkedPo?.reference || undefined,
        title: parentPay?.title || (linkedPo ? `Credit applied to ${linkedPo.reference}` : 'Credit Offset Applied to Payment'),
        notes: inst.notes || 'Deducted from supplier credit balance',
        recordedBy: inst.recorded_by,
        status: inst.supplier_confirmed ? 'Supplier Confirmed' : 'Applied to Payment',
      });
    }

    return entries.sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || ''));
  }, [effectiveCredits, creditOffsets, supplierById, paymentById, poById]);

  const filteredBalances = useMemo(() => {
    const q = search.trim().toLowerCase();
    return supplierBalances.filter((b) => {
      if (selectedSupplierFilter !== 'ALL' && b.supplier_id !== selectedSupplierFilter) return false;
      if (!q) return true;
      return [b.supplier_name, b.supplier_country, b.currency].some((v) =>
        String(v || '').toLowerCase().includes(q),
      );
    });
  }, [supplierBalances, selectedSupplierFilter, search]);

  const filteredLedger = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ledgerEntries.filter((e) => {
      if (selectedSupplierFilter !== 'ALL' && e.supplier_id !== selectedSupplierFilter) return false;
      if (entryTypeFilter !== 'ALL' && e.direction !== entryTypeFilter) return false;
      if (!q) return true;
      return [
        e.reference,
        e.secondaryRef,
        e.sku,
        e.poRef,
        e.title,
        e.notes,
        e.supplier_name,
        e.recordedBy,
        e.currency,
      ].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [ledgerEntries, selectedSupplierFilter, entryTypeFilter, search]);

  const openApplyCreditModal = (account: SupplierCurrencyBalance) => {
    const matchingPayments = payments.filter(
      (p) =>
        p.supplier_id === account.supplier_id &&
        p.currency === account.currency &&
        p.status !== 'Paid',
    );
    const matchingPos = purchaseOrders.filter(
      (po) => po.supplier_id === account.supplier_id && po.currency === account.currency,
    );

    setApplyModalAccount(account);
    setApplyError('');
    setApplyDate(new Date().toISOString().slice(0, 10));
    setApplyCreditRef(`CN-OFFSET-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(100 + Math.random() * 899)}`);

    if (matchingPayments.length > 0) {
      const firstPay = matchingPayments[0];
      const alreadyPaid = paidByPaymentId.get(firstPay.id) || 0;
      const remainingDue = Math.max(0, round2(Number(firstPay.amount || 0) - alreadyPaid));
      const suggested = Math.min(account.availableBalance, remainingDue > 0 ? remainingDue : account.availableBalance);
      setApplyTargetMode('existing');
      setApplyPaymentId(firstPay.id);
      setApplyAmount(suggested > 0 ? suggested.toFixed(2) : account.availableBalance.toFixed(2));
    } else {
      setApplyTargetMode('new');
      setApplyPaymentId('');
      const firstPo = matchingPos[0];
      setApplyPoId(firstPo?.id || '');
      setApplyNewRef(`PAY-2026-${Math.floor(70 + Math.random() * 25)}`);
      setApplyNewTitle(firstPo ? `Credit Offset — ${firstPo.reference}` : `Supplier Credit Offset`);
      setApplyTotalDue(firstPo?.amount || account.availableBalance.toFixed(2));
      setApplyAmount(account.availableBalance.toFixed(2));
    }
    setApplyNotes(`Applied available claim credit balance (${account.supplier_name})`);
  };

  const modalMatchingPayments = useMemo(() => {
    if (!applyModalAccount) return [];
    return payments.filter(
      (p) =>
        p.supplier_id === applyModalAccount.supplier_id &&
        p.currency === applyModalAccount.currency,
    );
  }, [applyModalAccount, payments]);

  const modalMatchingPos = useMemo(() => {
    if (!applyModalAccount) return [];
    return purchaseOrders.filter(
      (po) =>
        po.supplier_id === applyModalAccount.supplier_id &&
        po.currency === applyModalAccount.currency,
    );
  }, [applyModalAccount, purchaseOrders]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">
            Supplier Credits
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            {isStaff
              ? 'Live credit balances held with each supplier from approved claim outcomes (Credit Added) minus credit note offsets applied to payments.'
              : 'Live credit balance issued to Global Waves Limited from your approved claim outcomes and offsets applied against payments.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onNavigateToClaims && (
            <button
              type="button"
              onClick={onNavigateToClaims}
              className="rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
            >
              View Claim Outcomes
            </button>
          )}
          {onNavigateToPayments && (
            <button
              type="button"
              onClick={onNavigateToPayments}
              className="rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
            >
              View Payments
            </button>
          )}
          {isStaff && canWritePayment && accountsWithPositiveCredit.length > 0 && (
            <button
              type="button"
              onClick={() => openApplyCreditModal(accountsWithPositiveCredit[0])}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
            >
              <CreditCard className="h-3.5 w-3.5" /> Apply Credit to Payment
            </button>
          )}
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl border border-emerald-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
            <span>Available Credit Balance</span>
            <BadgeDollarSign className="h-4 w-4" />
          </div>
          <div className="mt-2 space-y-0.5">
            {currencyTotals.length > 0 ? (
              currencyTotals.map(([cur, totals]) => (
                <div key={cur} className="text-xl font-bold font-mono-tabular text-emerald-700">
                  {formatMoney(cur, totals.available)}
                </div>
              ))
            ) : (
              <div className="text-xl font-bold font-mono-tabular text-[#0F172A]">0.00</div>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            Ready to deduct from future orders or payments
          </div>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#334155]">
            <span>Total Credit Added</span>
            <ArrowDownLeft className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 space-y-0.5">
            {currencyTotals.length > 0 ? (
              currencyTotals.map(([cur, totals]) => (
                <div key={cur} className="text-xl font-bold font-mono-tabular text-[#0F172A]">
                  {formatMoney(cur, totals.added)}
                </div>
              ))
            ) : (
              <div className="text-xl font-bold font-mono-tabular text-[#0F172A]">0.00</div>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            From {effectiveCredits.length} approved credit claim{effectiveCredits.length === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#334155]">
            <span>Credit Applied to Payments</span>
            <ArrowUpRight className="h-4 w-4 text-[#1D5CF0]" />
          </div>
          <div className="mt-2 space-y-0.5">
            {currencyTotals.some(([, t]) => t.used > 0) ? (
              currencyTotals
                .filter(([, t]) => t.used > 0)
                .map(([cur, totals]) => (
                  <div key={cur} className="text-xl font-bold font-mono-tabular text-[#0F172A]">
                    {formatMoney(cur, totals.used)}
                  </div>
                ))
            ) : (
              <div className="text-xl font-bold font-mono-tabular text-[#0F172A]">0.00</div>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            {creditOffsets.length} credit note offset{creditOffsets.length === 1 ? '' : 's'} recorded
          </div>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#334155]">
            <span>{isStaff ? 'Suppliers Holding Credit' : 'Credit Account Status'}</span>
            <Building2 className="h-4 w-4 text-[#1D5CF0]" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono-tabular text-[#0F172A]">
            {isStaff
              ? `${activeCreditSuppliersCount} / ${suppliers.length}`
              : activeCreditSuppliersCount > 0
              ? 'Credit Open'
              : 'Settled'}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            Visible to all Payments &amp; Claims users
          </div>
        </div>
      </div>

      {/* Section 1: Credit Balance per Supplier */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-emerald-700" />
            <h2 className="text-sm font-bold text-[#0F172A]">
              {isStaff ? 'Credit Balance by Supplier' : 'Your Credit Balance Summary'}
            </h2>
          </div>
          {isStaff && (
            <label className="inline-flex items-center gap-2 text-xs text-[#475569] cursor-pointer">
              <input
                type="checkbox"
                checked={showZeroSuppliers}
                onChange={(e) => setShowZeroSuppliers(e.target.checked)}
                className="rounded border-[#CBD5E1]"
              />
              Show suppliers with 0.00 credit
            </label>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
              <tr>
                <th className="px-5 py-2.5">Supplier</th>
                <th className="px-4 py-2.5">Currency</th>
                <th className="px-4 py-2.5 text-right">Credit Claims</th>
                <th className="px-4 py-2.5 text-right">Total Credit Added</th>
                <th className="px-4 py-2.5 text-right">Credit Applied</th>
                <th className="px-4 py-2.5 text-right">Available Credit</th>
                <th className="px-4 py-2.5">Last Updated</th>
                <th className="px-5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {filteredBalances.map((row) => (
                <tr key={row.key} className="hover:bg-slate-50/80">
                  <td className="px-5 py-3">
                    <div className="font-semibold text-[#0F172A]">{row.supplier_name}</div>
                    {row.supplier_country && (
                      <div className="text-xs text-[#64748B]">{row.supplier_country}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono-tabular text-xs font-semibold text-[#334155]">
                    {row.currency}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-tabular text-[#475569]">
                    {row.creditClaimCount}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-tabular font-medium text-emerald-700 whitespace-nowrap">
                    {formatMoney(row.currency, row.creditAdded)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-tabular text-[#475569] whitespace-nowrap">
                    {formatMoney(row.currency, row.creditUsed)}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 font-mono-tabular text-xs font-bold ${
                        row.availableBalance > 0
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]'
                      }`}
                    >
                      {formatMoney(row.currency, row.availableBalance)}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono-tabular text-xs text-[#64748B] whitespace-nowrap">
                    {row.lastActivityAt ? formatDateTimeInTimezone(row.lastActivityAt, viewerTimezone) : '—'}
                  </td>
                  <td className="px-5 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {isStaff && (
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedSupplierFilter(
                              selectedSupplierFilter === row.supplier_id ? 'ALL' : row.supplier_id,
                            )
                          }
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                            selectedSupplierFilter === row.supplier_id
                              ? 'border-[#1D5CF0] bg-[#EFF6FF] text-[#1D5CF0]'
                              : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          {selectedSupplierFilter === row.supplier_id ? 'Showing Ledger' : 'Filter Ledger'}
                        </button>
                      )}
                      {isStaff && canWritePayment && row.availableBalance > 0 && (
                        <button
                          type="button"
                          onClick={() => openApplyCreditModal(row)}
                          className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                        >
                          Apply Credit
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {filteredBalances.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-8 text-center text-sm text-[#64748B]">
                    No supplier credits recorded yet. Once a supplier records a claim final outcome as{' '}
                    <strong className="text-[#0F172A]">Credit Added</strong>, the credit balance appears here automatically.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 2: Credit Statement & Movement Ledger */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-[#1D5CF0]" />
            <h2 className="text-sm font-bold text-[#0F172A]">
              Credit Statement &amp; Movement History ({filteredLedger.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px]">
              <Search className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search claim ref, credit ref, supplier..."
                className="w-full rounded-lg border border-[#CBD5E1] bg-white pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

            {isStaff && (
              <select
                value={selectedSupplierFilter}
                onChange={(e) => setSelectedSupplierFilter(e.target.value)}
                className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#334155]"
              >
                <option value="ALL">All Suppliers</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}

            <div className="inline-flex rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-0.5 text-xs">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'credit', label: 'Credit Added (+)' },
                  { id: 'debit', label: 'Applied (-)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setEntryTypeFilter(opt.id)}
                  className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                    entryTypeFilter === opt.id
                      ? 'bg-[#1D5CF0] text-white'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
              <tr>
                <th className="px-5 py-2.5">Date &amp; Time</th>
                <th className="px-4 py-2.5">Movement</th>
                <th className="px-4 py-2.5">Reference</th>
                <th className="px-4 py-2.5">Supplier</th>
                <th className="px-4 py-2.5">Details &amp; Notes</th>
                <th className="px-4 py-2.5">Recorded By</th>
                <th className="px-4 py-2.5 text-right">Amount</th>
                <th className="px-5 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {filteredLedger.map((entry) => (
                <tr key={entry.id} className="hover:bg-slate-50/80">
                  <td className="px-5 py-3 font-mono-tabular text-xs text-[#64748B] whitespace-nowrap">
                    {formatDateTimeInTimezone(entry.dateIso, viewerTimezone)}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {entry.direction === 'credit' ? (
                      <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                        <ArrowDownLeft className="h-3 w-3" /> Credit Added
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-semibold text-[#1D5CF0]">
                        <ArrowUpRight className="h-3 w-3" /> Credit Applied
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono-tabular text-xs whitespace-nowrap">
                    <div className="font-semibold text-[#0F172A]">{entry.reference}</div>
                    {entry.secondaryRef && (
                      <div className="text-[11px] text-[#64748B]">Ref: {entry.secondaryRef}</div>
                    )}
                    {entry.poRef && (
                      <div className="text-[11px] text-[#1D5CF0]">PO: {entry.poRef}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[#475569]">{entry.supplier_name}</td>
                  <td className="px-4 py-3 max-w-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {entry.sku && (
                        <span className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-[#1D5CF0]">
                          {entry.sku}
                        </span>
                      )}
                      <span className="font-medium text-[#0F172A]">{entry.title}</span>
                    </div>
                    {entry.notes && (
                      <div className="text-xs text-[#64748B] line-clamp-2 mt-0.5">{entry.notes}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-[#475569] whitespace-nowrap">{entry.recordedBy}</td>
                  <td
                    className={`px-4 py-3 text-right font-mono-tabular font-bold whitespace-nowrap ${
                      entry.direction === 'credit' ? 'text-emerald-700' : 'text-[#334155]'
                    }`}
                  >
                    {entry.direction === 'credit' ? '+' : '-'}{' '}
                    {formatMoney(entry.currency, entry.amount)}
                  </td>
                  <td className="px-5 py-3 whitespace-nowrap">
                    <span className="inline-block rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-xs font-medium text-[#334155]">
                      {entry.status}
                    </span>
                  </td>
                </tr>
              ))}
              {filteredLedger.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-8 text-center text-sm text-[#64748B]">
                    No credit movements match your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Apply Credit to Payment Modal (Importer Staff with payment_write) */}
      {applyModalAccount && isStaff && canWritePayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <div className="text-xs font-semibold text-emerald-700">
                  Available Credit: {formatMoney(applyModalAccount.currency, applyModalAccount.availableBalance)}
                </div>
                <h2 className="mt-0.5 text-lg font-bold text-[#0F172A]">
                  Apply Supplier Credit — {applyModalAccount.supplier_name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setApplyModalAccount(null)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsedAmt = Number(applyAmount || 0);
                if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
                  setApplyError('Enter a valid credit amount greater than 0.');
                  return;
                }
                if (parsedAmt > applyModalAccount.availableBalance + 0.001) {
                  setApplyError(
                    `Amount cannot exceed available credit (${formatMoney(
                      applyModalAccount.currency,
                      applyModalAccount.availableBalance,
                    )}).`,
                  );
                  return;
                }

                const existingPay =
                  applyTargetMode === 'existing'
                    ? modalMatchingPayments.find((p) => p.id === applyPaymentId)
                    : null;

                onApplyCreditPayment({
                  payment_record_id: existingPay?.id,
                  create_new_record: applyTargetMode === 'new',
                  new_reference: applyNewRef.trim(),
                  new_title:
                    applyNewTitle.trim() ||
                    `Credit Offset — ${poById.get(applyPoId)?.reference || applyModalAccount.supplier_name}`,
                  po_id: existingPay?.sf21_purchase_order || applyPoId || undefined,
                  supplier_id: applyModalAccount.supplier_id,
                  total_due_amount: applyTotalDue || parsedAmt.toFixed(2),
                  payment_ref: applyCreditRef.trim(),
                  paid_on: applyDate,
                  method: 'Credit Note Offset',
                  currency: applyModalAccount.currency,
                  amount: parsedAmt.toFixed(2),
                  notes: applyNotes.trim(),
                  confirmation_images: [],
                });
                setApplyModalAccount(null);
              }}
              className="space-y-3.5"
            >
              <div className="flex rounded-lg bg-[#F1F5F9] p-1 text-xs font-medium">
                <button
                  type="button"
                  disabled={modalMatchingPayments.length === 0}
                  onClick={() => {
                    setApplyTargetMode('existing');
                    if (!applyPaymentId && modalMatchingPayments[0]) {
                      setApplyPaymentId(modalMatchingPayments[0].id);
                    }
                  }}
                  className={`flex-1 rounded-md py-1.5 cursor-pointer ${
                    applyTargetMode === 'existing' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'
                  } disabled:opacity-40`}
                >
                  Apply to Existing Payment ({modalMatchingPayments.length})
                </button>
                <button
                  type="button"
                  onClick={() => setApplyTargetMode('new')}
                  className={`flex-1 rounded-md py-1.5 cursor-pointer ${
                    applyTargetMode === 'new' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'
                  }`}
                >
                  New Payment Record / PO Offset
                </button>
              </div>

              {applyTargetMode === 'existing' ? (
                <label className="block text-xs font-medium text-[#334155]">
                  Target Payment Record ({applyModalAccount.currency}) *
                  <select
                    required
                    value={applyPaymentId}
                    onChange={(e) => setApplyPaymentId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                  >
                    {modalMatchingPayments.map((p) => {
                      const paid = paidByPaymentId.get(p.id) || 0;
                      const due = Math.max(0, round2(Number(p.amount || 0) - paid));
                      return (
                        <option key={p.id} value={p.id}>
                          {p.reference} · {p.title} (Bal: {p.currency} {due.toFixed(2)})
                        </option>
                      );
                    })}
                  </select>
                </label>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <label className="block text-xs font-medium text-[#334155]">
                    New Payment Ref *
                    <input
                      required
                      value={applyNewRef}
                      onChange={(e) => setApplyNewRef(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-sm font-mono-tabular"
                    />
                  </label>
                  <label className="block text-xs font-medium text-[#334155]">
                    Linked Purchase Order (Optional)
                    <select
                      value={applyPoId}
                      onChange={(e) => {
                        setApplyPoId(e.target.value);
                        const po = poById.get(e.target.value);
                        if (po) {
                          setApplyNewTitle(`Credit Offset — ${po.reference}`);
                          setApplyTotalDue(po.amount);
                        }
                      }}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs"
                    >
                      <option value="">None / General Account</option>
                      {modalMatchingPos.map((po) => (
                        <option key={po.id} value={po.id}>
                          {po.reference} ({po.currency} {po.amount})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-[#334155] sm:col-span-2">
                    Payment Title *
                    <input
                      required
                      value={applyNewTitle}
                      onChange={(e) => setApplyNewTitle(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-sm"
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Credit Offset Ref *
                  <input
                    required
                    value={applyCreditRef}
                    onChange={(e) => setApplyCreditRef(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Date Applied *
                  <input
                    type="date"
                    required
                    value={applyDate}
                    onChange={(e) => setApplyDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Credit Amount ({applyModalAccount.currency}) *
                  <input
                    type="number"
                    required
                    min="0.01"
                    max={applyModalAccount.availableBalance}
                    step="0.01"
                    value={applyAmount}
                    onChange={(e) => {
                      setApplyAmount(e.target.value);
                      setApplyError('');
                    }}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
              </div>

              <label className="block text-xs font-medium text-[#334155]">
                Notes / Claim Reference
                <input
                  value={applyNotes}
                  onChange={(e) => setApplyNotes(e.target.value)}
                  placeholder="e.g. Deducted claim credit CLM-2026-56 against next PO"
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </label>

              {applyError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {applyError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setApplyModalAccount(null)}
                  className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Apply Credit Offset
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
