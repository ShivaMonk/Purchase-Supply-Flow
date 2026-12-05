import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  BadgeDollarSign,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileImage,
  Film,
  Loader2,
  MessageSquare,
  PackageCheck,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import {
  CLAIM_WORKFLOW_STATUSES,
  extractClaimItemInfo,
  getReplacementForClaim,
  isClosedClaimStatus,
  isEligibleReplacementShipment,
  PENDING_SHIPMENT_LABEL,
  validateClaimOutcomeInput,
} from '../lib/claimOutcome';
import { formatFileSize, uploadFilesAsMediaAttachments } from '../lib/fileUpload';
import { detectBrowserTimeZone, formatDateTimeInTimezone } from '../lib/timezone';
import type {
  ActivityEntry,
  CatalogueProduct,
  ClaimOutcome,
  ClaimReplacementRecord,
  CurrencyCode,
  MediaAttachment,
  MessageItem,
  SFRecord,
  Supplier,
  SupplierCreditRecord,
} from '../lib/types';
import { AuthorizedDownloadButton, AuthorizedImage, AuthorizedVideo } from './AuthorizedMedia';

interface ActionResult {
  ok: boolean;
  error?: string;
}

interface ClaimsViewProps {
  claims: SFRecord[];
  ordersAndShipments: SFRecord[];
  products: CatalogueProduct[];
  suppliers: Supplier[];
  messages: MessageItem[];
  supplierCredits?: SupplierCreditRecord[];
  claimReplacements?: ClaimReplacementRecord[];
  claimActivities?: ActivityEntry[];
  isStaff: boolean;
  canRaiseClaim: boolean;
  canRecordOutcome: boolean;
  canAllocateReplacement?: boolean;
  canChat: boolean;
  viewerTimezone?: string;
  lockedSupplierId?: string | null;
  initialClaimId?: string | null;
  onClearInitialClaim?: () => void;
  onRaiseClaimTicket: (payload: {
    reference: string;
    title: string;
    supplier_id: string;
    linked_record_id?: string;
    claim_sku?: string;
    claim_product_name?: string;
    claim_category: string;
    priority: 'Low' | 'Medium' | 'High' | 'Critical';
    currency: CurrencyCode;
    amount: string;
    details: string;
    attachments: MediaAttachment[];
  }) => void;
  onSendClaimMessage: (claimId: string, body: string, attachments: MediaAttachment[]) => void;
  onUpdateClaimStatus: (claimId: string, status: string) => Promise<ActionResult>;
  onRecordClaimOutcome: (
    claimId: string,
    payload: {
      outcome: ClaimOutcome;
      outcome_amount?: string;
      outcome_currency?: CurrencyCode;
      outcome_ref?: string;
      outcome_notes?: string;
      replacement_po_id?: string | null;
      replacement_shipment_id?: string | null;
    },
  ) => Promise<ActionResult>;
  onConfirmClaimOutcome: (claimId: string) => Promise<ActionResult>;
  onDisputeOrReopenClaim: (claimId: string, disputeNote: string) => Promise<ActionResult>;
  onAllocateReplacementShipment: (claimId: string, shipmentId: string | null) => Promise<ActionResult>;
  onOpenSupplierCredits?: () => void;
}

const CLAIM_CATEGORIES = [
  'Damaged Goods',
  'Short Shipment / Missing Cartons',
  'Quality Defect',
  'Wrong SKU / Spec',
  'Container Seal / Moisture',
  'Delay / Demurrage',
  'Other',
];

export const ClaimsView: React.FC<ClaimsViewProps> = ({
  claims,
  ordersAndShipments,
  products,
  suppliers,
  messages,
  supplierCredits = [],
  claimReplacements = [],
  claimActivities = [],
  isStaff,
  canRaiseClaim,
  canRecordOutcome,
  canAllocateReplacement,
  canChat,
  viewerTimezone = detectBrowserTimeZone(),
  lockedSupplierId,
  initialClaimId = null,
  onClearInitialClaim,
  onRaiseClaimTicket,
  onSendClaimMessage,
  onUpdateClaimStatus,
  onRecordClaimOutcome,
  onConfirmClaimOutcome,
  onDisputeOrReopenClaim,
  onAllocateReplacementShipment,
  onOpenSupplierCredits,
}) => {
  const [search, setSearch] = useState('');
  const [claimTab, setClaimTab] = useState<'active' | 'outcomes' | 'past'>('active');
  const [outcomeFilter, setOutcomeFilter] = useState<'ALL' | ClaimOutcome | 'Pending'>('ALL');
  const [activeClaimId, setActiveClaimId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<MediaAttachment | null>(null);
  const [closeBlockedNotice, setCloseBlockedNotice] = useState<string | null>(null);

  // Inline outcome form inside active ticket modal (Supplier only)
  const [ticketOutcomeChoice, setTicketOutcomeChoice] = useState<ClaimOutcome>('Credit Added');
  const [ticketOutcomeAmount, setTicketOutcomeAmount] = useState('');
  const [ticketOutcomeCurrency, setTicketOutcomeCurrency] = useState<CurrencyCode>('USD');
  const [ticketOutcomeRef, setTicketOutcomeRef] = useState('');
  const [ticketOutcomeNotes, setTicketOutcomeNotes] = useState('');
  const [ticketReplPoId, setTicketReplPoId] = useState('');
  const [ticketReplShipmentId, setTicketReplShipmentId] = useState('');
  const [showTicketOutcomeEditor, setShowTicketOutcomeEditor] = useState(false);
  const [submittingOutcome, setSubmittingOutcome] = useState(false);
  const [outcomeSubmitError, setOutcomeSubmitError] = useState<string | null>(null);

  // Workflow action states (Importer confirm / dispute / reopen / replacement shipment allocation)
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const [modalFeedback, setModalFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [showDisputeForm, setShowDisputeForm] = useState(false);
  const [disputeNote, setDisputeNote] = useState('');
  const [allocShipmentDraft, setAllocShipmentDraft] = useState('');

  const isPastStatus = (status: string) => isClosedClaimStatus(status);

  const openTicketModal = (c: SFRecord) => {
    setActiveClaimId(c.id);
    setReplyText('');
    setReplyAttachments([]);
    setCloseBlockedNotice(null);
    setOutcomeSubmitError(null);
    setModalFeedback(null);
    setShowDisputeForm(false);
    setDisputeNote('');

    const existingRepl = getReplacementForClaim(c, claimReplacements);
    const existingCredit = supplierCredits.find((sc) => sc.claim_id === c.id && sc.status !== 'Superseded');
    const initialChoice: ClaimOutcome = c.claim_outcome || 'Credit Added';
    setTicketOutcomeChoice(initialChoice);
    setTicketOutcomeCurrency(
      existingCredit?.currency || c.claim_outcome_currency || c.currency || 'USD',
    );
    setTicketOutcomeAmount(
      initialChoice === 'Credit Added'
        ? existingCredit?.amount || c.claim_outcome_amount || c.amount || ''
        : initialChoice === 'Replacement Issued'
        ? existingRepl
          ? String(existingRepl.quantity)
          : c.claim_outcome_amount || ''
        : '',
    );
    setTicketOutcomeRef(
      initialChoice === 'Replacement Issued'
        ? existingRepl?.shipment_ref && existingRepl.shipment_ref !== PENDING_SHIPMENT_LABEL
          ? existingRepl.shipment_ref
          : c.claim_outcome_ref && c.claim_outcome_ref !== PENDING_SHIPMENT_LABEL
          ? c.claim_outcome_ref
          : ''
        : existingCredit?.credit_ref || c.claim_outcome_ref || '',
    );
    setTicketOutcomeNotes(c.claim_outcome_notes || '');
    const defaultLinkedPo =
      existingRepl?.linked_po_id ||
      c.claim_replacement_po_id ||
      (c.sf21_purchase_order &&
      ordersAndShipments.some((r) => r.id === c.sf21_purchase_order && r.kind === 'PO')
        ? c.sf21_purchase_order
        : '');
    const defaultLinkedShipment =
      existingRepl?.linked_shipment_id || c.claim_replacement_shipment_id || '';
    setTicketReplPoId(defaultLinkedPo);
    setTicketReplShipmentId(defaultLinkedShipment);
    setAllocShipmentDraft(defaultLinkedShipment);
    setShowTicketOutcomeEditor(
      !isStaff && canRecordOutcome && !isPastStatus(c.status) && (!c.claim_outcome || c.status === 'Reopened'),
    );
  };

  const handleAttemptResolveCase = async (c: SFRecord) => {
    if (!c.claim_outcome) {
      setCloseBlockedNotice(
        `Cannot resolve ${c.reference} yet. The supplier must submit the final outcome (Credit Added, Replacement Issued, or Declined) first.`,
      );
      return;
    }
    setCloseBlockedNotice(null);
    setWorkflowBusy(true);
    setModalFeedback(null);
    try {
      const res = await onConfirmClaimOutcome(c.id);
      if (!res.ok) {
        setModalFeedback({ type: 'error', message: res.error || 'Unable to confirm and resolve claim.' });
        setCloseBlockedNotice(res.error || 'Unable to confirm and resolve claim.');
      } else {
        setModalFeedback({
          type: 'success',
          message: `Outcome confirmed. Claim ${c.reference} is now Resolved.`,
        });
        setClaimTab('past');
      }
    } finally {
      setWorkflowBusy(false);
    }
  };

  const renderStatusBadge = (status: string) => {
    switch (status) {
      case 'Resolved':
      case 'Closed':
        return (
          <span className="inline-block rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
            {status}
          </span>
        );
      case 'Replacement In Transit':
        return (
          <span className="inline-block rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-semibold text-[#1D5CF0]">
            {status}
          </span>
        );
      case 'Replacement Pending':
        return (
          <span className="inline-block rounded border border-orange-200 bg-orange-50 px-2 py-0.5 text-xs font-semibold text-orange-800">
            {status}
          </span>
        );
      case 'Awaiting Importer Confirmation':
      case 'Supplier Outcome Submitted':
      case 'Supplier Responded':
        return (
          <span className="inline-block rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
            {status}
          </span>
        );
      case 'Reopened':
        return (
          <span className="inline-block rounded border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
            {status}
          </span>
        );
      case 'Under Review':
      case 'Reviewing':
        return (
          <span className="inline-block rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">
            {status}
          </span>
        );
      default:
        return (
          <span className="inline-block rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-medium text-[#1D5CF0]">
            {status}
          </span>
        );
    }
  };

  const renderOutcomeBadge = (outcome?: ClaimOutcome) => {
    if (outcome === 'Credit Added') {
      return (
        <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
          <BadgeDollarSign className="h-3.5 w-3.5" /> Credit Added
        </span>
      );
    }
    if (outcome === 'Replacement Issued') {
      return (
        <span className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-semibold text-[#1D5CF0]">
          <PackageCheck className="h-3.5 w-3.5" /> Replacement Issued
        </span>
      );
    }
    if (outcome === 'Declined') {
      return (
        <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
          <XCircle className="h-3.5 w-3.5" /> Declined
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
        Pending Outcome
      </span>
    );
  };

  // Create ticket form state
  const [reference, setReference] = useState(`CLM-2026-${Math.floor(15 + Math.random() * 80)}`);
  const [supplierId, setSupplierId] = useState(lockedSupplierId || suppliers[0]?.id || '');
  const [linkedRecordId, setLinkedRecordId] = useState('');
  const [category, setCategory] = useState(CLAIM_CATEGORIES[0]);
  const [priority, setPriority] = useState<'Low' | 'Medium' | 'High' | 'Critical'>('High');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [amount, setAmount] = useState('0.00');
  const [details, setDetails] = useState('');
  const [ticketFiles, setTicketFiles] = useState<MediaAttachment[]>([]);
  const [ticketUploadStatus, setTicketUploadStatus] = useState('');
  const [ticketUploadError, setTicketUploadError] = useState('');
  const [replyUploadStatus, setReplyUploadStatus] = useState('');
  const [replyUploadError, setReplyUploadError] = useState('');

  // Searchable auto-select item state (SKU / Product Name)
  const [itemSearch, setItemSearch] = useState('');
  const [itemDropdownOpen, setItemDropdownOpen] = useState(false);
  const [highlightedItemIndex, setHighlightedItemIndex] = useState(0);
  const [selectedItem, setSelectedItem] = useState<{
    key: string;
    internal_sku: string;
    supplier_sku: string;
    name: string;
    supplier_id: string | null;
    currency?: CurrencyCode;
    last_unit_price?: string;
    fromLinkedPo?: boolean;
  } | null>(null);

  // Reply thread state
  const [replyText, setReplyText] = useState('');
  const [replyAttachments, setReplyAttachments] = useState<MediaAttachment[]>([]);

  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || 'Unknown';

  const claimableItems = useMemo(() => {
    const activeSupId = lockedSupplierId || supplierId;
    const linkedRec = ordersAndShipments.find((r) => r.id === linkedRecordId);
    const linkedSkus = new Set(
      (linkedRec?.po_lines || []).map((l) => l.internal_sku.trim().toLowerCase()).filter(Boolean),
    );

    const byKey = new Map<
      string,
      {
        key: string;
        internal_sku: string;
        supplier_sku: string;
        name: string;
        supplier_id: string | null;
        currency?: CurrencyCode;
        last_unit_price?: string;
        fromLinkedPo?: boolean;
      }
    >();

    // Include lines from linked PO first if selected
    if (linkedRec?.po_lines?.length) {
      for (const l of linkedRec.po_lines) {
        const key = (l.internal_sku || l.name).trim().toLowerCase();
        if (!key || byKey.has(key)) continue;
        byKey.set(key, {
          key,
          internal_sku: l.internal_sku,
          supplier_sku: l.supplier_sku || '',
          name: l.name,
          supplier_id: linkedRec.supplier_id,
          currency: linkedRec.currency,
          last_unit_price: l.unit_price,
          fromLinkedPo: true,
        });
      }
    }

    // Include master catalogue products
    for (const p of products) {
      const key = (p.internal_sku || p.name).trim().toLowerCase();
      if (!key) continue;
      if (byKey.has(key)) continue;
      byKey.set(key, {
        key,
        internal_sku: p.internal_sku,
        supplier_sku: p.supplier_sku || '',
        name: p.name,
        supplier_id: p.supplier_id,
        currency: p.default_currency,
        last_unit_price: p.last_unit_price,
        fromLinkedPo: linkedSkus.has(key),
      });
    }

    // Include any additional PO line items not yet in catalogue
    for (const rec of ordersAndShipments) {
      if (rec.kind !== 'PO' || !rec.po_lines?.length) continue;
      for (const l of rec.po_lines) {
        const key = (l.internal_sku || l.name).trim().toLowerCase();
        if (!key || byKey.has(key)) continue;
        byKey.set(key, {
          key,
          internal_sku: l.internal_sku,
          supplier_sku: l.supplier_sku || '',
          name: l.name,
          supplier_id: rec.supplier_id,
          currency: rec.currency,
          last_unit_price: l.unit_price,
          fromLinkedPo: linkedSkus.has(key),
        });
      }
    }

    return Array.from(byKey.values()).sort((a, b) => {
      if (Boolean(b.fromLinkedPo) !== Boolean(a.fromLinkedPo)) return b.fromLinkedPo ? 1 : -1;
      const aMatch = activeSupId && a.supplier_id === activeSupId ? 1 : 0;
      const bMatch = activeSupId && b.supplier_id === activeSupId ? 1 : 0;
      if (bMatch !== aMatch) return bMatch - aMatch;
      return a.internal_sku.localeCompare(b.internal_sku);
    });
  }, [products, ordersAndShipments, linkedRecordId, lockedSupplierId, supplierId]);

  const matchingClaimableItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    const activeSupId = lockedSupplierId || supplierId;
    const filtered = claimableItems.filter((item) => {
      if (lockedSupplierId && item.supplier_id && item.supplier_id !== lockedSupplierId) return false;
      if (!q) return !activeSupId || !item.supplier_id || item.supplier_id === activeSupId || item.fromLinkedPo;
      return [item.internal_sku, item.supplier_sku, item.name].some((v) =>
        String(v || '').toLowerCase().includes(q),
      );
    });
    return (filtered.length > 0 ? filtered : claimableItems.filter((i) => !lockedSupplierId || i.supplier_id === lockedSupplierId)).slice(0, 12);
  }, [claimableItems, itemSearch, lockedSupplierId, supplierId]);

  const selectClaimableItem = (item: (typeof claimableItems)[number]) => {
    setSelectedItem(item);
    setItemSearch(`${item.internal_sku} · ${item.name}`);
    setItemDropdownOpen(false);
    setHighlightedItemIndex(0);
    if (!lockedSupplierId && item.supplier_id) {
      setSupplierId(item.supplier_id);
    }
    if (item.currency) {
      setCurrency(item.currency);
    }
  };
  const activeClaim = useMemo(() => claims.find((c) => c.id === activeClaimId) || null, [claims, activeClaimId]);
  const activeClaimItemInfo = useMemo(() => {
    if (!activeClaim) return null;
    const supOrders = ordersAndShipments.filter((r) => r.supplier_id === activeClaim.supplier_id);
    return extractClaimItemInfo(activeClaim, products, supOrders);
  }, [activeClaim, products, ordersAndShipments]);
  const activeClaimSupplierPos = useMemo(
    () =>
      activeClaim
        ? ordersAndShipments.filter((r) => r.kind === 'PO' && r.supplier_id === activeClaim.supplier_id)
        : [],
    [activeClaim, ordersAndShipments],
  );
  const activeClaimReplacement = useMemo(
    () => (activeClaim ? getReplacementForClaim(activeClaim, claimReplacements) : null),
    [activeClaim, claimReplacements],
  );
  const activeClaimSupplierShipments = useMemo(() => {
    if (!activeClaim) return [];
    const currentLinkedId =
      activeClaimReplacement?.linked_shipment_id || activeClaim.claim_replacement_shipment_id || '';
    return ordersAndShipments.filter(
      (r) =>
        r.kind === 'Shipment' &&
        r.supplier_id === activeClaim.supplier_id &&
        (isEligibleReplacementShipment(r, activeClaim.supplier_id) ||
          (currentLinkedId && r.id === currentLinkedId)),
    );
  }, [activeClaim, activeClaimReplacement, ordersAndShipments]);
  const activeClaimCredit = useMemo(
    () =>
      activeClaim
        ? supplierCredits.find((sc) => sc.claim_id === activeClaim.id && sc.status !== 'Superseded') || null
        : null,
    [activeClaim, supplierCredits],
  );
  const activeClaimHistory = useMemo(
    () => (activeClaim ? claimActivities.filter((a) => a.entity_id === activeClaim.id) : []),
    [activeClaim, claimActivities],
  );
  const claimMessages = useMemo(
    () => (activeClaim ? messages.filter((m) => m.record_id === activeClaim.id) : []),
    [messages, activeClaim],
  );

  const filteredClaims = useMemo(() => {
    const q = search.trim().toLowerCase();
    return claims.filter(
      (c) =>
        !q ||
        [
          c.reference,
          c.title,
          c.claim_category,
          c.status,
          c.priority,
          c.claim_outcome,
          c.claim_outcome_ref,
          c.claim_outcome_notes,
          supplierName(c.supplier_id),
        ].some((v) => String(v || '').toLowerCase().includes(q)),
    );
  }, [claims, search, suppliers]);

  const activeClaims = useMemo(() => filteredClaims.filter((c) => !isPastStatus(c.status)), [filteredClaims]);
  const pastClaims = useMemo(() => filteredClaims.filter((c) => isPastStatus(c.status)), [filteredClaims]);
  const outcomeFilteredClaims = useMemo(() => {
    if (outcomeFilter === 'ALL') return filteredClaims;
    if (outcomeFilter === 'Pending') return filteredClaims.filter((c) => !c.claim_outcome);
    return filteredClaims.filter((c) => c.claim_outcome === outcomeFilter);
  }, [filteredClaims, outcomeFilter]);

  const outcomeStats = useMemo(() => {
    const creditClaims = claims.filter((c) => c.claim_outcome === 'Credit Added');
    const replacementClaims = claims.filter((c) => c.claim_outcome === 'Replacement Issued');
    const declinedClaims = claims.filter((c) => c.claim_outcome === 'Declined');
    const pendingClaims = claims.filter((c) => !c.claim_outcome);
    const totalCreditAmount = creditClaims.reduce(
      (sum, c) => sum + Number(c.claim_outcome_amount || c.amount || 0),
      0,
    );
    const totalReplacementUnits = replacementClaims.reduce(
      (sum, c) => sum + Number(c.claim_outcome_amount || 0),
      0,
    );
    return {
      creditCount: creditClaims.length,
      totalCreditAmount,
      replacementCount: replacementClaims.length,
      totalReplacementUnits,
      declinedCount: declinedClaims.length,
      pendingCount: pendingClaims.length,
    };
  }, [claims]);

  const displayedClaims =
    claimTab === 'active' ? activeClaims : claimTab === 'outcomes' ? outcomeFilteredClaims : pastClaims;

  const handleStageTicketFiles = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    setTicketUploadError('');
    setTicketUploadStatus('Starting upload...');
    try {
      const linkedRec = linkedRecordId
        ? ordersAndShipments.find((r) => r.id === linkedRecordId)
        : undefined;
      const resolvedSupplierId =
        lockedSupplierId || supplierId || linkedRec?.supplier_id || undefined;
      const media = await uploadFilesAsMediaAttachments(
        Array.from(fileList),
        (label) => setTicketUploadStatus(`Uploading ${label}`),
        'att',
        {
          supplierId: resolvedSupplierId,
          recordId: linkedRecordId || undefined,
          scope: 'claim',
        },
      );
      setTicketFiles((prev) => [...prev, ...media]);
    } catch (err) {
      setTicketUploadError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setTicketUploadStatus('');
    }
  };

  const handleStageReplyFiles = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    setReplyUploadError('');
    setReplyUploadStatus('Starting upload...');
    try {
      const media = await uploadFilesAsMediaAttachments(
        Array.from(fileList),
        (label) => setReplyUploadStatus(`Uploading ${label}`),
        'att',
        {
          supplierId: activeClaim?.supplier_id || lockedSupplierId || undefined,
          recordId: activeClaim?.id || undefined,
          scope: 'claim',
        },
      );
      setReplyAttachments((prev) => [...prev, ...media]);
    } catch (err) {
      setReplyUploadError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setReplyUploadStatus('');
    }
  };

  const renderAttachmentBlock = (atts?: MediaAttachment[], recordId?: string | null) => {
    if (!atts || !atts.length) return null;
    return (
      <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {atts.map((att) => (
          <div key={att.id} className="rounded-lg border border-[#E2E8F0] bg-white p-2 space-y-1.5">
            {att.kind === 'image' && (
              <button
                type="button"
                onClick={() => setLightboxImage(att)}
                className="block w-full overflow-hidden rounded border border-slate-100 bg-[#F8FAFC] cursor-pointer"
              >
                <AuthorizedImage
                  url={att.url}
                  recordId={recordId}
                  alt={att.name}
                  className="h-36 w-full object-cover"
                />
              </button>
            )}
            {att.kind === 'video' && (
              <AuthorizedVideo
                url={att.url}
                recordId={recordId}
                className="h-40 w-full rounded border border-slate-100 bg-black object-contain"
              />
            )}
            {att.kind === 'file' && (
              <div className="flex h-20 flex-col items-center justify-center rounded bg-[#F8FAFC] px-2 text-center text-xs text-[#64748B]">
                <span className="truncate max-w-full font-medium text-[#0F172A]">{att.name}</span>
                <span className="font-mono-tabular text-[11px]">{formatFileSize(att.size_bytes)}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#475569]">
              <span className="truncate font-mono-tabular" title={att.name}>
                {att.name} ({formatFileSize(att.size_bytes)})
              </span>
              <AuthorizedDownloadButton
                url={att.url}
                filename={att.name}
                recordId={recordId}
                className="inline-flex items-center gap-1 text-[#1D5CF0] hover:underline shrink-0 cursor-pointer"
              >
                <Download className="h-3 w-3" /> Save
              </AuthorizedDownloadButton>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const canCreateClaim = Boolean(isStaff && canRaiseClaim);
  const canEditReplacementAllocation =
    canAllocateReplacement !== undefined ? canAllocateReplacement : isStaff ? canRaiseClaim : canRecordOutcome;

  useEffect(() => {
    if (initialClaimId) {
      setActiveClaimId(initialClaimId);
      onClearInitialClaim?.();
    }
  }, [initialClaimId, onClearInitialClaim]);

  const savedReplacementShipmentId =
    activeClaimReplacement?.linked_shipment_id || activeClaim?.claim_replacement_shipment_id || '';

  useEffect(() => {
    setAllocShipmentDraft(savedReplacementShipmentId);
  }, [activeClaimId, savedReplacementShipmentId]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Claims &amp; Support Tickets</h1>
          <p className="text-sm text-[#475569]">
            {isStaff
              ? 'Raise claim tickets for damaged cargo, short shipments, or defects with threaded messages and image/video evidence.'
              : 'Review claims assigned to your company, reply with supporting evidence, and submit final claim outcomes.'}
          </p>
        </div>
        {canCreateClaim && (
          <button
            type="button"
            onClick={() => {
              setReference(`CLM-2026-${Math.floor(15 + Math.random() * 80)}`);
              setSupplierId(lockedSupplierId || suppliers[0]?.id || '');
              setLinkedRecordId('');
              setCategory(CLAIM_CATEGORIES[0]);
              setPriority('High');
              setAmount('0.00');
              setSelectedItem(null);
              setItemSearch('');
              setItemDropdownOpen(false);
              setHighlightedItemIndex(0);
              setTicketFiles([]);
              setDetails('');
              setShowCreateModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> Raise Claim Ticket
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl border border-[#E2E8F0] bg-white p-1 gap-1">
          <button
            type="button"
            onClick={() => setClaimTab('active')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              claimTab === 'active' ? 'bg-[#1D5CF0] text-white' : 'text-[#334155] hover:bg-[#F8FAFC]'
            }`}
          >
            <AlertCircle className="h-3.5 w-3.5" />
            Open Claims ({activeClaims.length})
          </button>
          <button
            type="button"
            onClick={() => setClaimTab('outcomes')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              claimTab === 'outcomes' ? 'bg-emerald-700 text-white' : 'text-[#334155] hover:bg-[#F8FAFC]'
            }`}
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            Final Outcomes ({claims.length})
          </button>
          <button
            type="button"
            onClick={() => setClaimTab('past')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              claimTab === 'past' ? 'bg-slate-800 text-white' : 'text-[#334155] hover:bg-[#F8FAFC]'
            }`}
          >
            <Archive className="h-3.5 w-3.5" />
            Closed Cases ({pastClaims.length})
          </button>
        </div>

        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search claim ref, title, outcome, ref #, supplier..."
            className="w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 py-2 text-sm"
          />
        </div>
      </div>

      {closeBlockedNotice && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
            {closeBlockedNotice}
          </span>
          <button
            type="button"
            onClick={() => setCloseBlockedNotice(null)}
            className="text-amber-700 hover:text-amber-950"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Final Outcomes Tab Summary Cards & Filter Bar */}
      {claimTab === 'outcomes' && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => setOutcomeFilter(outcomeFilter === 'Credit Added' ? 'ALL' : 'Credit Added')}
              className={`rounded-xl border p-4 text-left transition-all bg-white ${
                outcomeFilter === 'Credit Added'
                  ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                  : 'border-[#E2E8F0] hover:border-emerald-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
                <span>Credit Added</span>
                <BadgeDollarSign className="h-4 w-4" />
              </div>
              <div className="mt-1.5 text-2xl font-bold font-mono-tabular text-[#0F172A]">
                {outcomeStats.creditCount}
              </div>
              <div className="text-[11px] font-mono-tabular text-[#64748B] mt-0.5">
                Total credit: {outcomeStats.totalCreditAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                setOutcomeFilter(outcomeFilter === 'Replacement Issued' ? 'ALL' : 'Replacement Issued')
              }
              className={`rounded-xl border p-4 text-left transition-all bg-white ${
                outcomeFilter === 'Replacement Issued'
                  ? 'border-[#1D5CF0] ring-2 ring-[#1D5CF0]/20'
                  : 'border-[#E2E8F0] hover:border-[#93C5FD]'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-[#1D5CF0]">
                <span>Replacement Issued</span>
                <PackageCheck className="h-4 w-4" />
              </div>
              <div className="mt-1.5 text-2xl font-bold font-mono-tabular text-[#0F172A]">
                {outcomeStats.replacementCount}
              </div>
              <div className="text-[11px] font-mono-tabular text-[#64748B] mt-0.5">
                {outcomeStats.totalReplacementUnits > 0
                  ? `${outcomeStats.totalReplacementUnits.toLocaleString()} replacement unit${
                      outcomeStats.totalReplacementUnits === 1 ? '' : 's'
                    }`
                  : 'Same-item unit replacement'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setOutcomeFilter(outcomeFilter === 'Declined' ? 'ALL' : 'Declined')}
              className={`rounded-xl border p-4 text-left transition-all bg-white ${
                outcomeFilter === 'Declined'
                  ? 'border-red-500 ring-2 ring-red-500/20'
                  : 'border-[#E2E8F0] hover:border-red-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-red-700">
                <span>Declined</span>
                <XCircle className="h-4 w-4" />
              </div>
              <div className="mt-1.5 text-2xl font-bold font-mono-tabular text-[#0F172A]">
                {outcomeStats.declinedCount}
              </div>
              <div className="text-[11px] text-[#64748B] mt-0.5">Claim rejected / declined</div>
            </button>

            <button
              type="button"
              onClick={() => setOutcomeFilter(outcomeFilter === 'Pending' ? 'ALL' : 'Pending')}
              className={`rounded-xl border p-4 text-left transition-all bg-white ${
                outcomeFilter === 'Pending'
                  ? 'border-amber-500 ring-2 ring-amber-500/20'
                  : 'border-[#E2E8F0] hover:border-amber-300'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-amber-700">
                <span>Pending Outcome</span>
                <AlertCircle className="h-4 w-4" />
              </div>
              <div className="mt-1.5 text-2xl font-bold font-mono-tabular text-[#0F172A]">
                {outcomeStats.pendingCount}
              </div>
              <div className="text-[11px] text-[#64748B] mt-0.5">Awaiting final decision</div>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[#475569]">Filter Outcomes:</span>
              {(['ALL', 'Credit Added', 'Replacement Issued', 'Declined', 'Pending'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setOutcomeFilter(key)}
                  className={`rounded-lg border px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    outcomeFilter === key
                      ? 'border-[#1D5CF0] bg-[#EFF6FF] text-[#1D5CF0]'
                      : 'border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                  }`}
                >
                  {key === 'ALL' ? `All Records (${filteredClaims.length})` : key === 'Pending' ? 'Pending Outcome' : key}
                </button>
              ))}
            </div>
            {onOpenSupplierCredits && outcomeStats.creditCount > 0 && (
              <button
                type="button"
                onClick={onOpenSupplierCredits}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              >
                <BadgeDollarSign className="h-3.5 w-3.5" />
                View Supplier Credit Balances →
              </button>
            )}
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white">
        {claimTab === 'outcomes' ? (
          <table className="w-full text-left border-collapse text-[13px]">
            <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
              <tr>
                <th className="px-4 py-2.5">Ticket Ref</th>
                <th className="px-4 py-2.5">Item &amp; Claim Category</th>
                <th className="px-4 py-2.5">Supplier</th>
                <th className="px-4 py-2.5 text-right">Claimed</th>
                <th className="px-4 py-2.5">Final Outcome</th>
                <th className="px-4 py-2.5">Credit / Units &amp; Ref</th>
                <th className="px-4 py-2.5">Outcome Notes &amp; Recorded By</th>
                <th className="px-4 py-2.5">Case Status</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {displayedClaims.map((c) => {
                const repl = getReplacementForClaim(c, claimReplacements);
                const cred = supplierCredits.find((sc) => sc.claim_id === c.id && sc.status !== 'Superseded');
                const creditCurrency = cred?.currency || c.claim_outcome_currency || c.currency;
                const creditAmt = cred?.amount || c.claim_outcome_amount;
                const replQty = repl ? repl.quantity : Number(c.claim_outcome_amount || 0);
                return (
                  <tr key={c.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-2.5 font-mono-tabular font-semibold whitespace-nowrap">{c.reference}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#0F172A]">{c.title}</div>
                      <div className="text-xs text-[#64748B]">{c.claim_category || 'General Claim'}</div>
                    </td>
                    <td className="px-4 py-2.5 text-[#475569]">{supplierName(c.supplier_id)}</td>
                    <td className="px-4 py-2.5 text-right font-mono-tabular whitespace-nowrap">
                      {c.currency} {Number(c.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{renderOutcomeBadge(c.claim_outcome)}</td>
                    <td className="px-4 py-2.5 text-xs font-mono-tabular text-[#334155]">
                      {c.claim_outcome === 'Replacement Issued' && replQty > 0 ? (
                        <div>
                          <div className="font-semibold text-[#1D5CF0]">
                            {replQty.toLocaleString()} unit{replQty === 1 ? '' : 's'}
                            {repl?.internal_sku ? ` · ${repl.internal_sku}` : ''}
                          </div>
                          <div className="text-[11px] text-[#475569]">
                            {repl?.shipment_ref || c.claim_outcome_ref || PENDING_SHIPMENT_LABEL}
                          </div>
                        </div>
                      ) : c.claim_outcome === 'Credit Added' && creditAmt ? (
                        <div>
                          <div className="font-semibold text-emerald-700">
                            {creditCurrency}{' '}
                            {Number(creditAmt).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </div>
                          {(cred?.credit_ref || c.claim_outcome_ref) && (
                            <div className="text-[11px] text-[#475569]">
                              Ref: {cred?.credit_ref || c.claim_outcome_ref}
                            </div>
                          )}
                        </div>
                      ) : c.claim_outcome_ref ? (
                        <div className="text-[#475569]">Ref: {c.claim_outcome_ref}</div>
                      ) : (
                        <span className="text-[#94A3B8]">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs max-w-xs">
                      {c.claim_outcome_notes ? (
                        <div className="text-[#0F172A] line-clamp-2">{c.claim_outcome_notes}</div>
                      ) : (
                        <span className="text-[#94A3B8]">No notes</span>
                      )}
                      {c.claim_outcome_by && (
                        <div className="mt-0.5 text-[11px] text-[#64748B]">
                          By {c.claim_outcome_by}
                          {c.claim_outcome_at ? ` · ${formatDateTimeInTimezone(c.claim_outcome_at, viewerTimezone)}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{renderStatusBadge(c.status)}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openTicketModal(c)}
                          className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          Open
                        </button>
                        {isStaff && !isPastStatus(c.status) && (
                          <button
                            type="button"
                            disabled={workflowBusy}
                            onClick={() => void handleAttemptResolveCase(c)}
                            title={
                              c.claim_outcome
                                ? 'Confirm outcome and resolve claim'
                                : 'Waiting for supplier to submit final outcome first'
                            }
                            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                              c.claim_outcome
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100'
                            }`}
                          >
                            {c.claim_outcome ? 'Confirm & Resolve' : 'Awaiting Outcome'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {displayedClaims.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-sm text-[#64748B]">
                    No claim records match the selected outcome filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left border-collapse text-[13px]">
            <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
              <tr>
                <th className="px-4 py-2.5">Ticket Ref</th>
                <th className="px-4 py-2.5">Item &amp; Claim Category</th>
                <th className="px-4 py-2.5">Supplier</th>
                <th className="px-4 py-2.5">Priority</th>
                <th className="px-4 py-2.5 text-right">Claim Amount</th>
                <th className="px-4 py-2.5">Final Outcome</th>
                <th className="px-4 py-2.5 text-right">Messages / Media</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {displayedClaims.map((c) => {
                const msgs = messages.filter((m) => m.record_id === c.id);
                const mediaCount =
                  (c.claim_attachments?.length || 0) +
                  msgs.reduce((sum, m) => sum + (m.attachments?.length || 0), 0);
                return (
                  <tr key={c.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-2.5 font-mono-tabular font-semibold whitespace-nowrap">{c.reference}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-[#0F172A]">{c.title}</div>
                      <div className="text-xs text-[#64748B]">{c.claim_category || 'General Claim'}</div>
                    </td>
                    <td className="px-4 py-2.5 text-[#475569]">{supplierName(c.supplier_id)}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${
                          c.priority === 'Critical' || c.priority === 'High'
                            ? 'bg-red-50 text-red-700 border border-red-200'
                            : 'bg-[#F1F5F9] text-[#334155] border border-[#E2E8F0]'
                        }`}
                      >
                        {c.priority || 'Medium'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-tabular">
                      {c.currency} {Number(c.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {renderOutcomeBadge(c.claim_outcome)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-tabular text-xs text-[#475569]">
                      {msgs.length} msg · {mediaCount} file(s)
                    </td>
                    <td className="px-4 py-2.5 font-medium whitespace-nowrap">
                      {renderStatusBadge(c.status)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openTicketModal(c)}
                          className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1 text-xs font-medium hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          Open Ticket
                        </button>
                        {isStaff && !isPastStatus(c.status) && (
                          <button
                            type="button"
                            disabled={workflowBusy}
                            onClick={() => void handleAttemptResolveCase(c)}
                            title={
                              c.claim_outcome
                                ? 'Confirm supplier outcome and resolve claim'
                                : 'Waiting for supplier to submit final outcome first'
                            }
                            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                              c.claim_outcome
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100'
                            }`}
                          >
                            {c.claim_outcome ? 'Confirm & Resolve' : 'Awaiting Outcome'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {displayedClaims.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-sm text-[#64748B]">
                    {claimTab === 'active'
                      ? canCreateClaim
                        ? 'No pending open claims. Click "+ Raise Claim Ticket" to submit a new claim, or view Final Outcomes / Closed Cases.'
                        : 'No open claims assigned to your company right now. View Final Outcomes or Closed Cases for past records.'
                      : 'No closed cases yet. Closed or resolved claim tickets automatically move here.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Raise Claim Ticket Modal (Importer Portal only) */}
      {canCreateClaim && showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-5 w-5 text-[#1D5CF0]" />
                <h2 className="text-lg font-bold text-[#0F172A]">Raise Claim Ticket</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleanRef = reference.trim();
                const cleanSupId = (lockedSupplierId || supplierId || suppliers[0]?.id || '').trim();
                if (!cleanRef || !cleanSupId) {
                  setTicketUploadError('Enter a ticket reference and select a supplier before submitting.');
                  return;
                }
                const autoTitle = selectedItem
                  ? `${selectedItem.internal_sku} · ${selectedItem.name}`
                  : itemSearch.trim()
                  ? `${category} — ${itemSearch.trim()}`
                  : category;
                onRaiseClaimTicket({
                  reference: cleanRef,
                  title: autoTitle.slice(0, 240),
                  supplier_id: cleanSupId,
                  linked_record_id: linkedRecordId || undefined,
                  claim_sku: selectedItem?.internal_sku || undefined,
                  claim_product_name: selectedItem?.name || undefined,
                  claim_category: category,
                  priority,
                  currency,
                  amount: amount && Number.isFinite(Number(amount)) ? amount : '0.00',
                  details: details.trim(),
                  attachments: ticketFiles,
                });
                setShowCreateModal(false);
              }}
              className="space-y-3.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Ticket Reference *
                  <input
                    required
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Supplier *
                  <select
                    disabled={Boolean(lockedSupplierId)}
                    value={lockedSupplierId || supplierId}
                    onChange={(e) => {
                      setSupplierId(e.target.value);
                      setLinkedRecordId('');
                    }}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm disabled:bg-[#F8FAFC]"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Claim Category *
                  <select
                    required
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#0F172A]"
                  >
                    {CLAIM_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Priority
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as 'Low' | 'Medium' | 'High' | 'Critical')}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  >
                    {['Low', 'Medium', 'High', 'Critical'].map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Linked PO / Shipment
                  <select
                    value={linkedRecordId}
                    onChange={(e) => setLinkedRecordId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                  >
                    <option value="">Optional...</option>
                    {ordersAndShipments
                      .filter((r) => r.supplier_id === (lockedSupplierId || supplierId))
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.reference} ({r.kind})
                        </option>
                      ))}
                  </select>
                </label>
              </div>

              {/* Searchable Auto-Select Item SKU & Product Name */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#334155]">
                  Affected Item — Search SKU or Product Name (Press Tab or Click to Auto-Select)
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    value={itemSearch}
                    onFocus={() => setItemDropdownOpen(true)}
                    onBlur={() => {
                      setTimeout(() => setItemDropdownOpen(false), 160);
                    }}
                    onChange={(e) => {
                      setItemSearch(e.target.value);
                      setSelectedItem(null);
                      setItemDropdownOpen(true);
                      setHighlightedItemIndex(0);
                    }}
                    onKeyDown={(e) => {
                      if (!itemDropdownOpen || matchingClaimableItems.length === 0) return;
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setHighlightedItemIndex((idx) => (idx + 1) % matchingClaimableItems.length);
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setHighlightedItemIndex(
                          (idx) => (idx - 1 + matchingClaimableItems.length) % matchingClaimableItems.length,
                        );
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        const pick = matchingClaimableItems[highlightedItemIndex] || matchingClaimableItems[0];
                        if (pick) selectClaimableItem(pick);
                      } else if (e.key === 'Tab' && !selectedItem && itemSearch.trim()) {
                        const pick = matchingClaimableItems[highlightedItemIndex] || matchingClaimableItems[0];
                        if (pick) selectClaimableItem(pick);
                      } else if (e.key === 'Escape') {
                        setItemDropdownOpen(false);
                      }
                    }}
                    placeholder="Type Internal SKU, Supplier SKU, or Product Name (e.g. GW-MAR-1003 or Bilge Pump)..."
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-9 py-2 text-sm text-[#0F172A]"
                  />
                  {(itemSearch || selectedItem) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedItem(null);
                        setItemSearch('');
                        setHighlightedItemIndex(0);
                      }}
                      title="Clear selected item"
                      className="absolute right-2.5 top-2 rounded p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}

                  {itemDropdownOpen && matchingClaimableItems.length > 0 && (
                    <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-[#CBD5E1] bg-white shadow-lg divide-y divide-[#F1F5F9]">
                      {matchingClaimableItems.map((item, idx) => (
                        <button
                          key={item.key}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            selectClaimableItem(item);
                          }}
                          className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                            idx === highlightedItemIndex ? 'bg-[#EFF6FF]' : 'hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono-tabular font-bold text-[#1D5CF0]">
                                {item.internal_sku}
                              </span>
                              {item.supplier_sku && (
                                <span className="font-mono-tabular text-[11px] text-[#64748B]">
                                  ({item.supplier_sku})
                                </span>
                              )}
                              {item.fromLinkedPo && (
                                <span className="rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                                  On Linked PO
                                </span>
                              )}
                            </div>
                            <div className="truncate font-medium text-[#0F172A] mt-0.5">{item.name}</div>
                          </div>
                          <div className="shrink-0 text-right text-[11px] text-[#64748B]">
                            {item.supplier_id && <div>{supplierName(item.supplier_id)}</div>}
                            {item.last_unit_price && item.currency && (
                              <div className="font-mono-tabular font-medium text-[#334155]">
                                {item.currency} {item.last_unit_price}
                              </div>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {selectedItem && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#1D5CF0]" />
                      <span className="font-mono-tabular font-bold text-[#0F172A]">
                        {selectedItem.internal_sku}
                      </span>
                      {selectedItem.supplier_sku && (
                        <span className="font-mono-tabular text-[#475569]">
                          · Sup SKU: {selectedItem.supplier_sku}
                        </span>
                      )}
                      <span className="text-[#0F172A] font-medium truncate">{selectedItem.name}</span>
                    </div>
                    {selectedItem.last_unit_price && selectedItem.currency && (
                      <span className="font-mono-tabular text-[11px] font-semibold text-[#1D5CF0] shrink-0">
                        Unit Ref: {selectedItem.currency} {selectedItem.last_unit_price}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Currency
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                  >
                    <option value="USD">USD</option>
                    <option value="NZD">NZD</option>
                    <option value="CNY">CNY</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Claimed Amount
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
              </div>

              <label className="block text-xs font-medium text-[#334155]">
                Issue Description *
                <textarea
                  required
                  rows={3}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Describe affected SKUs, carton numbers, and requested credit or replacement..."
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </label>

              <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-3 space-y-2">
                <label className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#334155]">
                  <span className="inline-flex items-center gap-1.5">
                    <FileImage className="h-4 w-4 text-[#1D5CF0]" />
                    <Film className="h-4 w-4 text-[#1D5CF0]" />
                    Attach Images, Docs (up to 50 MB) &amp; Videos (up to 500 MB)
                  </span>
                  <input
                    type="file"
                    multiple
                    disabled={Boolean(ticketUploadStatus)}
                    accept="image/*,video/*,.pdf,.xlsx,.xls,.csv,.doc,.docx"
                    onChange={(e) => {
                      void handleStageTicketFiles(e.target.files);
                      e.target.value = '';
                    }}
                    className="text-xs"
                  />
                </label>
                {ticketUploadStatus && (
                  <p className="text-xs font-medium text-[#1D5CF0] font-mono-tabular">{ticketUploadStatus}</p>
                )}
                {ticketUploadError && <p className="text-xs font-medium text-red-600">{ticketUploadError}</p>}
                {renderAttachmentBlock(ticketFiles)}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={Boolean(ticketUploadStatus)}
                  className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50"
                >
                  {ticketUploadStatus ? 'Uploading...' : 'Submit Claim Ticket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Ticket Detail & Threaded Messages with Image/Video Attachments */}
      {activeClaim && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                  <span className="font-mono-tabular font-bold text-[#0F172A]">{activeClaim.reference}</span>
                  <span>·</span>
                  <span>{supplierName(activeClaim.supplier_id)}</span>
                  <span>·</span>
                  <span>{activeClaim.claim_category || 'Claim Ticket'}</span>
                  <span>·</span>
                  <span className="font-semibold text-[#0F172A]">{activeClaim.priority || 'Medium'} Priority</span>
                </div>
                <h2 className="mt-1 text-xl font-bold text-[#0F172A]">{activeClaim.title}</h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isStaff && !isPastStatus(activeClaim.status) && (
                  <button
                    type="button"
                    disabled={workflowBusy}
                    onClick={() => void handleAttemptResolveCase(activeClaim)}
                    className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                      activeClaim.claim_outcome
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                    }`}
                  >
                    {workflowBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    {activeClaim.claim_outcome
                      ? activeClaim.claim_outcome === 'Replacement Issued'
                        ? 'Confirm Receipt & Resolve'
                        : 'Confirm Outcome & Resolve'
                      : 'Awaiting Supplier Outcome'}
                  </button>
                )}
                {isStaff && (isPastStatus(activeClaim.status) || activeClaim.claim_outcome) && (
                  <button
                    type="button"
                    disabled={workflowBusy}
                    onClick={() => {
                      setShowDisputeForm((v) => !v);
                      setModalFeedback(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {activeClaim.claim_outcome === 'Declined' ? 'Dispute / Reopen' : 'Reopen Claim'}
                  </button>
                )}
                {isStaff || (!isPastStatus(activeClaim.status) && canRecordOutcome) ? (
                  <select
                    disabled={workflowBusy}
                    value={activeClaim.status}
                    onChange={(e) => {
                      const next = e.target.value;
                      if (next === activeClaim.status) return;
                      if (isPastStatus(next) && !activeClaim.claim_outcome) {
                        setCloseBlockedNotice(
                          `Cannot resolve ${activeClaim.reference} yet. The supplier must submit the final outcome (Credit Added, Replacement Issued, or Declined) first.`,
                        );
                        return;
                      }
                      setWorkflowBusy(true);
                      setModalFeedback(null);
                      void onUpdateClaimStatus(activeClaim.id, next).then((res) => {
                        setWorkflowBusy(false);
                        if (!res.ok) {
                          setModalFeedback({ type: 'error', message: res.error || 'Unable to update claim status.' });
                        } else {
                          setModalFeedback({ type: 'success', message: `Claim status updated to "${next}".` });
                          if (isPastStatus(next)) {
                            setClaimTab('past');
                          }
                        }
                      });
                    }}
                    className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A]"
                  >
                    {(isStaff
                      ? [activeClaim.status, ...CLAIM_WORKFLOW_STATUSES]
                      : [
                          activeClaim.status,
                          'Under Review',
                          'Supplier Outcome Submitted',
                          ...(activeClaim.claim_outcome === 'Replacement Issued'
                            ? ['Replacement Pending', 'Replacement In Transit']
                            : ['Awaiting Importer Confirmation']),
                        ]
                    )
                      .filter((v, i, arr) => arr.indexOf(v) === i)
                      .map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                  </select>
                ) : (
                  renderStatusBadge(activeClaim.status)
                )}
                <button
                  type="button"
                  onClick={() => setActiveClaimId(null)}
                  className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {modalFeedback && (
              <div
                className={`flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                  modalFeedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-red-200 bg-red-50 text-red-800'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  {modalFeedback.type === 'success' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                  )}
                  {modalFeedback.message}
                </span>
                <button
                  type="button"
                  onClick={() => setModalFeedback(null)}
                  className="opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {closeBlockedNotice && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
                <span className="inline-flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
                  {closeBlockedNotice}
                </span>
                <button type="button" onClick={() => setCloseBlockedNotice(null)} className="text-amber-700">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Importer Dispute / Reopen Inline Panel */}
            {isStaff && showDisputeForm && (
              <div className="rounded-xl border border-red-200 bg-red-50/60 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-red-800">
                  <ShieldAlert className="h-4 w-4" />
                  {activeClaim.claim_outcome === 'Declined'
                    ? 'Dispute Supplier Decline & Reopen Claim'
                    : 'Reopen Claim for Supplier Re-Review'}
                </div>
                <textarea
                  rows={2}
                  value={disputeNote}
                  onChange={(e) => setDisputeNote(e.target.value)}
                  placeholder="Enter dispute reason or instructions for the supplier (required when disputing a declined claim)..."
                  className="w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-xs text-[#0F172A]"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowDisputeForm(false)}
                    className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#475569] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={
                      workflowBusy ||
                      (activeClaim.claim_outcome === 'Declined' && disputeNote.trim().length < 3)
                    }
                    onClick={() => {
                      setWorkflowBusy(true);
                      setModalFeedback(null);
                      void onDisputeOrReopenClaim(activeClaim.id, disputeNote).then((res) => {
                        setWorkflowBusy(false);
                        if (!res.ok) {
                          setModalFeedback({ type: 'error', message: res.error || 'Unable to reopen claim.' });
                        } else {
                          setShowDisputeForm(false);
                          setDisputeNote('');
                          setClaimTab('active');
                          setModalFeedback({
                            type: 'success',
                            message: `Claim ${activeClaim.reference} set to Reopened and supplier notified.`,
                          });
                        }
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-45 cursor-pointer"
                  >
                    {workflowBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                    Confirm Reopen &amp; Notify Supplier
                  </button>
                </div>
              </div>
            )}

            {isPastStatus(activeClaim.status) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs font-medium text-emerald-900">
                <span className="inline-flex items-center gap-2">
                  <Archive className="h-4 w-4 text-emerald-700" />
                  This claim is {activeClaim.status}
                  {activeClaim.claim_importer_confirmed_by
                    ? ` · Confirmed by ${activeClaim.claim_importer_confirmed_by}${
                        activeClaim.claim_importer_confirmed_at
                          ? ` on ${formatDateTimeInTimezone(activeClaim.claim_importer_confirmed_at, viewerTimezone)}`
                          : ''
                      }`
                    : ' and archived under Closed Cases.'}
                </span>
                {renderOutcomeBadge(activeClaim.claim_outcome)}
              </div>
            )}

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    Claim Amount:{' '}
                    <strong className="font-mono-tabular text-[#0F172A]">
                      {activeClaim.currency}{' '}
                      {Number(activeClaim.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </strong>
                  </span>
                  {activeClaimItemInfo && (
                    <span className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 py-0.5 text-[11px] font-medium text-[#334155]">
                      SKU:{' '}
                      <strong className="font-mono-tabular text-[#1D5CF0]">{activeClaimItemInfo.internal_sku}</strong>
                      {activeClaimItemInfo.po_ref && (
                        <>
                          <span>·</span>
                          <span>PO: {activeClaimItemInfo.po_ref}</span>
                        </>
                      )}
                    </span>
                  )}
                </div>
                <span className="font-mono-tabular">
                  Opened {formatDateTimeInTimezone(activeClaim.created_at, viewerTimezone)}
                </span>
              </div>
              <p className="text-[#0F172A]">{activeClaim.details || 'No additional description.'}</p>
              {activeClaim.claim_dispute_note && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
                  <span className="font-semibold">Importer Dispute / Reopen Note:</span> {activeClaim.claim_dispute_note}
                </div>
              )}
              {renderAttachmentBlock(activeClaim.claim_attachments, activeClaim.id)}
            </div>

            {/* Final Claim Outcome Section (Supplier-Only Entry; Visible to Both Portals) */}
            <div className="rounded-xl border border-[#BFDBFE] bg-[#F8FAFC] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <ClipboardCheck className="h-4 w-4 text-[#1D5CF0]" />
                  <span className="text-sm font-semibold text-[#0F172A]">Supplier Final Claim Outcome</span>
                  {renderOutcomeBadge(activeClaim.claim_outcome)}
                  {renderStatusBadge(activeClaim.status)}
                </div>
                {!isStaff && canRecordOutcome && !isPastStatus(activeClaim.status) && (
                  <button
                    type="button"
                    onClick={() => {
                      setOutcomeSubmitError(null);
                      setShowTicketOutcomeEditor((v) => !v);
                    }}
                    className="rounded-lg border border-[#1D5CF0] bg-white px-3 py-1 text-xs font-semibold text-[#1D5CF0] hover:bg-[#EFF6FF] cursor-pointer"
                  >
                    {showTicketOutcomeEditor
                      ? 'Hide Outcome Form'
                      : activeClaim.claim_outcome
                      ? 'Update Supplier Outcome'
                      : 'Record Credit / Replacement / Decline'}
                  </button>
                )}
              </div>

              {activeClaim.claim_outcome && !showTicketOutcomeEditor && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-[#E2E8F0] bg-white p-3.5 text-xs">
                    <div>
                      <div className="text-[#64748B]">Outcome Decision</div>
                      <div className="mt-0.5 font-semibold text-[#0F172A]">{activeClaim.claim_outcome}</div>
                      {activeClaim.claim_outcome === 'Credit Added' && activeClaimCredit && (
                        <div className="mt-1 text-[11px] font-medium text-emerald-700">
                          Supplier Credits Status: {activeClaimCredit.status}
                        </div>
                      )}
                      {activeClaim.claim_outcome === 'Replacement Issued' && (
                        <div className="mt-1 text-[11px] font-medium text-[#1D5CF0]">
                          Replacement Status:{' '}
                          {activeClaimReplacement?.status ||
                            activeClaim.claim_replacement_status ||
                            'Replacement Pending'}
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="text-[#64748B]">
                        {activeClaim.claim_outcome === 'Replacement Issued'
                          ? 'Replacement Item, Qty & Shipment'
                          : activeClaim.claim_outcome === 'Credit Added'
                          ? 'Approved Credit & Reference'
                          : 'Decline Reference'}
                      </div>
                      <div className="mt-0.5 font-mono-tabular font-semibold text-[#0F172A]">
                        {activeClaim.claim_outcome === 'Replacement Issued' ? (
                          <div className="space-y-0.5">
                            <div className="text-[#1D5CF0]">
                              {Number(
                                activeClaimReplacement?.quantity || activeClaim.claim_outcome_amount || 0,
                              ).toLocaleString()}{' '}
                              unit
                              {Number(activeClaimReplacement?.quantity || activeClaim.claim_outcome_amount || 0) === 1
                                ? ''
                                : 's'}{' '}
                              · {activeClaimReplacement?.internal_sku || activeClaimItemInfo?.internal_sku}
                            </div>
                            <div className="font-sans text-[11px] font-normal text-[#475569]">
                              {activeClaimReplacement?.product_name || activeClaimItemInfo?.product_name}
                            </div>
                            <div className="text-[11px] text-[#334155]">
                              Shipment:{' '}
                              {activeClaimReplacement?.shipment_ref ||
                                activeClaim.claim_outcome_ref ||
                                PENDING_SHIPMENT_LABEL}
                            </div>
                            {activeClaimReplacement?.linked_po_ref && (
                              <div className="text-[11px] text-[#475569]">
                                PO: {activeClaimReplacement.linked_po_ref} (No PO payable increase)
                              </div>
                            )}
                          </div>
                        ) : activeClaim.claim_outcome === 'Credit Added' ? (
                          <div className="space-y-0.5">
                            <div className="text-emerald-700">
                              {activeClaimCredit?.currency ||
                                activeClaim.claim_outcome_currency ||
                                activeClaim.currency}{' '}
                              {Number(
                                activeClaimCredit?.amount || activeClaim.claim_outcome_amount || 0,
                              ).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </div>
                            {(activeClaimCredit?.credit_ref || activeClaim.claim_outcome_ref) && (
                              <div className="text-[11px] text-[#475569]">
                                Ref: {activeClaimCredit?.credit_ref || activeClaim.claim_outcome_ref}
                              </div>
                            )}
                            {onOpenSupplierCredits && (
                              <button
                                type="button"
                                onClick={onOpenSupplierCredits}
                                className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 underline cursor-pointer"
                              >
                                View in Supplier Credits →
                              </button>
                            )}
                          </div>
                        ) : (
                          activeClaim.claim_outcome_ref || '—'
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="text-[#64748B]">Submitted By Supplier</div>
                      <div className="mt-0.5 font-medium text-[#0F172A]">
                        {activeClaim.claim_outcome_by || '—'}
                      </div>
                      {activeClaim.claim_outcome_by_id && (
                        <div className="font-mono-tabular text-[10px] text-[#64748B]">
                          ID: {activeClaim.claim_outcome_by_id.slice(0, 14)}
                        </div>
                      )}
                      {activeClaim.claim_outcome_at && (
                        <div className="font-mono-tabular text-[11px] text-[#64748B] mt-0.5">
                          {formatDateTimeInTimezone(activeClaim.claim_outcome_at, viewerTimezone)}
                        </div>
                      )}
                    </div>

                    {activeClaim.claim_outcome_notes && (
                      <div className="sm:col-span-3 border-t border-[#F1F5F9] pt-2 text-[#334155]">
                        <span className="font-semibold text-[#0F172A]">
                          {activeClaim.claim_outcome === 'Declined'
                            ? 'Supplier Decline Reason:'
                            : 'Supplier Outcome Notes:'}
                        </span>{' '}
                        {activeClaim.claim_outcome_notes}
                      </div>
                    )}
                  </div>

                  {/* Replacement Allocation to Future Shipment Panel (Both Portals while unresolved) */}
                  {activeClaim.claim_outcome === 'Replacement Issued' && !isPastStatus(activeClaim.status) && (
                    <div className="rounded-lg border border-[#BFDBFE] bg-white p-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
                          <Truck className="h-3.5 w-3.5 text-[#1D5CF0]" />
                          Allocate Replacement Units to Shipment
                        </span>
                        <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          Does not increase PO payable amount
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          disabled={workflowBusy || !canEditReplacementAllocation}
                          value={allocShipmentDraft}
                          onChange={(e) => setAllocShipmentDraft(e.target.value)}
                          className="flex-1 min-w-[220px] rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono-tabular disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
                        >
                          <option value="">{PENDING_SHIPMENT_LABEL} (Assign Later)</option>
                          {activeClaimSupplierShipments.map((sh) => (
                            <option key={sh.id} value={sh.id}>
                              {sh.reference} · {sh.title} ({sh.status})
                            </option>
                          ))}
                        </select>
                        {canEditReplacementAllocation ? (
                          <button
                            type="button"
                            disabled={workflowBusy}
                            onClick={() => {
                              setWorkflowBusy(true);
                              setModalFeedback(null);
                              void onAllocateReplacementShipment(
                                activeClaim.id,
                                allocShipmentDraft || null,
                              ).then((res) => {
                                setWorkflowBusy(false);
                                if (!res.ok) {
                                  setModalFeedback({
                                    type: 'error',
                                    message: res.error || 'Unable to update replacement shipment allocation.',
                                  });
                                } else {
                                  setModalFeedback({
                                    type: 'success',
                                    message: allocShipmentDraft
                                      ? 'Replacement allocated to selected shipment.'
                                      : 'Replacement set to Pending Shipment Allocation.',
                                  });
                                }
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#1D5CF0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50 cursor-pointer"
                          >
                            {workflowBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                            Save Shipment Allocation
                          </button>
                        ) : (
                          <span className="text-[11px] text-[#64748B]">
                            Claims permission required to modify shipment allocation.
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!activeClaim.claim_outcome && !showTicketOutcomeEditor && (
                <p className="text-xs text-[#64748B]">
                  {isStaff
                    ? 'Waiting for the supplier to submit the final outcome (Credit Added, Replacement Issued, or Declined). Once submitted, you can review and confirm before resolving.'
                    : canRecordOutcome
                    ? 'Select whether you are approving Credit Added, issuing a Replacement, or Declining this claim.'
                    : 'Your account does not currently have the "Manage or respond to claims" authority. Ask the importer administrator to enable it in Team & Roles.'}
                </p>
              )}

              {showTicketOutcomeEditor && !isStaff && canRecordOutcome && !isPastStatus(activeClaim.status) && (
                <div className="rounded-lg border border-[#CBD5E1] bg-white p-4 space-y-3.5">
                  <div className="text-xs font-semibold text-[#334155]">
                    Select Supplier Final Outcome *
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(['Credit Added', 'Replacement Issued', 'Declined'] as ClaimOutcome[]).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        disabled={submittingOutcome}
                        onClick={() => {
                          setTicketOutcomeChoice(opt);
                          setOutcomeSubmitError(null);
                          if (opt === 'Credit Added') {
                            setTicketOutcomeAmount(
                              activeClaim.claim_outcome === 'Credit Added'
                                ? activeClaimCredit?.amount || activeClaim.claim_outcome_amount || activeClaim.amount || ''
                                : Number(activeClaim.amount) > 0
                                ? activeClaim.amount
                                : '',
                            );
                            setTicketOutcomeCurrency(
                              activeClaimCredit?.currency || activeClaim.claim_outcome_currency || activeClaim.currency,
                            );
                          } else if (opt === 'Replacement Issued') {
                            setTicketOutcomeAmount(
                              activeClaimReplacement
                                ? String(activeClaimReplacement.quantity)
                                : activeClaim.claim_outcome === 'Replacement Issued'
                                ? activeClaim.claim_outcome_amount || ''
                                : '',
                            );
                          } else {
                            setTicketOutcomeAmount('');
                          }
                        }}
                        className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                          ticketOutcomeChoice === opt
                            ? opt === 'Credit Added'
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                              : opt === 'Replacement Issued'
                              ? 'border-[#1D5CF0] bg-[#EFF6FF] text-[#1D5CF0]'
                              : 'border-red-600 bg-red-50 text-red-700'
                            : 'border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        {opt === 'Credit Added' && <BadgeDollarSign className="h-3.5 w-3.5" />}
                        {opt === 'Replacement Issued' && <PackageCheck className="h-3.5 w-3.5" />}
                        {opt === 'Declined' && <XCircle className="h-3.5 w-3.5" />}
                        {opt}
                      </button>
                    ))}
                  </div>

                  {/* Credit Added Form Fields */}
                  {ticketOutcomeChoice === 'Credit Added' && (
                    <div className="space-y-3">
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] text-emerald-900">
                        Automatically creates a linked credit record in <strong>Supplier Credits</strong> for{' '}
                        <span className="font-mono-tabular font-semibold">{activeClaim.reference}</span>
                        {activeClaimItemInfo ? ` (${activeClaimItemInfo.internal_sku})` : ''}
                        {activeClaimItemInfo?.po_ref ? ` · PO ${activeClaimItemInfo.po_ref}` : ''}. Duplicate credit
                        entries are prevented automatically.
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <label className="block text-xs font-medium text-[#334155]">
                          Approved Credit Amount *
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            disabled={submittingOutcome}
                            value={ticketOutcomeAmount}
                            onChange={(e) => {
                              setTicketOutcomeAmount(e.target.value);
                              setOutcomeSubmitError(null);
                            }}
                            placeholder="e.g. 250.00"
                            className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-mono-tabular"
                          />
                        </label>
                        <label className="block text-xs font-medium text-[#334155]">
                          Currency *
                          <select
                            disabled={submittingOutcome}
                            value={ticketOutcomeCurrency}
                            onChange={(e) => setTicketOutcomeCurrency(e.target.value as CurrencyCode)}
                            className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold"
                          >
                            <option value="USD">USD</option>
                            <option value="NZD">NZD</option>
                            <option value="CNY">CNY</option>
                          </select>
                        </label>
                        <label className="block text-xs font-medium text-[#334155]">
                          Credit Note Reference
                          <input
                            disabled={submittingOutcome}
                            value={ticketOutcomeRef}
                            onChange={(e) => setTicketOutcomeRef(e.target.value)}
                            placeholder="e.g. CN-2026-14"
                            className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-mono-tabular"
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Replacement Issued Form Fields */}
                  {ticketOutcomeChoice === 'Replacement Issued' && (
                    <div className="space-y-3">
                      <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs text-[#0F172A] space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            Original Item:{' '}
                            <strong className="font-mono-tabular text-[#1D5CF0]">
                              {activeClaimItemInfo?.internal_sku || 'UNSPECIFIED-SKU'}
                            </strong>{' '}
                            · <strong>{activeClaimItemInfo?.product_name || activeClaim.title}</strong>
                          </span>
                          <span className="rounded bg-white border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            No PO Payable Increase
                          </span>
                        </div>
                        <div className="text-[11px] text-[#475569]">
                          Replacement units are recorded separately and do not increase Purchase Order payable amounts.
                          Leave Shipment as Pending if it has not been created yet — you can allocate it to a future
                          shipment anytime.
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block text-xs font-medium text-[#334155]">
                          Replacement Quantity (Whole Units) *
                          <input
                            type="number"
                            min="1"
                            step="1"
                            disabled={submittingOutcome}
                            value={ticketOutcomeAmount}
                            onChange={(e) => {
                              setTicketOutcomeAmount(e.target.value);
                              setOutcomeSubmitError(null);
                            }}
                            placeholder="e.g. 5"
                            className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-mono-tabular"
                          />
                        </label>
                        <label className="block text-xs font-medium text-[#334155]">
                          Replacement Reference (Optional)
                          <input
                            disabled={submittingOutcome}
                            value={ticketOutcomeRef}
                            onChange={(e) => setTicketOutcomeRef(e.target.value)}
                            placeholder="Leave blank for Pending Shipment Allocation"
                            className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-mono-tabular"
                          />
                        </label>
                        <label className="block text-xs font-medium text-[#334155]">
                          Link Existing Purchase Order (Optional)
                          <select
                            disabled={submittingOutcome}
                            value={ticketReplPoId}
                            onChange={(e) => setTicketReplPoId(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-mono-tabular"
                          >
                            <option value="">None / Standalone Replacement</option>
                            {activeClaimSupplierPos.map((po) => (
                              <option key={po.id} value={po.id}>
                                {po.reference} · {po.title} ({po.status})
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block text-xs font-medium text-[#334155]">
                          Link Existing Shipment (Optional)
                          <select
                            disabled={submittingOutcome}
                            value={ticketReplShipmentId}
                            onChange={(e) => setTicketReplShipmentId(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-mono-tabular"
                          >
                            <option value="">{PENDING_SHIPMENT_LABEL} (Allocate Later)</option>
                            {activeClaimSupplierShipments.map((sh) => (
                              <option key={sh.id} value={sh.id}>
                                {sh.reference} · {sh.title} ({sh.status})
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Declined Form Fields */}
                  {ticketOutcomeChoice === 'Declined' && (
                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-[#334155]">
                        Decline Reference (Optional)
                        <input
                          disabled={submittingOutcome}
                          value={ticketOutcomeRef}
                          onChange={(e) => setTicketOutcomeRef(e.target.value)}
                          placeholder="e.g. QC-RPT-04"
                          className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-mono-tabular"
                        />
                      </label>
                    </div>
                  )}

                  <label className="block text-xs font-medium text-[#334155]">
                    {ticketOutcomeChoice === 'Declined'
                      ? 'Reason for Declining Claim * (Required)'
                      : 'Final Outcome Notes'}
                    <textarea
                      rows={2}
                      required={ticketOutcomeChoice === 'Declined'}
                      disabled={submittingOutcome}
                      value={ticketOutcomeNotes}
                      onChange={(e) => {
                        setTicketOutcomeNotes(e.target.value);
                        setOutcomeSubmitError(null);
                      }}
                      placeholder={
                        ticketOutcomeChoice === 'Replacement Issued'
                          ? 'Specify packing details, expected dispatch date, or future shipment instructions...'
                          : ticketOutcomeChoice === 'Credit Added'
                          ? 'Explain credit note deduction on next PO or account balance...'
                          : 'Enter the mandatory reason for declining this claim (e.g. QC report, transit damage outside warranty)...'
                      }
                      className={`mt-1 w-full rounded-lg border px-3 py-1.5 text-xs ${
                        ticketOutcomeChoice === 'Declined' && ticketOutcomeNotes.trim().length < 3
                          ? 'border-red-300 bg-red-50/30'
                          : 'border-[#CBD5E1]'
                      }`}
                    />
                  </label>

                  {outcomeSubmitError && (
                    <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                      <AlertCircle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                      <span>{outcomeSubmitError}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-[#64748B]">
                      Submitting notifies the importer and keeps the claim open until importer confirms.
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={submittingOutcome}
                        onClick={() => {
                          setOutcomeSubmitError(null);
                          setShowTicketOutcomeEditor(false);
                        }}
                        className="rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-medium text-[#475569] cursor-pointer disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={submittingOutcome}
                        onClick={async () => {
                          if (submittingOutcome) return;
                          const itemInfo = activeClaimItemInfo || {
                            internal_sku: 'UNSPECIFIED-SKU',
                            product_name: activeClaim.title,
                            po_id: null,
                            po_ref: '',
                          };
                          const preCheck = validateClaimOutcomeInput(
                            {
                              outcome: ticketOutcomeChoice,
                              outcome_amount: ticketOutcomeChoice === 'Declined' ? '' : ticketOutcomeAmount,
                              outcome_currency: ticketOutcomeCurrency,
                              outcome_ref: ticketOutcomeRef,
                              outcome_notes: ticketOutcomeNotes,
                              replacement_po_id: ticketReplPoId || null,
                              replacement_shipment_id: ticketReplShipmentId || null,
                            },
                            activeClaim.currency,
                            itemInfo,
                          );
                          if (!preCheck.ok) {
                            setOutcomeSubmitError(preCheck.error);
                            return;
                          }

                          setSubmittingOutcome(true);
                          setOutcomeSubmitError(null);
                          setModalFeedback(null);
                          try {
                            const res = await onRecordClaimOutcome(activeClaim.id, {
                              outcome: ticketOutcomeChoice,
                              outcome_amount: ticketOutcomeChoice === 'Declined' ? '' : ticketOutcomeAmount,
                              outcome_currency: ticketOutcomeCurrency,
                              outcome_ref: ticketOutcomeRef,
                              outcome_notes: ticketOutcomeNotes,
                              replacement_po_id: ticketReplPoId || null,
                              replacement_shipment_id: ticketReplShipmentId || null,
                            });
                            if (!res.ok) {
                              setOutcomeSubmitError(res.error || 'Failed to save claim outcome. Please try again.');
                            } else {
                              setAllocShipmentDraft(ticketReplShipmentId || '');
                              setShowTicketOutcomeEditor(false);
                              setModalFeedback({
                                type: 'success',
                                message: `Final outcome "${ticketOutcomeChoice}" saved permanently and importer notified.`,
                              });
                            }
                          } finally {
                            setSubmittingOutcome(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {submittingOutcome ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Submitting...
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" /> Submit Final Outcome
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Outcome & Audit History Section */}
            {(() => {
              const claimSku =
                activeClaim.claim_sku ||
                activeClaimReplacement?.internal_sku ||
                activeClaimCredit?.internal_sku ||
                activeClaimItemInfo?.internal_sku ||
                '';
              const hasOutcomeAuditEntry = activeClaimHistory.some(
                (entry) => entry.action === 'SUPPLIER_OUTCOME_SUBMITTED',
              );
              const showFallbackOutcomeRow = Boolean(activeClaim.claim_outcome && !hasOutcomeAuditEntry);
              const totalHistoryCount = activeClaimHistory.length + (showFallbackOutcomeRow ? 1 : 0);

              return (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                    <Clock className="h-4 w-4 text-[#1D5CF0]" />
                    Outcome &amp; Audit History ({totalHistoryCount})
                  </div>
                  <div className="max-h-48 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-slate-50/70 p-3 space-y-2">
                    {showFallbackOutcomeRow && activeClaim.claim_outcome && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="font-semibold text-[#0F172A]">
                            Submitted Outcome: {activeClaim.claim_outcome}
                          </span>
                          {claimSku && (
                            <span className="rounded bg-[#F8FAFC] border border-[#E2E8F0] px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-[#334155]">
                              SKU: {claimSku}
                            </span>
                          )}
                        </div>
                        {activeClaim.claim_outcome_at && (
                          <span className="font-mono-tabular text-[11px] text-[#64748B] shrink-0">
                            {formatDateTimeInTimezone(activeClaim.claim_outcome_at, viewerTimezone)}
                          </span>
                        )}
                      </div>
                    )}
                    {activeClaimHistory.map((entry) => {
                      if (entry.action === 'SUPPLIER_OUTCOME_SUBMITTED') {
                        const savedOutcome =
                          activeClaim.claim_outcome ||
                          entry.summary.match(/submitted outcome "([^"]+)"/i)?.[1] ||
                          'Recorded';
                        return (
                          <div
                            key={entry.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="font-semibold text-[#0F172A]">
                                Submitted Outcome: {savedOutcome}
                              </span>
                              {claimSku && (
                                <span className="rounded bg-[#F8FAFC] border border-[#E2E8F0] px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-[#334155]">
                                  SKU: {claimSku}
                                </span>
                              )}
                            </div>
                            <span className="font-mono-tabular text-[11px] text-[#64748B] shrink-0">
                              {formatDateTimeInTimezone(entry.happened_at, viewerTimezone)}
                            </span>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={entry.id}
                          className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs"
                        >
                          <div className="space-y-0.5 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded bg-[#EFF6FF] border border-[#BFDBFE] px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-[#1D5CF0]">
                                {entry.action}
                              </span>
                              {claimSku && (
                                <span className="rounded bg-[#F8FAFC] border border-[#E2E8F0] px-1.5 py-0.5 font-mono-tabular text-[10px] font-medium text-[#334155]">
                                  SKU: {claimSku}
                                </span>
                              )}
                              <span className="font-semibold text-[#0F172A]">{entry.actor_name}</span>
                              <span className="text-[11px] text-[#64748B]">({entry.actor_role})</span>
                              <span className="font-mono-tabular text-[10px] text-[#94A3B8]">
                                UID: {entry.actor_id.slice(0, 12)}
                              </span>
                            </div>
                            <p className="text-[#334155]">{entry.summary}</p>
                          </div>
                          <span className="font-mono-tabular text-[11px] text-[#64748B] shrink-0">
                            {formatDateTimeInTimezone(entry.happened_at, viewerTimezone)}
                          </span>
                        </div>
                      );
                    })}
                    {totalHistoryCount === 0 && (
                      <p className="text-xs text-[#64748B] py-2 text-center">
                        No audit entries recorded for this claim yet.
                      </p>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Ticket Messages Thread */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                <MessageSquare className="h-4 w-4 text-[#1D5CF0]" />
                Ticket Discussion &amp; Media Attachments ({claimMessages.length})
              </div>

              <div className="space-y-3 max-h-80 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-slate-50/70 p-3">
                {claimMessages.map((m) => (
                  <div key={m.id} className="rounded-lg border border-[#E2E8F0] bg-white p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F172A]">{m.author_name}</span>
                      <span className="font-mono-tabular text-[11px] text-[#64748B]">
                        {formatDateTimeInTimezone(m.created_at, viewerTimezone)}
                      </span>
                    </div>
                    {m.body && <p className="text-sm text-[#0F172A]">{m.body}</p>}
                    {renderAttachmentBlock(m.attachments, activeClaim.id)}
                  </div>
                ))}
                {claimMessages.length === 0 && (
                  <p className="text-xs text-[#64748B] py-4 text-center">
                    No messages on this ticket yet. Send a message or attach photos/videos below.
                  </p>
                )}
              </div>

              {canChat && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!replyText.trim() && replyAttachments.length === 0) return;
                    onSendClaimMessage(
                      activeClaim.id,
                      replyText.trim() || `Attached ${replyAttachments.length} media file(s)`,
                      replyAttachments,
                    );
                    setReplyText('');
                    setReplyAttachments([]);
                  }}
                  className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 space-y-3"
                >
                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a reply on this claim ticket..."
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                  {replyUploadStatus && (
                    <p className="text-xs font-medium text-[#1D5CF0] font-mono-tabular">{replyUploadStatus}</p>
                  )}
                  {replyUploadError && <p className="text-xs font-medium text-red-600">{replyUploadError}</p>}
                  {renderAttachmentBlock(replyAttachments)}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9]">
                      <Paperclip className="h-3.5 w-3.5 text-[#1D5CF0]" />
                      Attach File / Image (50 MB) or Video (500 MB)
                      <input
                        type="file"
                        multiple
                        disabled={Boolean(replyUploadStatus)}
                        accept="image/*,video/*,.pdf,.xlsx,.xls,.csv,.doc,.docx"
                        onChange={(e) => {
                          void handleStageReplyFiles(e.target.files);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={Boolean(replyUploadStatus)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" /> {replyUploadStatus ? 'Uploading...' : 'Post Reply'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Image Lightbox */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 p-6"
        >
          <div className="max-w-4xl space-y-2 text-center" onClick={(e) => e.stopPropagation()}>
            <AuthorizedImage
              url={lightboxImage.url}
              recordId={activeClaim?.id}
              alt={lightboxImage.name}
              className="max-h-[80vh] rounded-lg object-contain mx-auto"
            />
            <div className="flex items-center justify-center gap-3 text-xs text-white">
              <span>{lightboxImage.name}</span>
              <AuthorizedDownloadButton
                url={lightboxImage.url}
                filename={lightboxImage.name}
                recordId={activeClaim?.id}
                className="underline cursor-pointer"
              >
                Download
              </AuthorizedDownloadButton>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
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
