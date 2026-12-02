import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Plus, Search, Upload } from 'lucide-react';
import { buildCSV, downloadTextFile, parseCSV, resolveCatalogueField } from '../lib/csv';
import { exportCatalogueCSV, exportCataloguePDF } from '../lib/exports';
import type { CatalogueProduct, CurrencyCode, Supplier } from '../lib/types';

interface CatalogueViewProps {
  products: CatalogueProduct[];
  suppliers: Supplier[];
  isStaff: boolean;
  canEdit: boolean;
  onBulkImport: (items: Omit<CatalogueProduct, 'id' | 'created_at' | 'updated_at'>[]) => void;
  onAddProduct: (item: Omit<CatalogueProduct, 'id' | 'created_at' | 'updated_at'>) => void;
}

export const CatalogueView: React.FC<CatalogueViewProps> = ({
  products,
  suppliers,
  isStaff,
  canEdit,
  onBulkImport,
  onAddProduct,
}) => {
  const [search, setSearch] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showImport, setShowImport] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [csvPreview, setCsvPreview] = useState<Omit<CatalogueProduct, 'id' | 'created_at' | 'updated_at'>[]>([]);
  const [csvError, setCsvError] = useState('');

  // Add single product form state
  const [formState, setFormState] = useState({
    internal_sku: '',
    supplier_sku: '',
    name: '',
    description: '',
    supplier_id: suppliers[0]?.id || '',
    unit: 'pcs',
    default_currency: 'USD' as CurrencyCode,
    last_unit_price: '0.00',
    units_per_carton: 10,
    carton_cbm: '0.0400',
    carton_gross_kg: '12.00',
    carton_net_kg: '10.80',
  });

  const supplierName = (id: string | null) => suppliers.find((s) => s.id === id)?.name || 'Unassigned';

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return products.filter((p) => {
      if (supplierFilter && p.supplier_id !== supplierFilter) return false;
      if (!q) return true;
      return [p.internal_sku, p.supplier_sku, p.name, p.description, supplierName(p.supplier_id)].some((v) =>
        String(v || '')
          .toLowerCase()
          .includes(q),
      );
    });
  }, [products, search, supplierFilter, suppliers]);

  const selectedProducts = useMemo(() => products.filter((p) => selectedIds.has(p.id)), [products, selectedIds]);

  const toggleAllFiltered = () => {
    const allSelected = filtered.length > 0 && filtered.every((p) => selectedIds.has(p.id));
    const next = new Set(selectedIds);
    if (allSelected) {
      filtered.forEach((p) => next.delete(p.id));
    } else {
      filtered.forEach((p) => next.add(p.id));
    }
    setSelectedIds(next);
  };

  const toggleOne = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setCsvError('');
    setCsvPreview([]);
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseCSV(text);
    if (!parsed.rows.length) {
      setCsvError('The uploaded CSV contains no data rows.');
      return;
    }

    const mapped: Omit<CatalogueProduct, 'id' | 'created_at' | 'updated_at'>[] = [];
    for (const r of parsed.rows) {
      const internalSku = resolveCatalogueField(r, 'internal_sku');
      const name = resolveCatalogueField(r, 'name');
      if (!internalSku || !name) continue;
      const supName = resolveCatalogueField(r, 'supplier_name').toLowerCase();
      const matchedSup = suppliers.find((s) => s.name.toLowerCase() === supName || s.name.toLowerCase().includes(supName));
      const curRaw = (resolveCatalogueField(r, 'default_currency') || 'USD').toUpperCase();
      const currency: CurrencyCode = curRaw === 'NZD' || curRaw === 'CNY' ? curRaw : 'USD';

      mapped.push({
        internal_sku: internalSku,
        supplier_sku: resolveCatalogueField(r, 'supplier_sku') || '',
        name,
        description: '',
        supplier_id: matchedSup?.id || suppliers[0]?.id || null,
        unit: resolveCatalogueField(r, 'unit') || 'pcs',
        default_currency: currency,
        last_unit_price: Number(resolveCatalogueField(r, 'last_unit_price') || 0).toFixed(2),
        last_price_source: 'CSV Bulk Import',
        last_price_date: new Date().toISOString().slice(0, 10),
        units_per_carton: Math.max(1, parseInt(resolveCatalogueField(r, 'units_per_carton') || '1', 10) || 1),
        carton_cbm: Number(resolveCatalogueField(r, 'carton_cbm') || 0).toFixed(4),
        carton_gross_kg: Number(resolveCatalogueField(r, 'carton_gross_kg') || 0).toFixed(2),
        carton_net_kg: Number(resolveCatalogueField(r, 'carton_net_kg') || 0).toFixed(2),
        status: 'Active',
      });
    }

    if (!mapped.length) {
      setCsvError('No valid rows found. Ensure headers include internal_sku and name.');
      return;
    }
    setCsvPreview(mapped);
  };

  const downloadSampleTemplate = () => {
    const headers = [
      'internal_sku',
      'supplier_sku',
      'name',
      'supplier_name',
      'unit',
      'default_currency',
      'last_unit_price',
      'units_per_carton',
      'carton_cbm',
      'carton_gross_kg',
      'carton_net_kg',
    ];
    const rows = [
      ['GW-MAR-4001', 'PRM-HORN-24V', 'Dual Tone Marine Air Horn 24V SS', 'Pacific Rim Manufacturing Ltd', 'pcs', 'USD', '32.50', '10', '0.0450', '15.40', '14.10'],
      ['GW-MAR-4002', 'PRM-ANCH-10KG', 'Galvanized Bruce Claw Anchor 10kg', 'Pacific Rim Manufacturing Ltd', 'pcs', 'USD', '48.00', '2', '0.0380', '21.20', '20.00'],
    ];
    downloadTextFile('SupplyFlow-Catalogue-Import-Template.csv', buildCSV(headers, rows));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Master Product Catalogue</h1>
          <p className="text-sm text-[#475569]">
            Separate Internal and Supplier SKUs, carton packing specs, and automatic unit price detection.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isStaff && canEdit && (
            <>
              <button
                onClick={() => setShowAddModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" /> Add Product
              </button>
              <button
                onClick={() => setShowImport((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" /> Bulk CSV Import
              </button>
            </>
          )}
          <button
            disabled={selectedProducts.length === 0}
            onClick={() => exportCatalogueCSV(selectedProducts, suppliers, 'selected')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-45 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" /> Export Selected CSV ({selectedProducts.length})
          </button>
          <button
            onClick={() => exportCatalogueCSV(filtered, suppliers, 'all')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" /> All CSV
          </button>
          <button
            onClick={() => exportCataloguePDF(selectedProducts.length ? selectedProducts : filtered, suppliers, selectedProducts.length ? 'selected' : 'all')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" /> Export PDF
          </button>
        </div>
      </div>

      {showImport && isStaff && canEdit && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">Bulk CSV Catalogue Import</h2>
              <p className="text-xs text-[#64748B]">
                Upserts products by Internal SKU and records unit prices into automatic price history.
              </p>
            </div>
            <button
              type="button"
              onClick={downloadSampleTemplate}
              className="rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9] whitespace-nowrap"
            >
              Download CSV Template
            </button>
          </div>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileUpload}
            className="block w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs text-[#334155]"
          />
          {csvError && <p className="text-xs font-medium text-red-600">{csvError}</p>}
          {csvPreview.length > 0 && (
            <div className="space-y-3">
              <p className="text-xs font-medium text-emerald-700">
                Ready to import {csvPreview.length} product(s). Existing Internal SKUs will be updated.
              </p>
              <div className="max-h-44 overflow-auto rounded-lg border border-[#E2E8F0]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[#475569]">
                    <tr>
                      <th className="px-3 py-2">Internal SKU</th>
                      <th className="px-3 py-2">Supplier SKU</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2 text-right">Last Price</th>
                      <th className="px-3 py-2 text-right">U/Ctn</th>
                      <th className="px-3 py-2 text-right">CBM</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {csvPreview.map((item, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 font-mono-tabular font-medium">{item.internal_sku}</td>
                        <td className="px-3 py-1.5 font-mono-tabular text-[#475569]">{item.supplier_sku || '—'}</td>
                        <td className="px-3 py-1.5">{item.name}</td>
                        <td className="px-3 py-1.5 text-right font-mono-tabular">
                          {item.default_currency} {item.last_unit_price}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono-tabular">{item.units_per_carton}</td>
                        <td className="px-3 py-1.5 text-right font-mono-tabular">{item.carton_cbm}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onBulkImport(csvPreview);
                    setCsvPreview([]);
                    setShowImport(false);
                  }}
                  className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0]"
                >
                  Confirm & Import {csvPreview.length} Products
                </button>
                <button
                  type="button"
                  onClick={() => setCsvPreview([])}
                  className="rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-medium text-[#475569]"
                >
                  Clear Preview
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[260px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Internal SKU, Supplier SKU, or product name..."
            className="w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 py-2 text-sm text-[#0F172A] focus:border-[#1D5CF0] focus:outline-none"
          />
        </div>
        {isStaff && (
          <select
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#334155]"
          >
            <option value="">All Suppliers</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={toggleAllFiltered}
          className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
        >
          {filtered.length > 0 && filtered.every((p) => selectedIds.has(p.id)) ? 'Deselect Filtered' : `Select Filtered (${filtered.length})`}
        </button>
        {selectedIds.size > 0 && (
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] whitespace-nowrap"
          >
            Clear ({selectedIds.size})
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#475569]">
              <th className="px-3 py-2.5 w-10">
                <input
                  type="checkbox"
                  checked={filtered.length > 0 && filtered.every((p) => selectedIds.has(p.id))}
                  onChange={toggleAllFiltered}
                />
              </th>
              <th className="px-3 py-2.5">Internal SKU</th>
              <th className="px-3 py-2.5">Supplier SKU</th>
              <th className="px-3 py-2.5">Product Name</th>
              <th className="px-3 py-2.5">Supplier</th>
              <th className="px-3 py-2.5 text-right">Last Unit Price</th>
              <th className="px-3 py-2.5 text-right">Units/Ctn</th>
              <th className="px-3 py-2.5 text-right">Carton CBM</th>
              <th className="px-3 py-2.5 text-right">GW / NW (kg)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9] text-[13px]">
            {filtered.map((p) => (
              <tr key={p.id} className="hover:bg-slate-50/80">
                <td className="px-3 py-2.5">
                  <input type="checkbox" checked={selectedIds.has(p.id)} onChange={() => toggleOne(p.id)} />
                </td>
                <td className="px-3 py-2.5 font-mono-tabular font-semibold text-[#0F172A] whitespace-nowrap">
                  {p.internal_sku}
                </td>
                <td className="px-3 py-2.5 font-mono-tabular text-[#475569] whitespace-nowrap">
                  {p.supplier_sku || '—'}
                </td>
                <td className="px-3 py-2.5">
                  <div className="font-medium text-[#0F172A]">{p.name}</div>
                  {p.last_price_source && (
                    <div className="text-xs text-[#64748B]">
                      {p.unit} · Ref {p.last_price_source}
                      {p.last_price_date ? ` · ${p.last_price_date}` : ''}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2.5 text-[#334155]">{supplierName(p.supplier_id)}</td>
                <td className="px-3 py-2.5 text-right font-mono-tabular font-medium text-[#0F172A] whitespace-nowrap">
                  {p.default_currency} {Number(p.last_unit_price).toFixed(2)}
                </td>
                <td className="px-3 py-2.5 text-right font-mono-tabular text-[#334155]">{p.units_per_carton}</td>
                <td className="px-3 py-2.5 text-right font-mono-tabular text-[#334155]">{p.carton_cbm}</td>
                <td className="px-3 py-2.5 text-right font-mono-tabular text-[#334155] whitespace-nowrap">
                  {p.carton_gross_kg} / {p.carton_net_kg}
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-sm text-[#64748B]">
                  No products match your search criteria.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/55 p-4">
          <div className="w-full max-w-xl rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#0F172A]">Add Master Catalogue Product</h2>
              <button onClick={() => setShowAddModal(false)} className="text-sm text-[#64748B] hover:text-[#0F172A]">
                Close
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onAddProduct({
                  ...formState,
                  last_price_source: 'Manual Entry',
                  last_price_date: new Date().toISOString().slice(0, 10),
                  status: 'Active',
                });
                setShowAddModal(false);
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Internal SKU *
                  <input
                    required
                    value={formState.internal_sku}
                    onChange={(e) => setFormState({ ...formState, internal_sku: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                    placeholder="GW-MAR-1099"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Supplier SKU
                  <input
                    value={formState.supplier_sku}
                    onChange={(e) => setFormState({ ...formState, supplier_sku: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                    placeholder="PRM-99"
                  />
                </label>
              </div>
              <label className="block text-xs font-medium text-[#334155]">
                Product Name *
                <input
                  required
                  value={formState.name}
                  onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </label>
              <div className="grid grid-cols-3 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Supplier
                  <select
                    value={formState.supplier_id}
                    onChange={(e) => setFormState({ ...formState, supplier_id: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-2.5 py-2 text-sm"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Unit
                  <input
                    required
                    value={formState.unit}
                    onChange={(e) => setFormState({ ...formState, unit: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Unit Price ({formState.default_currency})
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formState.last_unit_price}
                    onChange={(e) => setFormState({ ...formState, last_unit_price: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
              </div>
              <div className="grid grid-cols-4 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Units/Carton
                  <input
                    type="number"
                    min="1"
                    value={formState.units_per_carton}
                    onChange={(e) => setFormState({ ...formState, units_per_carton: Number(e.target.value) || 1 })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Carton CBM
                  <input
                    type="number"
                    step="0.0001"
                    min="0"
                    value={formState.carton_cbm}
                    onChange={(e) => setFormState({ ...formState, carton_cbm: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Gross kg/Ctn
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formState.carton_gross_kg}
                    onChange={(e) => setFormState({ ...formState, carton_gross_kg: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Net kg/Ctn
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formState.carton_net_kg}
                    onChange={(e) => setFormState({ ...formState, carton_net_kg: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowAddModal(false)} className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium">
                  Cancel
                </button>
                <button type="submit" className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0]">
                  Save Product
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
