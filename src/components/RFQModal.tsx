import React, { useMemo, useState } from 'react';
import { Check, Clock, ImagePlus, Layers, Plus, Trash2, X } from 'lucide-react';
import { calculateLineMetrics, formatPlainScaled, moneyText, summarizeRFQLines } from '../lib/calculations';
import { formatFileSize, triggerAuthorizedDownload, uploadFileChunked } from '../lib/fileUpload';
import type { RFQApprovalTransferMode } from '../lib/rfqConsolidation';
import type { CatalogueProduct, CurrencyCode, MediaAttachment, PriceHistoryEntry, RFQLine, SFRecord, Supplier } from '../lib/types';
import { AuthorizedImage } from './AuthorizedMedia';

interface RFQModalProps {
  rfq: SFRecord | null;
  suppliers: Supplier[];
  catalogue: CatalogueProduct[];
  priceHistory: PriceHistoryEntry[];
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
  ) => void;
}

export const RFQModal: React.FC<RFQModalProps> = ({
  rfq,
  suppliers,
  catalogue,
  priceHistory,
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

  React.useEffect(() => {
    if (rfq?.rfq_lines?.length) {
      setLines(rfq.rfq_lines.map((l) => ({ ...l })));
    }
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

  const isNewProductLine = (line: RFQLine) => {
    if (line.product_id && catalogue.some((p) => p.id === line.product_id)) return false;
    const cleanInternal = line.internal_sku.trim().toLowerCase();
    if (!cleanInternal) return true;
    const matched = catalogue.find(
      (p) =>
        p.internal_sku.trim().toLowerCase() === cleanInternal &&
        (!supplierId || p.supplier_id === supplierId),
    );
    return !matched;
  };

  const summary = useMemo(() => summarizeRFQLines(lines), [lines]);

  const [uploadingPhotoIdx, setUploadingPhotoIdx] = useState<number | null>(null);

  const handleProductImageUpload = async (index: number, file: File | undefined) => {
    setImageError('');
    if (!file) return;
    setUploadingPhotoIdx(index);
    try {
      const uploaded = await uploadFileChunked(file, undefined, { jpegPngOnly: true });
      const attachment: MediaAttachment = {
        id: `rfq-img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: uploaded.filename,
        mime_type: uploaded.mime_type,
        kind: 'image',
        size_bytes: uploaded.size_bytes,
        url: uploaded.url,
      };
      updateLine(index, { product_image: attachment });
    } catch (err) {
      setImageError(err instanceof Error ? err.message : `Could not upload "${file.name}".`);
    } finally {
      setUploadingPhotoIdx(null);
    }
  };

  const findPreviousPrice = (sku: string) => {
    const clean = sku.trim().toLowerCase();
    if (!clean) return null;
    return priceHistory.find((h) => h.internal_sku.toLowerCase() === clean) || null;
  };

  const getSuggestions = (term: string) => {
    const q = term.trim().toLowerCase();
    if (!q) return [];
    return catalogue
      .filter((p) => {
        if (!isStaff && p.supplier_id !== supplierId) return false;
        return [p.internal_sku, p.supplier_sku, p.name].some((v) => String(v || '').toLowerCase().includes(q));
      })
      .slice(0, 6);
  };

  const applyCatalogueMatch = (index: number, product: CatalogueProduct) => {
    const prev = findPreviousPrice(product.internal_sku);
    setLines((prevLines) =>
      prevLines.map((line, idx) =>
        idx === index
          ? {
              ...line,
              product_id: product.id,
              internal_sku: product.internal_sku,
              supplier_sku: product.supplier_sku,
              description: product.name,
              unit: product.unit,
              units_per_carton: product.units_per_carton,
              carton_cbm: product.carton_cbm,
              carton_gross_kg: product.carton_gross_kg,
              carton_net_kg: product.carton_net_kg,
              previous_unit_price: prev?.unit_price || product.last_unit_price,
              previous_price_ref: prev?.source_ref || product.last_price_source || 'Catalogue',
              target: isStaff && !line.target ? product.last_unit_price : line.target,
            }
          : line,
      ),
    );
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

  const handleBulkDecision = (
    decision: 'Approved' | 'Rejected' | 'Negotiate',
    transferMode: RFQApprovalTransferMode = 'immediate',
  ) => {
    const ids = activeSelectedIds;
    if (!ids.length) return;
    setLines((prev) =>
      prev.map((l) =>
        ids.includes(l.id) && !isLineTransferred(l)
          ? {
              ...l,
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
      );
    }
    setSelectedLineIds(new Set());
  };

  const handleSingleDecision = (
    line: RFQLine,
    decision: 'Approved' | 'Rejected' | 'Negotiate',
    transferMode: RFQApprovalTransferMode = 'immediate',
  ) => {
    if (isLineTransferred(line)) return;
    setLines((prev) =>
      prev.map((l) =>
        l.id === line.id && !isLineTransferred(l)
          ? {
              ...l,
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
      );
    }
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
            setSkuError('');
            if (quoteEditable) {
              const missingIdx = lines.findIndex(
                (l) => isNewProductLine(l) && !String(l.supplier_sku || '').trim(),
              );
              if (missingIdx !== -1) {
                const missingLine = lines[missingIdx];
                setSkuError(
                  `Line ${missingIdx + 1} (${missingLine.description || missingLine.internal_sku || 'New Product'}) is a new product — please enter your Supplier SKU before submitting your quotation.`,
                );
                return;
              }
            }
            const normalizedLines = lines.map((l) => ({
              ...l,
              internal_sku: l.internal_sku.trim(),
              supplier_sku: (l.supplier_sku || '').trim(),
            }));
            const submittedLines = quoteEditable
              ? normalizedLines.map((l) =>
                  l.approval_status === 'Negotiate' && String(l.price || '').trim() !== ''
                    ? { ...l, approval_status: 'Pending' as const }
                    : l,
                )
              : normalizedLines;
            onSaveRFQ({
              id: rfq?.id,
              reference,
              title,
              supplier_id: supplierId,
              currency,
              due,
              details,
              status: quoteEditable ? 'Quoted' : rfq?.status || 'Open',
              lines: submittedLines,
            });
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
              const prevPrice = findPreviousPrice(line.internal_sku);
              const isNewProduct = isNewProductLine(line);
              const needsSupplierSku = isNewProduct && !String(line.supplier_sku || '').trim();
              const lineTransferred = isLineTransferred(line);
              const lineHeld = line.approval_status === 'Approved' && !lineTransferred;
              const linePoRef = getLinePoRef(line);
              const suggestions = activeSuggestIndex === idx && requestEditable && !lineTransferred ? getSuggestions(line.internal_sku || line.description) : [];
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
                      {isNewProduct && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="rounded border border-[#BFDBFE] bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-[#1D5CF0]">
                            New Product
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
                            Prev price: {prevPrice?.currency || currency} {prevPrice?.unit_price || line.previous_unit_price} ({prevPrice?.source_ref || line.previous_price_ref})
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isStaff && canApprove && rfq && !lineTransferred && (
                        <>
                          {!lineHeld && (
                            <button
                              type="button"
                              onClick={() => handleSingleDecision(line, 'Approved', 'hold')}
                              className="rounded border border-[#BFDBFE] bg-blue-50 px-2.5 py-1 text-xs font-medium text-[#1D5CF0] hover:bg-blue-100 cursor-pointer"
                            >
                              Approve for Consolidation
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleSingleDecision(line, 'Approved', 'immediate')}
                            className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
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
                        <span className="text-[10px] font-normal text-[#64748B]">Importer</span>
                      </span>
                      <input
                        required
                        disabled={!requestEditable}
                        value={line.internal_sku}
                        onFocus={() => requestEditable && setActiveSuggestIndex(idx)}
                        onChange={(e) => {
                          setActiveSuggestIndex(idx);
                          const nextSku = e.target.value;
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
                        placeholder="Search or enter Internal SKU (e.g. GW-MAR-1001)"
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-sm font-mono-tabular disabled:bg-[#F8FAFC] disabled:text-[#475569]"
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

                    {requestEditable && suggestions.length > 0 && (
                      <div className="md:col-span-3 rounded-lg border border-[#BFDBFE] bg-blue-50/40 divide-y divide-blue-100">
                        {suggestions.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => applyCatalogueMatch(idx, m)}
                            className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-[#EFF6FF]"
                          >
                            <span>
                              <span className="font-mono-tabular font-semibold text-[#0F172A]">{m.internal_sku}</span>
                              {m.supplier_sku ? ` · ${m.supplier_sku}` : ''} — {m.name}
                            </span>
                            <span className="font-mono-tabular font-semibold text-[#1D5CF0]">
                              Last: {m.default_currency} {m.last_unit_price} ({m.units_per_carton}/ctn)
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-7 gap-3 items-end">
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
                        disabled={!requestEditable}
                        value={line.units_per_carton}
                        onChange={(e) => updateLine(idx, { units_per_carton: Number(e.target.value) || 1 })}
                        className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-sm font-mono-tabular disabled:bg-[#F8FAFC]"
                      />
                    </label>
                    <label className="block text-xs font-medium text-[#334155]">
                      CBM/Ctn
                      <input
                        type="number"
                        step="0.0001"
                        min="0"
                        disabled={!requestEditable}
                        value={line.carton_cbm}
                        onChange={(e) => updateLine(idx, { carton_cbm: e.target.value })}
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
                      <div>{metrics.cartons} ctns · {metrics.cbmText} CBM</div>
                      <div className="font-semibold text-[#0F172A]">
                        {moneyText(metrics.lineTotalCents, currency)}
                      </div>
                    </div>
                  </div>

                  {/* Product Image (JPEG / PNG) Upload & Preview */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-slate-50/70 px-3 py-2">
                    <div className="flex items-center gap-3">
                      {line.product_image?.url ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (line.product_image?.url) {
                              void triggerAuthorizedDownload(line.product_image.url, line.product_image.name);
                            }
                          }}
                          className="shrink-0 block rounded-lg border border-[#CBD5E1] bg-white overflow-hidden cursor-pointer"
                          title={`Download ${line.product_image.name}`}
                        >
                          <AuthorizedImage
                            url={line.product_image.url}
                            alt={line.description || line.internal_sku || 'Product photo'}
                            className="h-14 w-14 object-cover"
                          />
                        </button>
                      ) : (
                        <div className="h-14 w-14 shrink-0 rounded-lg border border-dashed border-[#CBD5E1] bg-white flex items-center justify-center text-slate-400">
                          <ImagePlus className="h-5 w-5" />
                        </div>
                      )}
                      <div className="text-xs">
                        <div className="font-medium text-[#0F172A]">
                          New Product Photo (JPEG / PNG · up to 50 MB)
                        </div>
                        {line.product_image ? (
                          <div className="text-[#475569] font-mono-tabular mt-0.5">
                            {line.product_image.name} · {formatFileSize(line.product_image.size_bytes)}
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

                    {requestEditable && (
                      <div className="flex items-center gap-2">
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
                        {line.product_image && (
                          <button
                            type="button"
                            onClick={() => updateLine(idx, { product_image: null })}
                            className="rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                          >
                            Remove
                          </button>
                        )}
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
              <button
                type="submit"
                className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0]"
              >
                {quoteEditable ? 'Submit Supplier Quotation' : 'Save RFQ'}
              </button>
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
    </div>
  );
};
