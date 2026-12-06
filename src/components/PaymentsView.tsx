import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BadgeDollarSign,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Filter,
  Layers,
  Paperclip,
  Plus,
  RotateCcw,
  Scale,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  EmptyState,
  PageHeader,
  SFBanner,
  SFButton,
  StatusBadge,
  SummaryCard,
  SurfaceCard,
  TableToolbar,
  UnderlineTabs,
} from './ui/SupplyFlowUI';
import {
  formatFileSize,
  isSafePreviewableMime,
  uploadFileToServer,
} from '../lib/fileUpload';
import {
  computeDueTotalsByCurrency,
  computeInvoicePaymentSummary,
  computePaidTotalsByCurrency,
  formatCentsDisplay,
  formatCentsPlain,
  getEffectiveInstallmentAllocations,
  isInvoiceOpenInPaymentDue,
  isPaymentTransactionActive,
  parseAmountCents,
  summarizePaymentTransaction,
  validatePaymentAllocationPlan,
  type InvoicePaymentSummary,
} from '../lib/paymentEngine';
import { extractPaymentFieldsFromFile } from '../lib/paymentExtraction';
import { detectBrowserTimeZone, formatDateTimeInTimezone } from '../lib/timezone';
import type {
  ActivityEntry,
  CurrencyCode,
  MediaAttachment,
  PaymentExtractedFields,
  PaymentExtractionStatus,
  PaymentInstallment,
  PaymentOverpaymentResolution,
  PaymentSubmission,
  PaymentSubmissionType,
  SFRecord,
  Supplier,
  SupplierCreditRecord,
} from '../lib/types';
import {
  AuthorizedDownloadButton,
  AuthorizedIframe,
  AuthorizedImage,
} from './AuthorizedMedia';

export interface RecordPaymentFormPayload {
  idempotency_key: string;
  create_new_invoice?: boolean;
  new_invoice_reference?: string;
  new_invoice_title?: string;
  new_invoice_due_date?: string;
  new_invoice_date?: string;
  new_invoice_total_amount?: string;
  po_id?: string;
  supplier_id: string;
  payment_ref: string;
  paid_on: string;
  method: string;
  currency: CurrencyCode;
  amount: string;
  allocations: Array<{
    payment_record_id: string;
    invoice_ref?: string;
    po_id?: string | null;
    po_ref?: string;
    amount: string;
  }>;
  overpayment_decision?: PaymentOverpaymentResolution;
  notes: string;
  confirmation_images: MediaAttachment[];
  supplier_receipt_docs?: MediaAttachment[];
  source_submission_id?: string;
}

export interface SupplierPaymentUploadPayload {
  idempotency_key: string;
  submission_type: PaymentSubmissionType;
  po_id?: string | null;
  po_ref?: string;
  payment_record_id?: string | null;
  invoice_ref?: string;
  target_installment_id?: string | null;
  attach_directly_to_transaction?: boolean;
  reference: string;
  title?: string;
  currency: CurrencyCode;
  amount: string;
  invoice_date?: string;
  due_date?: string;
  payment_date?: string;
  payment_method?: string;
  notes?: string;
  extraction_status: PaymentExtractionStatus;
  extraction_summary?: string;
  extracted_fields?: PaymentExtractedFields;
  documents: MediaAttachment[];
}

export interface ApproveInvoiceSubmissionPayload {
  submission_id: string;
  reference: string;
  title: string;
  po_id?: string | null;
  currency: CurrencyCode;
  amount: string;
  invoice_date?: string;
  due_date?: string;
  notes?: string;
}

interface PaymentsViewProps {
  payments: SFRecord[];
  purchaseOrders: SFRecord[];
  claims?: SFRecord[];
  supplierCredits?: SupplierCreditRecord[];
  suppliers: Supplier[];
  installments: PaymentInstallment[];
  submissions: PaymentSubmission[];
  paymentActivities?: ActivityEntry[];
  isStaff: boolean;
  canWritePayment: boolean;
  canConfirmPayment: boolean;
  canUploadSupplierDocs: boolean;
  lockedSupplierId?: string | null;
  viewerTimezone?: string;
  onRecordPayment: (payload: RecordPaymentFormPayload) => Promise<void>;
  onConfirmPaymentReceipt: (installmentId: string) => Promise<void>;
  onSubmitSupplierUpload: (payload: SupplierPaymentUploadPayload) => Promise<void>;
  onApproveInvoiceSubmission: (payload: ApproveInvoiceSubmissionPayload) => Promise<void>;
  onAttachReceiptSubmission: (payload: {
    submission_id?: string;
    installment_id: string;
    documents: MediaAttachment[];
    review_notes?: string;
  }) => Promise<void>;
  onRejectSubmission: (submissionId: string, reviewNotes: string) => Promise<void>;
  onReversePayment: (installmentId: string, reason: string) => Promise<void>;
  onReconcileOverpayment: (payload: {
    payment_record_id: string;
    excess_amount: string;
    create_unallocated_credit: boolean;
    note: string;
  }) => Promise<void>;
  onOpenSupplierCredits?: () => void;
}

type PaymentsSubTab = 'due' | 'paid';
type DueStatusFilter = 'open' | 'Due' | 'Overdue' | 'Partially Paid' | 'Overpaid' | 'Paid' | 'all';
type DueDateFilter = 'all' | 'overdue' | 'next_7' | 'next_30' | 'custom';
type PaidStatusFilter = 'all' | 'active' | 'unconfirmed' | 'confirmed' | 'reversed';

function makeSessionKey(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function getTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDaysIso(baseIso: string, days: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

function isPdfAttachment(att: MediaAttachment): boolean {
  const m = (att.mime_type || '').toLowerCase();
  const n = (att.name || '').toLowerCase();
  return m === 'application/pdf' || n.endsWith('.pdf');
}

function isImageAttachment(att: MediaAttachment): boolean {
  const m = (att.mime_type || '').toLowerCase();
  return att.kind === 'image' || m.startsWith('image/');
}

function canPreviewAttachment(att: MediaAttachment): boolean {
  return isSafePreviewableMime(att.mime_type, att.name) && (isImageAttachment(att) || isPdfAttachment(att));
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'Overdue':
      return 'border-red-200 bg-red-50 text-red-700';
    case 'Partially Paid':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    case 'Overpaid':
      return 'border-rose-300 bg-rose-50 text-rose-800';
    case 'Paid':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700';
    default:
      return 'border-blue-200 bg-blue-50 text-blue-700';
  }
}

export const PaymentsView: React.FC<PaymentsViewProps> = ({
  payments,
  purchaseOrders,
  claims = [],
  supplierCredits = [],
  suppliers,
  installments,
  submissions,
  paymentActivities = [],
  isStaff,
  canWritePayment,
  canConfirmPayment,
  canUploadSupplierDocs,
  lockedSupplierId = null,
  viewerTimezone = detectBrowserTimeZone(),
  onRecordPayment,
  onConfirmPaymentReceipt,
  onSubmitSupplierUpload,
  onApproveInvoiceSubmission,
  onAttachReceiptSubmission,
  onRejectSubmission,
  onReversePayment,
  onReconcileOverpayment,
  onOpenSupplierCredits,
}) => {
  const [activeTab, setActiveTab] = useState<PaymentsSubTab>('due');

  // Payment Due Filters
  const [dueSearch, setDueSearch] = useState('');
  const [dueSupplierFilter, setDueSupplierFilter] = useState('ALL');
  const [dueStatusFilter, setDueStatusFilter] = useState<DueStatusFilter>('open');
  const [dueDateFilter, setDueDateFilter] = useState<DueDateFilter>('all');
  const [dueDateFrom, setDueDateFrom] = useState('');
  const [dueDateTo, setDueDateTo] = useState('');
  const [showReviewedSubmissions, setShowReviewedSubmissions] = useState(false);

  // Payment Paid Filters
  const [paidSearch, setPaidSearch] = useState('');
  const [paidSupplierFilter, setPaidSupplierFilter] = useState('ALL');
  const [paidCurrencyFilter, setPaidCurrencyFilter] = useState<'ALL' | CurrencyCode>('ALL');
  const [paidStatusFilter, setPaidStatusFilter] = useState<PaidStatusFilter>('all');

  // Detail & Preview Modals
  const [activeInvoiceId, setActiveInvoiceId] = useState<string | null>(null);
  const [activeTransactionId, setActiveTransactionId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ att: MediaAttachment; recordId?: string | null } | null>(null);
  const [downloadError, setDownloadError] = useState('');

  // Inline action busy/error states
  const [confirmingInstId, setConfirmingInstId] = useState<string | null>(null);
  const [inlineBannerError, setInlineBannerError] = useState('');

  // Record Payment Modal state
  const [showRecordModal, setShowRecordModal] = useState(false);
  const [recordIdemKey, setRecordIdemKey] = useState(() => makeSessionKey('pay'));
  const [recordSubmitting, setRecordSubmitting] = useState(false);
  const [recordError, setRecordError] = useState('');
  const [targetMode, setTargetMode] = useState<'existing' | 'new'>('existing');
  const [paymentRecordId, setPaymentRecordId] = useState('');
  const [poId, setPoId] = useState('');
  const [newRef, setNewRef] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newInvoiceDate, setNewInvoiceDate] = useState(getTodayIso());
  const [newDueDate, setNewDueDate] = useState(addDaysIso(getTodayIso(), 30));
  const [supplierId, setSupplierId] = useState('');
  const [totalDueAmount, setTotalDueAmount] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [paidOn, setPaidOn] = useState(getTodayIso());
  const [method, setMethod] = useState('TT Wire Transfer');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [amount, setAmount] = useState('');
  const [extraAllocations, setExtraAllocations] = useState<Record<string, string>>({});
  const [recordExcessAsCredit, setRecordExcessAsCredit] = useState(false);
  const [notes, setNotes] = useState('');
  const [confirmationImages, setConfirmationImages] = useState<MediaAttachment[]>([]);
  const [slipUploadProgress, setSlipUploadProgress] = useState<{ label: string; pct: number } | null>(null);
  const [slipUploadError, setSlipUploadError] = useState('');
  const [slipDragging, setSlipDragging] = useState(false);
  const slipInputRef = useRef<HTMLInputElement | null>(null);

  // Supplier Upload Modal state
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadIdemKey, setUploadIdemKey] = useState(() => makeSessionKey('sub'));
  const [uploadSubmitting, setUploadSubmitting] = useState(false);
  const [uploadFormError, setUploadFormError] = useState('');
  const [uploadDocType, setUploadDocType] = useState<PaymentSubmissionType>('invoice');
  const [uploadTargetTxId, setUploadTargetTxId] = useState<string>('');
  const [uploadAttachDirect, setUploadAttachDirect] = useState(false);
  const [uploadPoId, setUploadPoId] = useState<string>('');
  const [uploadInvoiceId, setUploadInvoiceId] = useState<string>('');
  const [uploadReference, setUploadReference] = useState('');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCurrency, setUploadCurrency] = useState<CurrencyCode>('USD');
  const [uploadAmount, setUploadAmount] = useState('');
  const [uploadInvoiceDate, setUploadInvoiceDate] = useState('');
  const [uploadDueDate, setUploadDueDate] = useState('');
  const [uploadPaymentDate, setUploadPaymentDate] = useState(getTodayIso());
  const [uploadPaymentMethod, setUploadPaymentMethod] = useState('TT Wire Transfer');
  const [uploadNotes, setUploadNotes] = useState('');
  const [uploadDocs, setUploadDocs] = useState<MediaAttachment[]>([]);
  const [uploadProgress, setUploadProgress] = useState<{ label: string; pct: number } | null>(null);
  const [uploadFileError, setUploadFileError] = useState('');
  const [uploadDragging, setUploadDragging] = useState(false);
  const [extractionStatus, setExtractionStatus] = useState<PaymentExtractionStatus>('manual_required');
  const [extractionSummary, setExtractionSummary] = useState('');
  const [extractedFields, setExtractedFields] = useState<PaymentExtractedFields | undefined>(undefined);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  // Importer Review Submission Modal state
  const [reviewSubmission, setReviewSubmission] = useState<PaymentSubmission | null>(null);
  const [reviewMode, setReviewMode] = useState<'approve_invoice' | 'verify_payment' | 'attach_existing'>('approve_invoice');
  const [reviewIdemKey, setReviewIdemKey] = useState(() => makeSessionKey('rev'));
  const [reviewRef, setReviewRef] = useState('');
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewPoId, setReviewPoId] = useState('');
  const [reviewInvoiceId, setReviewInvoiceId] = useState('');
  const [reviewTargetTxId, setReviewTargetTxId] = useState('');
  const [reviewCurrency, setReviewCurrency] = useState<CurrencyCode>('USD');
  const [reviewAmount, setReviewAmount] = useState('');
  const [reviewInvoiceDate, setReviewInvoiceDate] = useState('');
  const [reviewDueDate, setReviewDueDate] = useState('');
  const [reviewPaymentDate, setReviewPaymentDate] = useState(getTodayIso());
  const [reviewMethod, setReviewMethod] = useState('TT Wire Transfer');
  const [reviewExtraAllocations, setReviewExtraAllocations] = useState<Record<string, string>>({});
  const [reviewExcessAsCredit, setReviewExcessAsCredit] = useState(false);
  const [reviewNotes, setReviewNotes] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState('');

  // Reversal Modal state
  const [reverseTargetInst, setReverseTargetInst] = useState<PaymentInstallment | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseSubmitting, setReverseSubmitting] = useState(false);
  const [reverseError, setReverseError] = useState('');

  // Reconcile Overpayment Modal state
  const [reconcileTargetSummary, setReconcileTargetSummary] = useState<InvoicePaymentSummary | null>(null);
  const [reconcileCreateCredit, setReconcileCreateCredit] = useState(true);
  const [reconcileNote, setReconcileNote] = useState('');
  const [reconcileSubmitting, setReconcileSubmitting] = useState(false);
  const [reconcileError, setReconcileError] = useState('');

  const todayIso = useMemo(() => getTodayIso(), []);
  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || 'Unknown Supplier';
  const poById = useMemo(() => new Map(purchaseOrders.map((p) => [p.id, p])), [purchaseOrders]);
  const paymentById = useMemo(() => new Map(payments.map((p) => [p.id, p])), [payments]);

  // Compute authoritative BigInt summaries for every approved invoice
  const invoiceSummaries = useMemo(
    () => payments.map((rec) => computeInvoicePaymentSummary(rec, installments, todayIso)),
    [payments, installments, todayIso],
  );

  const summaryByInvoiceId = useMemo(
    () => new Map(invoiceSummaries.map((s) => [s.record.id, s])),
    [invoiceSummaries],
  );

  // Active verified transactions & summaries
  const transactionSummaries = useMemo(
    () => installments.map((inst) => summarizePaymentTransaction(inst)),
    [installments],
  );

  const activeTransactionsCount = useMemo(
    () => transactionSummaries.filter((t) => t.isActive).length,
    [transactionSummaries],
  );

  const openDueCount = useMemo(
    () => invoiceSummaries.filter((s) => isInvoiceOpenInPaymentDue(s)).length,
    [invoiceSummaries],
  );

  const pendingSubmissions = useMemo(
    () => submissions.filter((s) => s.status === 'Pending Review'),
    [submissions],
  );

  const reviewedSubmissions = useMemo(
    () => submissions.filter((s) => s.status !== 'Pending Review'),
    [submissions],
  );

  // Currency-safe available supplier credit (excludes reversed Credit Note Offsets)
  const availableCreditBySupplierCurrency = useMemo(() => {
    const map = new Map<string, bigint>();
    const countedClaimIds = new Set<string>();
    for (const sc of supplierCredits) {
      if (sc.status === 'Superseded') continue;
      const cents = parseAmountCents(sc.amount);
      if (cents > 0n) {
        const key = `${sc.supplier_id}::${sc.currency}`;
        map.set(key, (map.get(key) || 0n) + cents);
        if (sc.claim_id) countedClaimIds.add(sc.claim_id);
      }
    }
    for (const c of claims) {
      if (c.claim_outcome === 'Credit Added' && !countedClaimIds.has(c.id)) {
        const cents = parseAmountCents(c.claim_outcome_amount || c.amount);
        if (cents > 0n) {
          const key = `${c.supplier_id}::${c.currency}`;
          map.set(key, (map.get(key) || 0n) + cents);
        }
      }
    }
    for (const inst of installments) {
      if (!isPaymentTransactionActive(inst)) continue;
      if (inst.method === 'Credit Note Offset') {
        const cents = parseAmountCents(inst.amount);
        if (cents > 0n) {
          const key = `${inst.supplier_id}::${inst.currency}`;
          map.set(key, (map.get(key) || 0n) - cents);
        }
      }
    }
    const clean = new Map<string, bigint>();
    for (const [k, v] of map.entries()) {
      if (v > 0n) clean.set(k, v);
    }
    return clean;
  }, [claims, supplierCredits, installments]);

  const totalCreditSummaryByCurrency = useMemo(() => {
    const map = new Map<CurrencyCode, bigint>();
    for (const [key, cents] of availableCreditBySupplierCurrency.entries()) {
      const cur = key.split('::')[1] as CurrencyCode;
      map.set(cur, (map.get(cur) || 0n) + cents);
    }
    return Array.from(map.entries());
  }, [availableCreditBySupplierCurrency]);

  // Filtered Payment Due list
  const filteredDueSummaries = useMemo(() => {
    const q = dueSearch.trim().toLowerCase();
    const next7 = addDaysIso(todayIso, 7);
    const next30 = addDaysIso(todayIso, 30);

    return invoiceSummaries.filter((s) => {
      const rec = s.record;
      const po = rec.sf21_purchase_order ? poById.get(rec.sf21_purchase_order) : null;
      if (dueSupplierFilter !== 'ALL' && rec.supplier_id !== dueSupplierFilter) return false;

      if (dueStatusFilter === 'open') {
        if (!isInvoiceOpenInPaymentDue(s)) return false;
      } else if (dueStatusFilter !== 'all') {
        if (s.status !== dueStatusFilter) return false;
      }

      const due = String(rec.due || '').slice(0, 10);
      if (dueDateFilter === 'overdue' && !s.isOverdue) return false;
      if (dueDateFilter === 'next_7' && (!due || due < todayIso || due > next7)) return false;
      if (dueDateFilter === 'next_30' && (!due || due < todayIso || due > next30)) return false;
      if (dueDateFilter === 'custom') {
        if (dueDateFrom && (!due || due < dueDateFrom)) return false;
        if (dueDateTo && (!due || due > dueDateTo)) return false;
      }

      if (q) {
        const hay = [
          rec.reference,
          rec.title,
          rec.status,
          s.status,
          rec.currency,
          po?.reference || '',
          supplierName(rec.supplier_id),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    invoiceSummaries,
    dueSearch,
    dueSupplierFilter,
    dueStatusFilter,
    dueDateFilter,
    dueDateFrom,
    dueDateTo,
    poById,
    suppliers,
    todayIso,
  ]);

  const dueTotalsByCurrency = useMemo(
    () => computeDueTotalsByCurrency(filteredDueSummaries),
    [filteredDueSummaries],
  );

  // Filtered Payment Paid list
  const filteredPaidTransactions = useMemo(() => {
    const q = paidSearch.trim().toLowerCase();
    return transactionSummaries.filter((tx) => {
      const inst = tx.installment;
      if (paidSupplierFilter !== 'ALL' && inst.supplier_id !== paidSupplierFilter) return false;
      if (paidCurrencyFilter !== 'ALL' && inst.currency !== paidCurrencyFilter) return false;
      if (paidStatusFilter === 'active' && !tx.isActive) return false;
      if (paidStatusFilter === 'reversed' && tx.isActive) return false;
      if (paidStatusFilter === 'unconfirmed' && (!tx.isActive || inst.supplier_confirmed)) return false;
      if (paidStatusFilter === 'confirmed' && (!tx.isActive || !inst.supplier_confirmed)) return false;

      if (q) {
        const invRefs = tx.allocations
          .map((a) => paymentById.get(a.payment_record_id)?.reference || a.invoice_ref || '')
          .join(' ');
        const poRef = inst.po_id ? poById.get(inst.po_id)?.reference || '' : '';
        const hay = [
          inst.payment_ref,
          inst.method,
          inst.currency,
          inst.paid_on,
          inst.notes || '',
          invRefs,
          poRef,
          supplierName(inst.supplier_id),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    transactionSummaries,
    paidSearch,
    paidSupplierFilter,
    paidCurrencyFilter,
    paidStatusFilter,
    paymentById,
    poById,
    suppliers,
  ]);

  const paidTotalsByCurrency = useMemo(
    () => computePaidTotalsByCurrency(filteredPaidTransactions.map((t) => t.installment)),
    [filteredPaidTransactions],
  );

  // Active modals derived data
  const activeInvoiceSummary = useMemo(
    () => (activeInvoiceId ? summaryByInvoiceId.get(activeInvoiceId) || null : null),
    [activeInvoiceId, summaryByInvoiceId],
  );

  const activeTransactionSummary = useMemo(
    () => (activeTransactionId ? transactionSummaries.find((t) => t.installment.id === activeTransactionId) || null : null),
    [activeTransactionId, transactionSummaries],
  );

  // Record Payment modal live math & overpayment check
  const activeModalCreditCents = useMemo(() => {
    const existing = targetMode === 'existing' ? paymentById.get(paymentRecordId) : null;
    const sup = existing?.supplier_id || supplierId;
    const cur = existing?.currency || currency;
    if (!sup || !cur) return 0n;
    return availableCreditBySupplierCurrency.get(`${sup}::${cur}`) || 0n;
  }, [targetMode, paymentById, paymentRecordId, supplierId, currency, availableCreditBySupplierCurrency]);

  const recordPrimaryInvoiceSummary = useMemo(
    () => (targetMode === 'existing' && paymentRecordId ? summaryByInvoiceId.get(paymentRecordId) || null : null),
    [targetMode, paymentRecordId, summaryByInvoiceId],
  );

  const recordEligibleSecondaryInvoices = useMemo(() => {
    const sup = recordPrimaryInvoiceSummary?.record.supplier_id || supplierId;
    const cur = recordPrimaryInvoiceSummary?.record.currency || currency;
    if (!sup || !cur) return [];
    return invoiceSummaries.filter(
      (s) =>
        s.record.id !== paymentRecordId &&
        s.record.supplier_id === sup &&
        s.record.currency === cur &&
        s.balanceDueCents > 0n,
    );
  }, [invoiceSummaries, recordPrimaryInvoiceSummary, supplierId, currency, paymentRecordId]);

  const recordLiveMath = useMemo(() => {
    const receivedCents = parseAmountCents(amount);
    const primaryBalanceCents =
      targetMode === 'existing'
        ? recordPrimaryInvoiceSummary?.balanceDueCents ?? 0n
        : parseAmountCents(totalDueAmount || amount);

    const primaryAppliedCents =
      receivedCents <= primaryBalanceCents ? receivedCents : primaryBalanceCents;
    let extraAppliedCents = 0n;
    const allocations: Array<{
      payment_record_id: string;
      invoice_ref?: string;
      po_id?: string | null;
      po_ref?: string;
      amount: string;
    }> = [];

    if (targetMode === 'existing' && recordPrimaryInvoiceSummary && primaryAppliedCents > 0n) {
      const rec = recordPrimaryInvoiceSummary.record;
      allocations.push({
        payment_record_id: rec.id,
        invoice_ref: rec.reference,
        po_id: rec.sf21_purchase_order || null,
        po_ref: rec.sf21_purchase_order ? poById.get(rec.sf21_purchase_order)?.reference : undefined,
        amount: formatCentsPlain(primaryAppliedCents),
      });
    } else if (targetMode === 'new' && primaryAppliedCents > 0n) {
      allocations.push({
        payment_record_id: '__NEW_INVOICE__',
        invoice_ref: newRef.trim() || 'NEW-INV',
        po_id: poId || null,
        po_ref: poId ? poById.get(poId)?.reference : undefined,
        amount: formatCentsPlain(primaryAppliedCents),
      });
    }

    for (const sec of recordEligibleSecondaryInvoices) {
      const c = parseAmountCents(extraAllocations[sec.record.id]);
      if (c > 0n) {
        extraAppliedCents += c;
        allocations.push({
          payment_record_id: sec.record.id,
          invoice_ref: sec.record.reference,
          po_id: sec.record.sf21_purchase_order || null,
          po_ref: sec.record.sf21_purchase_order ? poById.get(sec.record.sf21_purchase_order)?.reference : undefined,
          amount: formatCentsPlain(c),
        });
      }
    }

    const totalAppliedCents = primaryAppliedCents + extraAppliedCents;
    const remainingExcessCents = receivedCents > totalAppliedCents ? receivedCents - totalAppliedCents : 0n;
    const isOverPrimary = receivedCents > primaryBalanceCents && primaryBalanceCents >= 0n;

    return {
      receivedCents,
      primaryBalanceCents,
      primaryAppliedCents,
      extraAppliedCents,
      totalAppliedCents,
      remainingExcessCents,
      isOverPrimary,
      allocations,
    };
  }, [
    amount,
    targetMode,
    recordPrimaryInvoiceSummary,
    totalDueAmount,
    newRef,
    poId,
    poById,
    recordEligibleSecondaryInvoices,
    extraAllocations,
  ]);

  // Open Record Payment Modal
  const openRecordModal = (rec?: SFRecord) => {
    setRecordIdemKey(makeSessionKey('pay'));
    setRecordError('');
    setSlipUploadError('');
    setExtraAllocations({});
    setRecordExcessAsCredit(false);
    setConfirmationImages([]);
    setNotes('');
    setPaidOn(getTodayIso());
    setMethod('TT Wire Transfer');
    setPaymentRef(`TT-${getTodayIso().replace(/-/g, '')}-${Math.floor(100 + Math.random() * 899)}`);

    const openInvoices = invoiceSummaries.filter((s) => s.balanceDueCents > 0n);
    if (rec) {
      const sum = summaryByInvoiceId.get(rec.id);
      setTargetMode('existing');
      setPaymentRecordId(rec.id);
      setSupplierId(rec.supplier_id);
      setCurrency(rec.currency);
      setPoId(rec.sf21_purchase_order || '');
      setAmount(sum && sum.balanceDueCents > 0n ? formatCentsPlain(sum.balanceDueCents) : '');
    } else if (openInvoices.length > 0) {
      const first = openInvoices[0];
      setTargetMode('existing');
      setPaymentRecordId(first.record.id);
      setSupplierId(first.record.supplier_id);
      setCurrency(first.record.currency);
      setPoId(first.record.sf21_purchase_order || '');
      setAmount(formatCentsPlain(first.balanceDueCents));
    } else {
      setTargetMode('new');
      setPaymentRecordId('');
      const firstPo = purchaseOrders[0];
      setNewRef(`INV-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`);
      setNewTitle(firstPo ? `Invoice for ${firstPo.reference}` : '');
      setNewInvoiceDate(getTodayIso());
      setNewDueDate(addDaysIso(getTodayIso(), 30));
      if (firstPo) {
        setPoId(firstPo.id);
        setSupplierId(firstPo.supplier_id);
        setCurrency(firstPo.currency);
        setTotalDueAmount(firstPo.amount);
        setAmount(firstPo.amount);
      } else {
        setSupplierId(suppliers[0]?.id || '');
        setCurrency('USD');
        setTotalDueAmount('');
        setAmount('');
      }
    }
    setShowRecordModal(true);
  };

  // Open Supplier Upload Modal
  const openSupplierUploadModal = (opts?: {
    docType?: PaymentSubmissionType;
    invoice?: SFRecord;
    installment?: PaymentInstallment;
  }) => {
    setUploadIdemKey(makeSessionKey('sub'));
    setUploadFormError('');
    setUploadFileError('');
    setUploadDocs([]);
    setExtractionStatus('manual_required');
    setExtractionSummary('');
    setExtractedFields(undefined);
    setUploadNotes('');
    setUploadInvoiceDate(getTodayIso());
    setUploadDueDate(addDaysIso(getTodayIso(), 30));
    setUploadPaymentDate(getTodayIso());
    setUploadPaymentMethod('TT Wire Transfer');

    if (opts?.installment) {
      const inst = opts.installment;
      setUploadDocType('payment_receipt');
      setUploadTargetTxId(inst.id);
      setUploadAttachDirect(true);
      setUploadInvoiceId(inst.payment_record_id || '');
      setUploadPoId(inst.po_id || '');
      setUploadReference(inst.payment_ref);
      setUploadTitle(`Receipt for ${inst.payment_ref}`);
      setUploadCurrency(inst.currency);
      setUploadAmount(inst.amount);
      setUploadPaymentDate(inst.paid_on || getTodayIso());
      setUploadPaymentMethod(inst.method || 'TT Wire Transfer');
    } else if (opts?.invoice) {
      const inv = opts.invoice;
      const sum = summaryByInvoiceId.get(inv.id);
      setUploadDocType(opts.docType || 'payment_receipt');
      setUploadTargetTxId('');
      setUploadAttachDirect(false);
      setUploadInvoiceId(inv.id);
      setUploadPoId(inv.sf21_purchase_order || '');
      setUploadReference('');
      setUploadTitle(`Payment Receipt for ${inv.reference}`);
      setUploadCurrency(inv.currency);
      setUploadAmount(sum && sum.balanceDueCents > 0n ? formatCentsPlain(sum.balanceDueCents) : inv.amount);
    } else {
      setUploadDocType(opts?.docType || 'invoice');
      setUploadTargetTxId('');
      setUploadAttachDirect(false);
      setUploadInvoiceId('');
      const firstPo = purchaseOrders[0];
      setUploadPoId(firstPo?.id || '');
      setUploadReference('');
      setUploadTitle('');
      setUploadCurrency(firstPo?.currency || 'USD');
      setUploadAmount('');
    }
    setShowUploadModal(true);
  };

  // Handle drag/drop or file pick in Record Payment modal
  const handleUploadRemittanceFiles = async (files: File[]) => {
    if (!files.length) return;
    setSlipUploadError('');
    const existingTarget = targetMode === 'existing' ? paymentById.get(paymentRecordId) : null;
    const uploadSupplierId = existingTarget?.supplier_id || supplierId || undefined;
    const uploadRecordId = existingTarget?.id || poId || undefined;

    const uploaded: MediaAttachment[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setSlipUploadProgress({ label: `Uploading ${file.name}...`, pct: 5 });
        const res = await uploadFileToServer(
          file,
          (pct) => setSlipUploadProgress({ label: `${file.name} (${pct}%)`, pct }),
          {
            supplierId: uploadSupplierId,
            recordId: uploadRecordId,
            scope: 'payment',
          },
        );
        const mime = res.mimeType.toLowerCase();
        uploaded.push({
          id: `paydoc-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          name: res.filename,
          mime_type: res.mimeType,
          kind: mime.startsWith('image/') ? 'image' : 'file',
          size_bytes: res.sizeBytes,
          url: res.url,
        });
      }
      setConfirmationImages((prev) => [...prev, ...uploaded].slice(0, 15));
    } catch (err) {
      setSlipUploadError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setSlipUploadProgress(null);
    }
  };

  // Handle drag/drop or file pick in Supplier Upload modal (+ auto-extraction!)
  const handleSupplierFilesSelected = async (files: File[]) => {
    if (!files.length) return;
    setUploadFileError('');
    const boundSupplierId = lockedSupplierId || purchaseOrders[0]?.supplier_id || suppliers[0]?.id || undefined;
    const boundRecordId = uploadInvoiceId || uploadPoId || undefined;

    const uploaded: MediaAttachment[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setUploadProgress({ label: `Reading & uploading ${file.name}...`, pct: 5 });

        // Run extraction on the first file (or while fields are still blank)
        if (i === 0) {
          const ext = await extractPaymentFieldsFromFile(file);
          setExtractionStatus(ext.status);
          setExtractionSummary(ext.summary);
          setExtractedFields(ext.fields);

          if (!uploadTargetTxId) {
            if (ext.fields.reference && !uploadReference) {
              setUploadReference(ext.fields.reference);
            }
            if (ext.fields.currency) {
              setUploadCurrency(ext.fields.currency);
            }
            if (ext.fields.amount && !uploadAmount) {
              setUploadAmount(ext.fields.amount);
            }
            if (ext.fields.invoice_date) {
              setUploadInvoiceDate(ext.fields.invoice_date);
            }
            if (ext.fields.due_date) {
              setUploadDueDate(ext.fields.due_date);
            }
            if (ext.fields.payment_date) {
              setUploadPaymentDate(ext.fields.payment_date);
            }
            if (ext.fields.payment_method) {
              setUploadPaymentMethod(ext.fields.payment_method);
            }
            if (ext.fields.po_ref) {
              const matchedPo = purchaseOrders.find(
                (p) => p.reference.trim().toUpperCase() === ext.fields.po_ref?.trim().toUpperCase(),
              );
              if (matchedPo) {
                setUploadPoId(matchedPo.id);
                if (!ext.fields.currency) setUploadCurrency(matchedPo.currency);
              }
            }
            // Auto-match existing recorded payment transaction if supplier uploaded a receipt with matching payment_ref
            if (uploadDocType === 'payment_receipt' && ext.fields.reference) {
              const matchedTx = installments.find(
                (tx) =>
                  isPaymentTransactionActive(tx) &&
                  tx.payment_ref.trim().toUpperCase() === ext.fields.reference?.trim().toUpperCase(),
              );
              if (matchedTx) {
                setUploadTargetTxId(matchedTx.id);
                setUploadAttachDirect(true);
              }
            }
          }
        }

        const res = await uploadFileToServer(
          file,
          (pct) => setUploadProgress({ label: `${file.name} (${pct}%)`, pct }),
          {
            supplierId: boundSupplierId,
            recordId: boundRecordId,
            scope: 'payment',
          },
        );
        const mime = res.mimeType.toLowerCase();
        uploaded.push({
          id: `supdoc-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          name: res.filename,
          mime_type: res.mimeType,
          kind: mime.startsWith('image/') ? 'image' : 'file',
          size_bytes: res.sizeBytes,
          url: res.url,
        });
      }
      setUploadDocs((prev) => [...prev, ...uploaded].slice(0, 15));
    } catch (err) {
      setUploadFileError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploadProgress(null);
    }
  };

  // Open Importer Review Modal for a Pending Supplier Submission
  const openReviewModal = (sub: PaymentSubmission) => {
    setReviewSubmission(sub);
    setReviewIdemKey(makeSessionKey('rev'));
    setReviewError('');
    setRejectReason('');
    setShowRejectBox(false);
    setReviewExtraAllocations({});
    setReviewExcessAsCredit(false);
    setReviewRef(sub.reference || '');
    setReviewTitle(
      sub.title ||
        (sub.submission_type === 'invoice'
          ? `Supplier Invoice ${sub.reference}`
          : `Supplier Receipt ${sub.reference}`),
    );
    setReviewPoId(sub.po_id || '');
    setReviewCurrency(sub.currency);
    setReviewAmount(sub.amount || '');
    setReviewInvoiceDate(sub.invoice_date || '');
    setReviewDueDate(sub.due_date || addDaysIso(getTodayIso(), 30));
    setReviewPaymentDate(sub.payment_date || getTodayIso());
    setReviewMethod(sub.payment_method || 'TT Wire Transfer');
    setReviewNotes(sub.notes || '');

    if (sub.submission_type === 'invoice') {
      setReviewMode('approve_invoice');
      setReviewInvoiceId('');
      setReviewTargetTxId('');
    } else {
      const matchedTx =
        (sub.target_installment_id
          ? installments.find((i) => i.id === sub.target_installment_id && isPaymentTransactionActive(i))
          : null) ||
        installments.find(
          (i) =>
            isPaymentTransactionActive(i) &&
            i.supplier_id === sub.supplier_id &&
            i.payment_ref.trim().toUpperCase() === sub.reference.trim().toUpperCase(),
        );
      if (matchedTx) {
        setReviewMode('attach_existing');
        setReviewTargetTxId(matchedTx.id);
        setReviewInvoiceId(matchedTx.payment_record_id || sub.payment_record_id || '');
      } else {
        setReviewMode('verify_payment');
        setReviewTargetTxId('');
        const openForSup = invoiceSummaries.filter(
          (s) => s.record.supplier_id === sub.supplier_id && s.record.currency === sub.currency && s.balanceDueCents > 0n,
        );
        setReviewInvoiceId(sub.payment_record_id || openForSup[0]?.record.id || '');
      }
    }
  };

  // Review payment verification live math
  const reviewPaymentMath = useMemo(() => {
    if (!reviewSubmission || reviewMode !== 'verify_payment') return null;
    const primary = reviewInvoiceId ? summaryByInvoiceId.get(reviewInvoiceId) || null : null;
    const receivedCents = parseAmountCents(reviewAmount);
    const primaryBal = primary?.balanceDueCents ?? 0n;
    const primaryApply = receivedCents <= primaryBal ? receivedCents : primaryBal;

    const secondaryInvoices = invoiceSummaries.filter(
      (s) =>
        s.record.id !== reviewInvoiceId &&
        s.record.supplier_id === reviewSubmission.supplier_id &&
        s.record.currency === reviewCurrency &&
        s.balanceDueCents > 0n,
    );

    const allocations: RecordPaymentFormPayload['allocations'] = [];
    if (primary && primaryApply > 0n) {
      allocations.push({
        payment_record_id: primary.record.id,
        invoice_ref: primary.record.reference,
        po_id: primary.record.sf21_purchase_order || null,
        amount: formatCentsPlain(primaryApply),
      });
    }
    let extraApplied = 0n;
    for (const sec of secondaryInvoices) {
      const c = parseAmountCents(reviewExtraAllocations[sec.record.id]);
      if (c > 0n) {
        extraApplied += c;
        allocations.push({
          payment_record_id: sec.record.id,
          invoice_ref: sec.record.reference,
          po_id: sec.record.sf21_purchase_order || null,
          amount: formatCentsPlain(c),
        });
      }
    }
    const totalApplied = primaryApply + extraApplied;
    const remainingExcess = receivedCents > totalApplied ? receivedCents - totalApplied : 0n;
    return {
      primary,
      secondaryInvoices,
      receivedCents,
      primaryBal,
      primaryApply,
      totalApplied,
      remainingExcess,
      allocations,
    };
  }, [
    reviewSubmission,
    reviewMode,
    reviewInvoiceId,
    reviewAmount,
    reviewCurrency,
    reviewExtraAllocations,
    summaryByInvoiceId,
    invoiceSummaries,
  ]);

  const supplierActiveTransactions = useMemo(
    () =>
      installments.filter(
        (i) => isPaymentTransactionActive(i) && (!lockedSupplierId || i.supplier_id === lockedSupplierId),
      ),
    [installments, lockedSupplierId],
  );

  const overdueTotalsByCurrency = useMemo(() => {
    const map = new Map<CurrencyCode, { cents: bigint; count: number }>();
    for (const s of filteredDueSummaries) {
      if (!s.isOverdue || s.balanceDueCents <= 0n) continue;
      const cur = s.record.currency;
      const existing = map.get(cur) || { cents: 0n, count: 0 };
      existing.cents += s.balanceDueCents;
      existing.count += 1;
      map.set(cur, existing);
    }
    return Array.from(map.entries());
  }, [filteredDueSummaries]);

  const totalOverpaidCount = dueTotalsByCurrency.reduce((sum, b) => sum + b.overpaidCount, 0);
  const totalUnconfirmedPaidCount = paidTotalsByCurrency.reduce((sum, b) => sum + b.unconfirmedCount, 0);

  return (
    <div className="space-y-6">
      {/* Page Header — matches Payments reference mockup */}
      <PageHeader
        title="Payments"
        subtitle="Track approved payables, review supplier uploads, allocate verified payments by currency, and confirm remittance receipts."
        actions={
          <>
            {!isStaff && canUploadSupplierDocs && (
              <SFButton
                variant="outlineBlue"
                onClick={() => openSupplierUploadModal({ docType: 'invoice' })}
              >
                <Plus className="h-3.5 w-3.5" /> Upload Document
              </SFButton>
            )}
            {isStaff && canWritePayment && (
              <SFButton onClick={() => openRecordModal()}>
                <Plus className="h-3.5 w-3.5" /> Record Payment
              </SFButton>
            )}
          </>
        }
      />

      {/* Inline error alerts */}
      {(inlineBannerError || downloadError) && (
        <SFBanner
          tone="error"
          onDismiss={() => {
            setInlineBannerError('');
            setDownloadError('');
          }}
        >
          {inlineBannerError || downloadError}
        </SFBanner>
      )}

      {/* Supplier unconfirmed payment notice */}
      {!isStaff && (() => {
        const pendingReceipts = installments.filter((i) => isPaymentTransactionActive(i) && !i.supplier_confirmed);
        if (pendingReceipts.length === 0) return null;
        return (
          <SFBanner
            tone="warning"
            action={
              <SFButton
                size="sm"
                variant="secondary"
                onClick={() => {
                  setActiveTab('paid');
                  setPaidStatusFilter('unconfirmed');
                }}
              >
                Review in Payment Paid →
              </SFButton>
            }
          >
            <strong>
              {pendingReceipts.length} verified payment{pendingReceipts.length === 1 ? '' : 's'}
            </strong>{' '}
            awaiting your receipt confirmation in Payment Paid.
          </SFBanner>
        );
      })()}

      {/* Available Supplier Credits summary (separated by currency) */}
      {totalCreditSummaryByCurrency.length > 0 && (
        <SFBanner
          tone="success"
          action={
            onOpenSupplierCredits ? (
              <SFButton size="sm" variant="secondary" onClick={onOpenSupplierCredits}>
                Open Supplier Credits →
              </SFButton>
            ) : undefined
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">
              {isStaff ? 'Available Supplier Credits:' : 'Available Account Credit Balance:'}
            </span>
            {totalCreditSummaryByCurrency.map(([cur, cents]) => (
              <span
                key={cur}
                className="rounded-md border border-[#BBF7D0] bg-white px-2 py-0.5 font-mono-tabular font-bold text-[#15803D]"
              >
                {formatCentsDisplay(cents, cur)}
              </span>
            ))}
          </div>
        </SFBanner>
      )}

      {/* Two Required Underline Tabs: Payment Due | Payment Paid */}
      <UnderlineTabs<'due' | 'paid'>
        activeKey={activeTab}
        onChange={setActiveTab}
        tabs={[
          {
            key: 'due',
            label: 'Payment Due',
            count: openDueCount,
            badgeText: pendingSubmissions.length > 0 ? `${pendingSubmissions.length} Needs Review` : undefined,
            badgeTone: 'amber',
          },
          {
            key: 'paid',
            label: 'Payment Paid',
            count: activeTransactionsCount,
          },
        ]}
      />

      {/* =================================================================== */}
      {/* TAB 1: PAYMENT DUE                                                  */}
      {/* =================================================================== */}
      {activeTab === 'due' && (
        <div className="space-y-6">
          {/* 3-Card Summary Row (strictly separated per currency) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <SummaryCard
              label="Total Due"
              icon={<Layers className="h-5 w-5" />}
              tone="blue"
              value={
                dueTotalsByCurrency.length === 0 ? (
                  'USD 0.00'
                ) : dueTotalsByCurrency.length === 1 ? (
                  formatCentsDisplay(dueTotalsByCurrency[0].balanceDueCents, dueTotalsByCurrency[0].currency)
                ) : (
                  <div className="space-y-0.5 text-[16px]">
                    {dueTotalsByCurrency.map((bucket) => (
                      <div key={bucket.currency}>
                        {formatCentsDisplay(bucket.balanceDueCents, bucket.currency)}
                      </div>
                    ))}
                  </div>
                )
              }
              sublabel={
                dueTotalsByCurrency.length > 0
                  ? `${dueTotalsByCurrency.reduce((s, b) => s + b.invoiceCount, 0)} open invoice${
                      dueTotalsByCurrency.reduce((s, b) => s + b.invoiceCount, 0) === 1 ? '' : 's'
                    }${totalOverpaidCount > 0 ? ` · ${totalOverpaidCount} overpaid` : ''}`
                  : 'No open balances'
              }
            />

            <SummaryCard
              label="Overdue"
              icon={<Clock className="h-5 w-5" />}
              tone="rose"
              onClick={() => setDueStatusFilter('Overdue')}
              value={
                overdueTotalsByCurrency.length === 0 ? (
                  'USD 0.00'
                ) : overdueTotalsByCurrency.length === 1 ? (
                  formatCentsDisplay(overdueTotalsByCurrency[0][1].cents, overdueTotalsByCurrency[0][0])
                ) : (
                  <div className="space-y-0.5 text-[16px]">
                    {overdueTotalsByCurrency.map(([cur, info]) => (
                      <div key={cur}>{formatCentsDisplay(info.cents, cur)}</div>
                    ))}
                  </div>
                )
              }
              sublabel={
                overdueTotalsByCurrency.length > 0
                  ? `${overdueTotalsByCurrency.reduce((s, [, info]) => s + info.count, 0)} past due date`
                  : 'All payables on schedule'
              }
            />

            <SummaryCard
              label="Needs Review"
              icon={<FileText className="h-5 w-5" />}
              tone="amber"
              value={`${pendingSubmissions.length} ${pendingSubmissions.length === 1 ? 'document' : 'documents'}`}
              sublabel={
                pendingSubmissions.length > 0
                  ? 'Supplier uploads awaiting approval'
                  : 'No pending uploads'
              }
            />
          </div>

          {/* Multi-currency per-currency breakdown strip when > 1 currency */}
          {dueTotalsByCurrency.length > 1 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {dueTotalsByCurrency.map((bucket) => (
                <SurfaceCard key={bucket.currency} className="p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 text-xs font-mono-tabular font-bold text-[#0F172A]">
                      {bucket.currency} Payables
                    </span>
                    <span className="text-[11px] text-[#64748B]">
                      {bucket.invoiceCount} invoice{bucket.invoiceCount === 1 ? '' : 's'}
                      {bucket.overdueCount > 0 ? ` · ${bucket.overdueCount} overdue` : ''}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                    <div>
                      <div className="text-[11px] text-[#64748B]">Approved</div>
                      <div className="font-mono-tabular font-semibold text-[#0F172A]">
                        {formatCentsDisplay(bucket.approvedTotalCents, bucket.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#64748B]">Applied</div>
                      <div className="font-mono-tabular font-semibold text-[#15803D]">
                        {formatCentsDisplay(bucket.verifiedAppliedCents, bucket.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#64748B]">Balance</div>
                      <div className="font-mono-tabular font-bold text-[#1660F6]">
                        {formatCentsDisplay(bucket.balanceDueCents, bucket.currency)}
                      </div>
                    </div>
                  </div>
                </SurfaceCard>
              ))}
            </div>
          )}

          {/* Unified Payment Due Table Card (Toolbar + Table directly integrated as in mockup) */}
          <SurfaceCard>
            <TableToolbar
              searchValue={dueSearch}
              onSearchChange={setDueSearch}
              searchPlaceholder="Search invoice, PO or supplier"
            >
              {isStaff && (
                <select
                  value={dueSupplierFilter}
                  onChange={(e) => setDueSupplierFilter(e.target.value)}
                  aria-label="Filter by supplier"
                  className="rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-xs font-medium text-[#334155]"
                >
                  <option value="ALL">All Suppliers</option>
                  {suppliers.map((sup) => (
                    <option key={sup.id} value={sup.id}>
                      {sup.name}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={dueStatusFilter}
                onChange={(e) => setDueStatusFilter(e.target.value as DueStatusFilter)}
                aria-label="Filter by payment status"
                className="rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-xs font-medium text-[#334155]"
              >
                <option value="open">All Open Status</option>
                <option value="Due">Due</option>
                <option value="Overdue">Overdue</option>
                <option value="Partially Paid">Partially Paid</option>
                <option value="Overpaid">Overpaid — Reconcile</option>
                <option value="Paid">Paid (Settled)</option>
                <option value="all">All Status</option>
              </select>

              <select
                value={dueDateFilter}
                onChange={(e) => setDueDateFilter(e.target.value as DueDateFilter)}
                aria-label="Filter by due date"
                className="rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-xs font-medium text-[#334155]"
              >
                <option value="all">All Due Dates</option>
                <option value="overdue">Overdue Only</option>
                <option value="next_7">Due Within 7 Days</option>
                <option value="next_30">Due Within 30 Days</option>
                <option value="custom">Custom Range</option>
              </select>
            </TableToolbar>

            {dueDateFilter === 'custom' && (
              <div className="flex flex-wrap items-center gap-3 border-b border-[#EEF2F6] bg-[#F8FAFC] px-5 py-2.5 text-xs">
                <label className="flex items-center gap-1.5 text-[#475569]">
                  From:
                  <input
                    type="date"
                    value={dueDateFrom}
                    onChange={(e) => setDueDateFrom(e.target.value)}
                    className="rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 font-mono-tabular"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-[#475569]">
                  To:
                  <input
                    type="date"
                    value={dueDateTo}
                    onChange={(e) => setDueDateTo(e.target.value)}
                    className="rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 font-mono-tabular"
                  />
                </label>
              </div>
            )}

            <div className="sf-table-scroll">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className="px-5 py-3.5">Invoice / PO</th>
                    <th className="px-4 py-3.5">Supplier</th>
                    <th className="px-4 py-3.5">Due Date</th>
                    <th className="px-4 py-3.5 text-right">Invoice Total</th>
                    <th className="px-4 py-3.5 text-right">Paid</th>
                    <th className="px-4 py-3.5 text-right">Balance Due</th>
                    <th className="px-4 py-3.5">Status</th>
                    <th className="px-5 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDueSummaries.map((s) => {
                    const rec = s.record;
                    const po = rec.sf21_purchase_order ? poById.get(rec.sf21_purchase_order) : null;
                    const docCount = (rec.invoice_documents || []).length;
                    const statusLabel =
                      s.status === 'Overpaid'
                        ? s.needsOverpaymentReconciliation
                          ? 'Overpaid — Reconcile'
                          : 'Overpaid (Reconciled)'
                        : s.status;
                    return (
                      <tr key={rec.id}>
                        <td className="px-5 py-3.5">
                          <div className="font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                            {rec.reference}
                            {po ? ` / ${po.reference}` : ''}
                          </div>
                          {rec.title && (
                            <div className="text-xs text-[#64748B] max-w-[260px] truncate">{rec.title}</div>
                          )}
                          {docCount > 0 && (
                            <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#1660F6]">
                              <Paperclip className="h-3 w-3" /> {docCount} invoice doc{docCount === 1 ? '' : 's'}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-[#334155]">{supplierName(rec.supplier_id)}</td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="font-mono-tabular text-xs text-[#0F172A]">{rec.due || '—'}</div>
                          {s.isOverdue && (
                            <div className="text-[11px] font-semibold text-[#DC2626]">
                              {s.daysOverdue}d overdue
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono-tabular font-medium text-[#0F172A] whitespace-nowrap">
                          {formatCentsDisplay(s.approvedTotalCents, rec.currency)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono-tabular font-semibold text-[#15803D] whitespace-nowrap">
                          {formatCentsDisplay(s.verifiedAppliedCents, rec.currency)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono-tabular font-bold text-[#0F172A] whitespace-nowrap">
                          <div>{formatCentsDisplay(s.balanceDueCents, rec.currency)}</div>
                          {s.overpaidCents > 0n && (
                            <div className="text-[10px] font-semibold text-[#B91C1C]">
                              Overpaid +{formatCentsDisplay(s.overpaidCents, rec.currency)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <StatusBadge status={statusLabel} />
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <SFButton
                              size="sm"
                              variant="secondary"
                              onClick={() => setActiveInvoiceId(rec.id)}
                            >
                              Ledger ({s.activeTransactionCount})
                            </SFButton>
                            {isStaff && canWritePayment && s.balanceDueCents > 0n && (
                              <SFButton size="sm" onClick={() => openRecordModal(rec)}>
                                Record Payment
                              </SFButton>
                            )}
                            {isStaff && canWritePayment && s.needsOverpaymentReconciliation && (
                              <SFButton
                                size="sm"
                                variant="danger"
                                onClick={() => {
                                  setReconcileTargetSummary(s);
                                  setReconcileCreateCredit(true);
                                  setReconcileNote('');
                                  setReconcileError('');
                                }}
                              >
                                Reconcile
                              </SFButton>
                            )}
                            {!isStaff && canUploadSupplierDocs && s.balanceDueCents > 0n && (
                              <SFButton
                                size="sm"
                                variant="outlineBlue"
                                onClick={() => openSupplierUploadModal({ docType: 'payment_receipt', invoice: rec })}
                              >
                                Upload Receipt
                              </SFButton>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredDueSummaries.length === 0 && (
                    <tr>
                      <td colSpan={8}>
                        <EmptyState
                          icon={<Clock className="h-5 w-5" />}
                          title="No payable invoices match the current filters"
                          description="Adjust your search, supplier, status, or due date filters to see more payables."
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </SurfaceCard>

          {/* Needs Review Section — Clean White Card Below Table (Matches Reference Mockup) */}
          {(pendingSubmissions.length > 0 || reviewedSubmissions.length > 0) && (
            <SurfaceCard className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-[#0F172A]">Needs Review</h2>
                  <p className="mt-0.5 text-xs text-[#64748B]">
                    Supplier-uploaded invoices and payment receipts stay here and do not affect Payment Due or Payment Paid totals until approved or verified.
                  </p>
                </div>
                {reviewedSubmissions.length > 0 && (
                  <SFButton
                    size="sm"
                    variant="secondary"
                    onClick={() => setShowReviewedSubmissions((v) => !v)}
                  >
                    {showReviewedSubmissions
                      ? 'Hide Reviewed History'
                      : `Reviewed History (${reviewedSubmissions.length})`}
                  </SFButton>
                )}
              </div>

              {pendingSubmissions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-4 py-4 text-xs text-[#64748B] text-center">
                  No supplier uploads currently awaiting approval.
                </div>
              ) : (
                <div className="space-y-3">
                  {pendingSubmissions.map((sub) => {
                    const linkedPo = sub.po_id ? poById.get(sub.po_id) : null;
                    const linkedInv = sub.payment_record_id ? paymentById.get(sub.payment_record_id) : null;
                    const linkedTx = sub.target_installment_id
                      ? installments.find((i) => i.id === sub.target_installment_id)
                      : null;
                    const primaryDoc = sub.documents[0];
                    return (
                      <div
                        key={sub.id}
                        className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-3.5 space-y-2.5 hover:border-[#CBD5E1] transition-colors"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#FEF2F2] text-[#DC2626] mt-0.5">
                              <FileText className="h-4 w-4" />
                            </div>
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="font-semibold text-[#0F172A] truncate">
                                  {primaryDoc ? primaryDoc.name : sub.reference}
                                </span>
                                <span className="font-mono-tabular text-xs font-semibold text-[#1660F6]">
                                  {sub.reference}
                                </span>
                                <span className="rounded-md bg-[#F1F5F9] px-1.5 py-0.5 text-[10px] font-semibold text-[#475569]">
                                  {sub.submission_type === 'invoice' ? 'Supplier Invoice' : 'Payment / Receipt'}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748B]">
                                <span className="font-medium text-[#334155]">{supplierName(sub.supplier_id)}</span>
                                <span className="font-mono-tabular font-bold text-[#0F172A]">
                                  {formatCentsDisplay(parseAmountCents(sub.amount), sub.currency)}
                                </span>
                                {linkedPo && <span className="font-mono-tabular">PO: {linkedPo.reference}</span>}
                                {linkedInv && <span className="font-mono-tabular">Inv: {linkedInv.reference}</span>}
                                {linkedTx && (
                                  <span className="font-mono-tabular text-[#15803D]">
                                    Matches Tx: {linkedTx.payment_ref}
                                  </span>
                                )}
                                {sub.due_date && <span>Due: {sub.due_date}</span>}
                                <span>
                                  Uploaded by {sub.submitted_by} ·{' '}
                                  {formatDateTimeInTimezone(sub.submitted_at, viewerTimezone)}
                                </span>
                              </div>
                              {sub.notes && <p className="text-xs text-[#475569]">{sub.notes}</p>}
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            <StatusBadge status="Pending approval" tone="amber" />
                            {isStaff && canWritePayment && (
                              <SFButton size="sm" variant="outlineBlue" onClick={() => openReviewModal(sub)}>
                                Review
                              </SFButton>
                            )}
                          </div>
                        </div>

                        {sub.documents.length > 0 && (
                          <div className="flex flex-wrap gap-2 pl-12">
                            {sub.documents.map((docItem) => (
                              <div
                                key={docItem.id}
                                className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs"
                              >
                                <Paperclip className="h-3.5 w-3.5 text-[#64748B]" />
                                <span className="max-w-[200px] truncate font-medium text-[#0F172A]">
                                  {docItem.name}
                                </span>
                                <span className="text-[10px] text-[#64748B]">
                                  ({formatFileSize(docItem.size_bytes)})
                                </span>
                                {canPreviewAttachment(docItem) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPreviewDoc({
                                        att: docItem,
                                        recordId: sub.payment_record_id || sub.po_id || null,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 text-[#1660F6] hover:underline cursor-pointer"
                                  >
                                    <Eye className="h-3 w-3" /> Preview
                                  </button>
                                )}
                                <AuthorizedDownloadButton
                                  url={docItem.url}
                                  filename={docItem.name}
                                  recordId={sub.payment_record_id || sub.po_id || null}
                                  onError={setDownloadError}
                                  className="inline-flex items-center gap-1 text-[#1660F6] hover:underline cursor-pointer"
                                >
                                  <Download className="h-3 w-3" /> Download
                                </AuthorizedDownloadButton>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Reviewed/Rejected History */}
              {showReviewedSubmissions && reviewedSubmissions.length > 0 && (
                <div className="space-y-2 border-t border-[#EEF2F6] pt-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                    Reviewed Supplier Uploads ({reviewedSubmissions.length})
                  </div>
                  {reviewedSubmissions.map((sub) => (
                    <div
                      key={sub.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={sub.status} />
                        <span className="font-mono-tabular font-semibold text-[#0F172A]">{sub.reference}</span>
                        <span className="text-[#64748B]">· {supplierName(sub.supplier_id)}</span>
                        <span className="font-mono-tabular text-[#334155]">
                          {formatCentsDisplay(parseAmountCents(sub.amount), sub.currency)}
                        </span>
                        {sub.review_notes && <span className="text-[#475569]">— {sub.review_notes}</span>}
                      </div>
                      <span className="text-[11px] text-[#64748B]">
                        {sub.reviewed_by ? `Reviewed by ${sub.reviewed_by}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: PAYMENT PAID                                                 */}
      {/* =================================================================== */}
      {activeTab === 'paid' && (
        <div className="space-y-6">
          {/* 3-Card Summary Row (strictly separated per currency) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <SummaryCard
              label="Total Received"
              icon={<CreditCard className="h-5 w-5" />}
              tone="blue"
              value={
                paidTotalsByCurrency.length === 0 ? (
                  'USD 0.00'
                ) : paidTotalsByCurrency.length === 1 ? (
                  formatCentsDisplay(paidTotalsByCurrency[0].receivedTotalCents, paidTotalsByCurrency[0].currency)
                ) : (
                  <div className="space-y-0.5 text-[16px]">
                    {paidTotalsByCurrency.map((bucket) => (
                      <div key={bucket.currency}>
                        {formatCentsDisplay(bucket.receivedTotalCents, bucket.currency)}
                      </div>
                    ))}
                  </div>
                )
              }
              sublabel={`${activeTransactionsCount} verified transaction${activeTransactionsCount === 1 ? '' : 's'}`}
            />

            <SummaryCard
              label="Verified Applied"
              icon={<CheckCircle2 className="h-5 w-5" />}
              tone="emerald"
              value={
                paidTotalsByCurrency.length === 0 ? (
                  'USD 0.00'
                ) : paidTotalsByCurrency.length === 1 ? (
                  formatCentsDisplay(paidTotalsByCurrency[0].appliedTotalCents, paidTotalsByCurrency[0].currency)
                ) : (
                  <div className="space-y-0.5 text-[16px]">
                    {paidTotalsByCurrency.map((bucket) => (
                      <div key={bucket.currency}>
                        {formatCentsDisplay(bucket.appliedTotalCents, bucket.currency)}
                      </div>
                    ))}
                  </div>
                )
              }
              sublabel="Allocated across approved invoices"
            />

            <SummaryCard
              label="Unallocated / Pending Receipt"
              icon={<ClipboardCheck className="h-5 w-5" />}
              tone={totalUnconfirmedPaidCount > 0 ? 'amber' : 'slate'}
              onClick={() => setPaidStatusFilter('unconfirmed')}
              value={
                paidTotalsByCurrency.some((b) => b.unallocatedTotalCents > 0n) ? (
                  <div className="space-y-0.5 text-[16px]">
                    {paidTotalsByCurrency
                      .filter((b) => b.unallocatedTotalCents > 0n)
                      .map((bucket) => (
                        <div key={bucket.currency}>
                          {formatCentsDisplay(bucket.unallocatedTotalCents, bucket.currency)}
                        </div>
                      ))}
                  </div>
                ) : (
                  `${totalUnconfirmedPaidCount} awaiting confirm`
                )
              }
              sublabel={`${totalUnconfirmedPaidCount} awaiting supplier receipt confirmation`}
            />
          </div>

          {/* Unified Payment Paid Table Card */}
          <SurfaceCard>
            <TableToolbar
              searchValue={paidSearch}
              onSearchChange={setPaidSearch}
              searchPlaceholder="Search payment ref, invoice, PO, or supplier..."
            >
              {isStaff && (
                <select
                  value={paidSupplierFilter}
                  onChange={(e) => setPaidSupplierFilter(e.target.value)}
                  aria-label="Filter paid transactions by supplier"
                  className="rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-xs font-medium text-[#334155]"
                >
                  <option value="ALL">All Suppliers</option>
                  {suppliers.map((sup) => (
                    <option key={sup.id} value={sup.id}>
                      {sup.name}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={paidCurrencyFilter}
                onChange={(e) => setPaidCurrencyFilter(e.target.value as 'ALL' | CurrencyCode)}
                aria-label="Filter paid transactions by currency"
                className="rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-xs font-medium text-[#334155]"
              >
                <option value="ALL">All Currencies</option>
                <option value="USD">USD</option>
                <option value="NZD">NZD</option>
                <option value="CNY">CNY</option>
              </select>

              <select
                value={paidStatusFilter}
                onChange={(e) => setPaidStatusFilter(e.target.value as PaidStatusFilter)}
                aria-label="Filter paid transactions by confirmation status"
                className="rounded-xl border border-[#D5DFEC] bg-white px-3.5 py-2 text-xs font-medium text-[#334155]"
              >
                <option value="all">All Transactions</option>
                <option value="active">Active Verified</option>
                <option value="unconfirmed">Awaiting Supplier Confirmation</option>
                <option value="confirmed">Supplier Receipt Confirmed</option>
                <option value="reversed">Reversed Only</option>
              </select>
            </TableToolbar>

            <div className="sf-table-scroll">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className="px-5 py-3.5">Payment Ref &amp; Date</th>
                    <th className="px-4 py-3.5">Linked Invoice &amp; PO</th>
                    <th className="px-4 py-3.5">Supplier</th>
                    <th className="px-4 py-3.5 text-right">Received</th>
                    <th className="px-4 py-3.5 text-right">Applied</th>
                    <th className="px-4 py-3.5 text-right">Unallocated</th>
                    <th className="px-4 py-3.5">Method &amp; Remittance</th>
                    <th className="px-4 py-3.5">Supplier Receipt</th>
                    <th className="px-5 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPaidTransactions.map((tx) => {
                    const inst = tx.installment;
                    const allDocs = [
                      ...(inst.confirmation_images || []),
                      ...(inst.supplier_receipt_docs || []),
                    ];
                    const linkedPo = inst.po_id ? poById.get(inst.po_id) : null;
                    return (
                      <tr key={inst.id} className={tx.isActive ? '' : 'bg-[#F8FAFC] opacity-75'}>
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-mono-tabular font-bold ${
                                tx.isActive ? 'text-[#0F172A]' : 'line-through text-[#64748B]'
                              }`}
                            >
                              {inst.payment_ref}
                            </span>
                            {!tx.isActive && <StatusBadge status="Reversed" tone="rose" />}
                          </div>
                          <div className="font-mono-tabular text-[11px] text-[#64748B]">{inst.paid_on}</div>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="space-y-0.5">
                            {tx.allocations.map((a, idx) => {
                              const inv = paymentById.get(a.payment_record_id);
                              const allocPo = a.po_id
                                ? poById.get(a.po_id)
                                : inv?.sf21_purchase_order
                                ? poById.get(inv.sf21_purchase_order)
                                : linkedPo;
                              return (
                                <div key={`${a.payment_record_id}-${idx}`} className="text-xs">
                                  <span className="font-mono-tabular font-semibold text-[#0F172A]">
                                    {inv?.reference || a.invoice_ref || a.payment_record_id}
                                  </span>
                                  {tx.allocations.length > 1 && (
                                    <span className="ml-1 font-mono-tabular text-[11px] text-[#475569]">
                                      ({formatCentsDisplay(parseAmountCents(a.amount), inst.currency)})
                                    </span>
                                  )}
                                  {allocPo && (
                                    <span className="ml-1.5 font-mono-tabular text-[11px] text-[#64748B]">
                                      · {allocPo.reference}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[#334155]">
                          {supplierName(inst.supplier_id)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono-tabular font-bold text-[#0F172A] whitespace-nowrap">
                          {formatCentsDisplay(tx.receivedCents, inst.currency)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono-tabular font-semibold text-[#15803D] whitespace-nowrap">
                          {formatCentsDisplay(tx.appliedCents, inst.currency)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono-tabular whitespace-nowrap">
                          {tx.unallocatedCents > 0n ? (
                            <span className="font-semibold text-[#A16207]">
                              {formatCentsDisplay(tx.unallocatedCents, inst.currency)}
                            </span>
                          ) : (
                            <span className="text-[#64748B]">{formatCentsDisplay(0n, inst.currency)}</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="text-xs font-medium text-[#334155]">{inst.method}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            {allDocs.slice(0, 2).map((d) => (
                              <span key={d.id} className="inline-flex items-center gap-1 text-[11px]">
                                {canPreviewAttachment(d) ? (
                                  <button
                                    type="button"
                                    onClick={() => setPreviewDoc({ att: d, recordId: inst.payment_record_id })}
                                    className="text-[#1660F6] hover:underline cursor-pointer"
                                  >
                                    {d.name.slice(0, 18)}
                                    {d.name.length > 18 ? '…' : ''}
                                  </button>
                                ) : (
                                  <AuthorizedDownloadButton
                                    url={d.url}
                                    filename={d.name}
                                    recordId={inst.payment_record_id}
                                    onError={setDownloadError}
                                    className="text-[#1660F6] hover:underline cursor-pointer"
                                  >
                                    {d.name.slice(0, 18)}
                                    {d.name.length > 18 ? '…' : ''}
                                  </AuthorizedDownloadButton>
                                )}
                              </span>
                            ))}
                            {allDocs.length > 2 && (
                              <span className="text-[10px] text-[#64748B]">+{allDocs.length - 2} more</span>
                            )}
                            {allDocs.length === 0 && (
                              <span className="text-[11px] text-[#94A3B8]">No file attached</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {!tx.isActive ? (
                            <span className="text-[11px] text-[#B91C1C]">
                              Reversed by {inst.reversed_by || 'Importer'}
                            </span>
                          ) : inst.supplier_confirmed ? (
                            <StatusBadge
                              status={`Confirmed · ${inst.supplier_confirmed_by || 'Supplier'}`}
                              tone="emerald"
                            />
                          ) : !isStaff && canConfirmPayment ? (
                            <SFButton
                              size="sm"
                              disabled={confirmingInstId === inst.id}
                              onClick={async () => {
                                setInlineBannerError('');
                                setConfirmingInstId(inst.id);
                                try {
                                  await onConfirmPaymentReceipt(inst.id);
                                } catch (err) {
                                  setInlineBannerError(
                                    err instanceof Error ? err.message : 'Failed to confirm receipt.',
                                  );
                                } finally {
                                  setConfirmingInstId(null);
                                }
                              }}
                            >
                              {confirmingInstId === inst.id ? 'Confirming…' : 'Confirm Receipt'}
                            </SFButton>
                          ) : (
                            <StatusBadge status="Awaiting Confirmation" tone="amber" />
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <SFButton
                              size="sm"
                              variant="secondary"
                              onClick={() => setActiveTransactionId(inst.id)}
                            >
                              Ledger
                            </SFButton>
                            {!isStaff && canUploadSupplierDocs && tx.isActive && (
                              <SFButton
                                size="sm"
                                variant="outlineBlue"
                                onClick={() => openSupplierUploadModal({ docType: 'payment_receipt', installment: inst })}
                              >
                                + Receipt
                              </SFButton>
                            )}
                            {isStaff && canWritePayment && tx.isActive && (
                              <SFButton
                                size="sm"
                                variant="subtleDanger"
                                onClick={() => {
                                  setReverseTargetInst(inst);
                                  setReverseReason('');
                                  setReverseError('');
                                }}
                              >
                                <RotateCcw className="h-3 w-3" /> Reverse
                              </SFButton>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredPaidTransactions.length === 0 && (
                    <tr>
                      <td colSpan={9}>
                        <EmptyState
                          icon={<CreditCard className="h-5 w-5" />}
                          title="No verified payment transactions match these filters"
                          description="Record a payment or adjust your filters to inspect payment history."
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </SurfaceCard>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 1: RECORD PAYMENT (IMPORTER)                                  */}
      {/* =================================================================== */}
      {showRecordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A33]/55 backdrop-blur-[1px] p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <h2 className="text-lg font-bold text-[#0F172A]">Record Verified Payment</h2>
                <p className="text-xs text-[#64748B]">
                  Validates duplicate references, allocation limits, and overpayment decisions atomically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRecordModal(false)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {recordError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                {recordError}
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setRecordError('');

                // Client-side pre-validation using the exact shared BigInt validator
                const balanceMap = new Map<
                  string,
                  { supplier_id: string; currency: CurrencyCode; reference: string; balanceDueCents: bigint }
                >();
                if (targetMode === 'new') {
                  balanceMap.set('__NEW_INVOICE__', {
                    supplier_id: supplierId,
                    currency,
                    reference: newRef.trim() || 'NEW-INV',
                    balanceDueCents: parseAmountCents(totalDueAmount || amount),
                  });
                } else if (recordPrimaryInvoiceSummary) {
                  balanceMap.set(recordPrimaryInvoiceSummary.record.id, {
                    supplier_id: recordPrimaryInvoiceSummary.record.supplier_id,
                    currency: recordPrimaryInvoiceSummary.record.currency,
                    reference: recordPrimaryInvoiceSummary.record.reference,
                    balanceDueCents: recordPrimaryInvoiceSummary.balanceDueCents,
                  });
                }
                for (const sec of recordEligibleSecondaryInvoices) {
                  balanceMap.set(sec.record.id, {
                    supplier_id: sec.record.supplier_id,
                    currency: sec.record.currency,
                    reference: sec.record.reference,
                    balanceDueCents: sec.balanceDueCents,
                  });
                }

                const effectiveSupplierId =
                  targetMode === 'existing'
                    ? recordPrimaryInvoiceSummary?.record.supplier_id || supplierId
                    : supplierId;
                const effectiveCurrency =
                  targetMode === 'existing'
                    ? recordPrimaryInvoiceSummary?.record.currency || currency
                    : currency;

                const plan = validatePaymentAllocationPlan({
                  supplierId: effectiveSupplierId,
                  currency: effectiveCurrency,
                  receivedAmount: amount,
                  allocations: recordLiveMath.allocations,
                  overpaymentDecision: recordExcessAsCredit ? 'unallocated_credit' : undefined,
                  invoiceBalancesById: balanceMap,
                });

                if (!plan.ok) {
                  setRecordError(plan.error);
                  return;
                }

                setRecordSubmitting(true);
                try {
                  await onRecordPayment({
                    idempotency_key: recordIdemKey,
                    create_new_invoice: targetMode === 'new',
                    new_invoice_reference: newRef.trim(),
                    new_invoice_title:
                      newTitle.trim() || `Invoice for ${poById.get(poId)?.reference || 'Order'}`,
                    new_invoice_due_date: newDueDate,
                    new_invoice_date: newInvoiceDate,
                    new_invoice_total_amount: totalDueAmount || amount,
                    po_id:
                      (targetMode === 'existing'
                        ? recordPrimaryInvoiceSummary?.record.sf21_purchase_order || poId
                        : poId) || undefined,
                    supplier_id: effectiveSupplierId,
                    payment_ref: paymentRef.trim(),
                    paid_on: paidOn,
                    method,
                    currency: effectiveCurrency,
                    amount: formatCentsPlain(plan.receivedCents),
                    allocations: plan.normalizedAllocations,
                    overpayment_decision: plan.overpaymentResolution,
                    notes: notes.trim(),
                    confirmation_images: confirmationImages,
                  });
                  setShowRecordModal(false);
                } catch (err) {
                  setRecordError(err instanceof Error ? err.message : 'Failed to record payment.');
                } finally {
                  setRecordSubmitting(false);
                }
              }}
              className="space-y-3.5"
            >
              <div className="flex rounded-lg bg-[#F1F5F9] p-1 text-xs font-medium">
                <button
                  type="button"
                  disabled={payments.length === 0}
                  onClick={() => {
                    setTargetMode('existing');
                    setExtraAllocations({});
                    setRecordExcessAsCredit(false);
                  }}
                  className={`flex-1 rounded-md py-1.5 cursor-pointer ${
                    targetMode === 'existing' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'
                  } disabled:opacity-40`}
                >
                  Apply to Existing Invoice
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTargetMode('new');
                    setExtraAllocations({});
                    setRecordExcessAsCredit(false);
                    if (!newRef) {
                      setNewRef(`INV-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`);
                    }
                  }}
                  className={`flex-1 rounded-md py-1.5 cursor-pointer ${
                    targetMode === 'new' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'
                  }`}
                >
                  Create New Approved Invoice &amp; Pay
                </button>
              </div>

              {targetMode === 'existing' ? (
                <label className="block text-xs font-medium text-[#334155]">
                  Approved Payable Invoice *
                  <select
                    value={paymentRecordId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setPaymentRecordId(nextId);
                      setExtraAllocations({});
                      setRecordExcessAsCredit(false);
                      const sum = summaryByInvoiceId.get(nextId);
                      if (sum) {
                        setCurrency(sum.record.currency);
                        setSupplierId(sum.record.supplier_id);
                        setPoId(sum.record.sf21_purchase_order || '');
                        if (sum.balanceDueCents > 0n) {
                          setAmount(formatCentsPlain(sum.balanceDueCents));
                        }
                      }
                    }}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  >
                    {invoiceSummaries.map((s) => (
                      <option key={s.record.id} value={s.record.id}>
                        {s.record.reference} · {supplierName(s.record.supplier_id)} · Balance:{' '}
                        {formatCentsDisplay(s.balanceDueCents, s.record.currency)} ({s.status})
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <label className="block text-xs font-medium text-[#334155]">
                    Invoice Reference *
                    <input
                      required
                      value={newRef}
                      onChange={(e) => setNewRef(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-mono-tabular"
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
                      <option value="">No Linked PO</option>
                      {purchaseOrders.map((po) => (
                        <option key={po.id} value={po.id}>
                          {po.reference} · {supplierName(po.supplier_id)} ({po.currency} {po.amount})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-[#334155]">
                    Supplier *
                    <select
                      value={supplierId}
                      onChange={(e) => setSupplierId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs"
                    >
                      {suppliers.map((sup) => (
                        <option key={sup.id} value={sup.id}>
                          {sup.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-xs font-medium text-[#334155]">
                      Currency *
                      <select
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="USD">USD</option>
                        <option value="NZD">NZD</option>
                        <option value="CNY">CNY</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-[#334155]">
                      Approved Total *
                      <input
                        type="number"
                        required
                        min="0.01"
                        step="0.01"
                        value={totalDueAmount}
                        onChange={(e) => setTotalDueAmount(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                      />
                    </label>
                  </div>
                  <label className="block text-xs font-medium text-[#334155]">
                    Invoice Date
                    <input
                      type="date"
                      value={newInvoiceDate}
                      onChange={(e) => setNewInvoiceDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </label>
                  <label className="block text-xs font-medium text-[#334155]">
                    Due Date *
                    <input
                      type="date"
                      required
                      value={newDueDate}
                      onChange={(e) => setNewDueDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular"
                    />
                  </label>
                  <label className="block text-xs font-medium text-[#334155] sm:col-span-2">
                    Invoice Title *
                    <input
                      required
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="e.g. 70% Balance against B/L — PO-2026-163"
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs"
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Payment / Wire Reference *
                  <input
                    required
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="TT-ANZ-20261206-01"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Payment Date *
                  <input
                    type="date"
                    required
                    value={paidOn}
                    onChange={(e) => setPaidOn(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Payment Method
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  >
                    <option>TT Wire Transfer</option>
                    <option>Letter of Credit (L/C)</option>
                    <option>Credit Note Offset</option>
                    <option>Bank Transfer</option>
                    <option>Other</option>
                  </select>
                </label>
              </div>

              {activeModalCreditCents > 0n && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <BadgeDollarSign className="h-4 w-4 text-emerald-700" />
                    Available supplier credit:{' '}
                    <strong className="font-mono-tabular">
                      {formatCentsDisplay(activeModalCreditCents, currency)}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setMethod('Credit Note Offset');
                      const curAmt = parseAmountCents(amount);
                      const useCents =
                        curAmt > 0n && curAmt < activeModalCreditCents ? curAmt : activeModalCreditCents;
                      setAmount(formatCentsPlain(useCents));
                      setPaymentRef(
                        `CN-OFFSET-${getTodayIso().replace(/-/g, '')}-${Math.floor(100 + Math.random() * 899)}`,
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
                  Payment Amount Received ({currency}) *
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      setRecordError('');
                    }}
                    placeholder="0.00"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Remarks / Notes
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. 30% deposit or 70% balance against B/L"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
                  />
                </label>
              </div>

              {/* Allocation Summary & Overpayment Resolution Panel */}
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#0F172A]">Allocation Summary</span>
                  <div className="flex flex-wrap gap-3 font-mono-tabular">
                    <span>
                      Primary Balance:{' '}
                      <strong>{formatCentsDisplay(recordLiveMath.primaryBalanceCents, currency)}</strong>
                    </span>
                    <span>
                      Applied:{' '}
                      <strong className="text-emerald-700">
                        {formatCentsDisplay(recordLiveMath.totalAppliedCents, currency)}
                      </strong>
                    </span>
                    {recordLiveMath.remainingExcessCents > 0n && (
                      <span className="text-rose-700 font-bold">
                        Excess: {formatCentsDisplay(recordLiveMath.remainingExcessCents, currency)}
                      </span>
                    )}
                  </div>
                </div>

                {recordLiveMath.isOverPrimary && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2.5">
                    <div className="flex items-start gap-2 text-amber-950">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                      <div>
                        <div className="font-semibold">
                          Payment exceeds primary invoice balance by{' '}
                          {formatCentsDisplay(
                            recordLiveMath.receivedCents - recordLiveMath.primaryBalanceCents,
                            currency,
                          )}
                        </div>
                        <p className="text-[11px] text-amber-900">
                          Choose how to handle the excess: allocate to another eligible {currency} invoice from this supplier, or explicitly record the remainder as unallocated supplier credit for review.
                        </p>
                      </div>
                    </div>

                    {recordEligibleSecondaryInvoices.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-[#334155]">
                          Allocate remainder to other eligible {currency} invoices:
                        </div>
                        {recordEligibleSecondaryInvoices.map((sec) => (
                          <div
                            key={sec.record.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200 bg-white px-2.5 py-1.5"
                          >
                            <div>
                              <span className="font-mono-tabular font-semibold text-[#0F172A]">
                                {sec.record.reference}
                              </span>
                              <span className="ml-2 text-[11px] text-[#64748B]">
                                Balance: {formatCentsDisplay(sec.balanceDueCents, currency)}
                              </span>
                            </div>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              max={formatCentsPlain(sec.balanceDueCents)}
                              value={extraAllocations[sec.record.id] || ''}
                              onChange={(e) =>
                                setExtraAllocations((prev) => ({
                                  ...prev,
                                  [sec.record.id]: e.target.value,
                                }))
                              }
                              placeholder="0.00"
                              className="w-28 rounded border border-[#CBD5E1] px-2 py-1 text-right font-mono-tabular text-xs"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {recordLiveMath.remainingExcessCents > 0n && (
                      <label className="flex items-start gap-2 rounded border border-amber-300 bg-white px-2.5 py-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={recordExcessAsCredit}
                          onChange={(e) => setRecordExcessAsCredit(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span className="text-xs text-[#0F172A]">
                          Record remaining{' '}
                          <strong className="font-mono-tabular">
                            {formatCentsDisplay(recordLiveMath.remainingExcessCents, currency)}
                          </strong>{' '}
                          as <strong>Unallocated Supplier Credit</strong> for finance review (kept separate from invoice balances).
                        </span>
                      </label>
                    )}
                  </div>
                )}
              </div>

              {/* Remittance Document Drag & Drop */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setSlipDragging(true);
                }}
                onDragLeave={() => setSlipDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setSlipDragging(false);
                  const dropped = Array.from(e.dataTransfer.files || []);
                  void handleUploadRemittanceFiles(dropped);
                }}
                className={`rounded-lg border-2 border-dashed p-3.5 space-y-2 transition ${
                  slipDragging
                    ? 'border-[#1D5CF0] bg-blue-50/70'
                    : 'border-[#CBD5E1] bg-[#F8FAFC]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#334155]">
                    <Upload className="h-4 w-4 text-[#1D5CF0]" />
                    Drag &amp; drop remittance slips (PDF, photos, Word, Excel, CSV, ZIP · up to 50 MB)
                  </span>
                  <button
                    type="button"
                    disabled={Boolean(slipUploadProgress)}
                    onClick={() => slipInputRef.current?.click()}
                    className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-semibold text-[#334155] hover:bg-slate-50 cursor-pointer"
                  >
                    Choose Files
                  </button>
                  <input
                    ref={slipInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const files = e.target.files ? Array.from(e.target.files) : [];
                      e.target.value = '';
                      void handleUploadRemittanceFiles(files);
                    }}
                  />
                </div>

                {slipUploadProgress && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-mono-tabular font-medium text-[#1D5CF0]">
                      {slipUploadProgress.label}
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded bg-slate-200">
                      <div
                        className="h-full bg-[#1D5CF0] transition-all"
                        style={{ width: `${slipUploadProgress.pct}%` }}
                      />
                    </div>
                  </div>
                )}

                {slipUploadError && (
                  <p className="text-xs font-medium text-red-600">{slipUploadError}</p>
                )}

                {confirmationImages.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {confirmationImages.map((img) => (
                      <div
                        key={img.id}
                        className="flex items-center justify-between gap-2 rounded border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
                          <span className="truncate font-medium text-[#0F172A]">{img.name}</span>
                          <span className="text-[10px] text-[#64748B]">
                            ({formatFileSize(img.size_bytes)})
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {canPreviewAttachment(img) && (
                            <button
                              type="button"
                              onClick={() => setPreviewDoc({ att: img, recordId: paymentRecordId || poId || null })}
                              className="text-[#1D5CF0] hover:underline cursor-pointer"
                            >
                              Preview
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmationImages((prev) => prev.filter((x) => x.id !== img.id))
                            }
                            className="text-red-600 hover:text-red-800 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRecordModal(false)}
                  className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={recordSubmitting || Boolean(slipUploadProgress)}
                  className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50 cursor-pointer"
                >
                  {recordSubmitting ? 'Recording…' : 'Save Verified Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 2: SUPPLIER UPLOAD INVOICE / PAYMENT RECEIPT                  */}
      {/* =================================================================== */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A33]/55 backdrop-blur-[1px] p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <h2 className="text-lg font-bold text-[#0F172A]">Upload Supplier Invoice or Payment Receipt</h2>
                <p className="text-xs text-[#64748B]">
                  Documents are stored privately for your company. Supported formats prefill editable fields automatically; unreadable files support manual entry.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {uploadFormError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                {uploadFormError}
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setUploadFormError('');
                if (uploadDocs.length === 0) {
                  setUploadFormError('Upload at least one invoice or payment/receipt document first.');
                  return;
                }
                if (!uploadAttachDirect) {
                  if (!uploadReference.trim()) {
                    setUploadFormError('Reference / Invoice number is required.');
                    return;
                  }
                  if (parseAmountCents(uploadAmount) <= 0n) {
                    setUploadFormError('Enter an amount greater than 0.00.');
                    return;
                  }
                } else if (!uploadTargetTxId) {
                  setUploadFormError('Select the existing payment transaction to attach this receipt to.');
                  return;
                }

                const linkedPo = uploadPoId ? poById.get(uploadPoId) : null;
                const linkedInv = uploadInvoiceId ? paymentById.get(uploadInvoiceId) : null;
                const targetTx = uploadTargetTxId
                  ? supplierActiveTransactions.find((t) => t.id === uploadTargetTxId)
                  : null;

                setUploadSubmitting(true);
                try {
                  await onSubmitSupplierUpload({
                    idempotency_key: uploadIdemKey,
                    submission_type: uploadDocType,
                    po_id: uploadPoId || linkedInv?.sf21_purchase_order || targetTx?.po_id || null,
                    po_ref: linkedPo?.reference,
                    payment_record_id: uploadInvoiceId || targetTx?.payment_record_id || null,
                    invoice_ref: linkedInv?.reference,
                    target_installment_id: uploadDocType === 'payment_receipt' ? uploadTargetTxId || null : null,
                    attach_directly_to_transaction:
                      uploadDocType === 'payment_receipt' && uploadAttachDirect && Boolean(uploadTargetTxId),
                    reference: (uploadReference || targetTx?.payment_ref || '').trim(),
                    title: uploadTitle.trim() || undefined,
                    currency: targetTx?.currency || uploadCurrency,
                    amount: formatCentsPlain(parseAmountCents(uploadAmount || targetTx?.amount || '0')),
                    invoice_date: uploadDocType === 'invoice' ? uploadInvoiceDate || undefined : undefined,
                    due_date: uploadDocType === 'invoice' ? uploadDueDate || undefined : undefined,
                    payment_date: uploadDocType === 'payment_receipt' ? uploadPaymentDate || undefined : undefined,
                    payment_method: uploadDocType === 'payment_receipt' ? uploadPaymentMethod : undefined,
                    notes: uploadNotes.trim() || undefined,
                    extraction_status: extractionStatus,
                    extraction_summary: extractionSummary || undefined,
                    extracted_fields: extractedFields,
                    documents: uploadDocs,
                  });
                  setShowUploadModal(false);
                } catch (err) {
                  setUploadFormError(err instanceof Error ? err.message : 'Submission failed.');
                } finally {
                  setUploadSubmitting(false);
                }
              }}
              className="space-y-3.5"
            >
              {/* Submission Type Toggle */}
              <div className="flex rounded-lg bg-[#F1F5F9] p-1 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setUploadDocType('invoice');
                    setUploadTargetTxId('');
                    setUploadAttachDirect(false);
                  }}
                  className={`flex-1 rounded-md py-1.5 cursor-pointer ${
                    uploadDocType === 'invoice' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'
                  }`}
                >
                  Supplier Invoice (for Importer Approval)
                </button>
                <button
                  type="button"
                  onClick={() => setUploadDocType('payment_receipt')}
                  className={`flex-1 rounded-md py-1.5 cursor-pointer ${
                    uploadDocType === 'payment_receipt' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'
                  }`}
                >
                  Payment / Receipt Document
                </button>
              </div>

              {/* Drag and Drop Area */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setUploadDragging(true);
                }}
                onDragLeave={() => setUploadDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setUploadDragging(false);
                  const dropped = Array.from(e.dataTransfer.files || []);
                  void handleSupplierFilesSelected(dropped);
                }}
                className={`rounded-xl border-2 border-dashed p-4 text-center space-y-2 transition ${
                  uploadDragging
                    ? 'border-[#1D5CF0] bg-blue-50/70'
                    : 'border-[#CBD5E1] bg-[#F8FAFC]'
                }`}
              >
                <Upload className="h-6 w-6 text-[#1D5CF0] mx-auto" />
                <div className="text-xs font-semibold text-[#0F172A]">
                  Drag &amp; drop one or more files here, or click to browse
                </div>
                <div className="text-[11px] text-[#64748B]">
                  Accepts PDF, photos (JPG/PNG/WEBP), Word (.doc/.docx), Excel (.xls/.xlsx), CSV, ZIP and other allowed documents (up to 50 MB).
                </div>
                <button
                  type="button"
                  disabled={Boolean(uploadProgress)}
                  onClick={() => uploadInputRef.current?.click()}
                  className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-slate-50 cursor-pointer"
                >
                  Select Document(s)
                </button>
                <input
                  ref={uploadInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = e.target.files ? Array.from(e.target.files) : [];
                    e.target.value = '';
                    void handleSupplierFilesSelected(files);
                  }}
                />
              </div>

              {uploadProgress && (
                <div className="space-y-1">
                  <div className="text-xs font-mono-tabular font-medium text-[#1D5CF0]">
                    {uploadProgress.label}
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded bg-slate-200">
                    <div
                      className="h-full bg-[#1D5CF0] transition-all"
                      style={{ width: `${uploadProgress.pct}%` }}
                    />
                  </div>
                </div>
              )}

              {uploadFileError && (
                <p className="text-xs font-medium text-red-600">{uploadFileError}</p>
              )}

              {/* Uploaded File List */}
              {uploadDocs.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#475569]">
                    Uploaded Files ({uploadDocs.length})
                  </div>
                  {uploadDocs.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {isPdfAttachment(d) ? (
                          <FileText className="h-4 w-4 text-red-600 shrink-0" />
                        ) : d.name.toLowerCase().endsWith('.xlsx') || d.name.toLowerCase().endsWith('.csv') ? (
                          <FileSpreadsheet className="h-4 w-4 text-emerald-700 shrink-0" />
                        ) : (
                          <Paperclip className="h-4 w-4 text-[#64748B] shrink-0" />
                        )}
                        <span className="truncate font-medium text-[#0F172A]">{d.name}</span>
                        <span className="text-[11px] text-[#64748B]">({formatFileSize(d.size_bytes)})</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {canPreviewAttachment(d) && (
                          <button
                            type="button"
                            onClick={() => setPreviewDoc({ att: d, recordId: uploadInvoiceId || uploadPoId || null })}
                            className="text-[#1D5CF0] hover:underline cursor-pointer"
                          >
                            Preview
                          </button>
                        )}
                        <AuthorizedDownloadButton
                          url={d.url}
                          filename={d.name}
                          recordId={uploadInvoiceId || uploadPoId || null}
                          onError={setDownloadError}
                          className="text-[#1D5CF0] hover:underline cursor-pointer"
                        >
                          Download
                        </AuthorizedDownloadButton>
                        <button
                          type="button"
                          onClick={() => setUploadDocs((prev) => prev.filter((x) => x.id !== d.id))}
                          className="text-red-600 hover:text-red-800 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Extraction Feedback Banner */}
              {extractionSummary && (
                <div
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                    extractionStatus === 'extracted'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : extractionStatus === 'partial'
                      ? 'border-blue-200 bg-blue-50 text-blue-900'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <Sparkles className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">
                      {extractionStatus === 'extracted'
                        ? 'Fields Auto-Extracted — Review & Edit Below'
                        : extractionStatus === 'partial'
                        ? 'Partial Auto-Extraction — Complete Missing Fields Below'
                        : 'Manual Entry Required'}
                    </div>
                    <div className="text-[11px]">{extractionSummary}</div>
                  </div>
                </div>
              )}

              {/* Attach to Existing Recorded Payment Option (for Payment / Receipt) */}
              {uploadDocType === 'payment_receipt' && supplierActiveTransactions.length > 0 && (
                <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2 text-xs">
                  <label className="flex items-center gap-2 font-semibold text-[#0F172A] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={uploadAttachDirect}
                      onChange={(e) => {
                        setUploadAttachDirect(e.target.checked);
                        if (e.target.checked && !uploadTargetTxId && supplierActiveTransactions[0]) {
                          const tx = supplierActiveTransactions[0];
                          setUploadTargetTxId(tx.id);
                          setUploadReference(tx.payment_ref);
                          setUploadCurrency(tx.currency);
                          setUploadAmount(tx.amount);
                        }
                      }}
                    />
                    Attach this receipt to an already-recorded payment transaction (will not post a duplicate payment)
                  </label>
                  {uploadAttachDirect && (
                    <select
                      value={uploadTargetTxId}
                      onChange={(e) => {
                        setUploadTargetTxId(e.target.value);
                        const tx = supplierActiveTransactions.find((t) => t.id === e.target.value);
                        if (tx) {
                          setUploadReference(tx.payment_ref);
                          setUploadCurrency(tx.currency);
                          setUploadAmount(tx.amount);
                          setUploadInvoiceId(tx.payment_record_id || '');
                        }
                      }}
                      className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs"
                    >
                      <option value="">Select existing payment transaction...</option>
                      {supplierActiveTransactions.map((tx) => (
                        <option key={tx.id} value={tx.id}>
                          {tx.payment_ref} · {tx.paid_on} · {tx.currency} {tx.amount}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {/* Editable Review Fields */}
              {!uploadAttachDirect && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs font-medium text-[#334155]">
                    {uploadDocType === 'invoice' ? 'Invoice Number / Reference *' : 'Payment / Receipt Reference *'}
                    <input
                      required
                      value={uploadReference}
                      onChange={(e) => setUploadReference(e.target.value)}
                      placeholder={uploadDocType === 'invoice' ? 'e.g. INV-2026-441' : 'e.g. TT-20261206-88'}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                    />
                  </label>

                  <label className="block text-xs font-medium text-[#334155]">
                    Linked Purchase Order
                    <select
                      value={uploadPoId}
                      onChange={(e) => {
                        setUploadPoId(e.target.value);
                        const po = poById.get(e.target.value);
                        if (po) setUploadCurrency(po.currency);
                      }}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                    >
                      <option value="">Select PO (optional)</option>
                      {purchaseOrders.map((po) => (
                        <option key={po.id} value={po.id}>
                          {po.reference} ({po.currency} {po.amount})
                        </option>
                      ))}
                    </select>
                  </label>

                  {uploadDocType === 'payment_receipt' && (
                    <label className="block text-xs font-medium text-[#334155] sm:col-span-2">
                      Linked Approved Invoice
                      <select
                        value={uploadInvoiceId}
                        onChange={(e) => {
                          setUploadInvoiceId(e.target.value);
                          const inv = paymentById.get(e.target.value);
                          if (inv) {
                            setUploadCurrency(inv.currency);
                            if (inv.sf21_purchase_order) setUploadPoId(inv.sf21_purchase_order);
                          }
                        }}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                      >
                        <option value="">Select Invoice (optional)</option>
                        {invoiceSummaries.map((s) => (
                          <option key={s.record.id} value={s.record.id}>
                            {s.record.reference} · Balance: {formatCentsDisplay(s.balanceDueCents, s.record.currency)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label className="block text-xs font-medium text-[#334155]">
                    Currency *
                    <select
                      value={uploadCurrency}
                      onChange={(e) => setUploadCurrency(e.target.value as CurrencyCode)}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                    >
                      <option value="USD">USD</option>
                      <option value="NZD">NZD</option>
                      <option value="CNY">CNY</option>
                    </select>
                  </label>

                  <label className="block text-xs font-medium text-[#334155]">
                    {uploadDocType === 'invoice' ? 'Invoice Total Amount *' : 'Receipt Amount *'}
                    <input
                      type="number"
                      required
                      min="0.01"
                      step="0.01"
                      value={uploadAmount}
                      onChange={(e) => setUploadAmount(e.target.value)}
                      placeholder="0.00"
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                    />
                  </label>

                  {uploadDocType === 'invoice' ? (
                    <>
                      <label className="block text-xs font-medium text-[#334155]">
                        Invoice Date
                        <input
                          type="date"
                          value={uploadInvoiceDate}
                          onChange={(e) => setUploadInvoiceDate(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                        />
                      </label>
                      <label className="block text-xs font-medium text-[#334155]">
                        Due Date
                        <input
                          type="date"
                          value={uploadDueDate}
                          onChange={(e) => setUploadDueDate(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                        />
                      </label>
                    </>
                  ) : (
                    <>
                      <label className="block text-xs font-medium text-[#334155]">
                        Payment Date
                        <input
                          type="date"
                          value={uploadPaymentDate}
                          onChange={(e) => setUploadPaymentDate(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                        />
                      </label>
                      <label className="block text-xs font-medium text-[#334155]">
                        Payment Method
                        <select
                          value={uploadPaymentMethod}
                          onChange={(e) => setUploadPaymentMethod(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                        >
                          <option>TT Wire Transfer</option>
                          <option>Letter of Credit (L/C)</option>
                          <option>Bank Transfer</option>
                          <option>Other</option>
                        </select>
                      </label>
                    </>
                  )}

                  <label className="block text-xs font-medium text-[#334155] sm:col-span-2">
                    Title / Description
                    <input
                      value={uploadTitle}
                      onChange={(e) => setUploadTitle(e.target.value)}
                      placeholder="e.g. Commercial Invoice for PO-2026-163"
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block text-xs font-medium text-[#334155] sm:col-span-2">
                    Notes for Importer Finance
                    <input
                      value={uploadNotes}
                      onChange={(e) => setUploadNotes(e.target.value)}
                      placeholder="Optional remarks..."
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
                    />
                  </label>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowUploadModal(false)}
                  className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploadSubmitting || Boolean(uploadProgress)}
                  className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50 cursor-pointer"
                >
                  {uploadSubmitting
                    ? 'Saving…'
                    : uploadAttachDirect
                    ? 'Attach Receipt to Payment'
                    : 'Submit for Importer Review'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 3: IMPORTER REVIEW SUPPLIER SUBMISSION                        */}
      {/* =================================================================== */}
      {reviewSubmission && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A33]/55 backdrop-blur-[1px] p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <div className="text-xs font-semibold text-[#1D5CF0]">
                  {supplierName(reviewSubmission.supplier_id)} ·{' '}
                  {reviewSubmission.submission_type === 'invoice'
                    ? 'Supplier Invoice Review'
                    : 'Supplier Payment/Receipt Review'}
                </div>
                <h2 className="text-lg font-bold text-[#0F172A]">
                  Review &amp; {reviewSubmission.submission_type === 'invoice' ? 'Approve Invoice' : 'Verify Payment'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setReviewSubmission(null)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {reviewError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                {reviewError}
              </div>
            )}

            {/* Attached Supplier Files */}
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2">
              <div className="text-xs font-semibold text-[#0F172A]">
                Uploaded Documents ({reviewSubmission.documents.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {reviewSubmission.documents.map((d) => (
                  <div
                    key={d.id}
                    className="inline-flex items-center gap-2 rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs"
                  >
                    <Paperclip className="h-3.5 w-3.5 text-[#64748B]" />
                    <span className="max-w-[200px] truncate font-medium">{d.name}</span>
                    {canPreviewAttachment(d) && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewDoc({
                            att: d,
                            recordId: reviewSubmission.payment_record_id || reviewSubmission.po_id || null,
                          })
                        }
                        className="text-[#1D5CF0] hover:underline cursor-pointer"
                      >
                        Preview
                      </button>
                    )}
                    <AuthorizedDownloadButton
                      url={d.url}
                      filename={d.name}
                      recordId={reviewSubmission.payment_record_id || reviewSubmission.po_id || null}
                      onError={setDownloadError}
                      className="text-[#1D5CF0] hover:underline cursor-pointer"
                    >
                      Download
                    </AuthorizedDownloadButton>
                  </div>
                ))}
              </div>
              {reviewSubmission.extraction_summary && (
                <div className="text-[11px] text-[#475569]">{reviewSubmission.extraction_summary}</div>
              )}
            </div>

            {/* Mode selector for receipt submissions: Attach to Existing Tx vs Verify New Payment */}
            {reviewSubmission.submission_type === 'payment_receipt' && (
              <div className="flex rounded-lg bg-[#F1F5F9] p-1 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setReviewMode('attach_existing')}
                  className={`flex-1 rounded-md py-1.5 cursor-pointer ${
                    reviewMode === 'attach_existing' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'
                  }`}
                >
                  Attach Receipt to Existing Payment
                </button>
                <button
                  type="button"
                  onClick={() => setReviewMode('verify_payment')}
                  className={`flex-1 rounded-md py-1.5 cursor-pointer ${
                    reviewMode === 'verify_payment' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#475569]'
                  }`}
                >
                  Verify &amp; Post New Payment
                </button>
              </div>
            )}

            {/* Editable Fields */}
            {reviewMode === 'attach_existing' ? (
              <div className="space-y-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Existing Recorded Payment Transaction *
                  <select
                    value={reviewTargetTxId}
                    onChange={(e) => setReviewTargetTxId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  >
                    <option value="">Select payment transaction...</option>
                    {installments
                      .filter(
                        (i) =>
                          isPaymentTransactionActive(i) && i.supplier_id === reviewSubmission.supplier_id,
                      )
                      .map((tx) => (
                        <option key={tx.id} value={tx.id}>
                          {tx.payment_ref} · {tx.paid_on} · {tx.currency} {tx.amount}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Verification Note
                  <input
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    placeholder="Attached receipt to existing payment transaction without posting a second payment."
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
                  />
                </label>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  {reviewMode === 'approve_invoice' ? 'Approved Invoice # *' : 'Verified Payment Ref *'}
                  <input
                    value={reviewRef}
                    onChange={(e) => setReviewRef(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>

                {reviewMode === 'approve_invoice' ? (
                  <label className="block text-xs font-medium text-[#334155]">
                    Linked Purchase Order
                    <select
                      value={reviewPoId}
                      onChange={(e) => setReviewPoId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                    >
                      <option value="">No Linked PO</option>
                      {purchaseOrders
                        .filter((po) => po.supplier_id === reviewSubmission.supplier_id)
                        .map((po) => (
                          <option key={po.id} value={po.id}>
                            {po.reference} ({po.currency} {po.amount})
                          </option>
                        ))}
                    </select>
                  </label>
                ) : (
                  <label className="block text-xs font-medium text-[#334155]">
                    Target Approved Invoice *
                    <select
                      value={reviewInvoiceId}
                      onChange={(e) => {
                        setReviewInvoiceId(e.target.value);
                        const sum = summaryByInvoiceId.get(e.target.value);
                        if (sum) setReviewCurrency(sum.record.currency);
                      }}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                    >
                      <option value="">Select approved invoice...</option>
                      {invoiceSummaries
                        .filter(
                          (s) =>
                            s.record.supplier_id === reviewSubmission.supplier_id &&
                            s.balanceDueCents > 0n,
                        )
                        .map((s) => (
                          <option key={s.record.id} value={s.record.id}>
                            {s.record.reference} · Balance:{' '}
                            {formatCentsDisplay(s.balanceDueCents, s.record.currency)}
                          </option>
                        ))}
                    </select>
                  </label>
                )}

                <label className="block text-xs font-medium text-[#334155]">
                  Currency *
                  <select
                    value={reviewCurrency}
                    onChange={(e) => setReviewCurrency(e.target.value as CurrencyCode)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  >
                    <option value="USD">USD</option>
                    <option value="NZD">NZD</option>
                    <option value="CNY">CNY</option>
                  </select>
                </label>

                <label className="block text-xs font-medium text-[#334155]">
                  {reviewMode === 'approve_invoice' ? 'Approved Invoice Total *' : 'Verified Amount *'}
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={reviewAmount}
                    onChange={(e) => setReviewAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>

                {reviewMode === 'approve_invoice' ? (
                  <>
                    <label className="block text-xs font-medium text-[#334155]">
                      Invoice Date
                      <input
                        type="date"
                        value={reviewInvoiceDate}
                        onChange={(e) => setReviewInvoiceDate(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                      />
                    </label>
                    <label className="block text-xs font-medium text-[#334155]">
                      Due Date
                      <input
                        type="date"
                        value={reviewDueDate}
                        onChange={(e) => setReviewDueDate(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                      />
                    </label>
                    <label className="block text-xs font-medium text-[#334155] sm:col-span-2">
                      Invoice Title
                      <input
                        value={reviewTitle}
                        onChange={(e) => setReviewTitle(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label className="block text-xs font-medium text-[#334155]">
                      Payment Date *
                      <input
                        type="date"
                        value={reviewPaymentDate}
                        onChange={(e) => setReviewPaymentDate(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                      />
                    </label>
                    <label className="block text-xs font-medium text-[#334155]">
                      Payment Method
                      <select
                        value={reviewMethod}
                        onChange={(e) => setReviewMethod(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                      >
                        <option>TT Wire Transfer</option>
                        <option>Letter of Credit (L/C)</option>
                        <option>Bank Transfer</option>
                        <option>Other</option>
                      </select>
                    </label>
                  </>
                )}

                <label className="block text-xs font-medium text-[#334155] sm:col-span-2">
                  Notes
                  <input
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
                  />
                </label>

                {reviewPaymentMath && reviewPaymentMath.remainingExcess > 0n && (
                  <div className="sm:col-span-2 rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-xs">
                    <div className="font-semibold text-amber-950">
                      Amount exceeds selected invoice balance by{' '}
                      {formatCentsDisplay(reviewPaymentMath.remainingExcess, reviewCurrency)}
                    </div>
                    {reviewPaymentMath.secondaryInvoices.map((sec) => (
                      <div
                        key={sec.record.id}
                        className="flex items-center justify-between gap-2 rounded bg-white border border-amber-200 px-2 py-1"
                      >
                        <span>
                          {sec.record.reference} (Bal: {formatCentsDisplay(sec.balanceDueCents, reviewCurrency)})
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={reviewExtraAllocations[sec.record.id] || ''}
                          onChange={(e) =>
                            setReviewExtraAllocations((prev) => ({
                              ...prev,
                              [sec.record.id]: e.target.value,
                            }))
                          }
                          placeholder="0.00"
                          className="w-24 rounded border border-[#CBD5E1] px-2 py-0.5 text-right font-mono-tabular"
                        />
                      </div>
                    ))}
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={reviewExcessAsCredit}
                        onChange={(e) => setReviewExcessAsCredit(e.target.checked)}
                      />
                      <span>
                        Record remainder as Unallocated Supplier Credit for review
                      </span>
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Reject Box */}
            {showRejectBox && (
              <div className="rounded-lg border border-red-200 bg-red-50/70 p-3 space-y-2">
                <label className="block text-xs font-semibold text-red-900">
                  Rejection Reason / Corrections Requested *
                  <input
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Explain what needs correction..."
                    className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs"
                  />
                </label>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRejectBox(false)}
                    className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1 text-xs cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={reviewSubmitting}
                    onClick={async () => {
                      if (!rejectReason.trim()) {
                        setReviewError('Enter a rejection reason.');
                        return;
                      }
                      setReviewSubmitting(true);
                      setReviewError('');
                      try {
                        await onRejectSubmission(reviewSubmission.id, rejectReason.trim());
                        setReviewSubmission(null);
                      } catch (err) {
                        setReviewError(err instanceof Error ? err.message : 'Reject failed.');
                      } finally {
                        setReviewSubmitting(false);
                      }
                    }}
                    className="rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
                  >
                    Confirm Reject
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3">
              {!showRejectBox ? (
                <button
                  type="button"
                  disabled={reviewSubmitting}
                  onClick={() => setShowRejectBox(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                >
                  <XCircle className="h-3.5 w-3.5" /> Reject Upload
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setReviewSubmission(null)}
                  className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={reviewSubmitting}
                  onClick={async () => {
                    setReviewError('');
                    setReviewSubmitting(true);
                    try {
                      if (reviewMode === 'approve_invoice') {
                        await onApproveInvoiceSubmission({
                          submission_id: reviewSubmission.id,
                          reference: reviewRef.trim(),
                          title: reviewTitle.trim(),
                          po_id: reviewPoId || null,
                          currency: reviewCurrency,
                          amount: reviewAmount,
                          invoice_date: reviewInvoiceDate || undefined,
                          due_date: reviewDueDate || undefined,
                          notes: reviewNotes.trim() || undefined,
                        });
                      } else if (reviewMode === 'attach_existing') {
                        if (!reviewTargetTxId) {
                          throw new Error('Select the existing payment transaction to attach the receipt to.');
                        }
                        await onAttachReceiptSubmission({
                          submission_id: reviewSubmission.id,
                          installment_id: reviewTargetTxId,
                          documents: reviewSubmission.documents,
                          review_notes: reviewNotes.trim() || undefined,
                        });
                      } else {
                        if (!reviewPaymentMath?.primary) {
                          throw new Error('Select an approved invoice to allocate this payment to.');
                        }
                        await onRecordPayment({
                          idempotency_key: reviewIdemKey,
                          supplier_id: reviewSubmission.supplier_id,
                          po_id: reviewPaymentMath.primary.record.sf21_purchase_order || undefined,
                          payment_ref: reviewRef.trim(),
                          paid_on: reviewPaymentDate,
                          method: reviewMethod,
                          currency: reviewCurrency,
                          amount: reviewAmount,
                          allocations: reviewPaymentMath.allocations,
                          overpayment_decision: reviewExcessAsCredit ? 'unallocated_credit' : undefined,
                          notes: reviewNotes.trim(),
                          confirmation_images: [],
                          supplier_receipt_docs: reviewSubmission.documents,
                          source_submission_id: reviewSubmission.id,
                        });
                      }
                      setReviewSubmission(null);
                    } catch (err) {
                      setReviewError(err instanceof Error ? err.message : 'Approval failed.');
                    } finally {
                      setReviewSubmitting(false);
                    }
                  }}
                  className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50 cursor-pointer"
                >
                  {reviewSubmitting
                    ? 'Saving…'
                    : reviewMode === 'approve_invoice'
                    ? 'Approve & Add to Payment Due'
                    : reviewMode === 'attach_existing'
                    ? 'Attach Receipt to Payment'
                    : 'Verify & Post to Payment Paid'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 4: AUDITED REVERSAL (IMPORTER)                                */}
      {/* =================================================================== */}
      {reverseTargetInst && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A33]/55 backdrop-blur-[1px] p-4">
          <div className="w-full max-w-lg rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                  <RotateCcw className="h-3.5 w-3.5" /> Audited Payment Reversal
                </div>
                <h2 className="text-lg font-bold text-[#0F172A]">
                  Reverse {reverseTargetInst.payment_ref}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setReverseTargetInst(null)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
              <div>
                Amount:{' '}
                <strong className="font-mono-tabular">
                  {formatCentsDisplay(parseAmountCents(reverseTargetInst.amount), reverseTargetInst.currency)}
                </strong>{' '}
                · Supplier: <strong>{supplierName(reverseTargetInst.supplier_id)}</strong>
              </div>
              <p className="text-[11px]">
                Reversing preserves the original transaction in the audit ledger marked as Reversed, recalculates all linked invoice balances immediately, and supersedes any unallocated credit created by this payment.
              </p>
            </div>

            {reverseError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {reverseError}
              </div>
            )}

            <label className="block text-xs font-medium text-[#334155]">
              Reversal Reason (mandatory audit note) *
              <textarea
                rows={3}
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="e.g. Bank wire returned / posted to wrong invoice reference"
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReverseTargetInst(null)}
                className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={reverseSubmitting}
                onClick={async () => {
                  setReverseError('');
                  if (reverseReason.trim().length < 3) {
                    setReverseError('Enter a clear reversal reason (at least 3 characters).');
                    return;
                  }
                  setReverseSubmitting(true);
                  try {
                    await onReversePayment(reverseTargetInst.id, reverseReason.trim());
                    setReverseTargetInst(null);
                  } catch (err) {
                    setReverseError(err instanceof Error ? err.message : 'Reversal failed.');
                  } finally {
                    setReverseSubmitting(false);
                  }
                }}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {reverseSubmitting ? 'Reversing…' : 'Confirm Reversal'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 5: RECONCILE EXISTING OVERPAYMENT                             */}
      {/* =================================================================== */}
      {reconcileTargetSummary && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A33]/55 backdrop-blur-[1px] p-4">
          <div className="w-full max-w-lg rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700">
                  <Scale className="h-3.5 w-3.5" /> Overpayment Reconciliation
                </div>
                <h2 className="text-lg font-bold text-[#0F172A]">
                  Reconcile {reconcileTargetSummary.record.reference}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setReconcileTargetSummary(null)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-950 space-y-1">
              <div>
                Approved Total:{' '}
                <strong className="font-mono-tabular">
                  {formatCentsDisplay(
                    reconcileTargetSummary.approvedTotalCents,
                    reconcileTargetSummary.record.currency,
                  )}
                </strong>{' '}
                · Verified Applied:{' '}
                <strong className="font-mono-tabular">
                  {formatCentsDisplay(
                    reconcileTargetSummary.verifiedAppliedCents,
                    reconcileTargetSummary.record.currency,
                  )}
                </strong>
              </div>
              <div>
                Overpaid Excess:{' '}
                <strong className="font-mono-tabular">
                  {formatCentsDisplay(
                    reconcileTargetSummary.overpaidCents,
                    reconcileTargetSummary.record.currency,
                  )}
                </strong>
              </div>
              <p className="text-[11px]">
                Original payment transactions stay preserved in the ledger without alteration.
              </p>
            </div>

            {reconcileError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {reconcileError}
              </div>
            )}

            <label className="flex items-start gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={reconcileCreateCredit}
                onChange={(e) => setReconcileCreateCredit(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Create an unallocated <strong>Supplier Credit</strong> for{' '}
                <strong className="font-mono-tabular">
                  {formatCentsDisplay(
                    reconcileTargetSummary.overpaidCents,
                    reconcileTargetSummary.record.currency,
                  )}
                </strong>{' '}
                so it can be applied to future invoices.
              </span>
            </label>

            <label className="block text-xs font-medium text-[#334155]">
              Reconciliation Note *
              <textarea
                rows={3}
                value={reconcileNote}
                onChange={(e) => setReconcileNote(e.target.value)}
                placeholder="e.g. Excess converted to supplier credit for next shipment invoice"
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReconcileTargetSummary(null)}
                className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={reconcileSubmitting}
                onClick={async () => {
                  setReconcileError('');
                  if (reconcileNote.trim().length < 3) {
                    setReconcileError('Provide a reconciliation note (at least 3 characters).');
                    return;
                  }
                  setReconcileSubmitting(true);
                  try {
                    await onReconcileOverpayment({
                      payment_record_id: reconcileTargetSummary.record.id,
                      excess_amount: formatCentsPlain(reconcileTargetSummary.overpaidCents),
                      create_unallocated_credit: reconcileCreateCredit,
                      note: reconcileNote.trim(),
                    });
                    setReconcileTargetSummary(null);
                  } catch (err) {
                    setReconcileError(err instanceof Error ? err.message : 'Reconciliation failed.');
                  } finally {
                    setReconcileSubmitting(false);
                  }
                }}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {reconcileSubmitting ? 'Saving…' : 'Confirm Reconciliation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 6: INVOICE LEDGER MODAL                                       */}
      {/* =================================================================== */}
      {activeInvoiceSummary && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A33]/55 backdrop-blur-[1px] p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <div className="font-mono-tabular text-xs font-semibold text-[#1D5CF0]">
                  {activeInvoiceSummary.record.reference} · {supplierName(activeInvoiceSummary.record.supplier_id)}
                </div>
                <h2 className="text-lg font-bold text-[#0F172A]">{activeInvoiceSummary.record.title}</h2>
                <div className="mt-1 flex flex-wrap gap-3 text-xs text-[#475569] font-mono-tabular">
                  <span>
                    Approved:{' '}
                    <strong>
                      {formatCentsDisplay(
                        activeInvoiceSummary.approvedTotalCents,
                        activeInvoiceSummary.record.currency,
                      )}
                    </strong>
                  </span>
                  <span>
                    Verified Applied:{' '}
                    <strong className="text-emerald-700">
                      {formatCentsDisplay(
                        activeInvoiceSummary.verifiedAppliedCents,
                        activeInvoiceSummary.record.currency,
                      )}
                    </strong>
                  </span>
                  <span>
                    Balance Due:{' '}
                    <strong className="text-[#1D5CF0]">
                      {formatCentsDisplay(
                        activeInvoiceSummary.balanceDueCents,
                        activeInvoiceSummary.record.currency,
                      )}
                    </strong>
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveInvoiceId(null)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {activeInvoiceSummary.record.overpayment_reconciled && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <strong>Overpayment Reconciled</strong> by {activeInvoiceSummary.record.overpayment_reconciled_by} on{' '}
                {formatDateTimeInTimezone(activeInvoiceSummary.record.overpayment_reconciled_at, viewerTimezone)}:{' '}
                {activeInvoiceSummary.record.overpayment_reconciliation_note}
              </div>
            )}

            {(activeInvoiceSummary.record.invoice_documents || []).length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[#0F172A]">Attached Invoice Documents</div>
                <div className="flex flex-wrap gap-2">
                  {(activeInvoiceSummary.record.invoice_documents || []).map((d) => (
                    <div
                      key={d.id}
                      className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs"
                    >
                      <Paperclip className="h-3.5 w-3.5 text-[#64748B]" />
                      <span>{d.name}</span>
                      {canPreviewAttachment(d) && (
                        <button
                          type="button"
                          onClick={() => setPreviewDoc({ att: d, recordId: activeInvoiceSummary.record.id })}
                          className="text-[#1D5CF0] hover:underline cursor-pointer"
                        >
                          Preview
                        </button>
                      )}
                      <AuthorizedDownloadButton
                        url={d.url}
                        filename={d.name}
                        recordId={activeInvoiceSummary.record.id}
                        onError={setDownloadError}
                        className="text-[#1D5CF0] hover:underline cursor-pointer"
                      >
                        Download
                      </AuthorizedDownloadButton>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-[#0F172A]">
                Applied Payment Allocations ({activeInvoiceSummary.allocatingTransactions.length})
              </div>
              {activeInvoiceSummary.allocatingTransactions.map(({ installment: inst, allocatedCents, isActive }) => (
                <div
                  key={inst.id}
                  className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                    isActive ? 'border-[#E2E8F0] bg-[#F8FAFC]' : 'border-red-200 bg-red-50/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular font-bold text-[#0F172A]">
                        {inst.payment_ref}
                      </span>
                      <span className="font-mono-tabular font-semibold text-emerald-700">
                        Applied: {formatCentsDisplay(allocatedCents, inst.currency)}
                      </span>
                      {!isActive && (
                        <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                          Reversed ({inst.reversal_reason})
                        </span>
                      )}
                    </div>
                    <span className="font-mono-tabular text-[#64748B]">{inst.paid_on}</span>
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    Total Tx: {formatCentsDisplay(parseAmountCents(inst.amount), inst.currency)} · {inst.method} · Recorded by {inst.recorded_by}
                    {inst.supplier_confirmed ? ` · Receipt confirmed by ${inst.supplier_confirmed_by}` : ''}
                  </div>
                </div>
              ))}
              {activeInvoiceSummary.allocatingTransactions.length === 0 && (
                <p className="text-xs text-[#64748B]">No verified payment allocations on this invoice yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 7: TRANSACTION LEDGER DETAILS MODAL                           */}
      {/* =================================================================== */}
      {activeTransactionSummary && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A33]/55 backdrop-blur-[1px] p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <div className="font-mono-tabular text-xs font-semibold text-[#1D5CF0]">
                  {activeTransactionSummary.installment.payment_ref} ·{' '}
                  {supplierName(activeTransactionSummary.installment.supplier_id)}
                </div>
                <h2 className="text-lg font-bold text-[#0F172A]">
                  Payment Transaction Ledger Details
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTransactionId(null)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!activeTransactionSummary.isActive && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                <strong>Reversed</strong> by {activeTransactionSummary.installment.reversed_by} on{' '}
                {formatDateTimeInTimezone(activeTransactionSummary.installment.reversed_at, viewerTimezone)} —{' '}
                {activeTransactionSummary.installment.reversal_reason}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
              <div>
                <div className="text-[11px] text-[#64748B]">Received</div>
                <div className="font-mono-tabular font-bold">
                  {formatCentsDisplay(
                    activeTransactionSummary.receivedCents,
                    activeTransactionSummary.installment.currency,
                  )}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Applied to Invoices</div>
                <div className="font-mono-tabular font-bold text-emerald-700">
                  {formatCentsDisplay(
                    activeTransactionSummary.appliedCents,
                    activeTransactionSummary.installment.currency,
                  )}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Unallocated</div>
                <div className="font-mono-tabular font-bold text-amber-700">
                  {formatCentsDisplay(
                    activeTransactionSummary.unallocatedCents,
                    activeTransactionSummary.installment.currency,
                  )}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Payment Date &amp; Method</div>
                <div className="font-medium">
                  {activeTransactionSummary.installment.paid_on} · {activeTransactionSummary.installment.method}
                </div>
              </div>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="font-semibold text-[#0F172A]">Invoice Allocations</div>
              {activeTransactionSummary.allocations.map((a, idx) => {
                const inv = paymentById.get(a.payment_record_id);
                return (
                  <div
                    key={`${a.payment_record_id}-${idx}`}
                    className="flex items-center justify-between rounded border border-[#E2E8F0] px-3 py-1.5"
                  >
                    <span className="font-mono-tabular font-semibold">
                      {inv?.reference || a.invoice_ref || a.payment_record_id}
                    </span>
                    <span className="font-mono-tabular font-semibold text-emerald-700">
                      {formatCentsDisplay(
                        parseAmountCents(a.amount),
                        activeTransactionSummary.installment.currency,
                      )}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Remittance & Supplier Receipt Documents */}
            <div className="space-y-2 text-xs">
              <div className="font-semibold text-[#0F172A]">Remittance &amp; Supplier Receipt Documents</div>
              {[
                {
                  label: 'Importer Remittance Documents',
                  docs: activeTransactionSummary.installment.confirmation_images || [],
                },
                {
                  label: 'Attached Supplier Receipt Documents',
                  docs: activeTransactionSummary.installment.supplier_receipt_docs || [],
                },
              ].map(({ label, docs }) => (
                <div key={label} className="space-y-1">
                  <div className="text-[11px] text-[#64748B]">{label} ({docs.length})</div>
                  {docs.length === 0 ? (
                    <div className="text-[11px] text-[#94A3B8]">None attached.</div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {docs.map((d) => (
                        <div
                          key={d.id}
                          className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5"
                        >
                          <Paperclip className="h-3.5 w-3.5 text-[#64748B]" />
                          <span className="max-w-[200px] truncate font-medium">{d.name}</span>
                          {canPreviewAttachment(d) && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewDoc({
                                  att: d,
                                  recordId: activeTransactionSummary.installment.payment_record_id,
                                })
                              }
                              className="text-[#1D5CF0] hover:underline cursor-pointer"
                            >
                              Preview
                            </button>
                          )}
                          <AuthorizedDownloadButton
                            url={d.url}
                            filename={d.name}
                            recordId={activeTransactionSummary.installment.payment_record_id}
                            onError={setDownloadError}
                            className="text-[#1D5CF0] hover:underline cursor-pointer"
                          >
                            Download
                          </AuthorizedDownloadButton>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="rounded-lg border border-[#E2E8F0] bg-slate-50/70 p-3 text-[11px] text-[#475569] space-y-1">
              <div>
                Recorded by <strong>{activeTransactionSummary.installment.recorded_by}</strong> on{' '}
                {formatDateTimeInTimezone(activeTransactionSummary.installment.recorded_at, viewerTimezone)}
              </div>
              {activeTransactionSummary.installment.supplier_confirmed && (
                <div className="text-emerald-800">
                  Supplier receipt confirmed by{' '}
                  <strong>{activeTransactionSummary.installment.supplier_confirmed_by}</strong> on{' '}
                  {formatDateTimeInTimezone(
                    activeTransactionSummary.installment.supplier_confirmed_at,
                    viewerTimezone,
                  )}
                </div>
              )}
              {activeTransactionSummary.installment.notes && (
                <div>Notes: {activeTransactionSummary.installment.notes}</div>
              )}
            </div>

            {paymentActivities.filter(
              (a) =>
                a.entity_id === activeTransactionSummary.installment.payment_record_id ||
                a.entity_ref === activeTransactionSummary.installment.payment_ref,
            ).length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[#0F172A]">Audit History</div>
                {paymentActivities
                  .filter(
                    (a) =>
                      a.entity_id === activeTransactionSummary.installment.payment_record_id ||
                      a.entity_ref === activeTransactionSummary.installment.payment_ref,
                  )
                  .slice(0, 8)
                  .map((act) => (
                    <div
                      key={act.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#E2E8F0] px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="text-[#334155]">
                        <strong>{act.action}</strong> — {act.summary}
                      </span>
                      <span className="text-[#64748B]">
                        {act.actor_name} · {formatDateTimeInTimezone(act.happened_at, viewerTimezone)}
                      </span>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 8: SAFE DOCUMENT PREVIEW (IMAGES & PDFs)                      */}
      {/* =================================================================== */}
      {previewDoc && (
        <div
          onClick={() => setPreviewDoc(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl rounded-xl bg-white p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
              <div className="text-xs font-semibold text-[#0F172A] truncate pr-4">
                {previewDoc.att.name} ({formatFileSize(previewDoc.att.size_bytes)})
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <AuthorizedDownloadButton
                  url={previewDoc.att.url}
                  filename={previewDoc.att.name}
                  recordId={previewDoc.recordId}
                  onError={setDownloadError}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] px-2.5 py-1 text-xs font-semibold text-[#1D5CF0] hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </AuthorizedDownloadButton>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="rounded-lg border border-[#CBD5E1] p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {isImageAttachment(previewDoc.att) ? (
              <AuthorizedImage
                url={previewDoc.att.url}
                recordId={previewDoc.recordId}
                alt={previewDoc.att.name}
                className="max-h-[75vh] w-auto mx-auto rounded object-contain"
              />
            ) : isPdfAttachment(previewDoc.att) ? (
              <AuthorizedIframe
                url={previewDoc.att.url}
                recordId={previewDoc.recordId}
                title={previewDoc.att.name}
                className="h-[75vh] w-full rounded border border-[#E2E8F0]"
              />
            ) : (
              <div className="py-12 text-center text-xs text-[#475569] space-y-2">
                <p>Inline preview is not supported for this file type. Use Download to view it safely.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
