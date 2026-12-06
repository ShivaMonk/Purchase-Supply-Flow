import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  ImagePlus,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import {
  computeProductPurchaseHistoryMetrics,
  findProductByNormalizedSku,
  findSupplierSkuConflict,
  getProductSupplierIds,
  getProductSupplierMappings,
  isNewSkuPlaceholder,
  normalizeSku,
  type ComputedProductMetrics,
} from '../lib/catalogueEngine';
import { parseCSV } from '../lib/csv';
import { exportCatalogueCSV, exportCataloguePDF, exportCatalogueXlsx } from '../lib/exports';
import { uploadFileChunked } from '../lib/fileUpload';
import { formatDateTimeInTimezone } from '../lib/timezone';
import type {
  CatalogueProduct,
  CurrencyCode,
  MediaAttachment,
  PriceHistoryEntry,
  SFRecord,
  ShipmentAllocation,
  SkuLandedCostHistoryEntry,
  Supplier,
  SupplierSkuMapping,
} from '../lib/types';
import { AuthorizedImage } from './AuthorizedMedia';

interface CatalogueViewProps {
  catalogue: CatalogueProduct[];
  suppliers: Supplier[];
  priceHistory: PriceHistoryEntry[];
  records?: SFRecord[];
  allocations?: ShipmentAllocation[];
  skuLandedCostHistory?: SkuLandedCostHistoryEntry[];
  isStaff: boolean;
  isAdmin?: boolean;
  viewerSupplierId?: string | null;
  canWrite: boolean;
  initialSearch?: string;
  initialProductId?: string | null;
  onConsumeInitialSearch?: () => void;
  onConsumeInitialProductId?: () => void;
  loadError?: string | null;
  isLoading?: boolean;
  onRetry?: () => void;
  onSaveProduct: (product: CatalogueProduct, isUpdate: boolean) => void | Promise<void>;
  onConfirmSupplierSkuIdentity?: (
    product: CatalogueProduct,
    mapping: SupplierSkuMapping,
  ) => Promise<unknown> | void;
  onBulkImportProducts: (products: CatalogueProduct[]) => void | Promise<void>;
  onArchiveOrRestoreProduct?: (product: CatalogueProduct, nextStatus: 'Active' | 'Archived') => void | Promise<void>;
}

const EMPTY_FORM: Partial<CatalogueProduct> = {
  internal_sku: '',
  supplier_sku: '',
  name: '',
  category: '',
  description: '',
  specifications: '',
  photo: null,
  supplier_id: null,
  unit: 'pcs',
  default_currency: 'USD',
  last_unit_price: '0.00',
  last_lead_time: '',
  moq: '',
  units_per_carton: 10,
  carton_dimensions: '',
  carton_cbm: '0.0400',
  carton_gross_kg: '12.00',
  carton_net_kg: '10.80',
  hs_code: '',
  country_of_origin: '',
  status: 'Active',
};

export const CatalogueView: React.FC<CatalogueViewProps> = ({
  catalogue,
  suppliers,
  priceHistory,
  records = [],
  allocations = [],
  skuLandedCostHistory = [],
  isStaff,
  isAdmin = false,
  viewerSupplierId = null,
  canWrite,
  initialSearch,
  initialProductId,
  onConsumeInitialSearch,
  onConsumeInitialProductId,
  loadError = null,
  isLoading = false,
  onRetry,
  onSaveProduct,
  onConfirmSupplierSkuIdentity,
  onBulkImportProducts,
  onArchiveOrRestoreProduct,
}) => {
  const [search, setSearch] = useState(initialSearch || '');
  const [supplierFilter, setSupplierFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusTab, setStatusTab] = useState<'Active' | 'Archived' | 'ALL'>('Active');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [modalProduct, setModalProduct] = useState<CatalogueProduct | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [form, setForm] = useState<Partial<CatalogueProduct>>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [detailProductId, setDetailProductId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'purchases' | 'suppliers' | 'landed'>('overview');
  const [confirmingMappingKey, setConfirmingMappingKey] = useState<string | null>(null);
  const [confirmIdentityError, setConfirmIdentityError] = useState('');
  const [importNotice, setImportNotice] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const detailProduct = useMemo(
    () => (detailProductId ? catalogue.find((p) => p.id === detailProductId) || null : null),
    [detailProductId, catalogue],
  );

  React.useEffect(() => {
    if (initialSearch) {
      setSearch(initialSearch);
      setStatusTab('ALL');
      onConsumeInitialSearch?.();
    }
  }, [initialSearch, onConsumeInitialSearch]);

  React.useEffect(() => {
    if (!initialProductId) return;
    const target = catalogue.find((p) => p.id === initialProductId);
    if (target) {
      setDetailProductId(target.id);
      setDetailTab('overview');
      setConfirmIdentityError('');
      onConsumeInitialProductId?.();
    }
  }, [initialProductId, catalogue, onConsumeInitialProductId]);

  const supplierMap = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);

  // Compute live purchase history & importer-only landed cost metrics for every product
  const metricsByProductId = useMemo(() => {
    const map = new Map<string, ComputedProductMetrics>();
    for (const p of catalogue) {
      map.set(
        p.id,
        computeProductPurchaseHistoryMetrics({
          product: p,
          records,
          allocations,
          suppliers,
          priceHistory,
          skuLandedCostHistory: isStaff ? skuLandedCostHistory : [],
          includeLandedCost: isStaff,
        }),
      );
    }
    return map;
  }, [catalogue, records, allocations, suppliers, priceHistory, skuLandedCostHistory, isStaff]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of catalogue) {
      if (p.category?.trim()) set.add(p.category.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [catalogue]);

  const activeCount = useMemo(() => catalogue.filter((p) => p.status === 'Active').length, [catalogue]);
  const archivedCount = useMemo(() => catalogue.filter((p) => p.status !== 'Active').length, [catalogue]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalogue.filter((p) => {
      if (statusTab === 'Active' && p.status !== 'Active') return false;
      if (statusTab === 'Archived' && p.status === 'Active') return false;
      if (supplierFilter !== 'ALL') {
        const sids = getProductSupplierIds(p);
        if (!sids.includes(supplierFilter)) return false;
      }
      if (categoryFilter !== 'ALL' && (p.category || '').trim() !== categoryFilter) return false;
      if (!q) return true;
      const scopedMappings = (p.supplier_sku_mappings || []).filter((m) =>
        isStaff ? true : Boolean(viewerSupplierId && m.supplier_id === viewerSupplierId),
      );
      const mappedSkus = scopedMappings.map((m) => m.supplier_sku);
      const mappedNames = isStaff ? scopedMappings.map((m) => m.supplier_name) : [];
      const primarySupName = isStaff && p.supplier_id ? supplierMap.get(p.supplier_id)?.name || '' : '';
      return [
        p.internal_sku,
        p.normalized_sku,
        p.supplier_sku,
        p.name,
        p.category,
        p.description,
        p.specifications,
        primarySupName,
        ...mappedSkus,
        ...mappedNames,
      ].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [catalogue, search, supplierFilter, categoryFilter, statusTab, supplierMap, isStaff, viewerSupplierId]);

  const selectedList = useMemo(() => filtered.filter((p) => selectedIds.has(p.id)), [filtered, selectedIds]);
  const exportScope = selectedList.length > 0 ? selectedList : filtered;
  const exportLabel = selectedList.length > 0 ? `selected-${selectedList.length}` : statusTab.toLowerCase();

  const toggleAll = (checked: boolean) => {
    setSelectedIds(checked ? new Set(filtered.map((p) => p.id)) : new Set());
  };

  const toggleOne = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const openAdd = () => {
    setFormError('');
    setForm({ ...EMPTY_FORM, supplier_id: suppliers[0]?.id || null });
    setModalProduct(null);
    setIsAdding(true);
  };

  const openEdit = (p: CatalogueProduct) => {
    setFormError('');
    setForm({ ...p });
    setModalProduct(p);
    setIsAdding(true);
  };

  const openDetails = (p: CatalogueProduct, initialTab: 'overview' | 'purchases' | 'suppliers' | 'landed' = 'overview') => {
    setDetailProductId(p.id);
    setDetailTab(initialTab);
    setConfirmIdentityError('');
    setConfirmingMappingKey(null);
  };

  const handlePhotoUpload = async (file: File | undefined) => {
    if (!file) return;
    setFormError('');
    setUploadingPhoto(true);
    try {
      const uploaded = await uploadFileChunked(file, undefined, {
        jpegPngOnly: true,
        supplierId: form.supplier_id || (form.supplier_ids || [])[0] || undefined,
        recordId: modalProduct?.id || undefined,
        scope: 'general',
      });
      const attachment: MediaAttachment = {
        id: `prod-img-${Date.now()}`,
        name: uploaded.filename,
        mime_type: uploaded.mime_type,
        kind: 'image',
        size_bytes: uploaded.size_bytes,
        url: uploaded.url,
      };
      setForm((prev) => ({ ...prev, photo: attachment }));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const rawInternal = String(form.internal_sku || '').trim();
    const normSku = normalizeSku(rawInternal);
    if (!normSku || !form.name?.trim()) {
      setFormError('Internal SKU and Product Name are required.');
      return;
    }
    if (isNewSkuPlaceholder(rawInternal) || isNewSkuPlaceholder(normSku)) {
      setFormError('Internal SKU cannot be a placeholder ("new" / "New SKU"). Please enter a unique SKU.');
      return;
    }

    // Duplicate Internal SKU guard
    const dup = findProductByNormalizedSku(catalogue, normSku, modalProduct?.id);
    if (dup) {
      setFormError(
        `Duplicate Internal SKU blocked: "${dup.internal_sku}" (${dup.name}) already exists in the catalogue.`,
      );
      return;
    }

    const now = new Date().toISOString();
    const supId = form.supplier_id || null;
    const supName = supId ? supplierMap.get(supId)?.name || supId : '';
    const trimmedSupSku = String(form.supplier_sku || '').trim();

    // Maintain supplier_sku_mappings cleanly
    const existingMappings = modalProduct ? getProductSupplierMappings(modalProduct, suppliers) : [];
    const nextMappings = [...existingMappings];
    if (supId && trimmedSupSku) {
      const idx = nextMappings.findIndex(
        (m) => m.supplier_id === supId && normalizeSku(m.supplier_sku) === normalizeSku(trimmedSupSku),
      );
      if (idx >= 0) {
        nextMappings[idx] = {
          ...nextMappings[idx],
          supplier_name: supName,
          active: true,
          last_unit_price: String(form.last_unit_price || nextMappings[idx].last_unit_price || '0.00'),
          currency: (form.default_currency as CurrencyCode) || 'USD',
        };
      } else {
        for (const m of nextMappings) {
          if (m.supplier_id === supId) m.active = false;
        }
        nextMappings.push({
          supplier_id: supId,
          supplier_name: supName,
          supplier_sku: trimmedSupSku,
          introduced_at: now,
          active: true,
          last_unit_price: String(form.last_unit_price || '0.00'),
          currency: (form.default_currency as CurrencyCode) || 'USD',
          source_ref: modalProduct ? 'Catalogue Edit' : 'Manual',
        });
      }
    }

    const nextSupplierIds = Array.from(
      new Set([
        ...(modalProduct?.supplier_ids || []),
        ...(supId ? [supId] : []),
        ...nextMappings.map((m) => m.supplier_id),
      ]),
    );

    const product: CatalogueProduct = {
      id: modalProduct?.id || `prod-${Date.now()}`,
      internal_sku: modalProduct && !isAdmin ? modalProduct.internal_sku : normSku,
      normalized_sku: modalProduct && !isAdmin ? normalizeSku(modalProduct.internal_sku) : normSku,
      supplier_sku: trimmedSupSku,
      name: form.name.trim(),
      category: form.category?.trim() || undefined,
      description: form.description?.trim() || undefined,
      specifications: form.specifications?.trim() || undefined,
      photo: form.photo ?? null,
      supplier_id: supId,
      supplier_ids: nextSupplierIds,
      supplier_sku_mappings: nextMappings,
      unit: form.unit?.trim() || 'pcs',
      default_currency: (form.default_currency as CurrencyCode) || 'USD',
      last_unit_price: String(form.last_unit_price || '0.00'),
      last_price_source: modalProduct?.last_price_source || 'Manual',
      last_price_date: now.slice(0, 10),
      last_lead_time: form.last_lead_time?.trim() || undefined,
      moq: form.moq?.trim() || undefined,
      units_per_carton: Math.max(1, Number(form.units_per_carton) || 1),
      carton_dimensions: form.carton_dimensions?.trim() || undefined,
      carton_cbm: Number(form.carton_cbm || 0).toFixed(4),
      carton_gross_kg: Number(form.carton_gross_kg || 0).toFixed(2),
      carton_net_kg: Number(form.carton_net_kg || 0).toFixed(2),
      hs_code: form.hs_code?.trim() || undefined,
      country_of_origin: form.country_of_origin?.trim() || undefined,
      creation_source: modalProduct?.creation_source || 'Manual',
      purchase_summary: modalProduct?.purchase_summary,
      status: form.status || 'Active',
      archived_at: modalProduct?.archived_at,
      archived_by: modalProduct?.archived_by,
      created_at: modalProduct?.created_at || now,
      updated_at: now,
    };

    try {
      await onSaveProduct(product, Boolean(modalProduct));
      setIsAdding(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save product.');
    }
  };

  const handleCSVUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const parsed = parseCSV(text);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        setImportNotice('CSV must include a header row and at least one product row.');
        return;
      }
      const findHeader = (names: string[]) =>
        parsed.headers.find((h) => {
          const lower = h.toLowerCase().trim();
          return names.some((n) => lower.includes(n));
        }) || '';
      const hInt = findHeader(['internal_sku', 'internal sku', 'sku']) || parsed.headers[0] || '';
      const hSup = findHeader(['supplier_sku', 'supplier sku']);
      const hName = findHeader(['name', 'product', 'description']) || parsed.headers[2] || '';
      const hCat = findHeader(['category']);
      const hSpecs = findHeader(['spec']);
      const hSupplier = findHeader(['supplier name', 'supplier']);
      const hUnit = findHeader(['unit']);
      const hCurr = findHeader(['currency']);
      const hPrice = findHeader(['price']);
      const hUpc = findHeader(['units_per_carton', 'units/carton', 'pcs/ctn']);
      const hDim = findHeader(['dimension']);
      const hCbm = findHeader(['cbm']);
      const hGw = findHeader(['gross']);
      const hNw = findHeader(['net']);
      const hHs = findHeader(['hs_code', 'hs code']);
      const hOrigin = findHeader(['origin']);

      const cell = (rowObj: Record<string, string>, headerKey: string) =>
        headerKey ? (rowObj[headerKey] || '').trim() : '';

      const now = new Date().toISOString();
      const seenNormInCsv = new Set<string>();
      const imported: CatalogueProduct[] = [];
      let skippedDuplicates = 0;

      for (let r = 0; r < parsed.rows.length; r++) {
        const line = parsed.rows[r];
        const rawSku = cell(line, hInt);
        const normSku = normalizeSku(rawSku);
        const name = cell(line, hName);
        if (!normSku || !name) continue;
        if (seenNormInCsv.has(normSku)) {
          skippedDuplicates += 1;
          continue;
        }
        seenNormInCsv.add(normSku);

        const existingMatch = findProductByNormalizedSku(catalogue, normSku);
        const supRaw = cell(line, hSupplier).toLowerCase();
        const matchedSup = supRaw
          ? suppliers.find((s) => s.id.toLowerCase() === supRaw || s.name.toLowerCase().includes(supRaw))
          : undefined;
        const currRaw = (cell(line, hCurr) || 'USD').toUpperCase();
        const curr: CurrencyCode = currRaw === 'NZD' || currRaw === 'CNY' ? currRaw : 'USD';
        const supSkuVal = cell(line, hSup);
        const supId = matchedSup?.id || existingMatch?.supplier_id || suppliers[0]?.id || null;
        const priceCell = cell(line, hPrice);

        const existingMappings = existingMatch ? getProductSupplierMappings(existingMatch, suppliers) : [];
        const mappings = [...existingMappings];
        if (supId && supSkuVal && !mappings.some((m) => m.supplier_id === supId && normalizeSku(m.supplier_sku) === normalizeSku(supSkuVal))) {
          mappings.push({
            supplier_id: supId,
            supplier_name: matchedSup?.name || supplierMap.get(supId)?.name || supId,
            supplier_sku: supSkuVal,
            introduced_at: now,
            active: true,
            last_unit_price: priceCell ? Number(priceCell).toFixed(2) : undefined,
            currency: curr,
            source_ref: 'CSV Import',
          });
        }

        imported.push({
          id: existingMatch?.id || `prod-csv-${Date.now()}-${r}`,
          internal_sku: existingMatch ? existingMatch.internal_sku : normSku,
          normalized_sku: normSku,
          supplier_sku: supSkuVal || existingMatch?.supplier_sku || '',
          name,
          category: cell(line, hCat) || existingMatch?.category,
          specifications: cell(line, hSpecs) || existingMatch?.specifications,
          photo: existingMatch?.photo || null,
          supplier_id: supId,
          supplier_ids: Array.from(new Set([...(existingMatch?.supplier_ids || []), ...(supId ? [supId] : [])])),
          supplier_sku_mappings: mappings,
          unit: cell(line, hUnit) || 'pcs',
          default_currency: curr,
          last_unit_price: priceCell ? Number(priceCell).toFixed(2) : existingMatch?.last_unit_price || '0.00',
          last_price_source: 'CSV Import',
          last_price_date: now.slice(0, 10),
          units_per_carton: Math.max(1, Number(cell(line, hUpc) || existingMatch?.units_per_carton || 10) || 10),
          carton_dimensions: cell(line, hDim) || existingMatch?.carton_dimensions,
          carton_cbm: Number(cell(line, hCbm) || existingMatch?.carton_cbm || 0.04).toFixed(4),
          carton_gross_kg: Number(cell(line, hGw) || existingMatch?.carton_gross_kg || 12).toFixed(2),
          carton_net_kg: Number(cell(line, hNw) || existingMatch?.carton_net_kg || 10.5).toFixed(2),
          hs_code: cell(line, hHs) || existingMatch?.hs_code,
          country_of_origin: cell(line, hOrigin) || existingMatch?.country_of_origin,
          creation_source: existingMatch?.creation_source || 'CSV Import',
          purchase_summary: existingMatch?.purchase_summary,
          status: existingMatch?.status || 'Active',
          created_at: existingMatch?.created_at || now,
          updated_at: now,
        });
      }

      if (imported.length > 0) {
        onBulkImportProducts(imported);
        setImportNotice(
          `Processed ${imported.length} unique SKU(s) from ${file.name}${skippedDuplicates ? ` (${skippedDuplicates} duplicate row(s) in CSV skipped)` : ''}.`,
        );
      } else {
        setImportNotice('No valid product rows found. Required columns: Internal SKU, Product Name.');
      }
    };
    reader.readAsText(file);
  };

  const formSupplierConflict = useMemo(
    () =>
      findSupplierSkuConflict(
        catalogue,
        form.supplier_id,
        form.supplier_sku,
        form.internal_sku,
        modalProduct?.id,
      ),
    [catalogue, form.supplier_id, form.supplier_sku, form.internal_sku, modalProduct?.id],
  );

  const detailMetrics = detailProduct ? metricsByProductId.get(detailProduct.id) : undefined;
  const detailMappings = detailProduct ? getProductSupplierMappings(detailProduct, suppliers) : [];
  const detailLandedEntries = useMemo(() => {
    if (!isStaff || !detailProduct) return [];
    const norm = normalizeSku(detailProduct.normalized_sku || detailProduct.internal_sku);
    return skuLandedCostHistory
      .filter((h) => normalizeSku(h.internal_sku) === norm)
      .sort((a, b) => new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime());
  }, [isStaff, detailProduct, skuLandedCostHistory]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">
            {isStaff ? 'Master Product Catalogue' : 'My Linked Products'}
          </h1>
          <p className="text-sm text-[#64748B]">
            {isStaff
              ? 'Canonical internal SKUs with multi-supplier SKU history, confirmed-PO purchase analytics, and importer-only landed cost tracking.'
              : 'Products linked to your supplier account. Internal SKUs are managed by Global Waves Limited.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportCatalogueCSV(exportScope, suppliers, exportLabel, { metricsByProductId, isStaff })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> CSV ({selectedList.length ? selectedList.length : 'All'})
          </button>
          <button
            type="button"
            onClick={() =>
              exportCatalogueXlsx(exportScope, suppliers, exportLabel, { metricsByProductId, isStaff })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" /> Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={() =>
              exportCataloguePDF(exportScope, suppliers, exportLabel, { metricsByProductId, isStaff })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" /> PDF
          </button>
          {isStaff && canWrite && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleCSVUpload(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" /> Import CSV
              </button>
              <button
                type="button"
                onClick={openAdd}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] whitespace-nowrap cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> New Product
              </button>
            </>
          )}
        </div>
      </div>

      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
            <div className="space-y-0.5">
              <div className="font-semibold text-red-900">Unable to load products</div>
              <div>{loadError}</div>
            </div>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </button>
          )}
        </div>
      )}

      {importNotice && (
        <div className="flex items-center justify-between rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 text-xs font-medium text-[#1D5CF0]">
          <span>{importNotice}</span>
          <button onClick={() => setImportNotice('')} className="text-[#1D5CF0] hover:underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Status Tabs & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-xs">
            {(
              [
                { id: 'Active', label: `Active (${activeCount})` },
                { id: 'Archived', label: `Archived (${archivedCount})` },
                { id: 'ALL', label: `All (${catalogue.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setStatusTab(t.id)}
                className={`rounded-md px-3 py-1.5 font-medium transition-colors cursor-pointer ${
                  statusTab === t.id
                    ? 'bg-white text-[#0F172A] shadow-xs border border-[#E2E8F0]'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[230px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Internal SKU, Supplier SKU, Name..."
              className="w-full rounded-lg border border-[#CBD5E1] bg-white pl-8 pr-3 py-1.5 text-xs text-[#0F172A] focus:border-[#1D5CF0] focus:outline-none"
            />
          </div>

          {isStaff && (
            <>
              <select
                value={supplierFilter}
                onChange={(e) => setSupplierFilter(e.target.value)}
                className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#334155]"
              >
                <option value="ALL">All Suppliers</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#334155]"
              >
                <option value="ALL">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>

        <div className="text-xs font-mono-tabular text-[#64748B]">
          Showing {filtered.length} of {catalogue.length} products
          {selectedList.length > 0 ? ` · ${selectedList.length} selected` : ''}
        </div>
      </div>

      {/* Main High-Density Product Catalogue Table */}
      <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
            <tr>
              <th className="px-3 py-3 w-8">
                <input
                  type="checkbox"
                  checked={filtered.length > 0 && filtered.every((p) => selectedIds.has(p.id))}
                  onChange={(e) => toggleAll(e.target.checked)}
                />
              </th>
              <th className="px-3 py-3 w-12">Photo</th>
              <th className="px-3 py-3">Internal SKU</th>
              <th className="px-3 py-3">Supplier SKU(s)</th>
              <th className="px-3 py-3">Product &amp; Category</th>
              <th className="px-3 py-3">Available Suppliers</th>
              <th className="px-3 py-3 text-right">Latest Buy</th>
              <th className="px-3 py-3 text-right">Previous / Diff</th>
              {isStaff && <th className="px-3 py-3 text-right">Latest Landed (NZD)</th>}
              <th className="px-3 py-3 whitespace-nowrap">Last Purchased</th>
              <th className="px-3 py-3 text-right">Total Qty</th>
              <th className="px-3 py-3">Source / Status</th>
              <th className="px-3 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9]">
            {filtered.map((p) => {
              const m = metricsByProductId.get(p.id);
              const mappings = getProductSupplierMappings(p, suppliers);
              const hasSpecMismatch = mappings.some((x) => x.specs_mismatch_pending);
              const availSupplierNames = Array.from(
                new Set(
                  [
                    ...getProductSupplierIds(p).map((sid) => supplierMap.get(sid)?.name || sid),
                    ...mappings.map((x) => x.supplier_name),
                  ].filter(Boolean),
                ),
              );
              const latestPrice =
                m?.summary.latest_purchase_price || p.purchase_summary?.latest_purchase_price || p.last_unit_price;
              const prevPrice =
                m?.summary.previous_purchase_price || p.purchase_summary?.previous_purchase_price;
              const buyCurrency = m?.summary.purchase_currency || p.default_currency;
              const lastPurchasedDate = (
                m?.summary.latest_purchase_date ||
                p.purchase_summary?.latest_purchase_date ||
                p.last_price_date ||
                ''
              ).slice(0, 10);
              const totalPurchasedQty =
                m?.summary.total_purchased_qty ?? p.purchase_summary?.total_purchased_qty ?? 0;

              return (
                <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(p.id)}
                      onChange={() => toggleOne(p.id)}
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    {p.photo?.url ? (
                      <AuthorizedImage
                        url={p.photo.url}
                        alt={p.name}
                        className="h-9 w-9 rounded-md border border-[#E2E8F0] object-cover bg-slate-50"
                      />
                    ) : (
                      <div className="flex h-9 w-9 items-center justify-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-slate-400">
                        <Package className="h-4 w-4" />
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openDetails(p, 'overview')}
                      className="font-mono-tabular font-semibold text-[#0F172A] hover:text-[#1D5CF0] cursor-pointer text-left"
                    >
                      {p.internal_sku}
                    </button>
                    {hasSpecMismatch && (
                      <div className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700">
                        <AlertTriangle className="h-3 w-3" /> Spec review
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap font-mono-tabular">
                    <div className="text-[#334155]">
                      {p.supplier_sku || mappings[0]?.supplier_sku || '—'}
                    </div>
                    {mappings.length > 1 && (
                      <button
                        type="button"
                        onClick={() => openDetails(p, 'suppliers')}
                        className="text-[10px] font-sans font-medium text-[#1D5CF0] hover:underline cursor-pointer"
                      >
                        +{mappings.length - 1} mapped SKU(s)
                      </button>
                    )}
                  </td>
                  <td className="px-3 py-2.5 min-w-[200px]">
                    <div className="font-medium text-[#0F172A]">{p.name}</div>
                    <div className="text-[11px] text-[#64748B]">
                      {p.category ? `${p.category} · ` : ''}
                      {p.units_per_carton} {p.unit}/ctn · {p.carton_cbm} CBM
                    </div>
                  </td>
                  <td className="px-3 py-2.5 min-w-[140px] text-[#334155]">
                    {availSupplierNames.length > 0 ? (
                      <div>
                        <div className="truncate max-w-[170px]" title={availSupplierNames.join(', ')}>
                          {availSupplierNames[0]}
                        </div>
                        {availSupplierNames.length > 1 && (
                          <div className="text-[10px] text-[#64748B]">
                            +{availSupplierNames.length - 1} more supplier(s)
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-[#94A3B8]">Unassigned</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap">
                    <div className="font-semibold text-[#0F172A]">
                      {buyCurrency} {Number(latestPrice || 0).toFixed(2)}
                    </div>
                    {m?.summary.last_po_ref && (
                      <div className="text-[10px] text-[#64748B]">{m.summary.last_po_ref}</div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap">
                    {prevPrice ? (
                      <div>
                        <div className="text-[#475569]">
                          {buyCurrency} {Number(prevPrice).toFixed(2)}
                        </div>
                        {m?.priceDiffPct != null && (
                          <div
                            className={`inline-flex items-center gap-0.5 text-[10px] font-semibold ${
                              m.priceDiffPct > 0
                                ? 'text-red-600'
                                : m.priceDiffPct < 0
                                ? 'text-emerald-700'
                                : 'text-[#64748B]'
                            }`}
                          >
                            {m.priceDiffPct > 0 ? (
                              <ArrowUpRight className="h-3 w-3" />
                            ) : m.priceDiffPct < 0 ? (
                              <ArrowDownRight className="h-3 w-3" />
                            ) : null}
                            {m.priceDiffPct >= 0 ? '+' : ''}
                            {m.priceDiffPct.toFixed(1)}%
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-[#94A3B8]">—</span>
                    )}
                  </td>
                  {isStaff && (
                    <td className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap">
                      {m?.latestLandedCostNzd != null ? (
                        <div>
                          <div className="font-semibold text-indigo-800">
                            ${m.latestLandedCostNzd.toFixed(2)}
                          </div>
                          {m.landedCostDiffPct != null && (
                            <div
                              className={`text-[10px] font-semibold ${
                                m.landedCostDiffPct > 0 ? 'text-red-600' : 'text-emerald-700'
                              }`}
                            >
                              {m.landedCostDiffPct >= 0 ? '+' : ''}
                              {m.landedCostDiffPct.toFixed(1)}%
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[#94A3B8]">—</span>
                      )}
                    </td>
                  )}
                  <td className="px-3 py-2.5 font-mono-tabular text-[#475569] whitespace-nowrap">
                    {lastPurchasedDate || '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-tabular font-medium text-[#0F172A] whitespace-nowrap">
                    {totalPurchasedQty > 0 ? `${totalPurchasedQty.toLocaleString()} ${p.unit}` : '0'}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <div className="flex flex-col gap-0.5">
                      <span
                        className={`inline-block w-fit rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          p.status === 'Active'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {p.status}
                      </span>
                      <span className="text-[10px] text-[#64748B]">
                        {p.creation_source || 'Manual'}
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openDetails(p, 'purchases')}
                        className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2 py-1 text-[11px] font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                        title="View Purchase History, Supplier SKUs & Landed Cost"
                      >
                        <Eye className="h-3 w-3" /> Details
                      </button>
                      {isStaff && canWrite && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2 py-1 text-[11px] font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                            title="Edit Product"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          {onArchiveOrRestoreProduct && (
                            <button
                              type="button"
                              onClick={() =>
                                onArchiveOrRestoreProduct(
                                  p,
                                  p.status === 'Active' ? 'Archived' : 'Active',
                                )
                              }
                              className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                                p.status === 'Active'
                                  ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              }`}
                              title={p.status === 'Active' ? 'Archive Product' : 'Restore Product'}
                            >
                              {p.status === 'Active' ? (
                                <Archive className="h-3 w-3" />
                              ) : (
                                <RotateCcw className="h-3 w-3" />
                              )}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={isStaff ? 13 : 12} className="px-6 py-12 text-center">
                  {isLoading ? (
                    <div className="mx-auto max-w-md space-y-2">
                      <RefreshCw className="mx-auto h-6 w-6 animate-spin text-[#1D5CF0]" />
                      <div className="text-sm font-semibold text-[#0F172A]">
                        Loading {isStaff ? 'Master Product Catalogue' : 'linked supplier products'}...
                      </div>
                      <p className="text-xs text-[#64748B]">
                        Fetching authorized records from the SupplyFlow database.
                      </p>
                    </div>
                  ) : (
                    <div className="mx-auto max-w-md space-y-2">
                      <Package className="mx-auto h-8 w-8 text-slate-300" />
                      <div className="text-sm font-semibold text-[#0F172A]">
                        {catalogue.length === 0 && !isStaff
                          ? 'No products assigned to your supplier company yet'
                          : `No ${statusTab === 'ALL' ? '' : statusTab.toLowerCase()} products match your filters`}
                      </div>
                      <p className="text-xs text-[#64748B]">
                        {isStaff
                          ? 'Adjust your filters or add a new SKU to the Master Product Catalogue.'
                          : catalogue.length === 0
                          ? 'Products assigned to your supplier company or linked via confirmed purchase orders will appear here automatically.'
                          : 'Switch between Active, Archived, and All tabs or clear your search filter to view your assigned products.'}
                      </p>
                    </div>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Product Modal */}
      {isAdding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div>
                <h2 className="text-lg font-bold text-[#0F172A]">
                  {modalProduct ? `Edit Product · ${modalProduct.internal_sku}` : 'New Master Catalogue Product'}
                </h2>
                <p className="text-xs text-[#64748B]">
                  Internal SKU is canonically normalized (trimmed uppercase) and enforced unique across the database.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAdding(false)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {formError}
              </div>
            )}
            {formSupplierConflict && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                <div>
                  <span className="font-semibold">Supplier SKU Conflict Warning:</span>{' '}
                  Supplier SKU <span className="font-mono-tabular font-semibold">{formSupplierConflict.supplierSku}</span> is already
                  assigned under this supplier to{' '}
                  <span className="font-mono-tabular font-semibold">{formSupplierConflict.conflictingProduct.internal_sku}</span>{' '}
                  ({formSupplierConflict.conflictingProduct.name}). Verify before saving.
                </div>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Internal SKU * {modalProduct && !isAdmin ? '(Admin Only)' : ''}
                  <input
                    required
                    disabled={Boolean(modalProduct && !isAdmin)}
                    value={form.internal_sku || ''}
                    onChange={(e) => setForm({ ...form, internal_sku: e.target.value })}
                    placeholder="GW-MAR-1001"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular disabled:bg-[#F8FAFC]"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Primary Supplier SKU
                  <input
                    value={form.supplier_sku || ''}
                    onChange={(e) => setForm({ ...form, supplier_sku: e.target.value })}
                    placeholder="PR-LED-2026"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Category
                  <input
                    value={form.category || ''}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    placeholder="Marine Electrical, Hardware..."
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className="md:col-span-2 block text-xs font-medium text-[#334155]">
                  Product Name *
                  <input
                    required
                    value={form.name || ''}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Primary Supplier
                  <select
                    value={form.supplier_id || ''}
                    onChange={(e) => setForm({ ...form, supplier_id: e.target.value || null })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  >
                    <option value="">Unassigned</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
                <label className="md:col-span-2 block text-xs font-medium text-[#334155]">
                  Specifications &amp; Packaging Notes
                  <textarea
                    rows={2}
                    value={form.specifications || form.description || ''}
                    onChange={(e) => setForm({ ...form, specifications: e.target.value, description: e.target.value })}
                    placeholder="Material grade, dimensions, IP rating, packaging details..."
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
                  />
                </label>
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-[#334155]">Product Photo (JPEG/PNG)</div>
                  <div className="flex items-center gap-2">
                    {form.photo?.url ? (
                      <AuthorizedImage
                        url={form.photo.url}
                        alt="Product preview"
                        className="h-12 w-12 rounded-lg border border-[#CBD5E1] object-cover"
                      />
                    ) : (
                      <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] text-slate-400">
                        <ImagePlus className="h-4 w-4" />
                      </div>
                    )}
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer">
                      <Upload className="h-3.5 w-3.5" />
                      {uploadingPhoto ? 'Uploading...' : 'Upload'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png"
                        className="hidden"
                        onChange={(e) => handlePhotoUpload(e.target.files?.[0])}
                      />
                    </label>
                    {form.photo && (
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, photo: null })}
                        className="text-xs text-red-600 hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Unit
                  <input
                    required
                    value={form.unit || 'pcs'}
                    onChange={(e) => setForm({ ...form, unit: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Currency
                  <select
                    value={form.default_currency || 'USD'}
                    onChange={(e) => setForm({ ...form, default_currency: e.target.value as CurrencyCode })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  >
                    <option value="USD">USD</option>
                    <option value="NZD">NZD</option>
                    <option value="CNY">CNY</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Reference Unit Price
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.last_unit_price || '0.00'}
                    onChange={(e) => setForm({ ...form, last_unit_price: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Status
                  <select
                    value={form.status || 'Active'}
                    onChange={(e) => setForm({ ...form, status: e.target.value as CatalogueProduct['status'] })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  >
                    <option value="Active">Active</option>
                    <option value="Archived">Archived</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Units / Carton
                  <input
                    type="number"
                    min="1"
                    value={form.units_per_carton || 1}
                    onChange={(e) => setForm({ ...form, units_per_carton: Math.max(1, Number(e.target.value) || 1) })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Carton CBM
                  <input
                    type="number"
                    step="0.0001"
                    min="0"
                    value={form.carton_cbm || '0.0000'}
                    onChange={(e) => setForm({ ...form, carton_cbm: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Gross Weight (kg)
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.carton_gross_kg || '0.00'}
                    onChange={(e) => setForm({ ...form, carton_gross_kg: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Net Weight (kg)
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.carton_net_kg || '0.00'}
                    onChange={(e) => setForm({ ...form, carton_net_kg: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Carton Dimensions
                  <input
                    value={form.carton_dimensions || ''}
                    onChange={(e) => setForm({ ...form, carton_dimensions: e.target.value })}
                    placeholder="45×35×28 cm"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Lead Time / MOQ
                  <input
                    value={form.last_lead_time || ''}
                    onChange={(e) => setForm({ ...form, last_lead_time: e.target.value })}
                    placeholder="e.g. 25 days"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  HS Code
                  <input
                    value={form.hs_code || ''}
                    onChange={(e) => setForm({ ...form, hs_code: e.target.value })}
                    placeholder="8536.90"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Country of Origin
                  <input
                    value={form.country_of_origin || ''}
                    onChange={(e) => setForm({ ...form, country_of_origin: e.target.value })}
                    placeholder="China"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2 border-t border-[#E2E8F0] pt-3">
                <button
                  type="button"
                  onClick={() => setIsAdding(false)}
                  className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                >
                  {modalProduct ? 'Update Product' : 'Create Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rich Product Detail Drawer / Modal (Overview, Purchase History, Supplier SKU History, Landed Cost History) */}
      {detailProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
              <div className="flex items-start gap-3">
                {detailProduct.photo?.url ? (
                  <AuthorizedImage
                    url={detailProduct.photo.url}
                    alt={detailProduct.name}
                    className="h-14 w-14 rounded-lg border border-[#E2E8F0] object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-slate-400">
                    <Package className="h-6 w-6" />
                  </div>
                )}
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono-tabular font-bold text-[#0F172A]">
                      {detailProduct.internal_sku}
                    </span>
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-[#475569]">
                      {detailProduct.creation_source || 'Manual'}
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                        detailProduct.status === 'Active'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-slate-100 text-slate-600'
                      }`}
                    >
                      {detailProduct.status}
                    </span>
                  </div>
                  <h2 className="mt-1 text-lg font-bold text-[#0F172A]">{detailProduct.name}</h2>
                  <div className="text-xs text-[#64748B]">
                    {detailProduct.category || 'Uncategorized'} · {detailProduct.units_per_carton} {detailProduct.unit}/ctn ·{' '}
                    {detailProduct.carton_cbm} CBM · {detailProduct.carton_gross_kg} kg GW
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {isStaff && canWrite && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailProduct;
                      setDetailProductId(null);
                      setConfirmIdentityError('');
                      openEdit(target);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setDetailProductId(null);
                    setConfirmIdentityError('');
                  }}
                  className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex flex-wrap gap-1 border-b border-[#E2E8F0]">
              {(
                [
                  { id: 'overview', label: 'Overview & Specs' },
                  { id: 'purchases', label: `Purchase History (${detailMetrics?.events.length || 0})` },
                  { id: 'suppliers', label: `Supplier SKU History (${detailMappings.length})` },
                  ...(isStaff ? [{ id: 'landed' as const, label: `Landed Cost History (${detailLandedEntries.length})` }] : []),
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setDetailTab(t.id);
                    setConfirmIdentityError('');
                  }}
                  className={`border-b-2 px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    detailTab === t.id
                      ? 'border-[#1D5CF0] text-[#1D5CF0]'
                      : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {detailTab === 'overview' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2">
                  <div className="font-semibold text-[#0F172A]">Specifications &amp; Packing</div>
                  <div><span className="text-[#64748B]">Specifications:</span> {detailProduct.specifications || detailProduct.description || '—'}</div>
                  <div><span className="text-[#64748B]">Carton Dimensions:</span> {detailProduct.carton_dimensions || '—'}</div>
                  <div><span className="text-[#64748B]">Units/Carton:</span> {detailProduct.units_per_carton} {detailProduct.unit}</div>
                  <div><span className="text-[#64748B]">Carton Volume / Weight:</span> {detailProduct.carton_cbm} CBM · {detailProduct.carton_gross_kg} kg GW / {detailProduct.carton_net_kg} kg NW</div>
                  <div><span className="text-[#64748B]">HS Code / Origin:</span> {detailProduct.hs_code || '—'} · {detailProduct.country_of_origin || '—'}</div>
                  <div><span className="text-[#64748B]">Last Lead Time / MOQ:</span> {detailProduct.last_lead_time || '—'} / {detailProduct.moq || '—'}</div>
                </div>
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2">
                  <div className="font-semibold text-[#0F172A]">Confirmed Purchase Summary</div>
                  <div>
                    <span className="text-[#64748B]">First / Latest Purchase Date:</span>{' '}
                    <span className="font-mono-tabular">
                      {detailMetrics?.summary.first_purchase_date?.slice(0, 10) || '—'} /{' '}
                      {detailMetrics?.summary.latest_purchase_date?.slice(0, 10) || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#64748B]">First / Previous / Latest Price:</span>{' '}
                    <span className="font-mono-tabular font-semibold">
                      {detailMetrics?.summary.purchase_currency || detailProduct.default_currency}{' '}
                      {detailMetrics?.summary.first_purchase_price || '—'} → {detailMetrics?.summary.previous_purchase_price || '—'} →{' '}
                      {detailMetrics?.summary.latest_purchase_price || detailProduct.last_unit_price}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Lowest / Simple Avg / Qty-Weighted Avg:</span>{' '}
                    <span className="font-mono-tabular">
                      {detailMetrics?.summary.lowest_purchase_price || '—'} / {detailMetrics?.summary.average_purchase_price || '—'} /{' '}
                      {detailMetrics?.summary.weighted_average_purchase_price || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#64748B]">Total Confirmed Purchased Qty:</span>{' '}
                    <span className="font-mono-tabular font-semibold">
                      {(detailMetrics?.summary.total_purchased_qty || 0).toLocaleString()} {detailProduct.unit}
                    </span>
                  </div>
                  {isStaff && (
                    <div>
                      <span className="text-[#64748B]">Latest / Previous Landed Cost (NZD):</span>{' '}
                      <span className="font-mono-tabular font-semibold text-indigo-800">
                        {detailMetrics?.latestLandedCostNzd != null
                          ? `$${detailMetrics.latestLandedCostNzd.toFixed(2)}`
                          : '—'}{' '}
                        /{' '}
                        {detailMetrics?.previousLandedCostNzd != null
                          ? `$${detailMetrics.previousLandedCostNzd.toFixed(2)}`
                          : '—'}
                      </span>
                    </div>
                  )}
                  {detailMetrics?.summary.container_history && detailMetrics.summary.container_history.length > 0 && (
                    <div>
                      <span className="text-[#64748B]">Container History:</span>{' '}
                      <span className="font-mono-tabular">{detailMetrics.summary.container_history.join(', ')}</span>
                    </div>
                  )}
                  {detailMetrics?.summary.fx_basis_note && (
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                      {detailMetrics.summary.fx_basis_note}
                    </div>
                  )}
                </div>
              </div>
            )}

            {detailTab === 'purchases' && (
              <div className="space-y-3">
                <p className="text-xs text-[#64748B]">
                  Recorded automatically from Confirmed Purchase Orders only. Unapproved quotations are excluded and historical prices are never overwritten.
                </p>
                {detailMetrics && detailMetrics.events.length > 0 ? (
                  <div className="overflow-x-auto rounded-lg border border-[#E2E8F0]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569]">
                        <tr>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">PO / RFQ Ref</th>
                          <th className="px-3 py-2">Supplier &amp; Sup. SKU</th>
                          <th className="px-3 py-2 text-right">Qty</th>
                          <th className="px-3 py-2 text-right">Unit Price</th>
                          <th className="px-3 py-2">Container(s)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {[...detailMetrics.events].reverse().map((ev) => (
                          <tr key={`${ev.po_id}-${ev.po_line_id}`}>
                            <td className="px-3 py-2 font-mono-tabular text-[#475569]">
                              {ev.purchased_at.slice(0, 10)}
                            </td>
                            <td className="px-3 py-2 font-mono-tabular">
                              <div className="font-semibold text-[#0F172A]">{ev.po_ref}</div>
                              {ev.rfq_ref && <div className="text-[10px] text-[#64748B]">{ev.rfq_ref}</div>}
                            </td>
                            <td className="px-3 py-2">
                              <div className="font-medium text-[#0F172A]">{ev.supplier_name}</div>
                              <div className="font-mono-tabular text-[10px] text-[#64748B]">
                                {ev.supplier_sku || '—'}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular">
                              {ev.quantity.toLocaleString()} {detailProduct.unit}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular font-semibold text-[#0F172A]">
                              {ev.currency} {ev.unit_price.toFixed(2)}
                            </td>
                            <td className="px-3 py-2 font-mono-tabular text-[#475569]">
                              {ev.container_refs.length > 0 ? ev.container_refs.join(', ') : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-[#CBD5E1] p-6 text-center text-xs text-[#64748B]">
                    <History className="mx-auto mb-2 h-6 w-6 text-slate-300" />
                    No confirmed Purchase Orders recorded yet for {detailProduct.internal_sku}.
                  </div>
                )}
              </div>
            )}

            {detailTab === 'suppliers' && (
              <div className="space-y-3">
                <p className="text-xs text-[#64748B]">
                  One internal SKU can map to multiple supplier-specific SKUs while preserving historical SKUs per supplier. Suppliers cannot overwrite the importer&apos;s Internal SKU.
                </p>
                {confirmIdentityError && (
                  <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="break-words">{confirmIdentityError}</span>
                  </div>
                )}
                {detailMappings.length > 0 ? (
                  <div className="overflow-x-auto rounded-lg border border-[#E2E8F0]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569]">
                        <tr>
                          <th className="px-3 py-2">Supplier Company</th>
                          <th className="px-3 py-2">Supplier SKU</th>
                          <th className="px-3 py-2">Introduced</th>
                          <th className="px-3 py-2">Last Price</th>
                          <th className="px-3 py-2">Source Ref</th>
                          <th className="px-3 py-2">Status / Review</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {detailMappings.map((m, i) => {
                          const rowKey = `${m.supplier_id}::${m.supplier_sku}::${m.source_ref || ''}::${m.introduced_at || i}`;
                          const isConfirming = confirmingMappingKey === rowKey;
                          return (
                            <tr key={rowKey}>
                              <td className="px-3 py-2 font-medium text-[#0F172A]">{m.supplier_name}</td>
                              <td className="px-3 py-2 font-mono-tabular font-semibold text-[#0F172A]">
                                {m.supplier_sku}
                              </td>
                              <td className="px-3 py-2 font-mono-tabular text-[#475569]">
                                {(m.introduced_at || '').slice(0, 10) || '—'}
                              </td>
                              <td className="px-3 py-2 font-mono-tabular text-[#334155]">
                                {m.last_unit_price ? `${m.currency || detailProduct.default_currency} ${m.last_unit_price}` : '—'}
                              </td>
                              <td className="px-3 py-2 font-mono-tabular text-[#475569]">{m.source_ref || '—'}</td>
                              <td className="px-3 py-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                      m.active
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                        : 'border-slate-200 bg-slate-100 text-slate-600'
                                    }`}
                                  >
                                    {m.active ? 'Active SKU' : 'Historical SKU'}
                                  </span>
                                  {m.specs_mismatch_pending ? (
                                    <>
                                      <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                        <AlertTriangle className="h-3 w-3" /> Specs differ — verify
                                      </span>
                                      {isStaff && canWrite && (
                                        <button
                                          type="button"
                                          disabled={Boolean(confirmingMappingKey)}
                                          onClick={async () => {
                                            setConfirmIdentityError('');
                                            setConfirmingMappingKey(rowKey);
                                            try {
                                              if (onConfirmSupplierSkuIdentity) {
                                                await onConfirmSupplierSkuIdentity(detailProduct, m);
                                              } else {
                                                const nowIso = new Date().toISOString();
                                                const updatedMappings = detailMappings.map((x, idx) =>
                                                  idx === i
                                                    ? {
                                                        ...x,
                                                        specs_mismatch_pending: false,
                                                        identity_confirmed: true,
                                                        identity_confirmed_at: nowIso,
                                                      }
                                                    : x,
                                                );
                                                await onSaveProduct(
                                                  {
                                                    ...detailProduct,
                                                    supplier_sku_mappings: updatedMappings,
                                                    updated_at: nowIso,
                                                  },
                                                  true,
                                                );
                                              }
                                            } catch (err) {
                                              const raw = err instanceof Error ? err.message : String(err);
                                              let friendly = raw;
                                              try {
                                                const parsed = JSON.parse(raw) as { error?: string; path?: string };
                                                if (parsed?.error) {
                                                  friendly = parsed.path
                                                    ? `${parsed.error} (${parsed.path})`
                                                    : parsed.error;
                                                }
                                              } catch {
                                                // plain error string
                                              }
                                              setConfirmIdentityError(
                                                `Could not confirm identity for ${m.supplier_sku}: ${friendly}`,
                                              );
                                            } finally {
                                              setConfirmingMappingKey(null);
                                            }
                                          }}
                                          className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                        >
                                          <CheckCircle2 className="h-3 w-3" />{' '}
                                          {isConfirming ? 'Confirming...' : 'Confirm Identity'}
                                        </button>
                                      )}
                                    </>
                                  ) : m.identity_confirmed ? (
                                    <span
                                      title={
                                        [
                                          m.identity_confirmed_by ? `Confirmed by ${m.identity_confirmed_by}` : '',
                                          m.identity_confirmed_at
                                            ? formatDateTimeInTimezone(m.identity_confirmed_at)
                                            : '',
                                        ]
                                          .filter(Boolean)
                                          .join(' · ') || 'Identity Confirmed'
                                      }
                                      className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700"
                                    >
                                      <CheckCircle2 className="h-3 w-3" /> Identity Confirmed
                                    </span>
                                  ) : null}
                                </div>
                                {!m.specs_mismatch_pending &&
                                  m.identity_confirmed &&
                                  (m.identity_confirmed_by || m.identity_confirmed_at) && (
                                    <div className="mt-1 text-[10px] text-[#64748B]">
                                      {m.identity_confirmed_by ? `Confirmed by ${m.identity_confirmed_by}` : 'Confirmed'}
                                      {m.identity_confirmed_at
                                        ? ` · ${formatDateTimeInTimezone(m.identity_confirmed_at)}`
                                        : ''}
                                    </div>
                                  )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-[#CBD5E1] p-6 text-center text-xs text-[#64748B]">
                    No supplier SKU mappings recorded yet. Mappings are captured automatically when a Purchase Order is confirmed.
                  </div>
                )}
              </div>
            )}

            {detailTab === 'landed' && isStaff && (
              <div className="space-y-3">
                <p className="text-xs text-[#64748B]">
                  Confidential Importer-only landed unit cost history (NZD, excluding recoverable GST). Automatically updated whenever a Final Landed Cost sheet is finalised.
                </p>
                {detailLandedEntries.length > 0 ? (
                  <div className="overflow-x-auto rounded-lg border border-[#E2E8F0]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569]">
                        <tr>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">Shipment / Container</th>
                          <th className="px-3 py-2">PO Ref</th>
                          <th className="px-3 py-2 text-right">Qty ({detailLandedEntries[0]?.quantity_basis})</th>
                          <th className="px-3 py-2 text-right">Buy Cost NZD</th>
                          <th className="px-3 py-2 text-right">Final Landed NZD</th>
                          <th className="px-3 py-2 text-right">Diff %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {detailLandedEntries.map((lc) => (
                          <tr key={lc.id}>
                            <td className="px-3 py-2 font-mono-tabular text-[#475569]">
                              {lc.recorded_at.slice(0, 10)}
                            </td>
                            <td className="px-3 py-2 font-mono-tabular">
                              <div className="font-semibold text-[#0F172A]">{lc.shipment_ref}</div>
                              {lc.container_no && <div className="text-[10px] text-[#64748B]">{lc.container_no}</div>}
                            </td>
                            <td className="px-3 py-2 font-mono-tabular text-[#334155]">{lc.po_reference}</td>
                            <td className="px-3 py-2 text-right font-mono-tabular">{lc.applicable_qty}</td>
                            <td className="px-3 py-2 text-right font-mono-tabular">
                              ${Number(lc.purchase_unit_cost_nzd).toFixed(2)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular font-semibold text-indigo-800">
                              ${Number(lc.final_landed_unit_cost_nzd).toFixed(2)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular">
                              {lc.cost_diff_pct ? `${lc.cost_diff_pct}%` : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-[#CBD5E1] p-6 text-center text-xs text-[#64748B]">
                    No finalised landed cost records yet for {detailProduct.internal_sku}. Finalise a shipment in the Landed Cost module to populate this history automatically.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
