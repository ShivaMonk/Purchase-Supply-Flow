import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { moneyText, roundedCents } from '../lib/calculations';
import type { CurrencyCode, POLine, RFQLine, SFRecord, Supplier } from '../lib/types';

interface ConsolidatePOModalProps {
  rfqs: SFRecord[];
  suppliers: Supplier[];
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
  suppliers,
  onClose,
  onCreateConsolidatedPO,
}) => {
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || '');
  const [reference, setReference] = useState(`PO-2026-${Math.floor(100 + Math.random() * 90)}`);
  const [title, setTitle] = useState('Consolidated Multi-RFQ Purchase Order');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [incoterms, setIncoterms] = useState('FOB Shenzhen');
  const [pol, setPol] = useState('Yantian, CN');
  const [pod, setPod] = useState('Auckland, NZ');

  const candidateLines = useMemo(() => {
    const items: Array<{ rfq: SFRecord; line: RFQLine }> = [];
    for (const rfq of rfqs) {
      if (rfq.kind !== 'RFQ' || rfq.supplier_id !== supplierId) continue;
      for (const line of rfq.rfq_lines || []) {
        if (line.approval_status === 'Approved' && !line.consolidated_po_id) {
          items.push({ rfq, line });
        }
      }
    }
    return items;
  }, [rfqs, supplierId]);

  const [pickedIds, setPickedIds] = useState<Set<string>>(() => new Set(candidateLines.map((c) => c.line.id)));
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, string>>({});

  // Sync pickedIds when supplier switches
  const handleSupplierChange = (newSupId: string) => {
    setSupplierId(newSupId);
    const nextIds = new Set<string>();
    for (const rfq of rfqs) {
      if (rfq.kind === 'RFQ' && rfq.supplier_id === newSupId) {
        for (const l of rfq.rfq_lines || []) {
          if (l.approval_status === 'Approved' && !l.consolidated_po_id) nextIds.add(l.id);
        }
      }
    }
    setPickedIds(nextIds);
  };

  const selectedItems = candidateLines.filter((c) => pickedIds.has(c.line.id));
  const totalCents = selectedItems.reduce((sum, { line }) => {
    const q = qtyOverrides[line.id] ?? line.approved_qty ?? line.quantity;
    const p = line.price || line.target || '0';
    return sum + (roundedCents(q, p) ?? 0n);
  }, 0n);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
      <div className="max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-xl border border-[#D5CEBE] bg-white p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-[#D5CEBE] pb-3">
          <div>
            <h2 className="text-xl font-bold text-[#1C242B]">Consolidate Approved RFQs into One Purchase Order</h2>
            <p className="text-xs text-[#6D675C]">
              Combine approved product lines from multiple RFQs for the same supplier into a single PO (supports 100+ lines).
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg border border-[#B8AE9A] p-1.5 text-[#6D675C] hover:text-[#1C242B]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!selectedItems.length) return;
            const lines: Omit<POLine, 'po_id'>[] = selectedItems.map(({ rfq, line }, index) => ({
              id: `pol-${Date.now()}-${index + 1}`,
              line_no: index + 1,
              source_rfq_id: rfq.id,
              source_rfq_ref: rfq.reference,
              source_rfq_line_id: line.id,
              product_id: line.product_id,
              internal_sku: line.internal_sku,
              supplier_sku: line.supplier_sku,
              name: line.description,
              quantity: qtyOverrides[line.id] ?? line.approved_qty ?? line.quantity,
              unit: line.unit,
              unit_price: line.price || line.target || '0.00',
              units_per_carton: line.units_per_carton || 1,
              carton_cbm: line.carton_cbm || '0.0000',
              carton_gross_kg: line.carton_gross_kg || '0.00',
              carton_net_kg: line.carton_net_kg || '0.00',
              supplier_confirmed: false,
              importer_confirmed: false,
              remarks: `Consolidated from ${rfq.reference}`,
            }));
            onCreateConsolidatedPO({ supplier_id: supplierId, reference, title, currency, incoterms, pol, pod, lines });
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="block text-xs font-medium text-[#36332C]">
              Supplier
              <select
                value={supplierId}
                onChange={(e) => handleSupplierChange(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-[#36332C]">
              New PO Reference *
              <input
                required
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm font-mono-tabular"
              />
            </label>
            <label className="block text-xs font-medium text-[#36332C]">
              Currency
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm"
              >
                <option value="USD">USD</option>
                <option value="NZD">NZD</option>
                <option value="CNY">CNY</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <label className="md:col-span-2 block text-xs font-medium text-[#36332C]">
              PO Title *
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-[#36332C]">
              Incoterms
              <input
                value={incoterms}
                onChange={(e) => setIncoterms(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-[#36332C]">
              POL / POD
              <div className="mt-1 flex gap-1.5">
                <input
                  value={pol}
                  onChange={(e) => setPol(e.target.value)}
                  className="w-1/2 rounded-lg border border-[#B8AE9A] px-2 py-2 text-xs"
                />
                <input
                  value={pod}
                  onChange={(e) => setPod(e.target.value)}
                  className="w-1/2 rounded-lg border border-[#B8AE9A] px-2 py-2 text-xs"
                />
              </div>
            </label>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#D5CEBE]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#FAF8F4] text-[#5C584F] border-b border-[#D5CEBE]">
                <tr>
                  <th className="px-3 py-2.5 w-10">Pick</th>
                  <th className="px-3 py-2.5">Source RFQ</th>
                  <th className="px-3 py-2.5">Internal SKU</th>
                  <th className="px-3 py-2.5">Supplier SKU</th>
                  <th className="px-3 py-2.5">Product</th>
                  <th className="px-3 py-2.5 text-right">Order Qty</th>
                  <th className="px-3 py-2.5 text-right">Unit Price</th>
                  <th className="px-3 py-2.5 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E0D4]">
                {candidateLines.map(({ rfq, line }) => {
                  const qty = qtyOverrides[line.id] ?? line.approved_qty ?? line.quantity;
                  const price = line.price || line.target || '0';
                  const lineCents = roundedCents(qty, price);
                  return (
                    <tr key={line.id} className="hover:bg-[#FAF8F4]">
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
                      <td className="px-3 py-2 font-mono-tabular font-medium text-[#292621]">{rfq.reference}</td>
                      <td className="px-3 py-2 font-mono-tabular font-semibold">{line.internal_sku}</td>
                      <td className="px-3 py-2 font-mono-tabular text-[#5C584F]">{line.supplier_sku || '—'}</td>
                      <td className="px-3 py-2">{line.description}</td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          min="0.0001"
                          step="any"
                          value={qty}
                          onChange={(e) => setQtyOverrides({ ...qtyOverrides, [line.id]: e.target.value })}
                          className="w-24 rounded border border-[#B8AE9A] px-2 py-1 text-right font-mono-tabular"
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-mono-tabular">
                        {currency} {Number(price).toFixed(2)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono-tabular font-semibold">
                        {moneyText(lineCents, currency)}
                      </td>
                    </tr>
                  );
                })}
                {candidateLines.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-[#6D675C]">
                      No approved, unconsolidated RFQ lines available for this supplier. Approve lines inside an RFQ first.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[#D5CEBE] bg-[#FAF8F4] px-4 py-3">
            <span className="text-xs font-mono-tabular font-semibold text-[#292621]">
              Selected: {selectedItems.length} line(s) across {new Set(selectedItems.map((i) => i.rfq.id)).size} RFQ(s) · Total: {moneyText(totalCents, currency)}
            </span>
            <button
              type="submit"
              disabled={selectedItems.length === 0}
              className="rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744] disabled:opacity-45"
            >
              Create Consolidated PO ({selectedItems.length} lines)
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
