import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Expand,
  ExternalLink,
  FileText,
  FileUp,
  History,
  ImageOff,
  ImagePlus,
  Layers,
  Lock,
  Package,
  Pencil,
  Plus,
  Send,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import {
  calculateLineMetrics,
  formatPlainScaled,
  moneyText,
  summarizeRFQLines,
} from '../lib/calculations';
import {
  applyResolvedRfqLineSkuForApproval,
  buildRfqAutoPopulateFromProduct,
  findProductByNormalizedSku,
  findSupplierSkuConflict,
  isNewSkuPlaceholder,
  normalizeSku,
  resolveRfqLineInternalSku,
  resolveSupplierSkuForProduct,
  type RfqLineApprovalOverride,
} from '../lib/catalogueEngine';
import { formatFileSize, triggerAuthorizedDownload, uploadFileChunked } from '../lib/fileUpload';
import { isRfqLineQuoted } from '../lib/procurementWorkflow';
import type { RFQApprovalTransferMode } from '../lib/rfqConsolidation';
import {
  classifyRfqWorkflowFlags,
  getRfqLineStatusInfo,
  getRfqQuotedTotalDisplay,
  type LinkedPoSummary,
} from '../lib/rfqViewHelpers';
import { formatCalendarDate, formatDateTimeInTimezone } from '../lib/timezone';
import type {
  ActivityEntry,
  CatalogueProduct,
  CurrencyCode,
  MediaAttachment,
  PriceHistoryEntry,
  RFQLine,
  SFRecord,
  SkuLandedCostHistoryEntry,
  Supplier,
} from '../lib/types';
import { AuthorizedImage } from './AuthorizedMedia';
import {
  EmptyState,
  SFBanner,
  SFButton,
  StatusBadge,
  SurfaceCard,
  UnderlineTabs,
} from './ui/SupplyFlowUI';

interface RFQModalProps {
  rfq: SFRecord | null;
  suppliers: Supplier[];
  catalogue: CatalogueProduct[];
  priceHistory: PriceHistoryEntry[];
  skuLandedCostHistory?: SkuLandedCostHistoryEntry[];
  transferredPoRefByLineId?: Map<string, string>;
  linkedPos?: LinkedPoSummary[];
  activity?: ActivityEntry[];
  viewerTimezone?: string;
  isStaff: boolean;
  canWrite: boolean;
  canApprove: boolean;
  canQuote: boolean;
  currentUserName: string;
  onClose: () => void;
  onOpenPO?: (poId: string) => void;
  onOpenConsolidator?: () => void;
  onSaveRFQ: (rfqData: {
    id?: string;
    reference: string;
    title: string;
    supplier_id: string;
    currency: CurrencyCode;
    due: string;
    details: string;
    status: string;
    lines: RFQLine[];
  }) => void;
  onApproveLines: (
    rfqId: string,
    lineIds: string[],
    decision: 'Approved' | 'Rejected' | 'Negotiate',
    negotiationNote?: string,
    transferMode?: RFQApprovalTransferMode,
    lineOverridesById?: Record<string, RfqLineApprovalOverride>,
  ) => void;
}

type RFQDetailTab = 'lines' | 'details';

export const RFQModal: React.FC<RFQModalProps> = ({
  rfq,
  suppliers,
  catalogue,
  priceHistory,
  skuLandedCostHistory = [],
  transferredPoRefByLineId,
  linkedPos = [],
  activity = [],
  viewerTimezone,
  isStaff,
  canWrite,
  canApprove,
  canQuote,
  currentUserName,
  onClose,
  onOpenPO,
  onOpenConsolidator,
  onSaveRFQ,
  onApproveLines,
}) => {
  const [reference, setReference] = useState(
    rfq?.reference || `RFQ-2026-${Math.floor(210 + Math.random() * 80)}`,
  );
  const [title, setTitle] = useState(rfq?.title || '');
  const [supplierId, setSupplierId] = useState(rfq?.supplier_id || suppliers[0]?.id || '');
  const [currency, setCurrency] = useState<CurrencyCode>(rfq?.currency || 'USD');
  const [due, setDue] = useState(rfq?.due || '');
  const [details, setDetails] = useState(rfq?.details || '');
  const [lines, setLines] = useState<RFQLine[]>(
    rfq?.rfq_lines?.length
      ? rfq.rfq_lines.map((l) => ({ ...l }))
      : [
          {
            id: `rfql-${Date.now()}`,
            internal_sku: '',
            supplier_sku: '',
            description: '',
            quantity: '100',
            unit: 'pcs',
            target: '',
            price: '',
            units_per_carton: 10,
            carton_cbm: '0.0400',
            carton_gross_kg: '12.00',
            carton_net_kg: '10.80',
            approval_status: 'Pending',
          },
        ],
  );
  const [activeTab, setActiveTab] = useState<RFQDetailTab>('lines');
  const [activeLineIndex, setActiveLineIndex] = useState<number>(0);
  const [isEditingMeta, setIsEditingMeta] = useState<boolean>(!rfq);
  const [selectedLineIds, setSelectedLineIds] = useState<Set<string>>(new Set());
  const [activeSuggestIndex, setActiveSuggestIndex] = useState<number | null>(null);
  const [negotiateNoteInput, setNegotiateNoteInput] = useState('');
  const [imageError, setImageError] = useState('');
  const [skuError, setSkuError] = useState('');
  const [editedInternalSkuLineIds, setEditedInternalSkuLineIds] = useState<Set<string>>(new Set());
  const internalSkuInputRefs = React.useRef<Record<string, HTMLInputElement | null>>({});

  const originalPlaceholderLineIds = useMemo(() => {
    const ids = new Set<string>();
    for (const l of rfq?.rfq_lines || []) {
      if (isNewSkuPlaceholder(l.internal_sku)) {
        ids.add(l.id);
      }
    }
    return ids;
  }, [rfq?.id, rfq?.updated_at, rfq?.rfq_lines]);

  React.useEffect(() => {
    if (rfq) {
      setReference(rfq.reference);
      setTitle(rfq.title);
      setSupplierId(rfq.supplier_id);
      setCurrency(rfq.currency);
      setDue(rfq.due || '');
      setDetails(rfq.details || '');
      if (rfq.rfq_lines?.length) {
        setLines(rfq.rfq_lines.map((l) => ({ ...l })));
      }
      setIsEditingMeta(false);
    } else {
      setIsEditingMeta(true);
    }
    setPhotoUnavailableByLineId({});
    setEditedInternalSkuLineIds(new Set());
    setSkuError('');
    setImageError('');
    setActiveLineIndex(0);
  }, [rfq?.id, rfq?.updated_at]);

  // Keep activeLineIndex within bounds if lines change
  const safeActiveIndex = Math.min(Math.max(0, activeLineIndex), Math.max(0, lines.length - 1));
  const activeLine = lines[safeActiveIndex] || null;

  const rfqLocked = Boolean(rfq && ['Closed', 'Cancelled', 'Converted'].includes(rfq.status));
  const requestEditable = isStaff && canWrite && (!rfq || !rfqLocked);
  const quoteEditable = !isStaff && canQuote && Boolean(rfq) && !rfqLocked;
  const isReadOnlyViewer = !requestEditable && !quoteEditable;

  const isLineTransferred = (line: RFQLine) =>
    Boolean(line.consolidated_po_id) || Boolean(transferredPoRefByLineId?.has(line.id));

  const getLinePoRef = (line: RFQLine) =>
    transferredPoRefByLineId?.get(line.id) || (line.consolidated_po_id ? 'PO' : undefined);

  const transferredLineIdSet = useMemo(() => {
    const set = new Set<string>();
    if (transferredPoRefByLineId) {
      for (const k of transferredPoRefByLineId.keys()) set.add(k);
    }
    for (const l of lines) {
      if (l.consolidated_po_id) set.add(l.id);
    }
    return set;
  }, [lines, transferredPoRefByLineId]);

  const selectableLines = useMemo(
    () => lines.filter((l) => !isLineTransferred(l)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, transferredPoRefByLineId],
  );

  const heldCount = useMemo(
    () => lines.filter((l) => l.approval_status === 'Approved' && !isLineTransferred(l)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, transferredPoRefByLineId],
  );

  const movedCount = useMemo(
    () => lines.filter((l) => isLineTransferred(l)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, transferredPoRefByLineId],
  );

  const activeSelectedIds = useMemo(() => {
    const selectableIdSet = new Set(selectableLines.map((l) => l.id));
    return [...selectedLineIds].filter((id) => selectableIdSet.has(id));
  }, [selectedLineIds, selectableLines]);

  const workflowFlags = useMemo(() => {
    if (!rfq) {
      return {
        displayStatus: 'Draft',
        isConverted: false,
        needsSupplierQuote: false,
        needsImporterApproval: false,
        readyToConsolidate: false,
      };
    }
    return classifyRfqWorkflowFlags(
      { ...rfq, rfq_lines: lines },
      transferredLineIdSet,
    );
  }, [rfq, lines, transferredLineIdSet]);

  const supplierNameDisplay = useMemo(() => {
    const found = suppliers.find((s) => s.id === supplierId);
    return found?.name || rfq?.supplier_id || 'Unassigned supplier';
  }, [suppliers, supplierId, rfq?.supplier_id]);

  const rfqAuditEntries = useMemo(() => {
    if (!rfq) return [];
    return activity
      .filter((a) => a.entity_id === rfq.id || (rfq.reference && a.entity_ref === rfq.reference))
      .sort((a, b) => Date.parse(b.happened_at || '') - Date.parse(a.happened_at || ''));
  }, [activity, rfq]);

  const findMatchedProduct = (line: RFQLine): CatalogueProduct | undefined => {
    if (line.product_id) {
      const byId = catalogue.find((p) => p.id === line.product_id);
      if (byId) return byId;
    }
    if (isNewSkuPlaceholder(line.internal_sku)) return undefined;
    return findProductByNormalizedSku(catalogue, line.internal_sku);
  };

  const isNewProductLine = (line: RFQLine) => !findMatchedProduct(line);

  const isNewSupplierForExistingProduct = (line: RFQLine) => {
    const matched = findMatchedProduct(line);
    if (!matched || !supplierId) return false;
    return !resolveSupplierSkuForProduct(matched, supplierId);
  };

  const summary = useMemo(() => summarizeRFQLines(lines), [lines]);
  const quotedTotalDisplay = useMemo(
    () =>
      getRfqQuotedTotalDisplay({
        id: rfq?.id || 'draft',
        kind: 'RFQ',
        reference,
        title,
        supplier_id: supplierId,
        currency,
        amount: '0',
        status: rfq?.status || 'Draft',
        progress: rfq?.progress ?? 0,
        created_at: rfq?.created_at || '',
        updated_at: rfq?.updated_at || '',
        rfq_lines: lines,
      }),
    [rfq?.id, rfq?.status, rfq?.progress, rfq?.created_at, rfq?.updated_at, reference, title, supplierId, currency, lines],
  );

  const [uploadingPhotoIdx, setUploadingPhotoIdx] = useState<number | null>(null);
  const [uploadingDocIdx, setUploadingDocIdx] = useState<number | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{ label: string; photo: MediaAttachment } | null>(null);
  const [photoUnavailableByLineId, setPhotoUnavailableByLineId] = useState<Record<string, boolean>>({});
  const [downloadingPhotoLineId, setDownloadingPhotoLineId] = useState<string | null>(null);

  const handleProductImageUpload = async (index: number, file: File | undefined) => {
    setImageError('');
    if (!file) return;
    setUploadingPhotoIdx(index);
    try {
      const uploaded = await uploadFileChunked(file, undefined, {
        jpegPngOnly: true,
        supplierId: supplierId || rfq?.supplier_id || null,
        recordId: rfq?.id || null,
        scope: 'rfq',
      });
      const attachment: MediaAttachment = {
        id: `rfq-img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: uploaded.filename,
        mime_type: uploaded.mime_type,
        kind: 'image',
        size_bytes: uploaded.size_bytes,
        url: uploaded.url,
      };
      const lineId = lines[index]?.id;
      if (lineId) {
        setPhotoUnavailableByLineId((prev) => ({ ...prev, [lineId]: false }));
      }
      updateLine(index, { product_image: attachment });
    } catch (err) {
      setImageError(err instanceof Error ? err.message : `Could not upload "${file.name}".`);
    } finally {
      setUploadingPhotoIdx(null);
    }
  };

  const handleSupportingDocUpload = async (index: number, file: File | undefined) => {
    setImageError('');
    if (!file) return;
    setUploadingDocIdx(index);
    try {
      const uploaded = await uploadFileChunked(file, undefined, {
        supplierId: supplierId || rfq?.supplier_id || null,
        recordId: rfq?.id || null,
        scope: 'rfq',
      });
      const attachment: MediaAttachment = {
        id: `rfq-doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: uploaded.filename,
        mime_type: uploaded.mime_type,
        kind: uploaded.mime_type.startsWith('image/') ? 'image' : 'file',
        size_bytes: uploaded.size_bytes,
        url: uploaded.url,
      };
      const existingDocs = lines[index]?.supporting_docs || [];
      updateLine(index, { supporting_docs: [...existingDocs.slice(0, 4), attachment] });
    } catch (err) {
      setImageError(err instanceof Error ? err.message : `Could not upload "${file.name}".`);
    } finally {
      setUploadingDocIdx(null);
    }
  };

  const handleDownloadLinePhoto = async (lineId: string, photo: MediaAttachment) => {
    setImageError('');
    setDownloadingPhotoLineId(lineId);
    try {
      await triggerAuthorizedDownload(photo.url, photo.name, { recordId: rfq?.id || null });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Image unavailable — ask the importer to re-upload.';
      if (msg.toLowerCase().includes('unavailable') || msg.toLowerCase().includes('missing')) {
        setPhotoUnavailableByLineId((prev) => ({ ...prev, [lineId]: true }));
      }
      setImageError(msg);
    } finally {
      setDownloadingPhotoLineId(null);
    }
  };

  const findPreviousPrice = (sku: string) => {
    const clean = normalizeSku(sku);
    if (!clean) return null;
    const matches = priceHistory
      .filter((h) => normalizeSku(h.internal_sku) === clean && h.source_type === 'PO' && h.confirmed_po !== false)
      .sort((a, b) => new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime());
    if (matches.length > 0) return matches[0];
    return priceHistory.find((h) => normalizeSku(h.internal_sku) === clean && h.source_type === 'Catalogue') || null;
  };

  const getLatestLandedCostForSku = (sku: string): SkuLandedCostHistoryEntry | null => {
    if (!isStaff) return null;
    const clean = normalizeSku(sku);
    if (!clean) return null;
    const hits = skuLandedCostHistory
      .filter((h) => normalizeSku(h.internal_sku) === clean)
      .sort((a, b) => new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime());
    return hits[0] || null;
  };

  const getSuggestions = (term: string) => {
    const q = term.trim().toLowerCase();
    if (!q) return [];
    return catalogue
      .filter((p) => {
        if (p.status === 'Archived') return false;
        if (!isStaff && p.supplier_id !== supplierId && !(p.supplier_ids || []).includes(supplierId)) return false;
        const mappedSkus = (p.supplier_sku_mappings || []).map((m) => m.supplier_sku);
        return [p.internal_sku, p.supplier_sku, p.name, p.category, ...mappedSkus].some((v) =>
          String(v || '').toLowerCase().includes(q),
        );
      })
      .slice(0, 8);
  };

  const applyCatalogueMatch = (index: number, product: CatalogueProduct) => {
    const prev = findPreviousPrice(product.internal_sku);
    const auto = buildRfqAutoPopulateFromProduct({
      product,
      selectedSupplierId: supplierId,
      suppliers,
      skuLandedCostHistory: isStaff ? skuLandedCostHistory : [],
      isStaff,
    });
    setLines((prevLines) =>
      prevLines.map((line, idx) =>
        idx === index
          ? {
              ...line,
              product_id: auto.product_id,
              internal_sku: auto.internal_sku,
              supplier_sku: auto.supplier_sku || line.supplier_sku,
              description: auto.description,
              specifications: auto.specifications || line.specifications,
              unit: auto.unit,
              units_per_carton: auto.units_per_carton,
              carton_dimensions: auto.carton_dimensions || line.carton_dimensions,
              carton_cbm: auto.carton_cbm,
              carton_gross_kg: auto.carton_gross_kg,
              carton_net_kg: auto.carton_net_kg,
              lead_time: auto.lead_time || line.lead_time,
              moq: auto.moq || line.moq,
              hs_code: auto.hs_code || line.hs_code,
              country_of_origin: auto.country_of_origin || line.country_of_origin,
              product_image: auto.product_image || line.product_image || null,
              previous_unit_price: prev?.unit_price || auto.previous_unit_price,
              previous_price_ref: prev?.source_ref || auto.previous_price_ref,
              target: isStaff && !line.target ? prev?.unit_price || auto.previous_unit_price : line.target,
            }
          : line,
      ),
    );
    const linkedLineId = lines[index]?.id;
    if (linkedLineId) {
      setEditedInternalSkuLineIds((prev) => {
        const next = new Set(prev);
        next.add(linkedLineId);
        return next;
      });
    }
    setSkuError('');
    setActiveSuggestIndex(null);
  };

  const updateLine = (index: number, patch: Partial<RFQLine>) => {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  };

  const addLine = () => {
    const nextIdx = lines.length;
    setLines((prev) => [
      ...prev,
      {
        id: `rfql-${Date.now()}-${prev.length + 1}`,
        internal_sku: '',
        supplier_sku: '',
        description: '',
        quantity: '50',
        unit: 'pcs',
        target: '',
        price: '',
        units_per_carton: 10,
        carton_cbm: '0.0400',
        carton_gross_kg: '12.00',
        carton_net_kg: '10.80',
        approval_status: 'Pending',
      },
    ]);
    setActiveLineIndex(nextIdx);
  };

  const removeLine = (index: number) => {
    if (lines.length <= 1) return;
    const removed = lines[index];
    setLines((prev) => prev.filter((_, i) => i !== index));
    if (removed) {
      setSelectedLineIds((prev) => {
        const next = new Set(prev);
        next.delete(removed.id);
        return next;
      });
    }
    setActiveLineIndex((curr) => Math.max(0, Math.min(curr, lines.length - 2)));
  };

  const toggleSelectLine = (line: RFQLine) => {
    if (isLineTransferred(line)) return;
    const next = new Set(selectedLineIds);
    if (next.has(line.id)) next.delete(line.id);
    else next.add(line.id);
    setSelectedLineIds(next);
  };

  const toggleSelectAllAvailable = () => {
    if (activeSelectedIds.length === selectableLines.length) {
      setSelectedLineIds(new Set());
    } else {
      setSelectedLineIds(new Set(selectableLines.map((l) => l.id)));
    }
  };

  const buildApprovalLineOverrides = (
    targetIds: string[],
  ):
    | {
        ok: true;
        resolvedById: Map<string, RFQLine>;
        overridesById: Record<string, RfqLineApprovalOverride>;
      }
    | {
        ok: false;
        error: string;
      } => {
    const resolvedById = new Map<string, RFQLine>();
    const overridesById: Record<string, RfqLineApprovalOverride> = {};

    for (const id of targetIds) {
      const line = lines.find((l) => l.id === id);
      if (!line || isLineTransferred(line)) continue;
      const startedAsPlaceholder =
        originalPlaceholderLineIds.has(line.id) || isNewSkuPlaceholder(line.internal_sku);
      const res = applyResolvedRfqLineSkuForApproval(line, catalogue, undefined, startedAsPlaceholder);
      if (!res.ok) {
        return { ok: false, error: res.error };
      }
      resolvedById.set(id, res.line);
      overridesById[id] = {
        internal_sku: res.line.internal_sku,
        product_id: res.line.product_id ?? null,
        description: res.line.description,
        supplier_sku: res.line.supplier_sku,
        unit: res.line.unit,
        units_per_carton: res.line.units_per_carton,
        carton_cbm: res.line.carton_cbm,
        carton_gross_kg: res.line.carton_gross_kg,
        carton_net_kg: res.line.carton_net_kg,
        carton_dimensions: res.line.carton_dimensions,
        hs_code: res.line.hs_code,
        country_of_origin: res.line.country_of_origin,
        specifications: res.line.specifications,
      };
    }

    return { ok: true, resolvedById, overridesById };
  };

  const handleBulkDecision = (
    decision: 'Approved' | 'Rejected' | 'Negotiate',
    transferMode: RFQApprovalTransferMode = 'immediate',
  ) => {
    setSkuError('');
    const ids = activeSelectedIds;
    if (!ids.length) return;
    let overridesById: Record<string, RfqLineApprovalOverride> | undefined;
    let resolvedById: Map<string, RFQLine> | undefined;
    if (decision === 'Approved') {
      const unquoted = lines.filter((l) => ids.includes(l.id) && !isRfqLineQuoted(l));
      if (unquoted.length > 0) {
        setSkuError(
          `Cannot approve ${unquoted.length} unquoted line(s) (${unquoted.map((u) => u.internal_sku || u.description).join(', ')}). Supplier must submit a valid unit price before approval or PO transfer.`,
        );
        return;
      }
      const skuCheck = buildApprovalLineOverrides(ids);
      if (!skuCheck.ok) {
        setSkuError(skuCheck.error);
        return;
      }
      overridesById = skuCheck.overridesById;
      resolvedById = skuCheck.resolvedById;
    }
    setLines((prev) =>
      prev.map((l) =>
        ids.includes(l.id) && !isLineTransferred(l)
          ? {
              ...(resolvedById?.get(l.id) || l),
              approval_status: decision,
              approved_qty: decision === 'Approved' ? l.approved_qty || l.quantity : undefined,
              approved_by: currentUserName,
              approved_at: new Date().toISOString(),
              negotiation_note:
                decision === 'Negotiate'
                  ? negotiateNoteInput.trim() || l.negotiation_note
                  : l.negotiation_note,
            }
          : l,
      ),
    );
    if (rfq?.id) {
      onApproveLines(
        rfq.id,
        ids,
        decision,
        decision === 'Negotiate' ? negotiateNoteInput.trim() : undefined,
        decision === 'Approved' ? transferMode : undefined,
        overridesById,
      );
    }
    setSelectedLineIds(new Set());
  };

  const handleSingleDecision = (
    line: RFQLine,
    decision: 'Approved' | 'Rejected' | 'Negotiate',
    transferMode: RFQApprovalTransferMode = 'immediate',
  ) => {
    setSkuError('');
    if (isLineTransferred(line)) return;
    let overridesById: Record<string, RfqLineApprovalOverride> | undefined;
    let resolvedLine: RFQLine = line;
    if (decision === 'Approved') {
      if (!isRfqLineQuoted(line)) {
        setSkuError(
          `Cannot approve "${line.internal_sku || line.description}": supplier has not submitted a quoted unit price yet.`,
        );
        return;
      }
      const skuCheck = buildApprovalLineOverrides([line.id]);
      if (!skuCheck.ok) {
        setSkuError(skuCheck.error);
        return;
      }
      overridesById = skuCheck.overridesById;
      resolvedLine = skuCheck.resolvedById.get(line.id) || line;
    }
    setLines((prev) =>
      prev.map((l) =>
        l.id === line.id && !isLineTransferred(l)
          ? {
              ...resolvedLine,
              approval_status: decision,
              approved_qty: decision === 'Approved' ? l.approved_qty || l.quantity : undefined,
              approved_by: currentUserName,
              approved_at: new Date().toISOString(),
              negotiation_note:
                decision === 'Negotiate'
                  ? negotiateNoteInput.trim() || l.negotiation_note
                  : l.negotiation_note,
            }
          : l,
      ),
    );
    if (rfq?.id) {
      onApproveLines(
        rfq.id,
        [line.id],
        decision,
        decision === 'Negotiate' ? negotiateNoteInput.trim() : undefined,
        decision === 'Approved' ? transferMode : undefined,
        overridesById,
      );
    }
  };

  const submitRfqWithStatus = (saveAsDraft: boolean) => {
    setSkuError('');
    if (!reference.trim() || !title.trim()) {
      setSkuError('RFQ Reference and RFQ Title are required.');
      return;
    }
    if (quoteEditable && !saveAsDraft) {
      const missingIdx = lines.findIndex((l) => isNewProductLine(l) && !String(l.supplier_sku || '').trim());
      if (missingIdx !== -1) {
        const missingLine = lines[missingIdx];
        setActiveLineIndex(missingIdx);
        setActiveTab('lines');
        setSkuError(
          `Line ${missingIdx + 1} (${missingLine.description || missingLine.internal_sku || 'New Product'}) is a new product — please enter your Supplier SKU before submitting your quotation.`,
        );
        return;
      }
      const placeholderSupIdx = lines.findIndex((l) => isNewSkuPlaceholder(l.supplier_sku));
      if (placeholderSupIdx !== -1) {
        setActiveLineIndex(placeholderSupIdx);
        setActiveTab('lines');
        setSkuError(
          `Line ${placeholderSupIdx + 1}: Supplier SKU cannot be a placeholder ("new" / "New SKU"). Please enter your actual factory/supplier SKU.`,
        );
        return;
      }
      const anyPriced = lines.some((l) => isRfqLineQuoted(l));
      if (!anyPriced) {
        setSkuError(
          'Enter at least one valid unit price (> 0) before submitting your quotation, or use Save Quote Draft.',
        );
        return;
      }
    }
    const normalizedLines = lines.map((l) => ({
      ...l,
      internal_sku: l.internal_sku.trim(),
      supplier_sku: (l.supplier_sku || '').trim(),
    }));
    const submittedLines =
      quoteEditable && !saveAsDraft
        ? normalizedLines.map((l) =>
            l.approval_status === 'Negotiate' && isRfqLineQuoted(l)
              ? { ...l, approval_status: 'Pending' as const }
              : l,
          )
        : normalizedLines;

    const targetStatus = quoteEditable
      ? saveAsDraft
        ? rfq?.status || 'Awaiting Quotation'
        : 'Quotation Submitted'
      : saveAsDraft
      ? 'Draft'
      : 'Awaiting Quotation';

    onSaveRFQ({
      id: rfq?.id,
      reference: reference.trim(),
      title: title.trim(),
      supplier_id: supplierId,
      currency,
      due,
      details,
      status: targetStatus,
      lines: submittedLines,
    });
  };

  // Precompute active line inspection helpers
  const activeLineTransferred = activeLine ? isLineTransferred(activeLine) : false;
  const activeLinePoRef = activeLine ? getLinePoRef(activeLine) : undefined;
  const activeLineEditable = Boolean(activeLine && !activeLineTransferred && (requestEditable || quoteEditable));
  const activeLineCanEditRequest = Boolean(activeLine && !activeLineTransferred && requestEditable);
  const activeLineCanEditQuote = Boolean(activeLine && !activeLineTransferred && quoteEditable);
  const activeLineStatusInfo = activeLine
    ? getRfqLineStatusInfo(activeLine, activeLinePoRef)
    : null;
  const activeLineMetrics = activeLine
    ? calculateLineMetrics({
        quantity: activeLine.quantity,
        unit_price: activeLine.price || '0',
        units_per_carton: activeLine.units_per_carton || 1,
        carton_cbm: activeLine.carton_cbm || '0',
        carton_gross_kg: activeLine.carton_gross_kg || '0',
        carton_net_kg: activeLine.carton_net_kg || '0',
      })
    : null;

  const activeLineMatchedProduct = activeLine ? findMatchedProduct(activeLine) : undefined;
  const activeLineIsNewProduct = activeLine ? !activeLineMatchedProduct : false;
  const activeLineIsNewSupplier = activeLine ? isNewSupplierForExistingProduct(activeLine) : false;
  const activeLinePrevPrice = activeLine ? findPreviousPrice(activeLine.internal_sku) : null;
  const activeLineLandedCost =
    isStaff && activeLine ? getLatestLandedCostForSku(activeLine.internal_sku) : null;

  const activeLineSkuResolution =
    isStaff && activeLine
      ? resolveRfqLineInternalSku({
          line: activeLine,
          catalogue,
          startedAsPlaceholder:
            originalPlaceholderLineIds.has(activeLine.id) || isNewSkuPlaceholder(activeLine.internal_sku),
        })
      : null;

  const activeLineConflict =
    isStaff && activeLine && !activeLineTransferred
      ? activeLineSkuResolution?.conflictingCatalogueProduct ||
        (isNewSkuPlaceholder(activeLine.internal_sku) && activeLine.supplier_sku?.trim()
          ? findSupplierSkuConflict(
              catalogue,
              supplierId,
              activeLine.supplier_sku,
              activeLine.internal_sku,
              activeLine.product_id || undefined,
            )?.conflictingProduct || null
          : null)
      : null;

  const activeLineProposedSku =
    isStaff &&
    activeLine &&
    !activeLineTransferred &&
    activeLineSkuResolution?.isProposedFromSupplier
      ? activeLineSkuResolution.proposedInternalSku
      : undefined;

  const activeLineHasEditedSku = activeLine ? editedInternalSkuLineIds.has(activeLine.id) : false;
  const activeLineSuggestions =
    activeLineCanEditRequest && activeSuggestIndex === safeActiveIndex && activeLine
      ? getSuggestions(activeLine.internal_sku || activeLine.description)
      : [];

  const headerSubtitle = isStaff
    ? canWrite || canApprove
      ? 'Importer manages Internal SKUs; Supplier enters Supplier SKUs (required for new products) and unit quotes.'
      : 'Read-only view of this RFQ, supplier quotations, packaging specifications, and linked Purchase Orders.'
    : canQuote
    ? 'Enter Supplier SKUs (required for new products), unit quotes, packaging, and lead times, then submit your quotation.'
    : 'Read-only view of this RFQ assigned to your company.';

  return (
    <div className="space-y-5">
      {/* Top Breadcrumb + Header Bar */}
      <div className="space-y-2.5">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#475569] hover:text-[#1660F6] transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to RFQs</span>
        </button>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[22px] sm:text-[24px] leading-tight font-bold tracking-tight text-[#0F172A]">
                {rfq ? (
                  <>
                    <span className="font-mono-tabular">RFQ {reference}</span>
                    {title ? (
                      <>
                        <span className="mx-2 font-normal text-[#CBD5E1]">|</span>
                        <span>{title}</span>
                      </>
                    ) : null}
                  </>
                ) : (
                  'New Request for Quotation'
                )}
              </h1>
              <StatusBadge status={workflowFlags.displayStatus} />
              {isReadOnlyViewer && rfq && !rfqLocked && (
                <span className="inline-flex items-center gap-1 rounded-md bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#475569]">
                  <Lock className="h-3 w-3" /> Read-only
                </span>
              )}
            </div>
            <p className="text-xs sm:text-[13px] text-[#64748B]">{headerSubtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {linkedPos.length > 0 && onOpenPO && (
              <>
                <SFButton variant="primary" onClick={() => onOpenPO(linkedPos[0].id)}>
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>View {linkedPos[0].reference}</span>
                </SFButton>
                {linkedPos.slice(1, 3).map((po) => (
                  <SFButton
                    key={po.id}
                    variant="outlineBlue"
                    onClick={() => onOpenPO(po.id)}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>{po.reference}</span>
                  </SFButton>
                ))}
              </>
            )}

            {isStaff && canApprove && heldCount > 0 && onOpenConsolidator && (
              <SFButton variant="outlineBlue" onClick={onOpenConsolidator}>
                <Layers className="h-3.5 w-3.5" />
                <span>Consolidate Held ({heldCount})</span>
              </SFButton>
            )}

            {quoteEditable && (
              <SFButton variant="primary" onClick={() => submitRfqWithStatus(false)}>
                <Send className="h-3.5 w-3.5" />
                <span>Submit Quote</span>
              </SFButton>
            )}

            {rfq && isStaff && canWrite && (
              <SFButton
                variant="secondary"
                disabled={rfqLocked}
                title={rfqLocked ? 'Converted or closed RFQs cannot be edited' : 'Edit RFQ header details'}
                onClick={() => {
                  setActiveTab('details');
                  setIsEditingMeta(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Edit RFQ</span>
              </SFButton>
            )}
          </div>
        </div>
      </div>

      {/* 4-Column Metadata Card (Existing RFQ) OR Inline Header Editor (New RFQ) */}
      {rfq && !isEditingMeta ? (
        <SurfaceCard className="px-5 py-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#64748B]">Supplier</div>
              <div className="mt-0.5 text-sm font-semibold text-[#0F172A] truncate">
                {supplierNameDisplay}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#64748B]">Currency</div>
              <div className="mt-0.5 text-sm font-semibold font-mono-tabular text-[#0F172A]">
                {currency}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#64748B]">Respond By</div>
              <div className="mt-0.5 text-sm font-semibold font-mono-tabular text-[#0F172A]">
                {formatCalendarDate(due)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#64748B]">Status</div>
              <div className="mt-1">
                <StatusBadge status={workflowFlags.displayStatus} />
              </div>
            </div>
          </div>
        </SurfaceCard>
      ) : (
        <SurfaceCard className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A]">
                {rfq ? 'Edit RFQ Details' : 'RFQ Header Information'}
              </h2>
              <p className="text-xs text-[#64748B]">
                Assign supplier, quotation currency, and response deadline.
              </p>
            </div>
            {rfq && (
              <SFButton variant="ghost" size="sm" onClick={() => setIsEditingMeta(false)}>
                Done Editing Header
              </SFButton>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                RFQ Reference *
              </label>
              <input
                disabled={!requestEditable}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="RFQ-2026-225"
                className="w-full rounded-lg border border-[#D5DFEC] bg-white px-3 py-2 text-xs font-mono-tabular text-[#0F172A] disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                RFQ Title *
              </label>
              <input
                disabled={!requestEditable}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Q3 Fitness Equipment Restock"
                className="w-full rounded-lg border border-[#D5DFEC] bg-white px-3 py-2 text-xs text-[#0F172A] disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Supplier *
              </label>
              <select
                disabled={!requestEditable}
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full rounded-lg border border-[#D5DFEC] bg-white px-3 py-2 text-xs text-[#0F172A] disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Currency
                </label>
                <select
                  disabled={!requestEditable}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                  className="w-full rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-2 text-xs font-mono-tabular text-[#0F172A] disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
                >
                  <option value="USD">USD</option>
                  <option value="NZD">NZD</option>
                  <option value="CNY">CNY</option>
                  <option value="EUR">EUR</option>
                  <option value="AUD">AUD</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Respond By
                </label>
                <input
                  type="date"
                  disabled={!requestEditable}
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                  className="w-full rounded-lg border border-[#D5DFEC] bg-white px-2 py-2 text-xs font-mono-tabular text-[#0F172A] disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
                />
              </div>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#475569] mb-1">
              Request Instructions / Notes
            </label>
            <textarea
              rows={2}
              disabled={!requestEditable}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Packaging expectations, target shipment window, Incoterms, or special instructions..."
              className="w-full rounded-lg border border-[#D5DFEC] bg-white px-3 py-2 text-xs text-[#0F172A] disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
            />
          </div>
        </SurfaceCard>
      )}

      {/* Alerts / Validation Errors */}
      {skuError && (
        <SFBanner tone="error" title="Action required" onDismiss={() => setSkuError('')}>
          {skuError}
        </SFBanner>
      )}
      {imageError && (
        <SFBanner tone="warning" title="Attachment notice" onDismiss={() => setImageError('')}>
          {imageError}
        </SFBanner>
      )}

      {/* Tabs: Line Items | RFQ Details */}
      <UnderlineTabs<RFQDetailTab>
        activeKey={activeTab}
        onChange={setActiveTab}
        tabs={[
          { key: 'lines', label: 'Line Items', count: lines.length },
          {
            key: 'details',
            label: 'RFQ Details',
            count: rfqAuditEntries.length > 0 ? rfqAuditEntries.length : undefined,
          },
        ]}
        rightSlot={
          activeTab === 'lines' && requestEditable ? (
            <SFButton variant="outlineBlue" size="sm" onClick={addLine}>
              <Plus className="h-3.5 w-3.5" /> Add Product Line
            </SFButton>
          ) : undefined
        }
      />

      {/* TAB 1: LINE ITEMS */}
      {activeTab === 'lines' && (
        <div className="space-y-4">
          {/* Bulk Approval & Consolidation Bar (Importer Approvers) */}
          {isStaff && canApprove && rfq && selectableLines.length > 0 && (
            <SurfaceCard className="px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={toggleSelectAllAvailable}
                    className="inline-flex items-center gap-1.5 font-semibold text-[#1660F6] hover:underline cursor-pointer"
                  >
                    {activeSelectedIds.length === selectableLines.length
                      ? 'Clear selection'
                      : `Select all eligible (${selectableLines.length})`}
                  </button>
                  <span className="font-mono-tabular font-semibold text-[#0F172A]">
                    {activeSelectedIds.length} selected
                  </span>
                  <span className="text-[#CBD5E1]">·</span>
                  <span className="text-[#64748B] font-mono-tabular">
                    {heldCount} held · {movedCount} moved to PO
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={negotiateNoteInput}
                    onChange={(e) => setNegotiateNoteInput(e.target.value)}
                    placeholder="Negotiation note (optional)..."
                    className="w-48 sm:w-56 rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
                  />
                  <SFButton
                    size="sm"
                    variant="outlineBlue"
                    disabled={activeSelectedIds.length === 0}
                    onClick={() => handleBulkDecision('Approved', 'hold')}
                  >
                    <Layers className="h-3.5 w-3.5" />
                    <span>Approve for Consolidation ({activeSelectedIds.length})</span>
                  </SFButton>
                  <SFButton
                    size="sm"
                    variant="primary"
                    disabled={activeSelectedIds.length === 0}
                    onClick={() => handleBulkDecision('Approved', 'immediate')}
                  >
                    <ShoppingCart className="h-3.5 w-3.5" />
                    <span>Approve & Move to PO ({activeSelectedIds.length})</span>
                  </SFButton>
                  <SFButton
                    size="sm"
                    variant="secondary"
                    disabled={activeSelectedIds.length === 0}
                    onClick={() => handleBulkDecision('Negotiate')}
                  >
                    Negotiate
                  </SFButton>
                  <SFButton
                    size="sm"
                    variant="subtleDanger"
                    disabled={activeSelectedIds.length === 0}
                    onClick={() => handleBulkDecision('Rejected')}
                  >
                    Reject
                  </SFButton>
                </div>
              </div>
            </SurfaceCard>
          )}

          {/* Compact Line Items Table */}
          <SurfaceCard>
            <div className="sf-table-scroll">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr>
                    {isStaff && canApprove && rfq && (
                      <th className="w-10 px-4 py-3">
                        <input
                          type="checkbox"
                          aria-label="Select all eligible RFQ lines"
                          checked={
                            selectableLines.length > 0 &&
                            activeSelectedIds.length === selectableLines.length
                          }
                          disabled={selectableLines.length === 0}
                          onChange={toggleSelectAllAvailable}
                          className="h-4 w-4 rounded border-[#CBD5E1] text-[#1660F6] cursor-pointer disabled:opacity-40"
                        />
                      </th>
                    )}
                    <th className="px-4 py-3">Product / SKU</th>
                    <th className="px-4 py-3">Internal SKU</th>
                    <th className="px-4 py-3">Supplier SKU</th>
                    <th className="px-4 py-3 text-right">Qty</th>
                    <th className="px-4 py-3 text-right">Unit Quote</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, idx) => {
                    const transferred = isLineTransferred(line);
                    const poRef = getLinePoRef(line);
                    const statusInfo = getRfqLineStatusInfo(line, poRef);
                    const quoted = isRfqLineQuoted(line);
                    const metrics = calculateLineMetrics({
                      quantity: line.quantity,
                      unit_price: line.price || '0',
                      units_per_carton: line.units_per_carton || 1,
                      carton_cbm: line.carton_cbm || '0',
                      carton_gross_kg: line.carton_gross_kg || '0',
                      carton_net_kg: line.carton_net_kg || '0',
                    });
                    const isFocused = idx === safeActiveIndex;
                    const rowResolution = isStaff
                      ? resolveRfqLineInternalSku({
                          line,
                          catalogue,
                          startedAsPlaceholder:
                            originalPlaceholderLineIds.has(line.id) || isNewSkuPlaceholder(line.internal_sku),
                        })
                      : null;
                    const rowProposedSku =
                      isStaff && !transferred && rowResolution?.isProposedFromSupplier
                        ? rowResolution.proposedInternalSku
                        : undefined;
                    const rowHasConflict =
                      isStaff && !transferred && Boolean(rowResolution?.conflictingCatalogueProduct);

                    return (
                      <tr
                        key={line.id}
                        onClick={() => setActiveLineIndex(idx)}
                        className={`cursor-pointer transition-colors ${
                          isFocused ? 'bg-[#EFF6FF]/65' : 'hover:bg-[#F8FAFC]'
                        }`}
                      >
                        {isStaff && canApprove && rfq && (
                          <td
                            className="px-4 py-3"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              aria-label={`Select line ${idx + 1}`}
                              disabled={transferred}
                              checked={!transferred && selectedLineIds.has(line.id)}
                              onChange={() => toggleSelectLine(line)}
                              className="h-4 w-4 rounded border-[#CBD5E1] text-[#1660F6] cursor-pointer disabled:opacity-40"
                            />
                          </td>
                        )}
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5 min-w-[160px]">
                            {line.product_image?.url ? (
                              <div className="h-8 w-8 shrink-0 overflow-hidden rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
                                <AuthorizedImage
                                  url={line.product_image.url}
                                  alt={line.description || line.internal_sku || 'Product'}
                                  recordId={rfq?.id || null}
                                  className="h-full w-full object-cover"
                                  fallback={
                                    <div className="flex h-full w-full items-center justify-center text-[#94A3B8]">
                                      <Package className="h-3.5 w-3.5" />
                                    </div>
                                  }
                                />
                              </div>
                            ) : null}
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0F172A] truncate max-w-[240px]">
                                {line.description || `Product Line ${idx + 1}`}
                              </div>
                              <div className="text-[11px] text-[#64748B]">
                                {isNewProductLine(line)
                                  ? 'New product'
                                  : isNewSupplierForExistingProduct(line)
                                  ? 'Catalogue · New supplier'
                                  : 'Catalogue product'}
                                {line.negotiation_note ? ' · Negotiation note' : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono-tabular text-[#0F172A] whitespace-nowrap">
                          <div className="font-medium">
                            {line.internal_sku || <span className="text-[#94A3B8]">—</span>}
                          </div>
                          {rowProposedSku && (
                            <div className="text-[10px] font-semibold text-[#1660F6]">
                              Proposes {rowProposedSku}
                            </div>
                          )}
                          {rowHasConflict && (
                            <div className="text-[10px] font-semibold text-[#B91C1C]">
                              SKU conflict
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono-tabular text-[#475569] whitespace-nowrap">
                          {line.supplier_sku || (
                            <span className="text-[#94A3B8]">
                              {quoteEditable && isNewProductLine(line) ? 'Required' : '-'}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-[#0F172A] whitespace-nowrap">
                          {line.quantity || '0'} {line.unit || 'pcs'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-[#0F172A] whitespace-nowrap">
                          {quoted ? `${currency} ${Number(line.price).toFixed(2)}` : '-'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                          {quoted ? moneyText(metrics.lineTotalCents, currency) : '-'}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <StatusBadge
                            status={
                              statusInfo.tone === 'emerald'
                                ? `✓ ${statusInfo.shortLabel}`
                                : statusInfo.label
                            }
                            tone={statusInfo.tone}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SurfaceCard>

          {/* Line Detail Panel (Directly Below Table, Matching Mockup Layout) */}
          {activeLine && activeLineMetrics && activeLineStatusInfo && (
            <SurfaceCard className="overflow-hidden">
              {/* Line Detail Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F6] bg-[#FAFBFD] px-5 py-3.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#1660F6]">
                    <Package className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-[#0F172A] truncate">
                        Line Detail – {activeLine.description || activeLine.internal_sku || `Line ${safeActiveIndex + 1}`}
                      </h2>
                      {lines.length > 1 && (
                        <span className="text-[11px] font-mono-tabular font-medium text-[#64748B]">
                          (Line {safeActiveIndex + 1} of {lines.length})
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    status={
                      activeLineStatusInfo.tone === 'emerald'
                        ? `✓ ${activeLineStatusInfo.label}`
                        : activeLineStatusInfo.label
                    }
                    tone={activeLineStatusInfo.tone}
                  />

                  {isStaff && canApprove && rfq && !activeLineTransferred && (
                    <>
                      <SFButton
                        size="sm"
                        variant="outlineBlue"
                        disabled={!isRfqLineQuoted(activeLine)}
                        title={
                          !isRfqLineQuoted(activeLine)
                            ? 'Supplier must submit a unit price before approval'
                            : 'Approve and hold this line for PO consolidation'
                        }
                        onClick={() => handleSingleDecision(activeLine, 'Approved', 'hold')}
                      >
                        <Layers className="h-3.5 w-3.5" />
                        <span>Approve for Consolidation</span>
                      </SFButton>
                      <SFButton
                        size="sm"
                        variant="primary"
                        disabled={!isRfqLineQuoted(activeLine)}
                        title={
                          !isRfqLineQuoted(activeLine)
                            ? 'Supplier must submit a unit price before moving to PO'
                            : 'Approve and immediately move this line to a Purchase Order'
                        }
                        onClick={() => handleSingleDecision(activeLine, 'Approved', 'immediate')}
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>Approve & Move to PO</span>
                      </SFButton>
                      <SFButton
                        size="sm"
                        variant="secondary"
                        onClick={() => handleSingleDecision(activeLine, 'Negotiate')}
                      >
                        Negotiate
                      </SFButton>
                      <SFButton
                        size="sm"
                        variant="subtleDanger"
                        onClick={() => handleSingleDecision(activeLine, 'Rejected')}
                      >
                        Reject
                      </SFButton>
                    </>
                  )}

                  {activeLineCanEditRequest && lines.length > 1 && (
                    <SFButton
                      size="sm"
                      variant="ghost"
                      title="Remove this product line"
                      onClick={() => removeLine(safeActiveIndex)}
                      className="text-[#DC2626] hover:bg-rose-50 hover:text-[#B91C1C]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </SFButton>
                  )}
                </div>
              </div>

              <div className="p-5 space-y-5">
                {/* Importer-Only Placeholder SKU Proposal / Conflict Banners */}
                {isStaff && !activeLineTransferred && activeLineConflict && (
                  <SFBanner
                    tone="warning"
                    title={`SKU Conflict: "${activeLine.supplier_sku}" already belongs to ${activeLineConflict.internal_sku} (${activeLineConflict.name})`}
                    action={
                      <div className="flex flex-wrap items-center gap-2">
                        <SFButton
                          size="sm"
                          variant="primary"
                          onClick={() => applyCatalogueMatch(safeActiveIndex, activeLineConflict)}
                        >
                          Link to {activeLineConflict.internal_sku}
                        </SFButton>
                        <SFButton
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            const el = internalSkuInputRefs.current[activeLine.id];
                            if (el) {
                              el.focus();
                              el.select();
                            }
                          }}
                        >
                          Enter Unique SKU
                        </SFButton>
                      </div>
                    }
                  >
                    Resolve before approving: link this line to the existing catalogue product, or enter a distinct Internal SKU.
                  </SFBanner>
                )}

                {isStaff && !activeLineTransferred && activeLineProposedSku && !activeLineConflict && (
                  <SFBanner
                    tone="info"
                    title={`Placeholder Internal SKU will convert to ${activeLineProposedSku} on approval`}
                    action={
                      activeLineCanEditRequest ? (
                        <SFButton
                          size="sm"
                          variant="outlineBlue"
                          onClick={() => {
                            updateLine(safeActiveIndex, { internal_sku: activeLineProposedSku });
                            setEditedInternalSkuLineIds((prev) => {
                              const next = new Set(prev);
                              next.add(activeLine.id);
                              return next;
                            });
                          }}
                        >
                          Apply {activeLineProposedSku} Now
                        </SFButton>
                      ) : undefined
                    }
                  >
                    Supplier quoted SKU <span className="font-mono-tabular font-semibold">{activeLineProposedSku}</span> for this new product placeholder. Approve to adopt it automatically, or enter a different Internal SKU.
                  </SFBanner>
                )}

                {/* Core Editable Commercial & SKU Row (when editable) */}
                {activeLineEditable && (
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                      {/* Internal SKU + Autocomplete */}
                      <div className="relative">
                        <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                          Internal SKU {isStaff ? '(Importer)' : ''}
                        </label>
                        <input
                          ref={(el) => {
                            internalSkuInputRefs.current[activeLine.id] = el;
                          }}
                          disabled={!activeLineCanEditRequest}
                          value={activeLine.internal_sku}
                          onFocus={() => activeLineCanEditRequest && setActiveSuggestIndex(safeActiveIndex)}
                          onBlur={() => setTimeout(() => setActiveSuggestIndex(null), 180)}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            updateLine(safeActiveIndex, {
                              internal_sku: nextVal,
                              product_id: undefined,
                            });
                            if (!isNewSkuPlaceholder(nextVal) && nextVal.trim()) {
                              setEditedInternalSkuLineIds((prev) => {
                                const next = new Set(prev);
                                next.add(activeLine.id);
                                return next;
                              });
                            }
                            setActiveSuggestIndex(safeActiveIndex);
                          }}
                          placeholder="e.g. GW-ELC-001 or New SKU"
                          className="w-full rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-[#0F172A] disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
                        />
                        {activeLineSuggestions.length > 0 && (
                          <div className="absolute left-0 right-0 top-[56px] z-30 rounded-xl border border-[#D5DFEC] bg-white shadow-lg max-h-48 overflow-y-auto divide-y divide-[#F1F5F9]">
                            {activeLineSuggestions.map((prod) => (
                              <button
                                key={prod.id}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  applyCatalogueMatch(safeActiveIndex, prod);
                                }}
                                className="w-full px-3 py-2 text-left hover:bg-[#EFF6FF] cursor-pointer"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono-tabular text-xs font-bold text-[#1660F6]">
                                    {prod.internal_sku}
                                  </span>
                                  <span className="text-[10px] text-[#64748B] font-mono-tabular">
                                    {prod.supplier_sku || prod.category}
                                  </span>
                                </div>
                                <div className="text-xs text-[#0F172A] truncate">{prod.name}</div>
                              </button>
                            ))}
                          </div>
                        )}
                        {activeLineHasEditedSku && activeLineCanEditRequest && (
                          <div className="mt-0.5 text-[10px] text-[#15803D]">Custom SKU preserved</div>
                        )}
                      </div>

                      {/* Product Description */}
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                          Product Description
                        </label>
                        <input
                          disabled={!activeLineCanEditRequest}
                          value={activeLine.description}
                          onChange={(e) =>
                            updateLine(safeActiveIndex, { description: e.target.value })
                          }
                          placeholder="Product name & model"
                          className="w-full rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
                        />
                      </div>

                      {/* Supplier SKU */}
                      <div>
                        <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                          Supplier SKU{' '}
                          {activeLineCanEditQuote && activeLineIsNewProduct ? (
                            <span className="text-[#DC2626]">*</span>
                          ) : null}
                        </label>
                        <input
                          disabled={!activeLineCanEditQuote && !activeLineCanEditRequest}
                          value={activeLine.supplier_sku || ''}
                          onChange={(e) =>
                            updateLine(safeActiveIndex, { supplier_sku: e.target.value })
                          }
                          placeholder={
                            activeLineCanEditQuote && activeLineIsNewProduct
                              ? 'Required factory SKU'
                              : 'Factory / supplier SKU'
                          }
                          className={`w-full rounded-lg border bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-[#0F172A] disabled:bg-[#F1F5F9] disabled:text-[#64748B] ${
                            activeLineCanEditQuote &&
                            activeLineIsNewProduct &&
                            !activeLine.supplier_sku?.trim()
                              ? 'border-[#F59E0B] bg-[#FFFBEB]'
                              : 'border-[#D5DFEC]'
                          }`}
                        />
                      </div>

                      {/* Quantity + Unit */}
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                            Qty
                          </label>
                          <input
                            disabled={!activeLineCanEditRequest}
                            value={activeLine.quantity}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, { quantity: e.target.value })
                            }
                            className="w-full rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-right text-[#0F172A] disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                            Unit
                          </label>
                          <input
                            disabled={!activeLineCanEditRequest}
                            value={activeLine.unit}
                            onChange={(e) => updateLine(safeActiveIndex, { unit: e.target.value })}
                            placeholder="pcs"
                            className="w-full rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
                          />
                        </div>
                      </div>

                      {/* Unit Quote (Supplier) + Private Target (Importer ONLY) */}
                      <div>
                        <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                          Unit Quote ({currency})
                        </label>
                        <input
                          disabled={!activeLineCanEditQuote}
                          value={activeLine.price || ''}
                          onChange={(e) => updateLine(safeActiveIndex, { price: e.target.value })}
                          placeholder="0.00"
                          className="w-full rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-right text-[#0F172A] disabled:bg-[#F1F5F9] disabled:text-[#64748B]"
                        />
                      </div>
                    </div>

                    {/* Importer-ONLY Private Target & Historical Cost Strip (NEVER rendered for suppliers) */}
                    {isStaff && (
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-[#E2E8F0]">
                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <label className="inline-flex items-center gap-2">
                            <span className="text-[11px] font-semibold text-[#475569]">
                              Private Target ({currency}, Importer-only):
                            </span>
                            <input
                              disabled={!activeLineCanEditRequest}
                              value={activeLine.target || ''}
                              onChange={(e) =>
                                updateLine(safeActiveIndex, { target: e.target.value })
                              }
                              placeholder="0.00"
                              className="w-24 rounded-lg border border-[#D5DFEC] bg-white px-2 py-1 text-xs font-mono-tabular text-right text-[#0F172A] disabled:bg-[#F1F5F9]"
                            />
                          </label>
                          {(activeLinePrevPrice || activeLine.previous_unit_price) && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-medium text-[#1D4ED8] font-mono-tabular">
                              Prev buy: {activeLinePrevPrice?.currency || currency}{' '}
                              {activeLinePrevPrice?.unit_price || activeLine.previous_unit_price}
                              {(activeLinePrevPrice?.source_ref || activeLine.previous_price_ref) && (
                                <span className="text-[#475569]">
                                  ({activeLinePrevPrice?.source_ref || activeLine.previous_price_ref})
                                </span>
                              )}
                            </span>
                          )}
                          {activeLineLandedCost && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-medium text-[#15803D] font-mono-tabular">
                              Latest Landed: NZD {activeLineLandedCost.final_landed_unit_cost_nzd}
                            </span>
                          )}
                        </div>
                        {activeLineIsNewSupplier && (
                          <span className="text-[11px] font-medium text-[#A16207]">
                            First quote from this supplier for existing catalogue SKU
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Read-Only Importer-ONLY Commercial Benchmark Strip (when line is locked/read-only) */}
                {!activeLineEditable && isStaff && (activeLine.target || activeLinePrevPrice || activeLineLandedCost) && (
                  <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-xs">
                    {activeLine.target && (
                      <span className="font-mono-tabular text-[#334155]">
                        <span className="text-[#64748B] font-sans">Private Target (Importer-only): </span>
                        <strong>
                          {currency} {Number(activeLine.target).toFixed(2)}
                        </strong>
                      </span>
                    )}
                    {(activeLinePrevPrice || activeLine.previous_unit_price) && (
                      <span className="font-mono-tabular text-[#1D4ED8]">
                        <span className="text-[#64748B] font-sans">Prev buy: </span>
                        {activeLinePrevPrice?.currency || currency}{' '}
                        {activeLinePrevPrice?.unit_price || activeLine.previous_unit_price}
                      </span>
                    )}
                    {activeLineLandedCost && (
                      <span className="font-mono-tabular text-[#15803D]">
                        <span className="text-[#64748B] font-sans">Latest Landed: </span>
                        NZD {activeLineLandedCost.final_landed_unit_cost_nzd}
                      </span>
                    )}
                  </div>
                )}

                {/* 2-Column Packaging & Specifications Grid (Matching Mockup!) */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8">
                  {/* LEFT COLUMN: Packaging + Product Photo & Docs */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A]">
                      <Box className="h-4 w-4 text-[#475569]" />
                      <span>Packaging</span>
                    </div>

                    <div className="divide-y divide-[#EEF2F6] text-xs">
                      <div className="grid grid-cols-[140px_1fr] items-center gap-3 py-2">
                        <span className="text-[#64748B]">Units/Ctn</span>
                        {activeLineEditable ? (
                          <input
                            type="number"
                            min={1}
                            value={activeLine.units_per_carton || 1}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, {
                                units_per_carton: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            className="w-28 rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 text-xs font-mono-tabular text-[#0F172A]"
                          />
                        ) : (
                          <span className="font-mono-tabular font-medium text-[#0F172A]">
                            {activeLine.units_per_carton || 1}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[140px_1fr] items-center gap-3 py-2">
                        <span className="text-[#64748B]">CBM/Ctn</span>
                        {activeLineEditable ? (
                          <input
                            value={activeLine.carton_cbm || ''}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, { carton_cbm: e.target.value })
                            }
                            placeholder="0.0400"
                            className="w-28 rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 text-xs font-mono-tabular text-[#0F172A]"
                          />
                        ) : (
                          <span className="font-mono-tabular font-medium text-[#0F172A]">
                            {activeLine.carton_cbm || '—'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[140px_1fr] items-center gap-3 py-2">
                        <span className="text-[#64748B]">Gross kg/Ctn</span>
                        {activeLineEditable ? (
                          <input
                            value={activeLine.carton_gross_kg || ''}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, { carton_gross_kg: e.target.value })
                            }
                            placeholder="12.00"
                            className="w-28 rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 text-xs font-mono-tabular text-[#0F172A]"
                          />
                        ) : (
                          <span className="font-mono-tabular font-medium text-[#0F172A]">
                            {activeLine.carton_gross_kg || '—'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[140px_1fr] items-center gap-3 py-2">
                        <span className="text-[#64748B]">Net kg/Ctn</span>
                        {activeLineEditable ? (
                          <input
                            value={activeLine.carton_net_kg || ''}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, { carton_net_kg: e.target.value })
                            }
                            placeholder="10.80"
                            className="w-28 rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 text-xs font-mono-tabular text-[#0F172A]"
                          />
                        ) : (
                          <span className="font-mono-tabular font-medium text-[#0F172A]">
                            {activeLine.carton_net_kg || '—'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[140px_1fr] items-center gap-3 py-2">
                        <span className="text-[#64748B]">Carton Dim. (cm)</span>
                        {activeLineEditable ? (
                          <input
                            value={activeLine.carton_dimensions || ''}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, { carton_dimensions: e.target.value })
                            }
                            placeholder="45 × 32 × 28"
                            className="w-44 rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 text-xs font-mono-tabular text-[#0F172A]"
                          />
                        ) : (
                          <span className="font-mono-tabular font-medium text-[#0F172A]">
                            {activeLine.carton_dimensions || '—'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[140px_1fr] items-center gap-3 py-2">
                        <span className="text-[#64748B]">Line Totals</span>
                        <span className="font-mono-tabular text-[#334155]">
                          {activeLineMetrics.cartons} ctns · {activeLineMetrics.cbmText} CBM ·{' '}
                          {activeLineMetrics.grossKgText} kg GW
                        </span>
                      </div>
                    </div>

                    {/* Product Photo & Supporting Docs */}
                    <div className="pt-2 border-t border-[#EEF2F6] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                          Product Photo & Files
                        </span>
                        {activeLineEditable && (
                          <div className="flex items-center gap-2">
                            <label className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#334155] hover:bg-[#F8FAFC] cursor-pointer">
                              <ImagePlus className="h-3.5 w-3.5 text-[#1660F6]" />
                              <span>
                                {uploadingPhotoIdx === safeActiveIndex
                                  ? 'Uploading...'
                                  : activeLine.product_image
                                  ? 'Replace Photo'
                                  : 'Upload Photo'}
                              </span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png"
                                className="hidden"
                                disabled={uploadingPhotoIdx === safeActiveIndex}
                                onChange={(e) => {
                                  void handleProductImageUpload(
                                    safeActiveIndex,
                                    e.target.files?.[0],
                                  );
                                  e.target.value = '';
                                }}
                              />
                            </label>
                            <label className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#334155] hover:bg-[#F8FAFC] cursor-pointer">
                              <FileUp className="h-3.5 w-3.5 text-[#475569]" />
                              <span>
                                {uploadingDocIdx === safeActiveIndex ? 'Uploading...' : 'Attach File'}
                              </span>
                              <input
                                type="file"
                                className="hidden"
                                disabled={uploadingDocIdx === safeActiveIndex}
                                onChange={(e) => {
                                  void handleSupportingDocUpload(
                                    safeActiveIndex,
                                    e.target.files?.[0],
                                  );
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          </div>
                        )}
                      </div>

                      {activeLine.product_image ? (
                        <div className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                          {photoUnavailableByLineId[activeLine.id] ? (
                            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-700">
                              <ImageOff className="h-5 w-5" />
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewPhoto({
                                  label:
                                    activeLine.description ||
                                    activeLine.internal_sku ||
                                    'Product photo',
                                  photo: activeLine.product_image!,
                                })
                              }
                              className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-[#D5DFEC] bg-white cursor-pointer"
                            >
                              <AuthorizedImage
                                url={activeLine.product_image.url}
                                alt={activeLine.description || activeLine.internal_sku || 'Product'}
                                recordId={rfq?.id || null}
                                className="h-full w-full object-cover"
                                onError={() =>
                                  setPhotoUnavailableByLineId((prev) => ({
                                    ...prev,
                                    [activeLine.id]: true,
                                  }))
                                }
                                fallback={
                                  <div className="flex h-full w-full items-center justify-center bg-amber-50 text-amber-700">
                                    <ImageOff className="h-4 w-4" />
                                  </div>
                                }
                              />
                              <span className="absolute inset-0 flex items-center justify-center bg-[#0B1A33]/40 opacity-0 group-hover:opacity-100 transition-opacity text-white">
                                <Expand className="h-4 w-4" />
                              </span>
                            </button>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-[#0F172A] truncate">
                              {activeLine.product_image.name}
                            </div>
                            {photoUnavailableByLineId[activeLine.id] ? (
                              <div className="mt-0.5 text-[11px] font-medium text-amber-700">
                                Image unavailable — ask the importer to re-upload
                              </div>
                            ) : (
                              <div className="mt-0.5 text-[11px] text-[#64748B]">
                                {formatFileSize(activeLine.product_image.size_bytes)}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <SFButton
                              size="sm"
                              variant="secondary"
                              disabled={downloadingPhotoLineId === activeLine.id}
                              onClick={() =>
                                void handleDownloadLinePhoto(activeLine.id, activeLine.product_image!)
                              }
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>Download Image</span>
                            </SFButton>
                            {activeLineEditable && (
                              <button
                                type="button"
                                aria-label="Remove product photo"
                                onClick={() => updateLine(safeActiveIndex, { product_image: null })}
                                className="rounded-lg p-1.5 text-[#64748B] hover:bg-rose-50 hover:text-[#DC2626] cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs text-[#94A3B8]">No product photo attached.</div>
                      )}

                      {(activeLine.supporting_docs || []).length > 0 && (
                        <div className="space-y-1.5">
                          {(activeLine.supporting_docs || []).map((doc) => (
                            <div
                              key={doc.id}
                              className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs"
                            >
                              <span className="truncate font-medium text-[#334155]">
                                {doc.name}{' '}
                                <span className="text-[#94A3B8]">
                                  ({formatFileSize(doc.size_bytes)})
                                </span>
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void triggerAuthorizedDownload(doc.url, doc.name, {
                                      recordId: rfq?.id || null,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1660F6] hover:underline cursor-pointer"
                                >
                                  <Download className="h-3 w-3" /> Download
                                </button>
                                {activeLineEditable && (
                                  <button
                                    type="button"
                                    aria-label={`Remove ${doc.name}`}
                                    onClick={() =>
                                      updateLine(safeActiveIndex, {
                                        supporting_docs: (activeLine.supporting_docs || []).filter(
                                          (d) => d.id !== doc.id,
                                        ),
                                      })
                                    }
                                    className="rounded p-0.5 text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* RIGHT COLUMN: Specifications & Notes */}
                  <div className="space-y-4 lg:border-l lg:border-[#EEF2F6] lg:pl-8">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A]">
                      <FileText className="h-4 w-4 text-[#475569]" />
                      <span>Specifications</span>
                    </div>

                    <div className="divide-y divide-[#EEF2F6] text-xs">
                      <div className="grid grid-cols-[160px_1fr] items-center gap-3 py-2">
                        <span className="text-[#64748B]">MOQ</span>
                        {activeLineEditable ? (
                          <input
                            value={activeLine.moq || ''}
                            onChange={(e) => updateLine(safeActiveIndex, { moq: e.target.value })}
                            placeholder="e.g. 50"
                            className="w-36 rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 text-xs font-mono-tabular text-[#0F172A]"
                          />
                        ) : (
                          <span className="font-mono-tabular font-medium text-[#0F172A]">
                            {activeLine.moq || '—'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[160px_1fr] items-center gap-3 py-2">
                        <span className="text-[#64748B]">Lead Time</span>
                        {activeLineEditable ? (
                          <input
                            value={activeLine.lead_time || ''}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, { lead_time: e.target.value })
                            }
                            placeholder="e.g. 25 days"
                            className="w-40 rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 text-xs text-[#0F172A]"
                          />
                        ) : (
                          <span className="font-medium text-[#0F172A]">
                            {activeLine.lead_time || '—'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[160px_1fr] items-center gap-3 py-2">
                        <span className="text-[#64748B]">Est. Completion</span>
                        {activeLineCanEditQuote ? (
                          <input
                            type="date"
                            value={activeLine.est_completion_date || ''}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, { est_completion_date: e.target.value })
                            }
                            className="w-40 rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 text-xs font-mono-tabular text-[#0F172A]"
                          />
                        ) : (
                          <span className="font-mono-tabular font-medium text-[#0F172A]">
                            {formatCalendarDate(activeLine.est_completion_date)}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[160px_1fr] items-center gap-3 py-2">
                        <span className="text-[#64748B]">HS Code</span>
                        {activeLineEditable ? (
                          <input
                            value={activeLine.hs_code || ''}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, { hs_code: e.target.value })
                            }
                            placeholder="e.g. 9506.91"
                            className="w-40 rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 text-xs font-mono-tabular text-[#0F172A]"
                          />
                        ) : (
                          <span className="font-mono-tabular font-medium text-[#0F172A]">
                            {activeLine.hs_code || '—'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[160px_1fr] items-center gap-3 py-2">
                        <span className="text-[#64748B]">Country of Origin</span>
                        {activeLineEditable ? (
                          <input
                            value={activeLine.country_of_origin || ''}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, { country_of_origin: e.target.value })
                            }
                            placeholder="China"
                            className="w-40 rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1 text-xs text-[#0F172A]"
                          />
                        ) : (
                          <span className="font-medium text-[#0F172A]">
                            {activeLine.country_of_origin || '—'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[160px_1fr] items-start gap-3 py-2.5">
                        <span className="text-[#64748B] pt-0.5">
                          Specifications &amp; Packaging Requirements
                        </span>
                        {activeLineCanEditRequest ? (
                          <textarea
                            rows={2}
                            value={activeLine.specifications || ''}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, { specifications: e.target.value })
                            }
                            placeholder="Material spec, carton markings, inner polybag..."
                            className="w-full rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                          />
                        ) : (
                          <span className="text-[#0F172A] whitespace-pre-wrap">
                            {activeLine.specifications || '—'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-[160px_1fr] items-start gap-3 py-2.5">
                        <span className="text-[#64748B] pt-0.5">Quotation Notes</span>
                        {activeLineCanEditQuote ? (
                          <textarea
                            rows={2}
                            value={activeLine.quotation_notes || ''}
                            onChange={(e) =>
                              updateLine(safeActiveIndex, { quotation_notes: e.target.value })
                            }
                            placeholder="MOQ breaks, tooling notes, valid-until date..."
                            className="w-full rounded-lg border border-[#D5DFEC] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                          />
                        ) : (
                          <span className="text-[#0F172A] whitespace-pre-wrap">
                            {activeLine.quotation_notes || '—'}
                          </span>
                        )}
                      </div>

                      {activeLine.negotiation_note && (
                        <div className="grid grid-cols-[160px_1fr] items-start gap-3 py-2.5">
                          <span className="text-[#A16207] font-semibold">Negotiation Note</span>
                          <span className="rounded-lg bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-1.5 text-[#92400E]">
                            {activeLine.negotiation_note}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </SurfaceCard>
          )}

          {/* Footer Summary & Submit Bar */}
          <SurfaceCard className="px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[#475569]">
                <span>
                  Lines: <strong className="font-mono-tabular text-[#0F172A]">{lines.length}</strong>
                </span>
                <span>
                  Qty:{' '}
                  <strong className="font-mono-tabular text-[#0F172A]">
                    {summary.quantitySummary || '0'}
                  </strong>
                </span>
                <span>
                  Cartons:{' '}
                  <strong className="font-mono-tabular text-[#0F172A]">{summary.totalCartons}</strong>
                </span>
                <span>
                  Volume:{' '}
                  <strong className="font-mono-tabular text-[#0F172A]">
                    {formatPlainScaled(summary.totalCbmScaled4, 4)} CBM
                  </strong>
                </span>
                {isStaff && summary.targetCents > 0n && (
                  <span>
                    Target Total (Private):{' '}
                    <strong className="font-mono-tabular text-[#334155]">
                      {moneyText(summary.targetCents, currency)}
                    </strong>
                  </span>
                )}
                <span>
                  Quoted Total:{' '}
                  <strong className="font-mono-tabular text-[#0F172A]">
                    {quotedTotalDisplay.text}
                  </strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <SFButton variant="secondary" onClick={onClose}>
                  Back to RFQs
                </SFButton>

                {quoteEditable && (
                  <>
                    <SFButton variant="outlineBlue" onClick={() => submitRfqWithStatus(true)}>
                      Save Quote Draft
                    </SFButton>
                    <SFButton variant="primary" onClick={() => submitRfqWithStatus(false)}>
                      <Send className="h-3.5 w-3.5" />
                      <span>Submit Quote</span>
                    </SFButton>
                  </>
                )}

                {requestEditable && (
                  <>
                    <SFButton variant="outlineBlue" onClick={() => submitRfqWithStatus(true)}>
                      Save as Draft
                    </SFButton>
                    <SFButton variant="primary" onClick={() => submitRfqWithStatus(false)}>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{rfq ? 'Save Changes' : 'Submit RFQ to Supplier'}</span>
                    </SFButton>
                  </>
                )}
              </div>
            </div>
          </SurfaceCard>
        </div>
      )}

      {/* TAB 2: RFQ DETAILS (Request Info, Linked POs, Audit History) */}
      {activeTab === 'details' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Request Information */}
          <SurfaceCard className="lg:col-span-2 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-[#EEF2F6] pb-3">
              <div>
                <h2 className="text-sm font-bold text-[#0F172A]">Request Information</h2>
                <p className="text-xs text-[#64748B]">
                  Commercial terms, supplier assignment, and instructions for this RFQ.
                </p>
              </div>
              {requestEditable && rfq && !isEditingMeta && (
                <SFButton size="sm" variant="secondary" onClick={() => setIsEditingMeta(true)}>
                  <Pencil className="h-3.5 w-3.5" /> Edit Header
                </SFButton>
              )}
            </div>

            <div className="divide-y divide-[#EEF2F6] text-xs">
              <div className="grid grid-cols-[150px_1fr] gap-3 py-2.5">
                <span className="text-[#64748B]">RFQ Reference</span>
                <span className="font-mono-tabular font-semibold text-[#0F172A]">{reference}</span>
              </div>
              <div className="grid grid-cols-[150px_1fr] gap-3 py-2.5">
                <span className="text-[#64748B]">RFQ Title</span>
                <span className="font-semibold text-[#0F172A]">{title || '—'}</span>
              </div>
              <div className="grid grid-cols-[150px_1fr] gap-3 py-2.5">
                <span className="text-[#64748B]">Supplier</span>
                <span className="font-medium text-[#0F172A]">{supplierNameDisplay}</span>
              </div>
              <div className="grid grid-cols-[150px_1fr] gap-3 py-2.5">
                <span className="text-[#64748B]">Currency</span>
                <span className="font-mono-tabular font-semibold text-[#0F172A]">{currency}</span>
              </div>
              <div className="grid grid-cols-[150px_1fr] gap-3 py-2.5">
                <span className="text-[#64748B]">Respond By</span>
                <span className="font-mono-tabular font-medium text-[#0F172A]">
                  {formatCalendarDate(due)}
                </span>
              </div>
              <div className="grid grid-cols-[150px_1fr] gap-3 py-2.5">
                <span className="text-[#64748B]">Quoted Total</span>
                <span className="font-mono-tabular font-semibold text-[#0F172A]">
                  {quotedTotalDisplay.text}
                </span>
              </div>
              <div className="grid grid-cols-[150px_1fr] gap-3 py-2.5">
                <span className="text-[#64748B]">Instructions / Notes</span>
                <span className="text-[#0F172A] whitespace-pre-wrap">
                  {details || 'No additional instructions provided.'}
                </span>
              </div>
            </div>

            {requestEditable && isEditingMeta && (
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#EEF2F6]">
                <SFButton variant="secondary" size="sm" onClick={() => setIsEditingMeta(false)}>
                  Cancel
                </SFButton>
                <SFButton
                  variant="primary"
                  size="sm"
                  onClick={() => submitRfqWithStatus(rfq?.status === 'Draft')}
                >
                  Save RFQ Details
                </SFButton>
              </div>
            )}
          </SurfaceCard>

          {/* Linked Purchase Orders & Summary */}
          <div className="space-y-5">
            <SurfaceCard className="p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                <ShoppingCart className="h-4 w-4 text-[#1660F6]" />
                <span>Linked Purchase Orders</span>
              </div>
              {linkedPos.length > 0 ? (
                <div className="space-y-2">
                  {linkedPos.map((po) => {
                    const lineCount = lines.filter(
                      (l) => l.consolidated_po_id === po.id || getLinePoRef(l) === po.reference,
                    ).length;
                    return (
                      <div
                        key={po.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="font-mono-tabular text-xs font-bold text-[#0F172A]">
                            {po.reference}
                          </div>
                          <div className="text-[11px] text-[#64748B]">
                            {lineCount > 0
                              ? `${lineCount} line${lineCount === 1 ? '' : 's'} transferred`
                              : 'Linked Purchase Order'}
                          </div>
                        </div>
                        {onOpenPO && (
                          <SFButton
                            size="sm"
                            variant="outlineBlue"
                            onClick={() => onOpenPO(po.id)}
                          >
                            <ExternalLink className="h-3.5 w-3.5" /> Open
                          </SFButton>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-[#64748B]">
                  No lines from this RFQ have been transferred to a Purchase Order yet.
                </p>
              )}
            </SurfaceCard>

            {/* Audit History */}
            <SurfaceCard className="p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                <History className="h-4 w-4 text-[#475569]" />
                <span>Audit History</span>
              </div>
              {rfqAuditEntries.length > 0 ? (
                <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                  {rfqAuditEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-[#EEF2F6] bg-[#FAFBFD] px-3 py-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#0F172A]">{entry.actor_name}</span>
                        <span className="text-[10px] font-mono-tabular text-[#64748B]">
                          {formatDateTimeInTimezone(entry.happened_at, viewerTimezone)}
                        </span>
                      </div>
                      <div className="text-[#475569]">{entry.summary}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<Clock className="h-4 w-4" />}
                  title="No audit events yet"
                  description="RFQ submissions, supplier quotes, approvals, and PO transfers are recorded here automatically."
                />
              )}
            </SurfaceCard>
          </div>
        </div>
      )}

      {/* Fullscreen Product Image Lightbox */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-[#0B1A33]/80 p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="max-w-3xl w-full rounded-2xl bg-white p-4 shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm font-bold text-[#0F172A] truncate">{previewPhoto.label}</div>
              <div className="flex items-center gap-2">
                <SFButton
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    void triggerAuthorizedDownload(previewPhoto.photo.url, previewPhoto.photo.name, {
                      recordId: rfq?.id || null,
                    })
                  }
                >
                  <Download className="h-3.5 w-3.5" /> Download Image
                </SFButton>
                <button
                  type="button"
                  onClick={() => setPreviewPhoto(null)}
                  className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
                  aria-label="Close preview"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex items-center justify-center rounded-xl bg-[#F8FAFC] p-3 max-h-[75vh] overflow-auto">
              <AuthorizedImage
                url={previewPhoto.photo.url}
                alt={previewPhoto.label}
                recordId={rfq?.id || null}
                className="max-h-[70vh] w-auto object-contain rounded-lg"
                fallback={
                  <div className="flex flex-col items-center gap-2 py-10 text-amber-700 text-xs">
                    <AlertTriangle className="h-5 w-5" />
                    <span>Image unavailable — ask the importer to re-upload</span>
                  </div>
                }
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
