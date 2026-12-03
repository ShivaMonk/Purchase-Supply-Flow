import React, { useMemo, useState } from 'react';
import { Layers, PackageCheck, Plus, Search, Ship } from 'lucide-react';
import { calculateFreightConsolidationSummary } from '../lib/calculations';
import {
  getReadyToShipItems,
  isShipmentInDraftPlanning,
  parsePositiveQty,
  type ReadyToShipItem,
} from '../lib/procurementWorkflow';
import type { SFRecord, ShipmentAllocation, Supplier } from '../lib/types';
import { AuthorizedImage } from './AuthorizedMedia';

interface ReadyToShipPanelProps {
  purchaseOrders: SFRecord[];
  shipments: SFRecord[];
  allocations: ShipmentAllocation[];
  suppliers: Supplier[];
  isStaff: boolean;
  canManageShipments: boolean;
  onCreateNewContainerWithItems: (
    items: Array<{ po: SFRecord; lineId: string; qty: string }>,
  ) => void;
  onAddItemsToDraftContainer: (
    shipment: SFRecord,
    items: Array<{ po: SFRecord; lineId: string; qty: string }>,
  ) => void;
  onOpenPO: (po: SFRecord) => void;
}

export const ReadyToShipPanel: React.FC<ReadyToShipPanelProps> = ({
  purchaseOrders,
  shipments,
  allocations,
  suppliers,
  isStaff,
  canManageShipments,
  onCreateNewContainerWithItems,
  onAddItemsToDraftContainer,
  onOpenPO,
}) => {
  const [search, setSearch] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('ALL');
  const [poFilter, setPoFilter] = useState('ALL');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, string>>({});
  const [targetDraftId, setTargetDraftId] = useState('');

  const supplierMap = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);

  const readyItems = useMemo(
    () => getReadyToShipItems(purchaseOrders, allocations),
    [purchaseOrders, allocations],
  );

  const draftContainers = useMemo(
    () => shipments.filter((s) => s.kind === 'Shipment' && isShipmentInDraftPlanning(s)),
    [shipments],
  );

  const availablePOs = useMemo(() => {
    const seen = new Map<string, string>();
    for (const item of readyItems) {
      seen.set(item.po.id, item.po.reference);
    }
    return Array.from(seen.entries());
  }, [readyItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return readyItems.filter((item) => {
      if (isStaff && supplierFilter !== 'ALL' && item.po.supplier_id !== supplierFilter) return false;
      if (poFilter !== 'ALL' && item.po.id !== poFilter) return false;
      if (!q) return true;
      const supName = supplierMap.get(item.po.supplier_id)?.name || '';
      return [
        item.line.internal_sku,
        item.line.supplier_sku,
        item.line.name,
        item.po.reference,
        supName,
      ].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [readyItems, search, supplierFilter, poFilter, isStaff, supplierMap]);

  const selectedEntries = useMemo(() => {
    return filteredItems
      .filter((item) => selectedIds.has(item.line.id))
      .map((item) => {
        const raw = qtyOverrides[item.line.id] ?? String(item.remainingReadyQty);
        const clamped = Math.min(item.remainingReadyQty, Math.max(0, parsePositiveQty(raw)));
        return { item, qty: clamped > 0 ? clamped : item.remainingReadyQty };
      });
  }, [filteredItems, selectedIds, qtyOverrides]);

  const selectedCargoSummary = useMemo(
    () =>
      calculateFreightConsolidationSummary(
        selectedEntries.map(({ item, qty }) => ({
          quantity: qty,
          units_per_carton: item.line.units_per_carton || 1,
          carton_cbm: item.line.carton_cbm || '0',
          carton_gross_kg: item.line.carton_gross_kg || '0',
          carton_net_kg: item.line.carton_net_kg || '0',
        })),
      ),
    [selectedEntries],
  );

  const toggleAllVisible = () => {
    const allChecked =
      filteredItems.length > 0 && filteredItems.every((item) => selectedIds.has(item.line.id));
    if (allChecked) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredItems.map((item) => item.line.id)));
    }
  };

  const buildPayload = (entries: Array<{ item: ReadyToShipItem; qty: number }>) =>
    entries.map(({ item, qty }) => ({
      po: item.po,
      lineId: item.line.id,
      qty: String(qty),
    }));

  const selectedDraft = draftContainers.find((s) => s.id === targetDraftId) || draftContainers[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#BFDBFE] bg-blue-50/50 p-4">
        <div>
          <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
            <PackageCheck className="h-4 w-4 text-[#1D5CF0]" />
            Ready to Ship · Awaiting Container Consolidation ({readyItems.length} SKU lines)
          </h3>
          <p className="text-xs text-[#475569] mt-0.5">
            Only SKU quantities marked Ready to Ship appear here. Products still in production remain on their Purchase Orders and cannot be allocated.
          </p>
        </div>

        {canManageShipments && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onCreateNewContainerWithItems(
                  selectedEntries.length > 0 ? buildPayload(selectedEntries) : [],
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              + New Container {selectedEntries.length > 0 ? `(${selectedEntries.length} selected)` : ''}
            </button>

            {draftContainers.length > 0 && (
              <div className="flex items-center gap-1.5">
                <select
                  value={selectedDraft?.id || ''}
                  onChange={(e) => setTargetDraftId(e.target.value)}
                  className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-2 text-xs font-mono-tabular text-[#0F172A]"
                >
                  {draftContainers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.reference} ({c.container_type || c.freight_mode || '40ft HQ'})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={selectedEntries.length === 0 || !selectedDraft}
                  onClick={() => {
                    if (!selectedDraft || selectedEntries.length === 0) return;
                    onAddItemsToDraftContainer(selectedDraft, buildPayload(selectedEntries));
                    setSelectedIds(new Set());
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
                >
                  <Layers className="h-3.5 w-3.5" /> Add to Draft Container
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Filters & Live Selected Totals */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search SKU, product, PO ref..."
              className="w-56 rounded-lg border border-[#CBD5E1] bg-white pl-8 pr-3 py-1.5 text-xs"
            />
          </div>
          {isStaff && (
            <select
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#334155]"
            >
              <option value="ALL">All Suppliers ({suppliers.length})</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          <select
            value={poFilter}
            onChange={(e) => setPoFilter(e.target.value)}
            className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#334155]"
          >
            <option value="ALL">All POs ({availablePOs.length})</option>
            {availablePOs.map(([id, ref]) => (
              <option key={id} value={id}>
                {ref}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={toggleAllVisible}
            className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
          >
            {filteredItems.length > 0 && filteredItems.every((i) => selectedIds.has(i.line.id))
              ? 'Deselect All'
              : `Select All (${filteredItems.length})`}
          </button>
        </div>

        {selectedEntries.length > 0 && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-mono-tabular text-emerald-900">
            Selected: <b>{selectedCargoSummary.lineCount}</b> SKUs ·{' '}
            <b>{selectedCargoSummary.totalUnits.toLocaleString()}</b> units ·{' '}
            <b>{selectedCargoSummary.totalCartons}</b> ctns ·{' '}
            <b>{selectedCargoSummary.cbmText}</b> CBM ·{' '}
            <b>{selectedCargoSummary.grossKgText}</b> kg
          </div>
        )}
      </div>

      {/* Ready-to-Ship SKU Table */}
      <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
            <tr>
              <th className="px-3 py-2.5 w-8">
                <input
                  type="checkbox"
                  checked={filteredItems.length > 0 && filteredItems.every((i) => selectedIds.has(i.line.id))}
                  onChange={toggleAllVisible}
                />
              </th>
              <th className="px-3 py-2.5">PO Ref</th>
              {isStaff && <th className="px-3 py-2.5">Supplier</th>}
              <th className="px-3 py-2.5">Internal / Supplier SKU</th>
              <th className="px-3 py-2.5">Product</th>
              <th className="px-3 py-2.5 text-right">Ordered / Ready</th>
              <th className="px-3 py-2.5 text-right">Alloc / Avail</th>
              <th className="px-3 py-2.5 text-right">Allocate Qty</th>
              <th className="px-3 py-2.5 text-right">Ctns · CBM · GW</th>
              <th className="px-3 py-2.5">Ready Date</th>
              <th className="px-3 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9]">
            {filteredItems.map((item) => {
              const checked = selectedIds.has(item.line.id);
              const qStr = qtyOverrides[item.line.id] ?? String(item.remainingReadyQty);
              const supName = supplierMap.get(item.po.supplier_id)?.name || 'Supplier';
              return (
                <tr key={item.line.id} className="hover:bg-[#F8FAFC]">
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = new Set(selectedIds);
                        if (e.target.checked) next.add(item.line.id);
                        else next.delete(item.line.id);
                        setSelectedIds(next);
                      }}
                    />
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onOpenPO(item.po)}
                      className="font-mono-tabular font-semibold text-[#1D5CF0] hover:underline cursor-pointer"
                    >
                      {item.po.reference}
                    </button>
                  </td>
                  {isStaff && <td className="px-3 py-2.5 text-[#334155] whitespace-nowrap">{supName}</td>}
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <div className="font-mono-tabular font-semibold text-[#0F172A]">{item.line.internal_sku}</div>
                    <div className="font-mono-tabular text-[11px] text-[#64748B]">{item.line.supplier_sku || '—'}</div>
                  </td>
                  <td className="px-3 py-2.5 min-w-[190px]">
                    <div className="flex items-center gap-2">
                      {item.line.product_image?.url && (
                        <AuthorizedImage
                          url={item.line.product_image.url}
                          alt={item.line.name}
                          className="h-8 w-8 rounded border border-[#E2E8F0] object-cover shrink-0"
                        />
                      )}
                      <div>
                        <div className="font-medium text-[#0F172A]">{item.line.name}</div>
                        <div className="font-mono-tabular text-[11px] text-[#64748B]">
                          {item.po.currency} {Number(item.line.unit_price).toFixed(2)}/{item.line.unit}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap">
                    <div className="text-[#0F172A]">{item.orderedQty} ord</div>
                    <div className="text-emerald-700 font-semibold">{item.readyQty} ready</div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap">
                    <div className="text-[#475569]">{item.allocatedQty} alloc</div>
                    <div className="text-[#1D5CF0] font-semibold">{item.remainingReadyQty} avail</div>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <input
                      type="number"
                      min="0.0001"
                      max={item.remainingReadyQty}
                      step="any"
                      value={qStr}
                      onChange={(e) => {
                        setQtyOverrides((prev) => ({ ...prev, [item.line.id]: e.target.value }));
                        if (!selectedIds.has(item.line.id)) {
                          setSelectedIds((prev) => new Set(prev).add(item.line.id));
                        }
                      }}
                      className="w-20 rounded border border-[#CBD5E1] px-2 py-1 text-right font-mono-tabular"
                    />
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap text-[11px] text-[#475569]">
                    <div>{item.availableCartons} ctns</div>
                    <div>
                      {Number(item.availableCbm || 0).toFixed(4)} CBM · {Number(item.availableGrossKg || 0).toFixed(2)} kg
                    </div>
                  </td>
                  <td className="px-3 py-2.5 font-mono-tabular text-[#475569] whitespace-nowrap">
                    {item.readyDate || 'Ready'}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                      <Ship className="h-3 w-3" /> {item.productionStatus}
                    </span>
                  </td>
                </tr>
              );
            })}
            {filteredItems.length === 0 && (
              <tr>
                <td colSpan={isStaff ? 11 : 10} className="px-4 py-10 text-center text-[#64748B]">
                  No ready-to-ship SKU quantities awaiting consolidation. Suppliers can mark finished PO lines as <strong>Ready to Ship</strong> in Purchase Orders to send them here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
