import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, Clock, Download, Expand, FileUp, ImageOff, ImagePlus, Layers, Plus, Trash2, X } from 'lucide-react';
import { calculateLineMetrics, formatPlainScaled, moneyText, summarizeRFQLines } from '../lib/calculations';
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
import type {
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

interface RFQModalProps {
  rfq: SFRecord | null;
  suppliers: Supplier[];
  catalogue: CatalogueProduct[];
  priceHistory: PriceHistoryEntry[];
  skuLandedCostHistory?: SkuLandedCostHistoryEntry[];
  transferredPoRefByLineId?: Map<string, string>;
  isStaff: boolean;
  canWrite: boolean;
  canApprove: boolean;
  canQuote: boolean;
  currentUserName: string;
  onClose: () => void;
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

export const RFQModal: React.FC<RFQModalProps> = ({
  rfq,
  suppliers,
  catalogue,
  priceHistory,
  skuLandedCostHistory = [],
  transferredPoRefByLineId,
  isStaff,
  canWrite,
  canApprove,
  canQuote,
  currentUserName,
  onClose,
  onOpenConsolidator,
  onSaveRFQ,
  onApproveLines,
}) => {
  const [reference, setReference] = useState(rfq?.reference || `RFQ-2026-${Math.floor(210 + Math.random() * 80)}`);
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
    if (rfq?.rfq_lines?.length) {
      setLines(rfq.rfq_lines.map((l) => ({ ...l })));
    }
    setPhotoUnavailableByLineId({});
    setEditedInternalSkuLineIds(new Set());
    setSkuError('');
  }, [rfq?.id, rfq?.updated_at]);

  const rfqLocked = Boolean(rfq && ['Closed', 'Cancelled', 'Converted'].includes(rfq.status));
  const requestEditable = isStaff && canWrite && (!rfq || !rfqLocked);
  const quoteEditable = !isStaff && canQuote && Boolean(rfq) && !rfqLocked;

  const isLineTransferred = (line: RFQLine) =>
    Boolean(line.consolidated_po_id) || Boolean(transferredPoRefByLineId?.has(line.id));

  const getLinePoRef = (line: RFQLine) =>
    transferredPoRefByLineId?.get(line.id) || (line.consolidated_po_id ? 'PO' : undefined);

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
      const msg = err instanceof Error ? err.message : 'Image unavailable — ask the importer to re-upload.';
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
    // Prefer confirmed PO purchase history entries over unapproved RFQs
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
  };

  const toggleSelectLine = (line: RFQLine) => {
    if (isLineTransferred(line)) return;
    const next = new Set(selectedLineIds);
    if (next.has(line.id)) next.delete(line.id);
    else next.add(line.id);
    setSelectedLineIds(next);
  };

  const buildApprovalLineOverrides = (targetIds: string[]): {
    ok: true;
    resolvedById: Map<string, RFQLine>;
    overridesById: Record<string, RfqLineApprovalOverride>;
  } | {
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
              negotiation_note: decision === 'Negotiate' ? negotiateNoteInput.trim() || l.negotiation_note : l.negotiation_note,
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
              negotiation_note: decision === 'Negotiate' ? negotiateNoteInput.trim() || l.negotiation_note : l.negotiation_note,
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
        setSkuError(
          `Line ${missingIdx + 1} (${missingLine.description || missingLine.internal_sku || 'New Product'}) is a new product — please enter your Supplier SKU before submitting your quotation.`,
        );
        return;
      }
      const placeholderSupIdx = lines.findIndex((l) => isNewSkuPlaceholder(l.supplier_sku));
      if (placeholderSupIdx !== -1) {
        setSkuError(
          `Line ${placeholderSupIdx + 1}: Supplier SKU cannot be a placeholder ("new" / "New SKU"). Please enter your actual factory/supplier SKU.`,
        );
        return;
      }
      const anyPriced = lines.some((l) => isRfqLineQuoted(l));
      if (!anyPriced) {
        setSkuError('Enter at least one valid unit price (> 0) before submitting your quotation, or use Save Quote Draft.');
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
      <div className="max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
          <div>
            <h2 className="text-xl font-bold text-[#0F172A]">
              {rfq ? `RFQ · ${rfq.reference}` : '+ New RFQ'}
            </h2>
            <p className="text-xs text-[#64748B]">
              {isStaff
                ? 'Importer manages Internal SKUs; Supplier enters Supplier SKUs (required for new products) and unit quotes.'
                : 'Enter your Supplier SKU (required for new products) and quoted unit price for each line.'}
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitRfqWithStatus(false);
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <label className="block text-xs font-medium text-[#334155]">
              RFQ Reference *
              <input
                required
                disabled={!requestEditable}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular disabled:bg-[#F8FAFC]"
              />
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              Supplier *
              <select
                disabled={!requestEditable || Boolean(rfq)}
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm disabled:bg-[#F8FAFC]"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              Currency
              <select
                disabled={!requestEditable}
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm disabled:bg-[#F8FAFC]"
              >
                <option value="USD">USD</option>
                <option value="NZD">NZD</option>
                <option value="CNY">CNY</option>
              </select>
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              Respond By
              <input
                type="date"
                disabled={!requestEditable}
                value={due}
                onChange={(e) => setDue(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm disabled:bg-[#F8FAFC]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-[#334155]">
              RFQ Title *
              <input
                required
                disabled={!requestEditable}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Q1 Marine Electrical & Hardware Sourcing"
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm disabled:bg-[#F8FAFC]"
              />
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              Notes
              <input
                disabled={!requestEditable && !quoteEditable}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="Incoterms, packaging requirements, or target lead time"
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm disabled:bg-[#F8FAFC]"
              />
            </label>
          </div>

          {imageError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {imageError}
            </div>
          )}
          {skuError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {skuError}
            </div>
          )}

          {isStaff && canApprove && rfq && (
            <div className="space-y-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#334155]">
                  <button
                    type="button"
                    disabled={selectableLines.length === 0}
                    onClick={() => {
                      const allChecked =
                        selectableLines.length > 0 &&
                        selectableLines.every((l) => selectedLineIds.has(l.id));
                      setSelectedLineIds(
                        allChecked ? new Set() : new Set(selectableLines.map((l) => l.id)),
                      );
                    }}
                    className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 font-medium hover:bg-[#F1F5F9] disabled:opacity-45 cursor-pointer"
                  >
                    {selectableLines.length > 0 && selectableLines.every((l) => selectedLineIds.has(l.id))
                      ? 'Deselect All'
                      : 'Select Available Lines'}
                  </button>
                  <span className="font-mono-tabular">
                    {activeSelectedIds.length} selected · {heldCount} held · {movedCount} in PO
                  </span>
                </div>
                {heldCount > 0 && onOpenConsolidator && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenConsolidator();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-blue-50 px-3 py-1 text-xs font-semibold text-[#1D5CF0] hover:bg-blue-100 cursor-pointer"
                  >
                    <Layers className="h-3.5 w-3.5" /> Consolidate Held Lines to PO
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={negotiateNoteInput}
                  onChange={(e) => setNegotiateNoteInput(e.target.value)}
                  placeholder="Optional negotiation / counter-offer note..."
                  className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs min-w-[210px] flex-1 max-w-xs"
                />
                <button
                  type="button"
                  disabled={activeSelectedIds.length === 0}
                  onClick={() => handleBulkDecision('Approved', 'hold')}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#1D5CF0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-45 cursor-pointer"
                >
                  <Clock className="h-3.5 w-3.5" /> Approve for Consolidation ({activeSelectedIds.length})
                </button>
                <button
                  type="button"
                  disabled={activeSelectedIds.length === 0}
                  onClick={() => handleBulkDecision('Approved', 'immediate')}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" /> Approve &amp; Move to PO ({activeSelectedIds.length})
                </button>
                <button
                  type="button"
                  disabled={activeSelectedIds.length === 0}
                  onClick={() => handleBulkDecision('Negotiate')}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-45 cursor-pointer"
                >
                  Bulk Negotiate ({activeSelectedIds.length})
                </button>
                <button
                  type="button"
                  disabled={activeSelectedIds.length === 0}
                  onClick={() => handleBulkDecision('Rejected')}
                  className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-45 cursor-pointer"
                >
                  Bulk Reject
                </button>
              </div>
              <p className="text-[11px] text-[#64748B]">
                Choose <span className="font-semibold text-[#1D5CF0]">Approve for Consolidation</span> to hold approved lines across multiple RFQs for the same supplier &amp; currency, or <span className="font-semibold text-emerald-700">Approve &amp; Move to PO</span> to transfer immediately. Lines already in a PO are locked to prevent duplicate transfer.
              </p>
            </div>
          )}

          <div className="space-y-3">
            {lines.map((line, idx) => {
              const matchedProd = findMatchedProduct(line);
              const startedAsPlaceholder =
                originalPlaceholderLineIds.has(line.id) || isNewSkuPlaceholder(line.internal_sku);
              const skuResolution = resolveRfqLineInternalSku({
                line,
                catalogue,
                startedAsPlaceholder,
              });
              const showProposedFromSupplier =
                isStaff &&
                skuResolution.isProposedFromSupplier &&
                !editedInternalSkuLineIds.has(line.id);
              const displayedInternalSku = showProposedFromSupplier
                ? skuResolution.proposedInternalSku
                : line.internal_sku;
              const effectiveSkuForLookups = skuResolution.proposedInternalSku || line.internal_sku;
              const prevPrice = findPreviousPrice(effectiveSkuForLookups);
              const latestLc = getLatestLandedCostForSku(effectiveSkuForLookups);
              const isNewProduct = isNewProductLine(line);
              const isNewSupplierMapping = isNewSupplierForExistingProduct(line);
              const needsSupplierSku = (isNewProduct || isNewSupplierMapping) && !String(line.supplier_sku || '').trim();
              const supplierSkuConflict = findSupplierSkuConflict(
                catalogue,
                supplierId,
                line.supplier_sku,
                effectiveSkuForLookups,
                matchedProd?.id,
              );
              const lineTransferred = isLineTransferred(line);
              const lineHeld = line.approval_status === 'Approved' && !lineTransferred;
              const linePoRef = getLinePoRef(line);
              const suggestions = activeSuggestIndex === idx && requestEditable && !lineTransferred ? getSuggestions(displayedInternalSku || line.description) : [];
              const metrics = calculateLineMetrics({
                quantity: line.quantity,
                unit_price: isStaff ? line.price || line.target || '0' : line.price || '0',
                units_per_carton: line.units_per_carton || 1,
                carton_cbm: line.carton_cbm || '0',
                carton_gross_kg: line.carton_gross_kg || '0',
                carton_net_kg: line.carton_net_kg || '0',
              });

              return (
                <div key={line.id} className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {isStaff && canApprove && rfq && (
                        <input
                          type="checkbox"
                          disabled={lineTransferred}
                          title={lineTransferred ? `Already moved to ${linePoRef || 'PO'}` : 'Select line'}
                          checked={!lineTransferred && selectedLineIds.has(line.id)}
                          onChange={() => toggleSelectLine(line)}
                        />
                      )}
                      <span className="font-semibold text-[#0F172A]">Line {idx + 1}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          line.approval_status === 'Approved'
                            ? 'font-semibold text-emerald-700'
                            : line.approval_status === 'Rejected'
                            ? 'font-semibold text-red-700'
                            : line.approval_status === 'Negotiate'
                            ? 'font-semibold text-amber-700'
                            : 'font-medium text-[#475569]'
                        }
                      >
                        {line.approval_status}
                      </span>
                      {isNewProduct ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="rounded border border-[#BFDBFE] bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-[#1D5CF0]">
                            New Product
                          </span>
                        </>
                      ) : (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                            Catalogue SKU{isNewSupplierMapping ? ' · New Supplier Mapping' : ''}
                          </span>
                        </>
                      )}
                      {needsSupplierSku && (
                        <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                          {quoteEditable ? 'Supplier SKU Required' : 'Awaiting Supplier SKU'}
                        </span>
                      )}
                      {lineTransferred && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                            <Check className="h-3 w-3" /> Moved to {linePoRef || 'PO'}
                          </span>
                        </>
                      )}
                      {lineHeld && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-blue-50 px-2 py-0.5 font-semibold text-[#1D5CF0]">
                            <Clock className="h-3 w-3" /> Held for Consolidation
                          </span>
                        </>
                      )}
                      {line.negotiation_note && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                            Negotiation: {line.negotiation_note}
                          </span>
                        </>
                      )}
                      {(prevPrice || line.previous_unit_price) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-[#475569]">
                            Prev buy: {prevPrice?.currency || matchedProd?.purchase_summary?.purchase_currency || currency}{' '}
                            {prevPrice?.unit_price || line.previous_unit_price} ({prevPrice?.source_ref || line.previous_price_ref})
                          </span>
                        </>
                      )}
                      {isStaff && latestLc && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono-tabular text-[11px] font-semibold text-indigo-800">
                            Latest Landed: NZD ${Number(latestLc.final_landed_unit_cost_nzd).toFixed(2)} ({latestLc.shipment_ref})
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isRfqLineQuoted(line) && (
                        <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          Awaiting Quote
                        </span>
                      )}
                      {isStaff && canApprove && rfq && !lineTransferred && (
                        <>
                          {!lineHeld && (
                            <button
                              type="button"
                              disabled={!isRfqLineQuoted(line)}
                              title={!isRfqLineQuoted(line) ? 'Supplier must submit a unit price first' : 'Hold approved line for multi-RFQ PO consolidation'}
                              onClick={() => handleSingleDecision(line, 'Approved', 'hold')}
                              className="rounded border border-[#BFDBFE] bg-blue-50 px-2.5 py-1 text-xs font-medium text-[#1D5CF0] hover:bg-blue-100 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                            >
                              Approve for Consolidation
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={!isRfqLineQuoted(line)}
                            title={!isRfqLineQuoted(line) ? 'Supplier must submit a unit price first' : 'Approve and transfer to Purchase Order'}
                            onClick={() => handleSingleDecision(line, 'Approved', 'immediate')}
                            className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                          >
                            {lineHeld ? 'Move to PO Now' : 'Approve → PO'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSingleDecision(line, 'Negotiate')}
                            className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
                          >
                            Negotiate
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSingleDecision(line, 'Rejected')}
                            className="rounded border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            Reject
                          </button>
                        </>
                      )}
                      {requestEditable && !lineTransferred && lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-red-600 p-1 cursor-pointer"
                          title="Remove line"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 relative">
                    <label className="block text-xs font-medium text-[#334155]">
                      <span className="flex items-center justify-between gap-1">
                        <span>Internal SKU *</span>
                        <span
                          className={`text-[10px] ${
                            isStaff && skuResolution.conflictingCatalogueProduct
                              ? 'font-semibold text-red-700'
                              : showProposedFromSupplier
                              ? 'font-semibold text-[#1D5CF0]'
                              : 'font-normal text-[#64748B]'
                          }`}
                        >
                          {isStaff && skuResolution.conflictingCatalogueProduct
                            ? 'Conflict · Action Required'
                            : showProposedFromSupplier
                            ? 'Proposed from Supplier SKU'
                            : 'Importer'}
                        </span>
                      </span>
                      <input
                        ref={(el) => {
                          internalSkuInputRefs.current[line.id] = el;
                        }}
                        required
                        disabled={!requestEditable || lineTransferred}
                        value={displayedInternalSku}
                        onFocus={() => requestEditable && !lineTransferred && setActiveSuggestIndex(idx)}
                        onChange={(e) => {
                          setSkuError('');
                          setActiveSuggestIndex(idx);
                          const nextSku = e.target.value;
                          setEditedInternalSkuLineIds((prev) => {
                            const next = new Set(prev);
                            next.add(line.id);
                            return next;
                          });
                          const matchedCat = line.product_id
                            ? catalogue.find((p) => p.id === line.product_id)
                            : undefined;
                          const detached =
                            matchedCat &&
                            matchedCat.internal_sku.trim().toLowerCase() !== nextSku.trim().toLowerCase();
                          updateLine(idx, {
                            internal_sku: nextSku,
                            ...(detached
                              ? {
                                  product_id: undefined,
                                  supplier_sku: rfq ? line.supplier_sku : '',
                                }
                              : {}),
                          });
                        }}
                        placeholder="Search or enter Internal SKU (or 'New SKU')"
                        className={`mt-1 w-full rounded-lg border px-3 py-1.5 text-sm font-mono-tabular disabled:bg-[#F8FAFC] disabled:text-[#475569] ${
                          isStaff && skuResolution.conflictingCatalogueProduct
                            ? 'border-red-400 bg-red-50/40 ring-1 ring-red-300/60'
                            : showProposedFromSupplier
                            ? 'border-[#1D5CF0] bg-blue-50/40 ring-1 ring-[#1D5CF0]/25'
                            : 'border-[#CBD5E1]'
                        }`}
                      />
                    </label>
                    <label className="block text-xs font-medium text-[#334155]">
                      <span className="flex items-center justify-between gap-1">
                        <span>
                          Supplier SKU{quoteEditable && isNewProduct ? ' *' : ''}
                        </span>
                        <span
                          className={`text-[10px] ${
                            quoteEditable && needsSupplierSku
                              ? 'font-semibold text-amber-700'
                              : 'font-normal text-[#64748B]'
                          }`}
                        >
                          {quoteEditable && isNewProduct ? 'Supplier · Required for new product' : 'Supplier'}
                        </span>
                      </span>
                      <input
                        required={quoteEditable && isNewProduct}
                        disabled={!quoteEditable}
                        value={line.supplier_sku}
                        onChange={(e) => {
                          setSkuError('');
                          updateLine(idx, { supplier_sku: e.target.value });
                        }}
                        placeholder={
                          quoteEditable
                            ? isNewProduct
                              ? 'Enter Supplier SKU (required)'
                              : 'Confirm or update Supplier SKU'
                            : 'Entered by supplier'
                        }
                        className={`mt-1 w-full rounded-lg border px-3 py-1.5 text-sm font-mono-tabular disabled:bg-[#F8FAFC] disabled:text-[#475569] ${
                          quoteEditable
                            ? needsSupplierSku
                              ? 'border-amber-400 bg-amber-50/40 ring-1 ring-amber-300/60 focus:outline-none focus:ring-2 focus:ring-amber-400/50'
                              : 'border-[#1D5CF0] bg-white ring-1 ring-[#1D5CF0]/20 focus:outline-none focus:ring-2 focus:ring-[#1D5CF0]/40'
                            : 'border-[#CBD5E1]'
                        }`}
                      />
                    </label>
                    <label className="block text-xs font-medium text-[#334155]">
                      Product Name *
                      <input
                        required
                        disabled={!requestEditable}
                        value={line.description}
                        onChange={(e) => updateLine(idx, { description: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-sm disabled:bg-[#F8FAFC]"
                      />
                    </label>

                    {isStaff && !lineTransferred && showProposedFromSupplier && !skuResolution.conflictingCatalogueProduct && (
                      <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#BFDBFE] bg-blue-50/70 px-3 py-2 text-xs text-[#1E3A8A]">
                        <div>
                          <span className="font-semibold">Proposed Internal SKU:</span>{' '}
                          <span className="font-mono-tabular font-bold">{skuResolution.proposedInternalSku}</span>{' '}
                          <span className="text-[#334155]">
                            (from Supplier SKU — will replace &ldquo;{line.internal_sku.trim() || 'New SKU'}&rdquo; on approval and PO transfer, or edit above to use a different SKU).
                          </span>
                        </div>
                      </div>
                    )}

                    {isStaff && !lineTransferred && skuResolution.conflictingCatalogueProduct && (
                      <div className="md:col-span-3 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2.5 text-xs text-red-900">
                        <div className="flex items-start gap-2 min-w-0 flex-1">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-red-700 mt-0.5" />
                          <div>
                            <span className="font-semibold">Catalogue SKU Conflict:</span>{' '}
                            Proposed Internal SKU{' '}
                            <span className="font-mono-tabular font-bold">{skuResolution.proposedInternalSku}</span>{' '}
                            already belongs to catalogue product{' '}
                            <span className="font-mono-tabular font-semibold">
                              {skuResolution.conflictingCatalogueProduct.internal_sku}
                            </span>{' '}
                            ({skuResolution.conflictingCatalogueProduct.name}). Link the existing product or choose a unique Internal SKU before approving or transferring to a PO.
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => applyCatalogueMatch(idx, skuResolution.conflictingCatalogueProduct!)}
                            className="rounded-lg bg-[#1D5CF0] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                          >
                            Link to {skuResolution.conflictingCatalogueProduct.internal_sku}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditedInternalSkuLineIds((prev) => {
                                const next = new Set(prev);
                                next.add(line.id);
                                return next;
                              });
                              if (isNewSkuPlaceholder(line.internal_sku)) {
                                updateLine(idx, { internal_sku: skuResolution.proposedInternalSku });
                              }
                              setTimeout(() => {
                                const el = internalSkuInputRefs.current[line.id];
                                el?.focus();
                                el?.select();
                              }, 0);
                            }}
                            className="rounded-lg border border-red-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 cursor-pointer"
                          >
                            Enter Unique SKU
                          </button>
                        </div>
                      </div>
                    )}

                    {supplierSkuConflict && !skuResolution.conflictingCatalogueProduct && (
                      <div className="md:col-span-3 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                        <div>
                          <span className="font-semibold">Supplier SKU Conflict Warning:</span>{' '}
                          <span className="font-mono-tabular font-semibold">{supplierSkuConflict.supplierSku}</span> is already
                          mapped for this supplier to master SKU{' '}
                          <span className="font-mono-tabular font-semibold">{supplierSkuConflict.conflictingProduct.internal_sku}</span>{' '}
                          ({supplierSkuConflict.conflictingProduct.name}). Importer review is required before confirming.
                        </div>
                      </div>
                    )}

                    {requestEditable && suggestions.length > 0 && (
                      <div className="md:col-span-3 rounded-lg border border-[#BFDBFE] bg-blue-50/40 divide-y divide-blue-100">
                        {suggestions.map((m) => {
                          const mappedSupSku = resolveSupplierSkuForProduct(m, supplierId);
                          const mLc = getLatestLandedCostForSku(m.internal_sku);
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => applyCatalogueMatch(idx, m)}
                              className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-[#EFF6FF] cursor-pointer"
                            >
                              <span>
                                <span className="font-mono-tabular font-semibold text-[#0F172A]">{m.internal_sku}</span>
                                {mappedSupSku ? (
                                  <span className="text-[#475569]"> · {mappedSupSku}</span>
                                ) : m.supplier_sku ? (
                                  <span className="text-[#64748B]"> · {m.supplier_sku} (other supplier)</span>
                                ) : null}{' '}
                                — <span className="text-[#0F172A]">{m.name}</span>
                                {m.category ? <span className="text-[#64748B]"> [{m.category}]</span> : null}
                              </span>
                              <span className="flex items-center gap-2 font-mono-tabular">
                                <span className="font-semibold text-[#1D5CF0]">
                                  Last: {m.default_currency} {m.last_unit_price} ({m.units_per_carton}/ctn)
                                </span>
                                {isStaff && mLc && (
                                  <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-800">
                                    Landed NZD ${Number(mLc.final_landed_unit_cost_nzd).toFixed(2)}
                                  </span>
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-8 gap-3 items-end">
                    <label className="block text-xs font-medium text-[#334155]">
                      Quantity *
                      <input
                        type="number"
                        step="any"
                        min="0.0001"
                        required
                        disabled={!requestEditable}
                        value={line.quantity}
                        onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-sm font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    <label className="block text-xs font-medium text-[#334155]">
                      Unit
                      <input
                        required
                        disabled={!requestEditable}
                        value={line.unit}
                        onChange={(e) => updateLine(idx, { unit: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-sm disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    <label className="block text-xs font-medium text-[#334155]">
                      Units/Ctn
                      <input
                        type="number"
                        min="1"
                        disabled={!requestEditable && !quoteEditable}
                        value={line.units_per_carton}
                        onChange={(e) => updateLine(idx, { units_per_carton: Math.max(1, Number(e.target.value) || 1) })}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-sm font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    <label className="block text-xs font-medium text-[#334155]">
                      CBM/Ctn
                      <input
                        type="number"
                        step="0.0001"
                        min="0"
                        disabled={!requestEditable && !quoteEditable}
                        value={line.carton_cbm}
                        onChange={(e) => updateLine(idx, { carton_cbm: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-sm font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    <label className="block text-xs font-medium text-[#334155]">
                      Gross kg/Ctn
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={!requestEditable && !quoteEditable}
                        value={line.carton_gross_kg}
                        onChange={(e) => updateLine(idx, { carton_gross_kg: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-sm font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    {isStaff && (
                      <label className="block text-xs font-medium text-[#334155]">
                        Private Target ({currency})
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          disabled={!requestEditable}
                          value={line.target || ''}
                          onChange={(e) => updateLine(idx, { target: e.target.value })}
                          className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-sm font-mono-tabular disabled:bg-[#F8FAFC]"
                        />
                      </label>
                    )}
                    <label className="block text-xs font-medium text-[#334155]">
                      Supplier Quote ({currency})
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        disabled={!quoteEditable}
                        placeholder={quoteEditable ? 'Enter unit price' : '—'}
                        value={line.price || ''}
                        onChange={(e) => updateLine(idx, { price: e.target.value })}
                        className={`mt-1 w-full rounded-lg border px-2.5 py-1.5 text-sm font-mono-tabular disabled:bg-[#F8FAFC] ${
                          quoteEditable
                            ? 'border-[#1D5CF0] bg-white ring-1 ring-[#1D5CF0]/20 focus:outline-none focus:ring-2 focus:ring-[#1D5CF0]/40'
                            : 'border-[#CBD5E1]'
                        }`}
                      />
                    </label>
                    <div className="text-xs font-mono-tabular text-[#475569] pb-1.5">
                      <div>{metrics.cartons} ctns · {metrics.cbmText} CBM · {metrics.grossKgText} kg</div>
                      <div className="font-semibold text-[#0F172A]">
                        {moneyText(metrics.lineTotalCents, currency)}
                      </div>
                    </div>
                  </div>

                  {/* Specs, Packaging & Supplier Quote Details */}
                  <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 pt-1 border-t border-slate-100">
                    <label className="block text-[11px] font-medium text-[#475569] md:col-span-2">
                      Specifications &amp; Packaging Requirements
                      <input
                        disabled={!requestEditable}
                        value={line.specifications || ''}
                        onChange={(e) => updateLine(idx, { specifications: e.target.value })}
                        placeholder="Material spec, carton markings, inner polybag..."
                        className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 text-xs disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    <label className="block text-[11px] font-medium text-[#475569]">
                      MOQ
                      <input
                        type="number"
                        min="1"
                        disabled={!quoteEditable}
                        value={line.moq ?? ''}
                        onChange={(e) => updateLine(idx, { moq: e.target.value || undefined })}
                        placeholder="e.g. 50"
                        className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    <label className="block text-[11px] font-medium text-[#475569]">
                      Carton Dim. (cm)
                      <input
                        disabled={!quoteEditable && !requestEditable}
                        value={line.carton_dimensions || ''}
                        onChange={(e) => updateLine(idx, { carton_dimensions: e.target.value })}
                        placeholder="45x32x28"
                        className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    <label className="block text-[11px] font-medium text-[#475569]">
                      Lead Time (days)
                      <input
                        disabled={!quoteEditable}
                        value={line.lead_time ?? ''}
                        onChange={(e) => updateLine(idx, { lead_time: e.target.value || undefined })}
                        placeholder="e.g. 25 days"
                        className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    <label className="block text-[11px] font-medium text-[#475569]">
                      Est. Completion
                      <input
                        type="date"
                        disabled={!quoteEditable}
                        value={line.est_completion_date || ''}
                        onChange={(e) => updateLine(idx, { est_completion_date: e.target.value })}
                        className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    <label className="block text-[11px] font-medium text-[#475569] md:col-span-4">
                      Supplier Quotation Notes / HS Code
                      <input
                        disabled={!quoteEditable}
                        value={line.quotation_notes || ''}
                        onChange={(e) => updateLine(idx, { quotation_notes: e.target.value })}
                        placeholder="Price validity, factory notes, counteroffer response..."
                        className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 text-xs disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    <label className="block text-[11px] font-medium text-[#475569] md:col-span-2">
                      HS Code
                      <input
                        disabled={!quoteEditable && !requestEditable}
                        value={line.hs_code || ''}
                        onChange={(e) => updateLine(idx, { hs_code: e.target.value })}
                        placeholder="e.g. 8544.42"
                        className="mt-1 w-full rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </label>
                  </div>

                  {/* Product Image (JPEG / PNG) Upload, Full-Size Preview & Download */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-slate-50/70 px-3 py-2">
                    <div className="flex items-center gap-3 min-w-0">
                      {line.product_image ? (
                        line.product_image.url && !photoUnavailableByLineId[line.id] ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewPhoto({
                                label: line.description || line.internal_sku || 'Product photo',
                                photo: line.product_image!,
                              })
                            }
                            className="group relative shrink-0 block rounded-lg border border-[#CBD5E1] bg-white overflow-hidden cursor-pointer hover:border-[#1D5CF0]"
                            title={`Click to view full-size preview of ${line.product_image.name}`}
                          >
                            <AuthorizedImage
                              url={line.product_image.url}
                              recordId={rfq?.id || null}
                              alt={line.description || line.internal_sku || 'Product photo'}
                              className="h-14 w-14 object-cover"
                              onAvailabilityChange={(ok) => {
                                setPhotoUnavailableByLineId((prev) => {
                                  const nextVal = !ok;
                                  return prev[line.id] === nextVal ? prev : { ...prev, [line.id]: nextVal };
                                });
                              }}
                              fallback={
                                <div className="h-14 w-14 flex items-center justify-center bg-amber-50 text-amber-600">
                                  <ImageOff className="h-5 w-5" />
                                </div>
                              }
                            />
                            <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-900/0 group-hover:bg-slate-900/35 transition-colors">
                              <Expand className="h-4 w-4 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                            </span>
                          </button>
                        ) : (
                          <div className="h-14 w-14 shrink-0 rounded-lg border border-amber-200 bg-amber-50 flex items-center justify-center text-amber-600">
                            <ImageOff className="h-5 w-5" />
                          </div>
                        )
                      ) : (
                        <div className="h-14 w-14 shrink-0 rounded-lg border border-dashed border-[#CBD5E1] bg-white flex items-center justify-center text-slate-400">
                          <ImagePlus className="h-5 w-5" />
                        </div>
                      )}
                      <div className="text-xs min-w-0">
                        <div className="font-medium text-[#0F172A]">
                          New Product Photo (JPEG / PNG · up to 50 MB)
                        </div>
                        {line.product_image ? (
                          <div className="mt-0.5 space-y-1">
                            <div className="text-[#475569] font-mono-tabular truncate">
                              {line.product_image.name} · {formatFileSize(line.product_image.size_bytes)}
                            </div>
                            {(!line.product_image.url || photoUnavailableByLineId[line.id]) ? (
                              <div className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                <span>Image unavailable — ask the importer to re-upload</span>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewPhoto({
                                      label: line.description || line.internal_sku || 'Product photo',
                                      photo: line.product_image!,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px] font-medium text-[#334155] hover:bg-[#F1F5F9] cursor-pointer"
                                >
                                  <Expand className="h-3 w-3 text-[#1D5CF0]" />
                                  Preview
                                </button>
                                <button
                                  type="button"
                                  disabled={downloadingPhotoLineId === line.id}
                                  onClick={() => void handleDownloadLinePhoto(line.id, line.product_image!)}
                                  className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-[#1D5CF0] hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
                                >
                                  <Download className="h-3 w-3" />
                                  {downloadingPhotoLineId === line.id ? 'Downloading...' : 'Download Image'}
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[#64748B] mt-0.5">
                            {requestEditable
                              ? 'Upload a .jpg, .jpeg, or .png product reference photo.'
                              : 'No product photo attached.'}
                          </div>
                        )}
                      </div>
                    </div>

                    {(requestEditable || quoteEditable) && (
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9]">
                          <ImagePlus className="h-3.5 w-3.5 text-[#1D5CF0]" />
                          <span>
                            {uploadingPhotoIdx === idx
                              ? 'Uploading...'
                              : line.product_image
                              ? 'Replace Photo'
                              : 'Upload JPEG / PNG'}
                          </span>
                          <input
                            type="file"
                            disabled={uploadingPhotoIdx === idx}
                            accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                            className="hidden"
                            onChange={(e) => {
                              void handleProductImageUpload(idx, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {quoteEditable && (
                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9]">
                            <FileUp className="h-3.5 w-3.5 text-[#1D5CF0]" />
                            <span>{uploadingDocIdx === idx ? 'Uploading...' : 'Attach Spec / Doc'}</span>
                            <input
                              type="file"
                              disabled={uploadingDocIdx === idx}
                              className="hidden"
                              onChange={(e) => {
                                void handleSupportingDocUpload(idx, e.target.files?.[0]);
                                e.target.value = '';
                              }}
                            />
                          </label>
                        )}
                        {requestEditable && line.product_image && (
                          <button
                            type="button"
                            onClick={() => {
                              setPhotoUnavailableByLineId((prev) => ({ ...prev, [line.id]: false }));
                              updateLine(idx, { product_image: null });
                            }}
                            className="rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    )}
                    {line.supporting_docs && line.supporting_docs.length > 0 && (
                      <div className="w-full flex flex-wrap gap-1.5 pt-1 border-t border-slate-200/70">
                        {line.supporting_docs.map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => {
                              if (!d.url) {
                                setImageError('Attachment unavailable — ask the uploader to re-upload.');
                                return;
                              }
                              void triggerAuthorizedDownload(d.url, d.name, { recordId: rfq?.id || null }).catch((err) => {
                                setImageError(err instanceof Error ? err.message : 'Download failed.');
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px] font-medium text-[#1D5CF0] hover:bg-blue-50 cursor-pointer"
                          >
                            <Download className="h-3 w-3" />
                            {d.name} ({formatFileSize(d.size_bytes)})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {requestEditable && (
            <button
              type="button"
              onClick={addLine}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
            >
              <Plus className="h-3.5 w-3.5" /> Add Product Line
            </button>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-xs font-mono-tabular">
            <div className="flex flex-wrap gap-4">
              <span>Qty: {summary.quantitySummary}</span>
              {isStaff && <span>Target Total: {moneyText(summary.targetCents, currency)}</span>}
              <span className="font-semibold text-[#0F172A]">
                Quoted Total: {summary.pricedCount ? moneyText(summary.quoteCents, currency) : '—'} ({summary.pricedCount}/{lines.length} priced)
              </span>
              <span>
                {summary.totalCartons} ctns · {formatPlainScaled(summary.totalCbmScaled4, 4)} CBM · {formatPlainScaled(summary.totalGrossKgScaled2, 2)} kg
              </span>
            </div>
            {(requestEditable || quoteEditable) ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => submitRfqWithStatus(true)}
                  className="rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] cursor-pointer"
                >
                  {quoteEditable ? 'Save Quote Draft' : 'Save as Draft'}
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                >
                  {quoteEditable ? 'Submit Supplier Quotation' : 'Submit RFQ to Supplier'}
                </button>
              </div>
            ) : (
              <span className="text-xs text-[#64748B]">
                {rfqLocked
                  ? `Read-only (${rfq?.status})`
                  : !isStaff && !canQuote
                  ? 'Quoting permission required to enter supplier prices'
                  : 'Read-only view'}
              </span>
            )}
          </div>
        </form>
      </div>

      {/* Full-Size Product Photo Preview Lightbox */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-4xl overflow-hidden rounded-xl border border-slate-700 bg-white shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-[#0F172A] truncate">{previewPhoto.label}</div>
                <div className="text-xs font-mono-tabular text-[#64748B] truncate">
                  {previewPhoto.photo.name} · {formatFileSize(previewPhoto.photo.size_bytes)}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void triggerAuthorizedDownload(previewPhoto.photo.url, previewPhoto.photo.name, {
                      recordId: rfq?.id || null,
                    }).catch((err) => {
                      setImageError(err instanceof Error ? err.message : 'Download failed.');
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Image
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewPhoto(null)}
                  className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  aria-label="Close full-size preview"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center">
              <AuthorizedImage
                url={previewPhoto.photo.url}
                recordId={rfq?.id || null}
                alt={previewPhoto.photo.name}
                className="max-h-[74vh] max-w-full rounded-lg object-contain bg-white shadow-sm"
                fallback={
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-6 py-8 text-center text-sm font-medium text-amber-900">
                    Image unavailable — ask the importer to re-upload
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
