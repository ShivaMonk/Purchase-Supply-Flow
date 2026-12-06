import React, { useMemo, useState } from 'react';
import { Layers, PackageCheck, Plus, Search, Ship } from 'lucide-react';
import { calculateFreightConsolidationSummary } from '../lib/calculations';
import {
  getReadyToShipItems,
  isShipmentEligibleForAllocation,
  parsePositiveQty,
  type ReadyToShipItem,
} from '../lib/procurementWorkflow';
import type { SFRecord, ShipmentAllocation, Supplier } from '../lib/types';
import { AuthorizedImage } from './AuthorizedMedia';
import { SFButton, StatusBadge, SurfaceCard, TableToolbar } from './ui/SupplyFlowUI';

interface ReadyToShipPanelProps {
  purchaseOrders: SFRecord[];
  shipments: SFRecord[];
  allocations: ShipmentAllocation[];
  suppliers: Supplier[];
  isStaff: boolean;
  canManageShipments: boolean;
  onCreateBooking?: () => void;
  onAddItemsToBookedShipment: (
    shipment: SFRecord | null,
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
  onCreateBooking,
  onAddItemsToBookedShipment,
  onOpenPO,
}) => {
  const [search, setSearch] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('ALL');
  const [poFilter, setPoFilter] = useState('ALL');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, string>>({});
  const [targetBookingId, setTargetBookingId] = useState('');

  const supplierMap = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);

  const readyItems = useMemo(
    () => getReadyToShipItems(purchaseOrders, allocations),
    [purchaseOrders, allocations],
  );

  const bookedShipments = useMemo(
    () => shipments.filter((s) => s.kind === 'Shipment' && isShipmentEligibleForAllocation(s)),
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

  const selectedBooking = bookedShipments.find((s) => s.id === targetBookingId) || bookedShipments[0] || null;

  return (
    <div className="space-y-4">
      <SurfaceCard className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
              <PackageCheck className="h-4 w-4 text-[#1660F6]" />
              Ready to Ship · Awaiting Shipment Allocation ({readyItems.length} SKU lines)
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Select Ready to Ship PO lines and add them to an existing Booked sea container or air freight shipment. Partial allocations are supported.
            </p>
          </div>

          {canManageShipments && (
            <div className="flex flex-wrap items-center gap-2">
              {bookedShipments.length > 0 && (
                <select
                  value={selectedBooking?.id || ''}
                  onChange={(e) => setTargetBookingId(e.target.value)}
                  className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular text-[#0F172A]"
                >
                  {bookedShipments.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.reference} ({c.freight_mode === 'Air Freight' ? 'Air Freight' : c.container_type || 'Sea Container'}) [{c.status}]
                    </option>
                  ))}
                </select>
              )}
              <SFButton
                variant="primary"
                disabled={selectedEntries.length === 0}
                onClick={() => {
                  if (selectedEntries.length === 0) return;
                  onAddItemsToBookedShipment(selectedBooking, buildPayload(selectedEntries));
                  setSelectedIds(new Set());
                }}
              >
                <Layers className="h-3.5 w-3.5" />
                Add to Booked Shipment {selectedEntries.length > 0 ? `(${selectedEntries.length})` : ''}
              </SFButton>
              {!isStaff && onCreateBooking && (
                <SFButton variant="outlineBlue" onClick={onCreateBooking}>
                  <Plus className="h-3.5 w-3.5" /> Create Booking
                </SFButton>
              )}
            </div>
          )}
        </div>

        {selectedEntries.length > 0 && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-[#ECFDF5] px-3.5 py-2 text-xs font-mono-tabular text-emerald-900">
            Selected: <b>{selectedCargoSummary.lineCount}</b> SKUs ·{' '}
            <b>{selectedCargoSummary.totalUnits.toLocaleString()}</b> units ·{' '}
            <b>{selectedCargoSummary.totalCartons}</b> ctns ·{' '}
            <b>{selectedCargoSummary.cbmText}</b> CBM ·{' '}
            <b>{selectedCargoSummary.grossKgText}</b> kg
          </div>
        )}
      </SurfaceCard>

      {/* Ready-to-Ship SKU Table Card */}
      <SurfaceCard className="overflow-hidden">
        <TableToolbar
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search SKU, product, PO ref..."
        >
          {isStaff && (
            <select
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155]"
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
            className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155]"
          >
            <option value="ALL">All POs ({availablePOs.length})</option>
            {availablePOs.map(([id, ref]) => (
              <option key={id} value={id}>
                {ref}
              </option>
            ))}
          </select>
          <SFButton variant="secondary" size="sm" onClick={toggleAllVisible}>
            {filteredItems.length > 0 && filteredItems.every((i) => selectedIds.has(i.line.id))
              ? 'Deselect All'
              : `Select All (${filteredItems.length})`}
          </SFButton>
        </TableToolbar>

        <div className="sf-table-scroll">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#F6F8FC] text-[11px] font-semibold text-[#64748B] border-b border-[#E2E8F0]">
              <tr>
                <th className="px-3 py-3 w-8">
                  <input
                    type="checkbox"
                    checked={filteredItems.length > 0 && filteredItems.every((i) => selectedIds.has(i.line.id))}
                    onChange={toggleAllVisible}
                  />
                </th>
                <th className="px-3 py-3">PO Ref</th>
                {isStaff && <th className="px-3 py-3">Supplier</th>}
                <th className="px-3 py-3">Internal / Supplier SKU</th>
                <th className="px-3 py-3">Product</th>
                <th className="px-3 py-3 text-right">Ready Qty</th>
                <th className="px-3 py-3 text-right">Already Allocated</th>
                <th className="px-3 py-3 text-right">Available to Allocate</th>
                <th className="px-3 py-3 text-right">Allocate Qty</th>
                <th className="px-3 py-3 text-right">Ctns · CBM · GW</th>
                <th className="px-3 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F6]">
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
                  <td className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap text-[#0F172A] font-semibold">
                    {item.readyQty} {item.line.unit}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap text-[#475569]">
                    {item.allocatedQty} {item.line.unit}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap text-emerald-700 font-semibold">
                    {item.remainingReadyQty} {item.line.unit}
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
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <StatusBadge status={item.productionStatus} />
                  </td>
                </tr>
              );
            })}
            {filteredItems.length === 0 && (
              <tr>
                <td colSpan={isStaff ? 11 : 10} className="px-4 py-10 text-center text-[#64748B]">
                  No ready-to-ship SKU quantities awaiting allocation. Mark finished PO lines as <strong>Ready to Ship</strong> in Purchase Orders to allocate them to a booked shipment.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      </SurfaceCard>
    </div>
  );
};
