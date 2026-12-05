import React, { useMemo, useState } from 'react';
import { AlertTriangle, Layers, X } from 'lucide-react';
import { moneyText, roundedCents } from '../lib/calculations';
import {
  applyResolvedRfqLineSkuForApproval,
  isNewSkuPlaceholder,
  resolveRfqLineInternalSku,
} from '../lib/catalogueEngine';
import {
  getHeldConsolidationGroups,
  getHeldConsolidationLines,
  getTransferredRfqLineIds,
} from '../lib/rfqConsolidation';
import type { CatalogueProduct, CurrencyCode, POLine, SFRecord, Supplier } from '../lib/types';

const CURRENCIES: CurrencyCode[] = ['USD', 'NZD', 'CNY'];

interface ConsolidatePOModalProps {
  rfqs: SFRecord[];
  purchaseOrders?: SFRecord[];
  catalogue?: CatalogueProduct[];
  suppliers: Supplier[];
  currentUserName?: string;
  onClose: () => void;
  onCreateConsolidatedPO: (payload: {
    supplier_id: string;
    reference: string;
    title: string;
    currency: CurrencyCode;
    incoterms: string;
    pol: string;
    pod: string;
    lines: Omit<POLine, 'po_id'>[];
  }) => void;
}

export const ConsolidatePOModal: React.FC<ConsolidatePOModalProps> = ({
  rfqs,
  purchaseOrders = [],
  catalogue = [],
  suppliers,
  currentUserName,
  onClose,
  onCreateConsolidatedPO,
}) => {
  const transferredLineIds = useMemo(
    () => getTransferredRfqLineIds([...rfqs, ...purchaseOrders]),
    [rfqs, purchaseOrders],
  );

  const heldGroups = useMemo(
    () => getHeldConsolidationGroups(rfqs, transferredLineIds),
    [rfqs, transferredLineIds],
  );

  const initialGroup = heldGroups[0];
  const [supplierId, setSupplierId] = useState(initialGroup?.supplier_id || suppliers[0]?.id || '');
  const [currency, setCurrency] = useState<CurrencyCode>(initialGroup?.currency || 'USD');
  const [reference, setReference] = useState(`PO-2026-${Math.floor(100 + Math.random() * 850)}`);
  const [title, setTitle] = useState('Consolidated Multi-RFQ Purchase Order');
  const [incoterms, setIncoterms] = useState('FOB Shenzhen');
  const [pol, setPol] = useState('Yantian, CN');
  const [pod, setPod] = useState('Auckland, NZ');
  const [submitting, setSubmitting] = useState(false);

  const supplierNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of suppliers) map.set(s.id, s.name);
    return map;
  }, [suppliers]);

  const candidateLines = useMemo(
    () =>
      getHeldConsolidationLines(rfqs, {
        supplierId,
        currency,
        transferredLineIds,
      }),
    [rfqs, supplierId, currency, transferredLineIds],
  );

  const otherCurrencyGroupsForSupplier = useMemo(
    () => heldGroups.filter((g) => g.supplier_id === supplierId && g.currency !== currency),
    [heldGroups, supplierId, currency],
  );

  const [pickedIds, setPickedIds] = useState<Set<string>>(
    () => new Set(candidateLines.map((c) => c.line.id)),
  );
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, string>>({});
  const [skuOverrides, setSkuOverrides] = useState<Record<string, string>>({});
  const [productIdOverrides, setProductIdOverrides] = useState<Record<string, string | null | undefined>>({});
  const [skuError, setSkuError] = useState('');

  const selectAllForPair = (nextSupId: string, nextCurr: CurrencyCode) => {
    const nextCandidates = getHeldConsolidationLines(rfqs, {
      supplierId: nextSupId,
      currency: nextCurr,
      transferredLineIds,
    });
    setPickedIds(new Set(nextCandidates.map((c) => c.line.id)));
  };

  const handleSupplierChange = (newSupId: string) => {
    setSupplierId(newSupId);
    // If the newly chosen supplier has held lines in another currency but none in the current one, switch automatically
    const hasCurrentCurrency = heldGroups.some(
      (g) => g.supplier_id === newSupId && g.currency === currency,
    );
    const fallbackGroup = heldGroups.find((g) => g.supplier_id === newSupId);
    const nextCurrency = !hasCurrentCurrency && fallbackGroup ? fallbackGroup.currency : currency;
    if (nextCurrency !== currency) {
      setCurrency(nextCurrency);
    }
    selectAllForPair(newSupId, nextCurrency);
  };

  const handleCurrencyChange = (newCurr: CurrencyCode) => {
    setCurrency(newCurr);
    selectAllForPair(supplierId, newCurr);
  };

  const handlePickGroup = (supId: string, curr: CurrencyCode) => {
    setSupplierId(supId);
    setCurrency(curr);
    selectAllForPair(supId, curr);
  };

  const selectedItems = candidateLines.filter((c) => pickedIds.has(c.line.id));
  const allPicked = candidateLines.length > 0 && selectedItems.length === candidateLines.length;
  const totalCents = selectedItems.reduce((sum, { line }) => {
    const q = qtyOverrides[line.id] ?? line.approved_qty ?? line.quantity;
    const p = line.price || line.target || '0';
    return sum + (roundedCents(q, p) ?? 0n);
  }, 0n);

  const countForSupplier = (supId: string) =>
    heldGroups.filter((g) => g.supplier_id === supId).reduce((sum, g) => sum + g.lineCount, 0);

  const countForCurrency = (curr: CurrencyCode) =>
    heldGroups
      .filter((g) => g.supplier_id === supplierId && g.currency === curr)
      .reduce((sum, g) => sum + g.lineCount, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
      <div className="max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
          <div>
            <h2 className="text-xl font-bold text-[#0F172A]">Consolidate Approved RFQs into One Purchase Order</h2>
            <p className="text-xs text-[#64748B]">
              Combine lines held for consolidation across multiple RFQs for the same supplier and currency into one PO. Already-transferred lines are automatically excluded.
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        {heldGroups.length > 0 && (
          <div className="rounded-xl border border-[#BFDBFE] bg-blue-50/60 px-4 py-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E3A8A]">
              <Layers className="h-3.5 w-3.5 text-[#1D5CF0]" />
              <span>Held for Consolidation ({heldGroups.reduce((s, g) => s + g.lineCount, 0)} line(s) ready across {heldGroups.length} supplier/currency group(s))</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {heldGroups.map((g) => {
                const isSelected = g.supplier_id === supplierId && g.currency === currency;
                return (
                  <button
                    key={`${g.supplier_id}-${g.currency}`}
                    type="button"
                    onClick={() => handlePickGroup(g.supplier_id, g.currency)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#1D5CF0] bg-[#1D5CF0] text-white'
                        : 'border-[#BFDBFE] bg-white text-[#1E3A8A] hover:bg-blue-50'
                    }`}
                  >
                    {supplierNameById.get(g.supplier_id) || g.supplier_id} · {g.currency} ({g.lineCount} line{g.lineCount === 1 ? '' : 's'} / {g.rfqCount} RFQ{g.rfqCount === 1 ? '' : 's'})
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {skuError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {skuError}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSkuError('');
            if (!selectedItems.length || submitting) return;

            const resolvedPayloads: Array<{
              rfq: SFRecord;
              line: (typeof selectedItems)[number]['line'];
              resolvedInternalSku: string;
              resolvedProductId: string | null | undefined;
            }> = [];

            for (const item of selectedItems) {
              const overrideSku = skuOverrides[item.line.id];
              const hasProductOverride = Object.prototype.hasOwnProperty.call(productIdOverrides, item.line.id);
              const res = applyResolvedRfqLineSkuForApproval(
                item.line,
                catalogue,
                overrideSku !== undefined || hasProductOverride
                  ? {
                      internal_sku: overrideSku !== undefined ? overrideSku : item.line.internal_sku,
                      product_id: hasProductOverride ? productIdOverrides[item.line.id] : item.line.product_id,
                    }
                  : undefined,
                isNewSkuPlaceholder(item.line.internal_sku),
              );
              if (!res.ok) {
                setSkuError(res.error);
                return;
              }
              resolvedPayloads.push({
                rfq: item.rfq,
                line: res.line,
                resolvedInternalSku: res.line.internal_sku,
                resolvedProductId: res.line.product_id,
              });
            }

            setSubmitting(true);
            const now = new Date().toISOString();
            const lines: Omit<POLine, 'po_id'>[] = resolvedPayloads.map(
              ({ rfq, line, resolvedInternalSku, resolvedProductId }, index) => ({
                id: `pol-${Date.now()}-${index + 1}`,
                line_no: index + 1,
                source_rfq_id: rfq.id,
                source_rfq_ref: rfq.reference,
                source_rfq_line_id: line.id,
                product_id: resolvedProductId,
                internal_sku: resolvedInternalSku,
                supplier_sku: line.supplier_sku,
                name: line.description,
                specifications: line.specifications,
                product_image: line.product_image || null,
                quantity: qtyOverrides[line.id] ?? line.approved_qty ?? line.quantity,
                unit: line.unit,
                unit_price: line.price || line.target || '0.00',
                moq: line.moq,
                lead_time: line.lead_time,
                units_per_carton: line.units_per_carton || 1,
                carton_dimensions: line.carton_dimensions,
                carton_cbm: line.carton_cbm || '0.0000',
                carton_gross_kg: line.carton_gross_kg || '0.00',
                carton_net_kg: line.carton_net_kg || '0.00',
                hs_code: line.hs_code,
                country_of_origin: line.country_of_origin,
                supplier_confirmed: false,
                importer_confirmed: true,
                importer_confirmed_by: currentUserName || 'Importer',
                importer_confirmed_at: now,
                remarks: `Consolidated from ${rfq.reference}`,
              }),
            );
            onCreateConsolidatedPO({ supplier_id: supplierId, reference, title, currency, incoterms, pol, pod, lines });
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="block text-xs font-medium text-[#334155]">
              Supplier (Same Supplier Required)
              <select
                value={supplierId}
                onChange={(e) => handleSupplierChange(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
              >
                {suppliers.map((s) => {
                  const held = countForSupplier(s.id);
                  return (
                    <option key={s.id} value={s.id}>
                      {s.name}{held > 0 ? ` (${held} held)` : ''}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              New PO Reference *
              <input
                required
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
              />
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              Currency (Same Currency Required)
              <select
                value={currency}
                onChange={(e) => handleCurrencyChange(e.target.value as CurrencyCode)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
              >
                {CURRENCIES.map((c) => {
                  const held = countForCurrency(c);
                  return (
                    <option key={c} value={c}>
                      {c}{held > 0 ? ` (${held} held)` : ''}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <label className="md:col-span-2 block text-xs font-medium text-[#334155]">
              PO Title *
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              Incoterms
              <input
                value={incoterms}
                onChange={(e) => setIncoterms(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              POL / POD
              <div className="mt-1 flex gap-1.5">
                <input
                  value={pol}
                  onChange={(e) => setPol(e.target.value)}
                  className="w-1/2 rounded-lg border border-[#CBD5E1] px-2 py-2 text-xs"
                />
                <input
                  value={pod}
                  onChange={(e) => setPod(e.target.value)}
                  className="w-1/2 rounded-lg border border-[#CBD5E1] px-2 py-2 text-xs"
                />
              </div>
            </label>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#E2E8F0]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-3 py-2.5 w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all held lines"
                      disabled={candidateLines.length === 0}
                      checked={allPicked}
                      onChange={(e) => {
                        setPickedIds(
                          e.target.checked
                            ? new Set(candidateLines.map((c) => c.line.id))
                            : new Set(),
                        );
                      }}
                    />
                  </th>
                  <th className="px-3 py-2.5">Source RFQ</th>
                  <th className="px-3 py-2.5">Internal SKU</th>
                  <th className="px-3 py-2.5">Supplier SKU</th>
                  <th className="px-3 py-2.5">Product</th>
                  <th className="px-3 py-2.5 text-right">Order Qty</th>
                  <th className="px-3 py-2.5 text-right">Unit Price ({currency})</th>
                  <th className="px-3 py-2.5 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {candidateLines.map(({ rfq, line }) => {
                  const qty = qtyOverrides[line.id] ?? line.approved_qty ?? line.quantity;
                  const price = line.price || line.target || '0';
                  const lineCents = roundedCents(qty, price);
                  const hasSkuOverride = skuOverrides[line.id] !== undefined;
                  const hasProdOverride = Object.prototype.hasOwnProperty.call(productIdOverrides, line.id);
                  const effectiveLine = {
                    ...line,
                    internal_sku: hasSkuOverride ? skuOverrides[line.id] : line.internal_sku,
                    product_id: hasProdOverride ? productIdOverrides[line.id] : line.product_id,
                  };
                  const skuRes = resolveRfqLineInternalSku({
                    line: effectiveLine,
                    catalogue,
                    startedAsPlaceholder: isNewSkuPlaceholder(line.internal_sku),
                  });
                  const needsSkuResolution =
                    Boolean(skuRes.conflictingCatalogueProduct) ||
                    skuRes.missingResolvedSku ||
                    hasSkuOverride ||
                    isNewSkuPlaceholder(line.internal_sku);

                  return (
                    <React.Fragment key={line.id}>
                      <tr className="hover:bg-[#F8FAFC]">
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={pickedIds.has(line.id)}
                            onChange={(e) => {
                              const next = new Set(pickedIds);
                              if (e.target.checked) next.add(line.id);
                              else next.delete(line.id);
                              setPickedIds(next);
                            }}
                          />
                        </td>
                        <td className="px-3 py-2 font-mono-tabular font-medium text-[#0F172A]">
                          {rfq.reference}
                          <span className="ml-1.5 text-[10px] font-semibold text-[#64748B]">{rfq.currency}</span>
                        </td>
                        <td className="px-3 py-2 font-mono-tabular font-semibold">
                          {needsSkuResolution ? (
                            <div className="space-y-1">
                              <input
                                value={hasSkuOverride ? skuOverrides[line.id] : skuRes.proposedInternalSku}
                                onChange={(e) => {
                                  setSkuError('');
                                  setSkuOverrides((prev) => ({ ...prev, [line.id]: e.target.value }));
                                  setProductIdOverrides((prev) => ({ ...prev, [line.id]: null }));
                                }}
                                placeholder="Enter unique Internal SKU"
                                className={`w-32 rounded border px-2 py-1 text-xs font-mono-tabular ${
                                  skuRes.conflictingCatalogueProduct || skuRes.missingResolvedSku
                                    ? 'border-red-400 bg-red-50/40'
                                    : 'border-[#1D5CF0] bg-blue-50/30'
                                }`}
                              />
                              {skuRes.isProposedFromSupplier && !skuRes.conflictingCatalogueProduct && (
                                <div className="text-[10px] font-medium text-[#1D5CF0]">Proposed from Supplier SKU</div>
                              )}
                            </div>
                          ) : (
                            skuRes.proposedInternalSku || line.internal_sku
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono-tabular text-[#475569]">{line.supplier_sku || '—'}</td>
                        <td className="px-3 py-2">{line.description}</td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            min="0.0001"
                            step="any"
                            value={qty}
                            onChange={(e) => setQtyOverrides({ ...qtyOverrides, [line.id]: e.target.value })}
                            className="w-24 rounded border border-[#CBD5E1] px-2 py-1 text-right font-mono-tabular"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-mono-tabular">
                          {currency} {Number(price).toFixed(2)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono-tabular font-semibold">
                          {moneyText(lineCents, currency)}
                        </td>
                      </tr>
                      {skuRes.conflictingCatalogueProduct && (
                        <tr className="bg-red-50/80">
                          <td colSpan={8} className="px-3 py-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-red-900">
                              <span className="inline-flex items-center gap-1.5">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-700" />
                                <span>
                                  Proposed SKU <strong className="font-mono-tabular">{skuRes.proposedInternalSku}</strong>{' '}
                                  already belongs to catalogue product{' '}
                                  <strong className="font-mono-tabular">
                                    {skuRes.conflictingCatalogueProduct.internal_sku}
                                  </strong>{' '}
                                  ({skuRes.conflictingCatalogueProduct.name}). Link that product or enter a unique Internal SKU above before consolidation.
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const cat = skuRes.conflictingCatalogueProduct!;
                                  setSkuError('');
                                  setSkuOverrides((prev) => ({ ...prev, [line.id]: cat.internal_sku }));
                                  setProductIdOverrides((prev) => ({ ...prev, [line.id]: cat.id }));
                                }}
                                className="rounded bg-[#1D5CF0] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                              >
                                Link to {skuRes.conflictingCatalogueProduct.internal_sku}
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
                {candidateLines.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-[#64748B] space-y-2">
                      <div>
                        No held, unconsolidated RFQ lines available for{' '}
                        <span className="font-semibold text-[#0F172A]">
                          {supplierNameById.get(supplierId) || 'this supplier'}
                        </span>{' '}
                        in <span className="font-semibold text-[#0F172A]">{currency}</span>.
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        Open an RFQ and click <span className="font-semibold text-[#1D5CF0]">Approve for Consolidation</span> on the lines you want to hold and combine into one PO.
                      </div>
                      {otherCurrencyGroupsForSupplier.length > 0 && (
                        <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                          <span className="text-[11px] text-[#475569]">Held lines for this supplier in another currency:</span>
                          {otherCurrencyGroupsForSupplier.map((g) => (
                            <button
                              key={g.currency}
                              type="button"
                              onClick={() => handleCurrencyChange(g.currency)}
                              className="rounded-lg border border-[#BFDBFE] bg-blue-50 px-2.5 py-1 text-xs font-semibold text-[#1D5CF0] hover:bg-blue-100 cursor-pointer"
                            >
                              Switch to {g.currency} ({g.lineCount} held)
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
            <span className="text-xs font-mono-tabular font-semibold text-[#0F172A]">
              Selected: {selectedItems.length} line(s) across {new Set(selectedItems.map((i) => i.rfq.id)).size} RFQ(s) · Currency: {currency} · Total: {moneyText(totalCents, currency)}
            </span>
            <button
              type="submit"
              disabled={selectedItems.length === 0 || submitting}
              className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-45 cursor-pointer"
            >
              {submitting ? 'Creating PO...' : `Create Consolidated PO (${selectedItems.length} lines)`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
