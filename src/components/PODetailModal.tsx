import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileText, Plane, Plus, Search, Ship, X } from 'lucide-react';
import {
  calculateFreightConsolidationSummary,
  calculateLineMetrics,
  formatPlainScaled,
  moneyText,
  summarizePOLines,
} from '../lib/calculations';
import { exportCommercialInvoicePDF, exportPackingListPDF, exportPOLinesCSV } from '../lib/exports';
import { formatDateTimeInTimezone, NZ_TIMEZONE } from '../lib/timezone';
import type { ActivityEntry, CatalogueProduct, InvoiceMeta, MessageItem, POLine, SFRecord, ShipmentAllocation, Supplier } from '../lib/types';

interface PODetailModalProps {
  po: SFRecord;
  supplier: Supplier | undefined;
  catalogue: CatalogueProduct[];
  messages: MessageItem[];
  activity: ActivityEntry[];
  allocations?: ShipmentAllocation[];
  isStaff: boolean;
  canWriteOrders: boolean;
  canConfirm: boolean;
  canChat: boolean;
  canConsolidateFreight?: boolean;
  viewerTimezone?: string;
  currentUserName: string;
  onClose: () => void;
  onUpdateLines: (poId: string, lines: POLine[], summaryText: string) => void;
  onConfirmLines: (poId: string, lineIds: string[], party: 'supplier' | 'importer', confirmed: boolean) => void;
  onOpenConsolidateFreight?: (po: SFRecord, preselectedLineIds: string[]) => void;
  onSendMessage: (recordId: string, body: string) => void;
  onLogDocument: (docType: 'Commercial Invoice' | 'Packing List', docNumber: string, po: SFRecord) => void;
}

export const PODetailModal: React.FC<PODetailModalProps> = ({
  po,
  supplier,
  catalogue,
  messages,
  activity,
  allocations = [],
  isStaff,
  canWriteOrders,
  canConfirm,
  canChat,
  canConsolidateFreight = false,
  viewerTimezone = NZ_TIMEZONE,
  onClose,
  onUpdateLines,
  onConfirmLines,
  onOpenConsolidateFreight,
  onSendMessage,
  onLogDocument,
}) => {
  const PAGE_SIZE = 50;
  const lines = po.po_lines || [];
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [msgText, setMsgText] = useState('');
  const [skuAdd, setSkuAdd] = useState('');
  const [invoiceMeta, setInvoiceMeta] = useState<InvoiceMeta>({
    invoice_no: `CI-${po.reference}`,
    invoice_date: new Date().toISOString().slice(0, 10),
    incoterms: po.incoterms || 'FOB Shenzhen',
    payment_terms: '30% TT Deposit / 70% Balance against B/L',
    pol: po.pol || 'Yantian, CN',
    pod: po.pod || 'Auckland, NZ',
    consignee: 'Global Waves Limited, Auckland, New Zealand',
  });

  const filtered = useMemo(() => {
    const q = filter.toLowerCase().trim();
    if (!q) return lines;
    return lines.filter((l) =>
      [l.internal_sku, l.supplier_sku, l.name, l.source_rfq_ref, l.remarks].some((v) =>
        String(v || '')
          .toLowerCase()
          .includes(q),
      ),
    );
  }, [lines, filter]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageLines = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const summary = useMemo(() => summarizePOLines(lines), [lines]);
  const selectedLines = useMemo(() => lines.filter((l) => selectedIds.has(l.id)), [lines, selectedIds]);
  const exportScope = selectedLines.length > 0 ? selectedLines : lines;
  const scopeLabel = selectedLines.length > 0 ? `selected-${selectedLines.length}` : 'all';

  const allocatedByLine = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of allocations) {
      map.set(a.po_line_id, (map.get(a.po_line_id) || 0) + Number(a.allocated_qty || 0));
    }
    return map;
  }, [allocations]);

  const selectedFreightSummary = useMemo(
    () =>
      selectedLines.length > 0
        ? calculateFreightConsolidationSummary(
            selectedLines.map((l) => ({
              quantity: Math.max(0, Number(l.quantity) - (allocatedByLine.get(l.id) || 0)) || Number(l.quantity),
              units_per_carton: l.units_per_carton || 1,
              carton_cbm: l.carton_cbm || '0',
              carton_gross_kg: l.carton_gross_kg || '0',
              carton_net_kg: l.carton_net_kg || '0',
            })),
          )
        : null,
    [selectedLines, allocatedByLine],
  );

  const poActivity = useMemo(
    () => activity.filter((a) => a.entity_id === po.id || a.entity_ref === po.reference),
    [activity, po.id, po.reference],
  );

  const toggleLine = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const handleFieldChange = (lineId: string, patch: Partial<POLine>, summaryDesc: string) => {
    const updated = lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l));
    onUpdateLines(po.id, updated, summaryDesc);
  };

  const handleAddCatalogueLine = () => {
    const q = skuAdd.trim().toLowerCase();
    const match = catalogue.find(
      (p) => p.internal_sku.toLowerCase() === q || p.supplier_sku.toLowerCase() === q || p.name.toLowerCase().includes(q),
    );
    if (!match) return;
    const newLine: POLine = {
      id: `pol-${Date.now()}`,
      po_id: po.id,
      line_no: lines.length + 1,
      product_id: match.id,
      internal_sku: match.internal_sku,
      supplier_sku: match.supplier_sku,
      name: match.name,
      quantity: '50',
      unit: match.unit,
      unit_price: match.last_unit_price,
      units_per_carton: match.units_per_carton,
      carton_cbm: match.carton_cbm,
      carton_gross_kg: match.carton_gross_kg,
      carton_net_kg: match.carton_net_kg,
      supplier_confirmed: false,
      importer_confirmed: false,
      remarks: '',
    };
    onUpdateLines(po.id, [...lines, newLine], `Added SKU ${match.internal_sku} to ${po.reference}`);
    setSkuAdd('');
  };

  const supplierLocked = !isStaff; // Supplier CANNOT edit PO unit prices or quantities

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
      <div className="max-h-[94vh] w-full max-w-[1380px] overflow-y-auto rounded-xl border border-[#D5CEBE] bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#D5CEBE] pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#6D675C]">
              <span className="font-mono-tabular font-semibold text-[#1C242B]">{po.reference}</span>
              <span aria-hidden="true">·</span>
              <span>{supplier?.name || 'Supplier'}</span>
              <span aria-hidden="true">·</span>
              <span>Status: {po.status}</span>
              <span aria-hidden="true">·</span>
              <span>{lines.length} product lines</span>
            </div>
            <h2 className="mt-1 text-xl font-bold text-[#1C242B]">{po.title}</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportPOLinesCSV(po, exportScope, scopeLabel)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-xs font-medium text-[#36332C] hover:bg-[#FAF8F4] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" /> CSV ({selectedLines.length ? `Selected ${selectedLines.length}` : 'All'})
            </button>
            <button
              type="button"
              onClick={() => {
                exportCommercialInvoicePDF(po, exportScope, supplier, invoiceMeta);
                onLogDocument('Commercial Invoice', invoiceMeta.invoice_no, po);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3 py-2 text-xs font-semibold text-white hover:bg-[#132744] whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5" /> Commercial Invoice PDF
            </button>
            <button
              type="button"
              onClick={() => {
                const packed = exportScope.map((l) => {
                  const m = calculateLineMetrics(l);
                  return {
                    internal_sku: l.internal_sku,
                    supplier_sku: l.supplier_sku,
                    name: l.name,
                    quantity: l.quantity,
                    unit: l.unit,
                    units_per_carton: l.units_per_carton,
                    cartons: m.cartons,
                    cbm: m.cbmText,
                    gross_kg: m.grossKgText,
                    net_kg: m.netKgText,
                  };
                });
                exportPackingListPDF(po.reference, packed, supplier, invoiceMeta);
                onLogDocument('Packing List', `PL-${po.reference}`, po);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-xs font-medium text-[#36332C] hover:bg-[#FAF8F4] whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5" /> Packing List PDF
            </button>
            {isStaff && canConsolidateFreight && onOpenConsolidateFreight && (
              <button
                type="button"
                onClick={() => {
                  const preselect =
                    selectedLines.length > 0
                      ? selectedLines.map((l) => l.id)
                      : lines
                          .filter((l) => Math.max(0, Number(l.quantity) - (allocatedByLine.get(l.id) || 0)) > 0)
                          .map((l) => l.id);
                  onOpenConsolidateFreight(po, preselect);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Ship className="h-3.5 w-3.5" />
                <Plane className="h-3.5 w-3.5" />
                Consolidate to Container / Air Freight
                {selectedLines.length > 0 ? ` (${selectedLines.length})` : ''}
              </button>
            )}
            <button onClick={onClose} className="rounded-lg border border-[#B8AE9A] p-2 text-[#6D675C] hover:text-[#1C242B]">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {selectedFreightSummary && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#C4D0E2] bg-blue-50/70 px-3.5 py-2 text-xs text-[#292621]">
            <span className="font-semibold text-[#1B365D]">
              Selected for Container / Air Freight ({selectedFreightSummary.lineCount} lines):
            </span>
            <span className="font-mono-tabular">
              <b>{selectedFreightSummary.totalUnits.toLocaleString()}</b> units ·{' '}
              <b>{selectedFreightSummary.totalCartons}</b> ctns ·{' '}
              <b>{selectedFreightSummary.grossKgText} kg</b> GW ({selectedFreightSummary.netKgText} kg NW) ·{' '}
              <b>{selectedFreightSummary.cbmText} CBM</b> · Air Chargeable: <b>{selectedFreightSummary.chargeableKgText} kg</b>
            </span>
          </div>
        )}

        {/* Live Automatic Totals Strip */}
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 rounded-xl border border-[#D5CEBE] bg-[#FAF8F4] p-4 text-xs">
          <div>
            <div className="text-[#6D675C]">Order Total</div>
            <div className="mt-1 text-base font-bold font-mono-tabular text-[#1C242B]">
              {moneyText(summary.totalAmountCents, po.currency)}
            </div>
          </div>
          <div>
            <div className="text-[#6D675C]">Total Quantity</div>
            <div className="mt-1 text-base font-bold font-mono-tabular text-[#1C242B]">
              {summary.totalQty.toLocaleString()} units
            </div>
          </div>
          <div>
            <div className="text-[#6D675C]">Total Cartons</div>
            <div className="mt-1 text-base font-bold font-mono-tabular text-[#1C242B]">
              {summary.totalCartons.toLocaleString()} ctns
            </div>
          </div>
          <div>
            <div className="text-[#6D675C]">Total Volume</div>
            <div className="mt-1 text-base font-bold font-mono-tabular text-[#1C242B]">
              {formatPlainScaled(summary.totalCbmScaled4, 4)} CBM
            </div>
          </div>
          <div>
            <div className="text-[#6D675C]">Gross / Net Weight</div>
            <div className="mt-1 text-base font-bold font-mono-tabular text-[#1C242B]">
              {formatPlainScaled(summary.totalGrossKgScaled2, 2)} / {formatPlainScaled(summary.totalNetKgScaled2, 2)} kg
            </div>
          </div>
          <div>
            <div className="text-[#6D675C]">Confirmations</div>
            <div className="mt-1 text-xs font-mono-tabular font-semibold text-[#292621]">
              Sup: {summary.supplierConfirmedCount}/{lines.length} · Imp: {summary.importerConfirmedCount}/{lines.length}
            </div>
          </div>
        </div>

        {/* Invoice / Document Header Fields */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 rounded-xl border border-[#D5CEBE] p-3 text-xs">
          <label className="block font-medium text-[#5C584F]">
            Invoice No
            <input
              value={invoiceMeta.invoice_no}
              onChange={(e) => setInvoiceMeta({ ...invoiceMeta, invoice_no: e.target.value })}
              className="mt-1 w-full rounded border border-[#B8AE9A] px-2 py-1 font-mono-tabular text-[#1C242B]"
            />
          </label>
          <label className="block font-medium text-[#5C584F]">
            Incoterms
            <input
              value={invoiceMeta.incoterms}
              onChange={(e) => setInvoiceMeta({ ...invoiceMeta, incoterms: e.target.value })}
              className="mt-1 w-full rounded border border-[#B8AE9A] px-2 py-1 text-[#1C242B]"
            />
          </label>
          <label className="block font-medium text-[#5C584F]">
            POL
            <input
              value={invoiceMeta.pol}
              onChange={(e) => setInvoiceMeta({ ...invoiceMeta, pol: e.target.value })}
              className="mt-1 w-full rounded border border-[#B8AE9A] px-2 py-1 text-[#1C242B]"
            />
          </label>
          <label className="block font-medium text-[#5C584F]">
            POD
            <input
              value={invoiceMeta.pod}
              onChange={(e) => setInvoiceMeta({ ...invoiceMeta, pod: e.target.value })}
              className="mt-1 w-full rounded border border-[#B8AE9A] px-2 py-1 text-[#1C242B]"
            />
          </label>
          <label className="block font-medium text-[#5C584F]">
            Payment Terms
            <input
              value={invoiceMeta.payment_terms}
              onChange={(e) => setInvoiceMeta({ ...invoiceMeta, payment_terms: e.target.value })}
              className="mt-1 w-full rounded border border-[#B8AE9A] px-2 py-1 text-[#1C242B]"
            />
          </label>
        </div>

        {/* Filter, Bulk Selection & Confirmation Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setPage(0);
                }}
                placeholder="Filter SKUs or product name..."
                className="w-64 rounded-lg border border-[#B8AE9A] pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                const next = new Set(selectedIds);
                pageLines.forEach((l) => next.add(l.id));
                setSelectedIds(next);
              }}
              className="rounded-lg border border-[#B8AE9A] bg-white px-2.5 py-1.5 text-xs font-medium text-[#36332C] hover:bg-[#FAF8F4]"
            >
              Select Page ({pageLines.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(filtered.map((l) => l.id)))}
              className="rounded-lg border border-[#B8AE9A] bg-white px-2.5 py-1.5 text-xs font-medium text-[#36332C] hover:bg-[#FAF8F4]"
            >
              Select All ({filtered.length})
            </button>
            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="rounded-lg border border-[#B8AE9A] bg-white px-2.5 py-1.5 text-xs text-[#5C584F]"
              >
                Clear ({selectedIds.size})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isStaff && canWriteOrders && (
              <div className="flex items-center gap-1.5">
                <input
                  value={skuAdd}
                  onChange={(e) => setSkuAdd(e.target.value)}
                  list="po-sku-datalist"
                  placeholder="Add SKU from catalogue..."
                  className="w-48 rounded-lg border border-[#B8AE9A] px-2.5 py-1.5 text-xs font-mono-tabular"
                />
                <datalist id="po-sku-datalist">
                  {catalogue.map((c) => (
                    <option key={c.id} value={c.internal_sku}>
                      {c.supplier_sku} — {c.name}
                    </option>
                  ))}
                </datalist>
                <button
                  type="button"
                  onClick={handleAddCatalogueLine}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#B8AE9A] bg-white px-2.5 py-1.5 text-xs font-medium text-[#36332C] hover:bg-[#FAF8F4]"
                >
                  <Plus className="h-3.5 w-3.5" /> Add SKU
                </button>
              </div>
            )}

            {canConfirm && (
              <button
                type="button"
                disabled={selectedIds.size === 0}
                onClick={() => onConfirmLines(po.id, [...selectedIds], isStaff ? 'importer' : 'supplier', true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 whitespace-nowrap"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isStaff ? `Importer Confirm (${selectedIds.size})` : `Supplier Confirm (${selectedIds.size})`}
              </button>
            )}
          </div>
        </div>

        {/* High-Density 100+ Line Table */}
        <div className="overflow-x-auto rounded-xl border border-[#D5CEBE]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#FAF8F4] text-[11px] font-semibold text-[#5C584F] border-b border-[#D5CEBE]">
              <tr>
                <th className="px-2.5 py-2.5 w-8">
                  <input
                    type="checkbox"
                    checked={pageLines.length > 0 && pageLines.every((l) => selectedIds.has(l.id))}
                    onChange={(e) => {
                      const next = new Set(selectedIds);
                      pageLines.forEach((l) => (e.target.checked ? next.add(l.id) : next.delete(l.id)));
                      setSelectedIds(next);
                    }}
                  />
                </th>
                <th className="px-2 py-2.5">#</th>
                <th className="px-2.5 py-2.5">Internal SKU</th>
                <th className="px-2.5 py-2.5">Supplier SKU</th>
                <th className="px-2.5 py-2.5">Product</th>
                <th className="px-2.5 py-2.5 text-right">Qty</th>
                <th className="px-2.5 py-2.5 text-right">Unit ({po.currency})</th>
                <th className="px-2.5 py-2.5 text-right">Line Total</th>
                <th className="px-2.5 py-2.5 text-right">U/Ctn</th>
                <th className="px-2.5 py-2.5 text-right">Cartons</th>
                <th className="px-2.5 py-2.5 text-right">CBM</th>
                <th className="px-2.5 py-2.5 text-right">GW (kg)</th>
                <th className="px-2.5 py-2.5">Supplier</th>
                <th className="px-2.5 py-2.5">Importer</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6E0D4]">
              {pageLines.map((l) => {
                const m = calculateLineMetrics(l);
                return (
                  <tr key={l.id} className="hover:bg-slate-50/80">
                    <td className="px-2.5 py-2">
                      <input type="checkbox" checked={selectedIds.has(l.id)} onChange={() => toggleLine(l.id)} />
                    </td>
                    <td className="px-2 py-2 font-mono-tabular text-[#6D675C]">{l.line_no}</td>
                    <td className="px-2.5 py-2 font-mono-tabular font-semibold text-[#1C242B] whitespace-nowrap">
                      {l.internal_sku}
                    </td>
                    <td className="px-2.5 py-2 font-mono-tabular text-[#5C584F] whitespace-nowrap">
                      {l.supplier_sku || '—'}
                    </td>
                    <td className="px-2.5 py-2 min-w-[200px]">
                      <div className="font-medium text-[#1C242B]">{l.name}</div>
                      {l.source_rfq_ref && <div className="text-[11px] text-[#6D675C]">From {l.source_rfq_ref}</div>}
                      {(allocatedByLine.get(l.id) || 0) > 0 && (
                        <div className="text-[11px] font-mono-tabular text-[#1B365D]">
                          Moved to Freight: {allocatedByLine.get(l.id)} / {l.quantity} {l.unit}
                        </div>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      {isStaff && canWriteOrders ? (
                        <input
                          type="number"
                          min="0.0001"
                          step="any"
                          value={l.quantity}
                          onChange={(e) =>
                            handleFieldChange(l.id, { quantity: e.target.value }, `Updated qty on ${l.internal_sku} to ${e.target.value}`)
                          }
                          className="w-20 rounded border border-[#B8AE9A] px-1.5 py-1 text-right font-mono-tabular"
                        />
                      ) : (
                        <span className="font-mono-tabular">{l.quantity}</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      {!supplierLocked && canWriteOrders ? (
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={l.unit_price}
                          onChange={(e) =>
                            handleFieldChange(l.id, { unit_price: e.target.value }, `Updated unit price on ${l.internal_sku} to ${e.target.value}`)
                          }
                          className="w-20 rounded border border-[#B8AE9A] px-1.5 py-1 text-right font-mono-tabular"
                        />
                      ) : (
                        <span className="font-mono-tabular text-[#36332C]" title="Locked for supplier role">
                          {Number(l.unit_price).toFixed(2)}
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono-tabular font-semibold text-[#1C242B] whitespace-nowrap">
                      {moneyText(m.lineTotalCents, po.currency)}
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      <input
                        type="number"
                        min="1"
                        disabled={!canConfirm && !canWriteOrders}
                        value={l.units_per_carton}
                        onChange={(e) =>
                          handleFieldChange(l.id, { units_per_carton: Math.max(1, Number(e.target.value) || 1) }, `Updated units/carton on ${l.internal_sku}`)
                        }
                        className="w-14 rounded border border-[#B8AE9A] px-1.5 py-1 text-right font-mono-tabular disabled:bg-[#FAF8F4]"
                      />
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono-tabular">{m.cartons}</td>
                    <td className="px-2.5 py-2 text-right font-mono-tabular">{m.cbmText}</td>
                    <td className="px-2.5 py-2 text-right font-mono-tabular">{m.grossKgText}</td>
                    <td className="px-2.5 py-2 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={isStaff || !canConfirm}
                        onClick={() => onConfirmLines(po.id, [l.id], 'supplier', !l.supplier_confirmed)}
                        className={`text-xs font-semibold ${l.supplier_confirmed ? 'text-emerald-700' : 'text-amber-700'} disabled:opacity-80`}
                      >
                        {l.supplier_confirmed ? 'Confirmed' : 'Pending'}
                      </button>
                    </td>
                    <td className="px-2.5 py-2 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={!isStaff || !canConfirm}
                        onClick={() => onConfirmLines(po.id, [l.id], 'importer', !l.importer_confirmed)}
                        className={`text-xs font-semibold ${l.importer_confirmed ? 'text-emerald-700' : 'text-amber-700'} disabled:opacity-80`}
                      >
                        {l.importer_confirmed ? 'Confirmed' : 'Pending'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {pageCount > 1 && (
          <div className="flex items-center justify-between text-xs text-[#5C584F]">
            <span className="font-mono-tabular">
              Showing {safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} of {filtered.length} lines
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="rounded-lg border border-[#B8AE9A] px-3 py-1.5 font-medium disabled:opacity-45"
              >
                Previous
              </button>
              <span className="font-mono-tabular">
                Page {safePage + 1} / {pageCount}
              </span>
              <button
                type="button"
                disabled={safePage >= pageCount - 1}
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                className="rounded-lg border border-[#B8AE9A] px-3 py-1.5 font-medium disabled:opacity-45"
              >
                Next
              </button>
            </div>
          </div>
        )}

        {/* Messages & Automatic Activity History */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[#D5CEBE] pt-4">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-[#1C242B]">Messages ({messages.length})</h3>
            <div className="max-h-44 overflow-y-auto space-y-2 rounded-lg border border-[#D5CEBE] p-3 bg-[#FAF8F4]">
              {messages.map((m) => (
                <div key={m.id} className="rounded-lg bg-white border border-[#D5CEBE] p-2.5 text-xs">
                  <div className="font-semibold text-[#292621]">
                    {m.author_name} · <span className="font-normal text-[#6D675C]">{formatDateTimeInTimezone(m.created_at, viewerTimezone)}</span>
                  </div>
                  <p className="mt-1 text-[#36332C]">{m.body}</p>
                </div>
              ))}
              {messages.length === 0 && <p className="text-xs text-[#6D675C]">No messages yet.</p>}
            </div>
            {canChat && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!msgText.trim()) return;
                  onSendMessage(po.id, msgText.trim());
                  setMsgText('');
                }}
                className="flex gap-2"
              >
                <input
                  value={msgText}
                  onChange={(e) => setMsgText(e.target.value)}
                  placeholder="Write message to supplier/team..."
                  className="flex-1 rounded-lg border border-[#B8AE9A] px-3 py-1.5 text-xs"
                />
                <button type="submit" className="rounded-lg bg-[#1B365D] px-3 py-1.5 text-xs font-semibold text-white">
                  Send
                </button>
              </form>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-[#1C242B]">Automatic Activity History ({poActivity.length})</h3>
            <div className="max-h-56 overflow-y-auto space-y-1.5 rounded-lg border border-[#D5CEBE] p-3 bg-[#FAF8F4] text-xs">
              {poActivity.map((a) => (
                <div key={a.id} className="rounded-lg bg-white border border-[#D5CEBE] p-2">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#6D675C]">
                    <span className="font-semibold text-[#292621]">
                      {a.actor_name} · {a.actor_role}
                      {a.actor_country ? ` (${a.actor_country})` : ''}
                    </span>
                    <span className="font-mono-tabular">{formatDateTimeInTimezone(a.happened_at, viewerTimezone)}</span>
                  </div>
                  {a.actor_local_datetime && (
                    <div className="text-[10px] font-mono-tabular text-[#6D675C] mt-0.5">
                      Actor Country Time: {a.actor_local_datetime}
                    </div>
                  )}
                  <div className="mt-0.5 text-[#36332C]">{a.summary}</div>
                </div>
              ))}
              {poActivity.length === 0 && <p className="text-[#6D675C]">No activity recorded yet.</p>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
