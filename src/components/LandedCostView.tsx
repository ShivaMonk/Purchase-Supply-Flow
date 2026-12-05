import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Calculator,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  Paperclip,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Tag,
  Trash2,
  TrendingDown,
  TrendingUp,
  Unlock,
  X,
} from 'lucide-react';
import {
  COST_ALLOCATION_METHODS,
  DEFAULT_FX_RATES_TO_NZD,
  EXPENSE_CATEGORIES,
  SUPPORTED_CURRENCIES,
  calculateSellingPriceMetrics,
  calculateShipmentLandedCost,
  findDuplicateExpense,
  getDefaultAllocationMethod,
  getExpenseEffectiveNzd,
  getFxRateToNzd,
  isPotentialPurchaseDoubleCount,
  round2,
  safeNum,
  type CalculatedLandedCostLine,
} from '../lib/landedCostEngine';
import {
  exportLandedCostCSV,
  exportLandedCostReportPDF,
  exportSellingPriceCSV,
  exportShipmentExpensesCSV,
} from '../lib/exports';
import { AuthorizedDownloadButton, AuthorizedImage } from './AuthorizedMedia';
import { uploadFileChunked } from '../lib/fileUpload';
import type {
  CatalogueProduct,
  CostAllocationMethod,
  ExpenseCategory,
  ExpensePaymentStatus,
  ExpenseStage,
  LandedCostFinalisedSnapshot,
  LandedCostSheet,
  MediaAttachment,
  QuantityBasis,
  SFRecord,
  SellingPriceTarget,
  ShipmentAllocation,
  ShipmentExpense,
  SkuLandedCostHistoryEntry,
  Supplier,
  SupplierCreditRecord,
  UserProfile,
} from '../lib/types';

type LandedCostTab =
  | 'overview'
  | 'estimated'
  | 'final'
  | 'expenses'
  | 'history'
  | 'pricing'
  | 'reports';

interface LandedCostViewProps {
  currentUser: UserProfile;
  isStaff: boolean;
  isAdmin: boolean;
  shipments: SFRecord[];
  purchaseOrders: SFRecord[];
  products?: CatalogueProduct[];
  allocations: ShipmentAllocation[];
  suppliers: Supplier[];
  supplierCredits: SupplierCreditRecord[];
  landedCostSheets: LandedCostSheet[];
  shipmentExpenses: ShipmentExpense[];
  skuCostHistory: SkuLandedCostHistoryEntry[];
  onSaveSheet: (sheet: LandedCostSheet) => Promise<void>;
  onSaveExpense: (expense: ShipmentExpense, isUpdate: boolean) => Promise<void>;
  onDeleteExpense: (expenseId: string, shipmentRef: string) => Promise<void>;
  onFinaliseSheet: (params: {
    sheet: LandedCostSheet;
    historyEntries: SkuLandedCostHistoryEntry[];
  }) => Promise<void>;
  onNotify: (message: string) => void;
}

const TABS: Array<{ id: LandedCostTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'estimated', label: 'Estimated Landed Cost' },
  { id: 'final', label: 'Final Landed Cost' },
  { id: 'expenses', label: 'Shipment Expenses' },
  { id: 'history', label: 'SKU Cost History' },
  { id: 'pricing', label: 'Selling Price Calculator' },
  { id: 'reports', label: 'Reports & Exports' },
];

function fmtNzd(value: number, decimals = 2): string {
  const n = Number.isFinite(value) ? value : 0;
  return `NZD ${n.toLocaleString('en-NZ', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function LandedCostView({
  currentUser,
  isStaff,
  isAdmin,
  shipments,
  purchaseOrders,
  products = [],
  allocations,
  suppliers,
  supplierCredits,
  landedCostSheets,
  shipmentExpenses,
  skuCostHistory,
  onSaveSheet,
  onSaveExpense,
  onDeleteExpense,
  onFinaliseSheet,
  onNotify,
}: LandedCostViewProps) {
  const [activeTab, setActiveTab] = useState<LandedCostTab>('overview');
  const [selectedShipmentId, setSelectedShipmentId] = useState<string>(() => shipments[0]?.id || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [supplierFilter, setSupplierFilter] = useState<string>('ALL');
  const [poFilter, setPoFilter] = useState<string>('ALL');
  const [selectedLineIds, setSelectedLineIds] = useState<Set<string>>(new Set());
  const [previewPhoto, setPreviewPhoto] = useState<{ url: string; name: string; sku: string; recordId?: string } | null>(null);

  // Expense list filters & modal state
  const [expenseStageFilter, setExpenseStageFilter] = useState<'ALL' | ExpenseStage>('ALL');
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState<string>('ALL');
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ShipmentExpense | null>(null);

  // SKU Cost History filters
  const [historySearch, setHistorySearch] = useState('');

  // FX live fetch & busy states
  const [fetchingFx, setFetchingFx] = useState(false);
  const [savingSheet, setSavingSheet] = useState(false);
  const [finalising, setFinalising] = useState(false);
  const [customCurrencyInput, setCustomCurrencyInput] = useState('');
  const [customCurrencyRate, setCustomCurrencyRate] = useState('');

  // Draft overrides for sheet settings before explicit save
  const [draftFxEst, setDraftFxEst] = useState<Record<string, string> | null>(null);
  const [draftFxFinal, setDraftFxFinal] = useState<Record<string, string> | null>(null);

  const productPhotoBySku = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) {
      if (!p.photo?.url) continue;
      const key = (p.normalized_sku || p.internal_sku || '').trim().toUpperCase();
      if (key && !map.has(key)) map.set(key, p.photo.url);
    }
    return map;
  }, [products]);
  const [draftPoFxOverrides, setDraftPoFxOverrides] = useState<Record<string, string> | null>(null);
  const [draftPricingTargets, setDraftPricingTargets] = useState<Record<string, SellingPriceTarget> | null>(null);
  const [draftNotes, setDraftNotes] = useState<string | null>(null);

  // Strictly block supplier access even if component were accidentally mounted
  if (!isStaff) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-8 text-center">
        <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-rose-600" />
        <h2 className="text-lg font-semibold text-rose-900">Restricted — Importer Portal Only</h2>
        <p className="mt-1 text-sm text-rose-700">
          Landed cost calculations, confidential importer expenses, selling prices, and margins are strictly restricted to Global Waves Limited staff.
        </p>
      </div>
    );
  }

  const effectiveShipmentId = useMemo(() => {
    if (selectedShipmentId && shipments.some((s) => s.id === selectedShipmentId)) {
      return selectedShipmentId;
    }
    return shipments[0]?.id || '';
  }, [selectedShipmentId, shipments]);

  const activeShipment = useMemo(
    () => shipments.find((s) => s.id === effectiveShipmentId) || null,
    [shipments, effectiveShipmentId],
  );

  const persistedSheet = useMemo(
    () => landedCostSheets.find((s) => s.shipment_id === effectiveShipmentId) || null,
    [landedCostSheets, effectiveShipmentId],
  );

  const activeExpenses = useMemo(
    () => shipmentExpenses.filter((e) => e.shipment_id === effectiveShipmentId),
    [shipmentExpenses, effectiveShipmentId],
  );

  // Build effective sheet merging persisted sheet + local unsaved edits
  const effectiveSheet: LandedCostSheet | null = useMemo(() => {
    if (!activeShipment) return null;
    const baseEstFx = { ...DEFAULT_FX_RATES_TO_NZD, ...(persistedSheet?.estimated_fx_rates || {}) };
    const baseFinalFx = {
      ...DEFAULT_FX_RATES_TO_NZD,
      ...(persistedSheet?.final_fx_rates || persistedSheet?.estimated_fx_rates || {}),
    };

    const mergedEstFx: Record<string, number> = { ...baseEstFx };
    if (draftFxEst) {
      for (const [curr, strVal] of Object.entries(draftFxEst)) {
        const n = safeNum(strVal, 0);
        if (n > 0) mergedEstFx[curr] = n;
      }
    }

    const mergedFinalFx: Record<string, number> = { ...baseFinalFx };
    if (draftFxFinal) {
      for (const [curr, strVal] of Object.entries(draftFxFinal)) {
        const n = safeNum(strVal, 0);
        if (n > 0) mergedFinalFx[curr] = n;
      }
    }

    const mergedPoFx: Record<string, number> = { ...(persistedSheet?.po_fx_overrides || {}) };
    if (draftPoFxOverrides) {
      for (const [poId, strVal] of Object.entries(draftPoFxOverrides)) {
        const n = safeNum(strVal, 0);
        if (n > 0) mergedPoFx[poId] = n;
        else delete mergedPoFx[poId];
      }
    }

    return {
      id: activeShipment.id,
      shipment_id: activeShipment.id,
      shipment_ref: activeShipment.reference,
      status: persistedSheet?.status || 'Draft',
      quantity_basis: persistedSheet?.quantity_basis || 'shipped',
      estimated_fx_rates: mergedEstFx,
      final_fx_rates: mergedFinalFx,
      po_fx_overrides: mergedPoFx,
      applied_credit_ids: persistedSheet?.applied_credit_ids || [],
      selling_price_targets: draftPricingTargets ?? persistedSheet?.selling_price_targets ?? {},
      notes: draftNotes ?? persistedSheet?.notes ?? '',
      finalised_at: persistedSheet?.finalised_at,
      finalised_by: persistedSheet?.finalised_by,
      finalised_revision: persistedSheet?.finalised_revision,
      finalised_snapshot: persistedSheet?.finalised_snapshot || null,
      updated_by: currentUser.name,
      updated_at: new Date().toISOString(),
    };
  }, [
    activeShipment,
    persistedSheet,
    draftFxEst,
    draftFxFinal,
    draftPoFxOverrides,
    draftPricingTargets,
    draftNotes,
    currentUser.name,
  ]);

  const summary = useMemo(() => {
    if (!activeShipment) return null;
    return calculateShipmentLandedCost({
      shipment: activeShipment,
      allocations,
      purchaseOrders,
      suppliers,
      expenses: activeExpenses,
      sheet: effectiveSheet,
      supplierCredits,
      skuCostHistory,
    });
  }, [
    activeShipment,
    allocations,
    purchaseOrders,
    suppliers,
    activeExpenses,
    effectiveSheet,
    supplierCredits,
    skuCostHistory,
  ]);

  const isLockedFinalised = persistedSheet?.status === 'Finalised';

  const handleSelectShipment = (shipmentId: string) => {
    setSelectedShipmentId(shipmentId);
    setSelectedLineIds(new Set());
    setDraftFxEst(null);
    setDraftFxFinal(null);
    setDraftPoFxOverrides(null);
    setDraftPricingTargets(null);
    setDraftNotes(null);
    setSupplierFilter('ALL');
    setPoFilter('ALL');
    setSearchQuery('');
  };

  // Eligible supplier credits (from suppliers consolidated in this shipment)
  const shipmentSupplierIds = useMemo(
    () => new Set((summary?.lines || []).map((l) => l.supplier_id)),
    [summary],
  );

  const eligibleCredits = useMemo(
    () =>
      supplierCredits.filter(
        (c) =>
          (c.status === 'Confirmed' || c.status === 'Applied' || c.status === 'Pending Confirmation') &&
          (shipmentSupplierIds.size === 0 || shipmentSupplierIds.has(c.supplier_id)),
      ),
    [supplierCredits, shipmentSupplierIds],
  );

  // Unique POs & suppliers in active shipment for filters
  const shipmentSuppliersList = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of summary?.lines || []) map.set(l.supplier_id, l.supplier_name);
    return Array.from(map.entries());
  }, [summary]);

  const shipmentPosList = useMemo(() => {
    const map = new Map<string, { ref: string; currency: string; supplierName: string }>();
    for (const l of summary?.lines || []) {
      map.set(l.po_id, { ref: l.po_reference, currency: l.original_currency, supplierName: l.supplier_name });
    }
    return Array.from(map.entries());
  }, [summary]);

  // Filtered product lines for the 27-column table
  const filteredLines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (summary?.lines || []).filter((l) => {
      if (supplierFilter !== 'ALL' && l.supplier_id !== supplierFilter) return false;
      if (poFilter !== 'ALL' && l.po_id !== poFilter) return false;
      if (!q) return true;
      return (
        l.internal_sku.toLowerCase().includes(q) ||
        l.supplier_sku.toLowerCase().includes(q) ||
        l.product_name.toLowerCase().includes(q) ||
        l.supplier_name.toLowerCase().includes(q) ||
        l.po_reference.toLowerCase().includes(q) ||
        l.container_no.toLowerCase().includes(q)
      );
    });
  }, [summary, searchQuery, supplierFilter, poFilter]);

  const allFilteredSelected =
    filteredLines.length > 0 && filteredLines.every((l) => selectedLineIds.has(l.allocation_id));

  const toggleSelectAllFiltered = () => {
    setSelectedLineIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const l of filteredLines) next.delete(l.allocation_id);
      } else {
        for (const l of filteredLines) next.add(l.allocation_id);
      }
      return next;
    });
  };

  const toggleSelectLine = (allocId: string) => {
    setSelectedLineIds((prev) => {
      const next = new Set(prev);
      if (next.has(allocId)) next.delete(allocId);
      else next.add(allocId);
      return next;
    });
  };

  const handleFetchLiveFx = async (target: 'estimated' | 'final') => {
    setFetchingFx(true);
    try {
      const resp = await fetch('https://open.er-api.com/v6/latest/NZD');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = (await resp.json()) as { result?: string; rates?: Record<string, number> };
      if (!json.rates) throw new Error('Missing rates payload');
      // API returns Foreign per 1 NZD; invert to NZD per 1 Foreign unit!
      const nextRates: Record<string, string> = { NZD: '1.0000' };
      const allCodes = Array.from(
        new Set([...SUPPORTED_CURRENCIES, ...(summary?.currencies_present || [])]),
      );
      for (const code of allCodes) {
        if (code === 'NZD') continue;
        const foreignPerNzd = json.rates[code];
        if (foreignPerNzd && foreignPerNzd > 0) {
          nextRates[code] = (1 / foreignPerNzd).toFixed(4);
        }
      }
      if (target === 'estimated') {
        setDraftFxEst((prev) => ({ ...(prev || {}), ...nextRates }));
      } else {
        setDraftFxFinal((prev) => ({ ...(prev || {}), ...nextRates }));
      }
      onNotify(`Fetched live ${target === 'estimated' ? 'Estimated' : 'Final'} NZD exchange rates. Click Save FX & Settings to persist.`);
    } catch {
      onNotify('Live FX rate service unavailable offline — enter manual exchange rates directly.');
    } finally {
      setFetchingFx(false);
    }
  };

  const persistSheetChanges = async (patch?: Partial<LandedCostSheet>, toastMsg?: string) => {
    if (!effectiveSheet) return;
    setSavingSheet(true);
    try {
      const nextSheet: LandedCostSheet = {
        ...effectiveSheet,
        ...(patch || {}),
        updated_by: currentUser.name,
        updated_at: new Date().toISOString(),
      };
      await onSaveSheet(nextSheet);
      setDraftFxEst(null);
      setDraftFxFinal(null);
      setDraftPoFxOverrides(null);
      setDraftPricingTargets(null);
      setDraftNotes(null);
      onNotify(toastMsg || `Saved Landed Cost settings for ${nextSheet.shipment_ref}.`);
    } finally {
      setSavingSheet(false);
    }
  };

  const handleToggleCredit = async (creditId: string) => {
    if (!effectiveSheet || isLockedFinalised) return;
    const current = new Set(effectiveSheet.applied_credit_ids || []);
    if (current.has(creditId)) current.delete(creditId);
    else current.add(creditId);
    await persistSheetChanges(
      { applied_credit_ids: Array.from(current) },
      'Updated applied Supplier Credits on landed cost calculation.',
    );
  };

  const handleChangeQuantityBasis = async (basis: QuantityBasis) => {
    if (!effectiveSheet || isLockedFinalised) return;
    await persistSheetChanges(
      { quantity_basis: basis },
      `Updated landed cost quantity basis to ${basis.toUpperCase()}.`,
    );
  };

  const handleAddCustomCurrency = (stage: 'estimated' | 'final') => {
    const code = customCurrencyInput.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6);
    const rate = safeNum(customCurrencyRate, 0);
    if (!code || code.length < 3 || rate <= 0) {
      onNotify('Enter a valid 3-letter currency code (e.g., JPY, SGD) and positive NZD rate.');
      return;
    }
    if (stage === 'estimated') {
      setDraftFxEst((prev) => ({ ...(prev || {}), [code]: rate.toFixed(4) }));
    } else {
      setDraftFxFinal((prev) => ({ ...(prev || {}), [code]: rate.toFixed(4) }));
    }
    setCustomCurrencyInput('');
    setCustomCurrencyRate('');
    onNotify(`Added ${code} = ${rate.toFixed(4)} NZD. Click Save FX & Settings to persist.`);
  };

  const handleFinaliseLandedCost = async () => {
    if (!effectiveSheet || !summary || !activeShipment) return;
    if (summary.lines.length === 0) {
      onNotify('Cannot finalise landed cost: this shipment has no allocated product lines.');
      return;
    }
    setFinalising(true);
    try {
      const now = new Date().toISOString();
      const nextRevision = (persistedSheet?.finalised_revision || 0) + 1;
      const snapshot: LandedCostFinalisedSnapshot = {
        finalised_at: now,
        finalised_by: currentUser.name,
        revision: nextRevision,
        quantity_basis: summary.quantity_basis,
        final_fx_rates: effectiveSheet.final_fx_rates,
        total_purchase_nzd: summary.total_final_purchase_nzd,
        total_expenses_nzd: summary.total_final_expenses_nzd,
        total_recoverable_gst_nzd: summary.total_final_recoverable_gst_nzd,
        total_non_recoverable_gst_nzd: summary.total_final_non_recoverable_gst_nzd,
        total_credits_nzd: summary.total_credits_nzd,
        total_landed_cost_nzd: summary.total_final_landed_nzd,
        lines: summary.lines.map((l) => ({
          allocation_id: l.allocation_id,
          po_id: l.po_id,
          po_reference: l.po_reference,
          supplier_id: l.supplier_id,
          supplier_name: l.supplier_name,
          internal_sku: l.internal_sku,
          supplier_sku: l.supplier_sku,
          product_name: l.product_name,
          shipped_qty: l.shipped_qty,
          received_qty: l.received_qty,
          sellable_qty: l.sellable_qty,
          applicable_qty: l.applicable_qty,
          original_unit_price: l.original_unit_price,
          original_currency: l.original_currency,
          exchange_rate: l.final_fx_rate,
          purchase_unit_cost_nzd: l.final_purchase_unit_cost_nzd,
          total_cbm: l.total_cbm,
          freight_per_unit: l.freight_per_unit,
          customs_duty_per_unit: l.customs_duty_per_unit,
          insurance_per_unit: l.insurance_per_unit,
          clearance_per_unit: l.clearance_per_unit,
          transport_per_unit: l.transport_per_unit,
          other_per_unit: l.other_per_unit,
          estimated_landed_unit_cost: l.estimated_landed_unit_cost,
          final_landed_unit_cost: l.final_landed_unit_cost,
          previous_landed_unit_cost: l.previous_landed_unit_cost,
          cost_diff_pct: l.cost_diff_pct,
          total_landed_cost: l.total_final_landed_cost,
        })),
      };

      const finalisedSheet: LandedCostSheet = {
        ...effectiveSheet,
        status: 'Finalised',
        finalised_at: now,
        finalised_by: currentUser.name,
        finalised_revision: nextRevision,
        finalised_snapshot: snapshot,
        updated_by: currentUser.name,
        updated_at: now,
      };

      const tsSuffix = Date.now();
      const historyEntries: SkuLandedCostHistoryEntry[] = summary.lines.map((l, idx) => ({
        id: `lch-${activeShipment.id.replace(/[^a-zA-Z0-9_-]/g, '')}-r${nextRevision}-${idx}-${tsSuffix}`,
        shipment_id: activeShipment.id,
        shipment_ref: activeShipment.reference,
        container_no: l.container_no,
        po_id: l.po_id,
        po_reference: l.po_reference,
        supplier_id: l.supplier_id,
        supplier_name: l.supplier_name,
        internal_sku: l.internal_sku,
        supplier_sku: l.supplier_sku,
        product_name: l.product_name,
        quantity_basis: summary.quantity_basis,
        applicable_qty: l.applicable_qty,
        original_currency: l.original_currency,
        original_unit_price: l.original_unit_price.toFixed(4),
        exchange_rate: l.final_fx_rate.toFixed(4),
        purchase_unit_cost_nzd: l.final_purchase_unit_cost_nzd.toFixed(4),
        freight_per_unit_nzd: l.freight_per_unit.toFixed(4),
        duty_per_unit_nzd: l.customs_duty_per_unit.toFixed(4),
        insurance_per_unit_nzd: l.insurance_per_unit.toFixed(4),
        clearance_per_unit_nzd: l.clearance_per_unit.toFixed(4),
        transport_per_unit_nzd: l.transport_per_unit.toFixed(4),
        other_per_unit_nzd: l.other_per_unit.toFixed(4),
        estimated_landed_unit_cost_nzd: l.estimated_landed_unit_cost.toFixed(4),
        final_landed_unit_cost_nzd: l.final_landed_unit_cost.toFixed(4),
        total_landed_cost_nzd: l.total_final_landed_cost.toFixed(2),
        previous_landed_unit_cost_nzd:
          l.previous_landed_unit_cost !== null ? l.previous_landed_unit_cost.toFixed(4) : undefined,
        cost_diff_pct: l.cost_diff_pct !== null ? l.cost_diff_pct.toFixed(2) : undefined,
        recorded_at: now,
        recorded_by: currentUser.name,
      }));

      await onFinaliseSheet({ sheet: finalisedSheet, historyEntries });
      setDraftFxEst(null);
      setDraftFxFinal(null);
      setDraftPoFxOverrides(null);
      setDraftPricingTargets(null);
      setDraftNotes(null);
    } finally {
      setFinalising(false);
    }
  };

  const handleUnlockRevision = async () => {
    if (!effectiveSheet || !isAdmin) return;
    await persistSheetChanges(
      { status: 'Estimated' },
      `Unlocked ${effectiveSheet.shipment_ref} for an amended revision (previous historical SKU cost records remain preserved).`,
    );
  };

  const openAddExpenseModal = (defaultStage: ExpenseStage) => {
    setEditingExpense(null);
    setExpenseModalDefaultStage(defaultStage);
    setExpenseModalOpen(true);
  };

  const [expenseModalDefaultStage, setExpenseModalDefaultStage] = useState<ExpenseStage>('Final');

  const openEditExpenseModal = (exp: ShipmentExpense) => {
    setEditingExpense(exp);
    setExpenseModalDefaultStage(exp.stage);
    setExpenseModalOpen(true);
  };

  // Filtered expenses
  const filteredExpenses = useMemo(() => {
    return activeExpenses
      .filter((e) => {
        if (expenseStageFilter !== 'ALL' && e.stage !== expenseStageFilter) return false;
        if (expenseCategoryFilter !== 'ALL' && e.category !== expenseCategoryFilter) return false;
        return true;
      })
      .sort((a, b) => (b.invoice_date || b.created_at).localeCompare(a.invoice_date || a.created_at));
  }, [activeExpenses, expenseStageFilter, expenseCategoryFilter]);

  // Filtered SKU Cost History
  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return [...skuCostHistory]
      .filter((h) => {
        if (!q) return true;
        return (
          h.internal_sku.toLowerCase().includes(q) ||
          (h.supplier_sku || '').toLowerCase().includes(q) ||
          h.product_name.toLowerCase().includes(q) ||
          h.shipment_ref.toLowerCase().includes(q) ||
          h.supplier_name.toLowerCase().includes(q) ||
          h.po_reference.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.recorded_at || '').localeCompare(a.recorded_at || ''));
  }, [skuCostHistory, historySearch]);

  // Export scope lines
  const exportLines = useMemo(() => {
    if (!summary) return [];
    if (selectedLineIds.size > 0) {
      return summary.lines.filter((l) => selectedLineIds.has(l.allocation_id));
    }
    return summary.lines;
  }, [summary, selectedLineIds]);

  const pricingTargetsMap = effectiveSheet?.selling_price_targets || {};

  const updateSkuPricingTarget = (sku: string, patch: Partial<SellingPriceTarget>) => {
    const current = pricingTargetsMap[sku] || { target_margin_pct: 40, gst_rate_pct: 15 };
    const nextMap: Record<string, SellingPriceTarget> = {
      ...pricingTargetsMap,
      [sku]: { ...current, ...patch },
    };
    setDraftPricingTargets(nextMap);
  };

  // Render helper for the full 27-Column Landed Cost Product Table
  const renderProductTable27 = (mode: 'estimated' | 'final') => {
    if (!summary) return null;
    const isEst = mode === 'estimated';

    return (
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        {/* Table Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search SKU, product, PO, supplier..."
                className="w-64 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm text-slate-800 focus:border-[#1D5CF0] focus:bg-white focus:outline-none"
              />
            </div>
            <select
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700"
            >
              <option value="ALL">All Suppliers ({shipmentSuppliersList.length})</option>
              {shipmentSuppliersList.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select
              value={poFilter}
              onChange={(e) => setPoFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700"
            >
              <option value="ALL">All POs ({shipmentPosList.length})</option>
              {shipmentPosList.map(([id, info]) => (
                <option key={id} value={id}>
                  {info.ref} ({info.currency})
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>
              Showing <strong className="text-slate-800">{filteredLines.length}</strong> of{' '}
              <strong className="text-slate-800">{summary.lines.length}</strong> SKU line(s)
            </span>
            {selectedLineIds.size > 0 && (
              <span className="rounded-md bg-blue-50 px-2 py-1 font-medium text-[#1D5CF0]">
                {selectedLineIds.size} selected
              </span>
            )}
            <button
              type="button"
              onClick={() =>
                exportLandedCostCSV(
                  summary,
                  selectedLineIds.size > 0
                    ? filteredLines.filter((l) => selectedLineIds.has(l.allocation_id))
                    : filteredLines,
                  selectedLineIds.size > 0 ? 'Selected' : isEst ? 'Estimated' : 'Final',
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* 27-Column Responsive Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[2450px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <th className="sticky left-0 z-10 w-10 bg-slate-50 px-3 py-3 text-center">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAllFiltered}
                    className="h-4 w-4 rounded border-slate-300 text-[#1D5CF0]"
                    title="Select all visible SKU rows"
                  />
                </th>
                <th className="px-3 py-3">Photo</th>
                <th className="px-3 py-3">Internal SKU</th>
                <th className="px-3 py-3">Supplier SKU</th>
                <th className="min-w-[200px] px-3 py-3">Product Name</th>
                <th className="px-3 py-3">Supplier</th>
                <th className="px-3 py-3">PO Reference</th>
                <th className="px-3 py-3">Container Ref</th>
                <th className="px-3 py-3 text-right">Shipped Qty</th>
                <th className="px-3 py-3 text-right">Received Qty</th>
                <th className="px-3 py-3 text-right">Sellable Qty</th>
                <th className="px-3 py-3 text-right">Orig. Unit Price</th>
                <th className="px-3 py-3 text-center">Currency</th>
                <th className="px-3 py-3 text-right">FX Rate</th>
                <th className="px-3 py-3 text-right">Purchase Unit (NZD)</th>
                <th className="px-3 py-3 text-right">Total CBM</th>
                <th className="px-3 py-3 text-right">Freight / Unit</th>
                <th className="px-3 py-3 text-right">Customs Duty / Unit</th>
                <th className="px-3 py-3 text-right">Insurance / Unit</th>
                <th className="px-3 py-3 text-right">Clearance / Unit</th>
                <th className="px-3 py-3 text-right">Transport / Unit</th>
                <th className="px-3 py-3 text-right">Other Exp. / Unit</th>
                <th className="bg-blue-50/60 px-3 py-3 text-right text-blue-900">Est. Landed / Unit</th>
                <th className="bg-emerald-50/70 px-3 py-3 text-right text-emerald-900">Final Landed / Unit</th>
                <th className="px-3 py-3 text-right">Prev. Landed / Unit</th>
                <th className="px-3 py-3 text-right">Cost Diff %</th>
                <th className="bg-slate-100 px-3 py-3 text-right text-slate-900">Total Landed Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLines.length === 0 ? (
                <tr>
                  <td colSpan={27} className="px-6 py-10 text-center text-sm text-slate-500">
                    No allocated products found for this shipment. Allocate ready-to-ship PO items in Shipments to calculate landed costs automatically.
                  </td>
                </tr>
              ) : (
                filteredLines.map((line: CalculatedLandedCostLine) => {
                  const selected = selectedLineIds.has(line.allocation_id);
                  const denom = isEst ? line.shipped_qty : line.applicable_qty;
                  const fxRate = isEst ? line.estimated_fx_rate : line.final_fx_rate;
                  const buyUnitNzd = isEst
                    ? line.estimated_purchase_unit_cost_nzd
                    : line.final_purchase_unit_cost_nzd;
                  const freightU = isEst
                    ? denom > 0
                      ? line.est_freight_total_nzd / denom
                      : 0
                    : line.freight_per_unit;
                  const dutyU = isEst
                    ? denom > 0
                      ? line.est_customs_duty_total_nzd / denom
                      : 0
                    : line.customs_duty_per_unit;
                  const insU = isEst
                    ? denom > 0
                      ? line.est_insurance_total_nzd / denom
                      : 0
                    : line.insurance_per_unit;
                  const clrU = isEst
                    ? denom > 0
                      ? line.est_clearance_total_nzd / denom
                      : 0
                    : line.clearance_per_unit;
                  const trnU = isEst
                    ? denom > 0
                      ? line.est_transport_total_nzd / denom
                      : 0
                    : line.transport_per_unit;
                  const othU = isEst
                    ? denom > 0
                      ? line.est_other_total_nzd / denom
                      : 0
                    : line.other_per_unit;
                  const totalCost = isEst
                    ? line.total_estimated_landed_cost
                    : line.total_final_landed_cost;

                  return (
                    <tr
                      key={line.allocation_id}
                      className={`transition-colors ${
                        selected ? 'bg-blue-50/50' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="sticky left-0 z-10 bg-inherit px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => toggleSelectLine(line.allocation_id)}
                          className="h-4 w-4 rounded border-slate-300 text-[#1D5CF0]"
                        />
                      </td>
                      <td className="px-3 py-2">
                        {(() => {
                          const resolvedLinePhotoUrl =
                            line.product_photo_url ||
                            productPhotoBySku.get(line.internal_sku.trim().toUpperCase()) ||
                            null;
                          if (!resolvedLinePhotoUrl) {
                            return (
                              <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-[10px] font-semibold text-slate-500">
                                SKU
                              </div>
                            );
                          }
                          return (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewPhoto({
                                  url: resolvedLinePhotoUrl,
                                  name: line.product_name,
                                  sku: line.internal_sku,
                                  recordId: line.po_id,
                                })
                              }
                              title={`View ${line.product_name} photo`}
                              className="group relative block rounded-lg border border-slate-200 bg-white p-0.5 hover:border-[#1D5CF0] cursor-pointer"
                            >
                              <AuthorizedImage
                                url={resolvedLinePhotoUrl}
                                recordId={line.po_id}
                                alt={line.product_name}
                                className="h-11 w-11 rounded object-contain bg-white"
                                fallback={
                                  <div className="flex h-11 w-11 items-center justify-center rounded bg-slate-100 text-[10px] font-semibold text-slate-500">
                                    SKU
                                  </div>
                                }
                              />
                            </button>
                          );
                        })()}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono font-semibold text-slate-900">
                        {line.internal_sku}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-600">
                        {line.supplier_sku || '—'}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-800">{line.product_name}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{line.supplier_name}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-700">
                        {line.po_reference}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-600">
                        {line.container_no}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-800">
                        {line.shipped_qty.toLocaleString()}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                        {line.received_qty.toLocaleString()}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-medium text-emerald-700">
                        {line.sellable_qty.toLocaleString()}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-800">
                        {line.original_unit_price.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-center font-mono text-slate-700">
                        {line.original_currency}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                        {fxRate.toFixed(4)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-medium text-slate-900">
                        ${buyUnitNzd.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                        {line.total_cbm.toFixed(3)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                        ${freightU.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                        ${dutyU.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                        ${insU.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                        ${clrU.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                        ${trnU.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                        ${othU.toFixed(2)}
                      </td>
                      <td className="bg-blue-50/40 px-3 py-2.5 text-right tabular-nums font-semibold text-blue-900">
                        ${line.estimated_landed_unit_cost.toFixed(2)}
                      </td>
                      <td className="bg-emerald-50/40 px-3 py-2.5 text-right tabular-nums font-bold text-emerald-900">
                        ${line.final_landed_unit_cost.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                        {line.previous_landed_unit_cost !== null
                          ? `$${line.previous_landed_unit_cost.toFixed(2)}`
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {line.cost_diff_pct !== null ? (
                          <span
                            className={`inline-flex items-center gap-0.5 font-semibold ${
                              line.cost_diff_pct > 0
                                ? 'text-rose-600'
                                : line.cost_diff_pct < 0
                                  ? 'text-emerald-600'
                                  : 'text-slate-500'
                            }`}
                          >
                            {line.cost_diff_pct > 0 ? (
                              <TrendingUp className="h-3 w-3" />
                            ) : line.cost_diff_pct < 0 ? (
                              <TrendingDown className="h-3 w-3" />
                            ) : null}
                            {line.cost_diff_pct > 0 ? '+' : ''}
                            {line.cost_diff_pct.toFixed(1)}%
                          </span>
                        ) : (
                          <span className="text-slate-400">New</span>
                        )}
                      </td>
                      <td className="bg-slate-50/70 px-3 py-2.5 text-right tabular-nums font-bold text-slate-900">
                        ${totalCost.toLocaleString('en-NZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {filteredLines.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                  <td colSpan={8} className="px-3 py-3 text-right text-xs uppercase tracking-wide text-slate-600">
                    Totals ({filteredLines.length} lines)
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {filteredLines.reduce((s, l) => s + l.shipped_qty, 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {filteredLines.reduce((s, l) => s + l.received_qty, 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums text-emerald-700">
                    {filteredLines.reduce((s, l) => s + l.sellable_qty, 0).toLocaleString()}
                  </td>
                  <td colSpan={4} />
                  <td className="px-3 py-3 text-right tabular-nums">
                    {filteredLines.reduce((s, l) => s + l.total_cbm, 0).toFixed(3)}
                  </td>
                  <td colSpan={10} />
                  <td className="bg-slate-100 px-3 py-3 text-right tabular-nums text-slate-950">
                    $
                    {filteredLines
                      .reduce(
                        (s, l) =>
                          s + (isEst ? l.total_estimated_landed_cost : l.total_final_landed_cost),
                        0,
                      )
                      .toLocaleString('en-NZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Header & Confidentiality Banner */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1D5CF0] text-white shadow-sm">
              <Calculator className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold text-slate-900">Landed Cost Calculator</h1>
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                  <Lock className="h-3 w-3 text-[#1D5CF0]" /> Importer Confidential
                </span>
                {isLockedFinalised && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    <CheckCircle2 className="h-3 w-3" /> Finalised (Rev #{persistedSheet?.finalised_revision || 1})
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-500">
                Multi-supplier container landed cost allocation, NZD FX conversion, GST separation, SKU cost history & margin pricing.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex flex-col">
            <label className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Select Shipment / Container
            </label>
            <select
              value={effectiveShipmentId}
              onChange={(e) => handleSelectShipment(e.target.value)}
              className="min-w-[280px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-[#1D5CF0] focus:outline-none"
            >
              {shipments.length === 0 ? (
                <option value="">No shipments available</option>
              ) : (
                shipments.map((s) => {
                  const allocCount = allocations.filter((a) => a.shipment_id === s.id).length;
                  const sheetStatus = landedCostSheets.find((sh) => sh.shipment_id === s.id)?.status;
                  return (
                    <option key={s.id} value={s.id}>
                      {s.reference} · {s.container_type || s.freight_mode || 'Shipment'} · {s.status} ({allocCount} SKUs)
                      {sheetStatus === 'Finalised' ? ' [Finalised]' : ''}
                    </option>
                  );
                })
              )}
            </select>
          </div>
          <div className="pt-5">
            <button
              type="button"
              disabled={!activeShipment || isLockedFinalised}
              onClick={() => openAddExpenseModal(activeTab === 'estimated' ? 'Estimated' : 'Final')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-4 w-4" /> Add Expense
            </button>
          </div>
        </div>
      </div>

      {/* 7-Tab Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
        {TABS.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'bg-[#1D5CF0] text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {t.label}
              {t.id === 'expenses' && activeExpenses.length > 0 && (
                <span
                  className={`ml-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {activeExpenses.length}
                </span>
              )}
              {t.id === 'history' && skuCostHistory.length > 0 && (
                <span
                  className={`ml-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {skuCostHistory.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {!activeShipment || !summary || !effectiveSheet ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-slate-500">
          Create or select a Shipment / Container in the Shipments module to begin calculating landed costs.
        </div>
      ) : (
        <>
          {/* Warnings Banner (Zero CBM fallback / Manual mismatch) */}
          {summary.warnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div className="space-y-1">
                  <div className="font-semibold">Calculation Notices ({summary.warnings.length})</div>
                  <ul className="list-disc pl-4 text-xs text-amber-800">
                    {summary.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 1: OVERVIEW                                                   */}
          {/* ================================================================= */}
          {activeTab === 'overview' && (
            <div className="space-y-5">
              {/* Top KPI Row */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-medium text-slate-500">Product Purchase (Final FX)</div>
                  <div className="mt-1 text-xl font-bold tabular-nums text-slate-900">
                    {fmtNzd(summary.total_final_purchase_nzd)}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {summary.lines.length} SKU lines · {shipmentPosList.length} PO(s) · {shipmentSuppliersList.length} supplier(s)
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-medium text-slate-500">Estimated Landed Cost</div>
                  <div className="mt-1 text-xl font-bold tabular-nums text-blue-700">
                    {fmtNzd(summary.total_estimated_landed_nzd)}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    Est. Expenses: {fmtNzd(summary.total_estimated_expenses_nzd)}
                  </div>
                </div>

                <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-sm">
                  <div className="text-xs font-semibold text-emerald-800">Final Landed Cost (Inventory)</div>
                  <div className="mt-1 text-xl font-bold tabular-nums text-emerald-900">
                    {fmtNzd(summary.total_final_landed_nzd)}
                  </div>
                  <div className="mt-1 text-xs text-emerald-700">
                    Final Expenses: {fmtNzd(summary.total_final_expenses_nzd)}
                    {summary.total_credits_nzd > 0 ? ` · Credits: -${fmtNzd(summary.total_credits_nzd)}` : ''}
                  </div>
                </div>

                <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 shadow-sm">
                  <div className="text-xs font-semibold text-indigo-800">Recoverable GST (Excluded)</div>
                  <div className="mt-1 text-xl font-bold tabular-nums text-indigo-900">
                    {fmtNzd(summary.total_final_recoverable_gst_nzd)}
                  </div>
                  <div className="mt-1 text-xs text-indigo-700">
                    Excluded from inventory valuation · Non-rec GST: {fmtNzd(summary.total_final_non_recoverable_gst_nzd)}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-medium text-slate-500">Landed Cost Uplift & Recon</div>
                  <div className="mt-1 text-xl font-bold tabular-nums text-slate-900">
                    {summary.total_final_purchase_nzd > 0
                      ? `+${round2(
                          ((summary.total_final_landed_nzd - summary.total_final_purchase_nzd) /
                            summary.total_final_purchase_nzd) *
                            100,
                        ).toFixed(1)}%`
                      : '0.0%'}
                  </div>
                  <div className="mt-1 flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Reconciled Δ {fmtNzd(Math.abs(summary.reconciliation_delta_nzd))}
                  </div>
                </div>
              </div>

              {/* Cost Breakdown by Expense Bucket + Shipment Consolidation Context */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="mb-4 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">Expense Breakdown (Estimated vs Final NZD)</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('expenses')}
                      className="text-xs font-semibold text-[#1D5CF0] hover:underline"
                    >
                      Manage Expenses →
                    </button>
                  </div>
                  <div className="space-y-3">
                    {(
                      [
                        ['freight', 'Freight & Forwarder'],
                        ['customsDuty', 'Customs Duty'],
                        ['insurance', 'Marine Insurance'],
                        ['clearance', 'Clearance, Port & Biosecurity'],
                        ['transport', 'Unloading, Local Transport & Warehouse'],
                        ['other', 'Bank Fees, FX Fees, Demurrage & Other'],
                      ] as const
                    ).map(([bucket, label]) => {
                      const estVal = summary.bucket_totals_estimated[bucket];
                      const finVal = summary.bucket_totals_final[bucket];
                      const maxRef = Math.max(summary.total_final_expenses_nzd, summary.total_estimated_expenses_nzd, 1);
                      const pct = Math.min(100, Math.round((finVal / maxRef) * 100));
                      return (
                        <div key={bucket} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-700">{label}</span>
                            <span className="tabular-nums text-slate-600">
                              Est: <strong>${estVal.toFixed(2)}</strong> · Final:{' '}
                              <strong className="text-slate-900">${finVal.toFixed(2)}</strong>
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-[#1D5CF0] transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h2 className="mb-4 text-sm font-bold text-slate-900">Consolidated Container Cargo Summary</h2>
                  <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                    <div className="rounded-lg bg-slate-50 p-3">
                      <div className="text-slate-500">Container / Mode</div>
                      <div className="mt-0.5 font-semibold text-slate-900">
                        {activeShipment.container_type || activeShipment.freight_mode || 'Container'}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <div className="text-slate-500">Container No(s)</div>
                      <div className="mt-0.5 font-mono font-semibold text-slate-900">
                        {(activeShipment.containers || []).map((c) => c.container_no).filter(Boolean).join(', ') || 'Pending'}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <div className="text-slate-500">Accounting Qty Basis</div>
                      <div className="mt-0.5 font-semibold uppercase text-[#1D5CF0]">
                        {summary.quantity_basis}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <div className="text-slate-500">Shipped / Recv / Sellable</div>
                      <div className="mt-0.5 font-semibold tabular-nums text-slate-900">
                        {summary.total_shipped_qty} / {summary.total_received_qty} / {summary.total_sellable_qty}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <div className="text-slate-500">Total Cartons & CBM</div>
                      <div className="mt-0.5 font-semibold tabular-nums text-slate-900">
                        {summary.total_cartons} ctns · {summary.total_cbm.toFixed(3)} CBM
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <div className="text-slate-500">Total Gross Weight</div>
                      <div className="mt-0.5 font-semibold tabular-nums text-slate-900">
                        {summary.total_gross_kg.toFixed(2)} kg
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 border-t border-slate-100 pt-3">
                    <div className="mb-2 text-xs font-semibold text-slate-700">
                      Consolidated Purchase Orders ({shipmentPosList.length})
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {shipmentPosList.map(([poId, info]) => (
                        <span
                          key={poId}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700"
                        >
                          <span className="font-mono font-semibold text-slate-900">{info.ref}</span> · {info.supplierName} ({info.currency})
                        </span>
                      ))}
                      {shipmentPosList.length === 0 && (
                        <span className="text-xs text-slate-400">No PO allocations linked to this shipment yet.</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 2: ESTIMATED LANDED COST                                      */}
          {/* ================================================================= */}
          {activeTab === 'estimated' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Estimated Exchange Rates (NZD per 1 Foreign Unit — Pre-Departure Planning)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Uses approved Purchase Order prices automatically without modifying PO pricing.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={fetchingFx || isLockedFinalised}
                      onClick={() => handleFetchLiveFx('estimated')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${fetchingFx ? 'animate-spin' : ''}`} />
                      Fetch Live FX
                    </button>
                    <button
                      type="button"
                      disabled={isLockedFinalised}
                      onClick={() => openAddExpenseModal('Estimated')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-[#1D5CF0] hover:bg-blue-100 disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Estimated Expense
                    </button>
                    <button
                      type="button"
                      disabled={savingSheet || isLockedFinalised}
                      onClick={() =>
                        persistSheetChanges(
                          { status: effectiveSheet.status === 'Draft' ? 'Estimated' : effectiveSheet.status },
                          'Saved Estimated FX rates.',
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" /> Save FX & Settings
                    </button>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-end gap-3">
                  {Array.from(
                    new Set([
                      ...SUPPORTED_CURRENCIES,
                      ...summary.currencies_present,
                      ...Object.keys(effectiveSheet.estimated_fx_rates || {}),
                    ]),
                  )
                    .filter((c) => c !== 'NZD')
                    .map((code) => {
                      const val =
                        draftFxEst?.[code] ??
                        String(effectiveSheet.estimated_fx_rates[code] ?? DEFAULT_FX_RATES_TO_NZD[code] ?? 1);
                      return (
                        <div key={code} className="w-28">
                          <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                            1 {code} = NZD
                          </label>
                          <input
                            type="number"
                            step="0.0001"
                            min="0.0001"
                            disabled={isLockedFinalised}
                            value={val}
                            onChange={(e) =>
                              setDraftFxEst((prev) => ({ ...(prev || {}), [code]: e.target.value }))
                            }
                            className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 focus:border-[#1D5CF0] focus:outline-none disabled:bg-slate-50"
                          />
                        </div>
                      );
                    })}
                  {/* Add custom currency */}
                  {!isLockedFinalised && (
                    <div className="flex items-end gap-1.5 border-l border-slate-200 pl-3">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-500">Custom Code</label>
                        <input
                          type="text"
                          placeholder="JPY"
                          value={customCurrencyInput}
                          onChange={(e) => setCustomCurrencyInput(e.target.value.toUpperCase())}
                          className="w-16 rounded-lg border border-slate-200 px-2 py-1.5 text-xs uppercase"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-500">NZD Rate</label>
                        <input
                          type="number"
                          step="0.0001"
                          placeholder="0.0110"
                          value={customCurrencyRate}
                          onChange={(e) => setCustomCurrencyRate(e.target.value)}
                          className="w-20 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddCustomCurrency('estimated')}
                        className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        + Add
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {renderProductTable27('estimated')}
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 3: FINAL LANDED COST                                          */}
          {/* ================================================================= */}
          {activeTab === 'final' && (
            <div className="space-y-4">
              {/* Finalised Lock Banner */}
              {isLockedFinalised && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <div className="flex items-center gap-2.5 text-sm text-emerald-900">
                    <Lock className="h-5 w-5 text-emerald-700" />
                    <div>
                      <div className="font-bold">
                        Finalised & Locked Snapshot (Revision #{persistedSheet?.finalised_revision || 1})
                      </div>
                      <div className="text-xs text-emerald-800">
                        Finalised by {persistedSheet?.finalised_by} on{' '}
                        {persistedSheet?.finalised_at ? new Date(persistedSheet.finalised_at).toLocaleString() : '—'}.
                        Historical valuations are preserved and cannot be silently overwritten.
                      </div>
                    </div>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={handleUnlockRevision}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      <Unlock className="h-3.5 w-3.5" /> Create Amended Revision
                    </button>
                  )}
                </div>
              )}

              {/* Final Bank Settlement FX, Qty Basis & Credits Panel */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {/* Actual Bank Settlement FX Rates */}
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Actual Bank Settlement FX Rates (NZD per 1 Foreign Unit)
                      </h2>
                      <p className="text-xs text-slate-500">
                        Enter actual bank transfer settlement rates. Optional per-PO rate overrides supported below.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={fetchingFx || isLockedFinalised}
                        onClick={() => handleFetchLiveFx('final')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${fetchingFx ? 'animate-spin' : ''}`} />
                        Live FX
                      </button>
                      <button
                        type="button"
                        disabled={savingSheet || isLockedFinalised}
                        onClick={() => persistSheetChanges(undefined, 'Saved Actual Bank FX rates & overrides.')}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#1D5CF0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" /> Save FX
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-3">
                    {Array.from(
                      new Set([
                        ...SUPPORTED_CURRENCIES,
                        ...summary.currencies_present,
                        ...Object.keys(effectiveSheet.final_fx_rates || {}),
                      ]),
                    )
                      .filter((c) => c !== 'NZD')
                      .map((code) => {
                        const val =
                          draftFxFinal?.[code] ??
                          String(effectiveSheet.final_fx_rates[code] ?? DEFAULT_FX_RATES_TO_NZD[code] ?? 1);
                        return (
                          <div key={code} className="w-28">
                            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                              1 {code} = NZD
                            </label>
                            <input
                              type="number"
                              step="0.0001"
                              min="0.0001"
                              disabled={isLockedFinalised}
                              value={val}
                              onChange={(e) =>
                                setDraftFxFinal((prev) => ({ ...(prev || {}), [code]: e.target.value }))
                              }
                              className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono tabular-nums focus:border-[#1D5CF0] focus:outline-none disabled:bg-slate-50"
                            />
                          </div>
                        );
                      })}
                  </div>

                  {/* Per-PO Actual Settlement FX Overrides */}
                  {shipmentPosList.length > 0 && (
                    <div className="mt-3 border-t border-slate-100 pt-3">
                      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Optional Per-PO Settlement FX Override (if individual POs settled at different bank rates)
                      </div>
                      <div className="flex flex-wrap gap-2.5">
                        {shipmentPosList.map(([poId, info]) => {
                          const overrideVal =
                            draftPoFxOverrides?.[poId] ??
                            (effectiveSheet.po_fx_overrides?.[poId]
                              ? String(effectiveSheet.po_fx_overrides[poId])
                              : '');
                          return (
                            <div key={poId} className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                              <span className="text-xs font-mono font-semibold text-slate-800">
                                {info.ref} ({info.currency}):
                              </span>
                              <input
                                type="number"
                                step="0.0001"
                                min="0.0001"
                                disabled={isLockedFinalised || info.currency === 'NZD'}
                                placeholder={String(getFxRateToNzd(info.currency, effectiveSheet.final_fx_rates))}
                                value={overrideVal}
                                onChange={(e) =>
                                  setDraftPoFxOverrides((prev) => ({ ...(prev || {}), [poId]: e.target.value }))
                                }
                                className="w-20 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-mono tabular-nums disabled:bg-slate-100"
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Accounting Quantity Basis & Finalise Action */}
                <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">Quantity Basis Policy</h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Select divisor for Final Landed Unit Cost per accounting policy.
                    </p>
                    <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                      {(
                        [
                          ['shipped', 'Shipped', summary.total_shipped_qty],
                          ['received', 'Received', summary.total_received_qty],
                          ['sellable', 'Sellable', summary.total_sellable_qty],
                        ] as const
                      ).map(([basis, label, qty]) => (
                        <button
                          key={basis}
                          type="button"
                          disabled={isLockedFinalised}
                          onClick={() => handleChangeQuantityBasis(basis)}
                          className={`rounded-lg border px-2 py-2 text-center transition-colors disabled:opacity-60 ${
                            effectiveSheet.quantity_basis === basis
                              ? 'border-[#1D5CF0] bg-blue-50 text-[#1D5CF0]'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <div className="text-xs font-bold">{label}</div>
                          <div className="text-[11px] tabular-nums">{qty.toLocaleString()}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      disabled={isLockedFinalised || finalising || summary.lines.length === 0}
                      onClick={handleFinaliseLandedCost}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Lock className="h-4 w-4" />
                      {finalising ? 'Finalising & Saving History...' : 'Finalise & Lock Landed Cost'}
                    </button>
                    <p className="mt-1.5 text-center text-[11px] text-slate-500">
                      Locks valuation snapshot & records immutable SKU Cost History entries.
                    </p>
                  </div>
                </div>
              </div>

              {/* Applicable Cost-Reducing Supplier Credits */}
              {eligibleCredits.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="mb-2 flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Applicable Cost-Reducing Supplier Credits ({eligibleCredits.length})
                      </h3>
                      <p className="text-xs text-slate-500">
                        Tick credits to deduct from inventory landed cost (allocated to matching SKU or supplier value).
                      </p>
                    </div>
                    <span className="text-xs font-bold text-emerald-700">
                      Applied Deduction: -{fmtNzd(summary.total_credits_nzd)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {eligibleCredits.map((cred) => {
                      const checked = (effectiveSheet.applied_credit_ids || []).includes(cred.id);
                      const supName = suppliers.find((s) => s.id === cred.supplier_id)?.name || cred.supplier_id;
                      return (
                        <label
                          key={cred.id}
                          className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                            checked
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={isLockedFinalised}
                            checked={checked}
                            onChange={() => handleToggleCredit(cred.id)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                          />
                          <span className="font-mono font-semibold">{cred.claim_ref}</span>
                          <span>
                            {cred.currency} {cred.amount}
                          </span>
                          <span className="text-slate-500">
                            · {supName}
                            {cred.internal_sku ? ` · ${cred.internal_sku}` : ''}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {renderProductTable27('final')}
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 4: SHIPMENT EXPENSES                                          */}
          {/* ================================================================= */}
          {activeTab === 'expenses' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={expenseStageFilter}
                    onChange={(e) => setExpenseStageFilter(e.target.value as 'ALL' | ExpenseStage)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"
                  >
                    <option value="ALL">All Stages ({activeExpenses.length})</option>
                    <option value="Estimated">Estimated Only</option>
                    <option value="Final">Final Only</option>
                  </select>
                  <select
                    value={expenseCategoryFilter}
                    onChange={(e) => setExpenseCategoryFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"
                  >
                    <option value="ALL">All Categories</option>
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => exportShipmentExpensesCSV(activeShipment.reference, filteredExpenses)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" /> Export Expenses CSV
                  </button>
                  <button
                    type="button"
                    disabled={isLockedFinalised}
                    onClick={() => openAddExpenseModal('Final')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Expense
                  </button>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1100px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                        <th className="px-3 py-3">Stage</th>
                        <th className="px-3 py-3">Category</th>
                        <th className="px-3 py-3">Description & Invoice</th>
                        <th className="px-3 py-3 text-right">Amount (Orig)</th>
                        <th className="px-3 py-3 text-right">FX Rate</th>
                        <th className="px-3 py-3 text-right">NZD (Ex-GST)</th>
                        <th className="px-3 py-3 text-right">Rec. GST (Excl.)</th>
                        <th className="px-3 py-3 text-right">Non-Rec GST</th>
                        <th className="px-3 py-3 text-right">Landed Impact</th>
                        <th className="px-3 py-3">Allocation</th>
                        <th className="px-3 py-3">Payment</th>
                        <th className="px-3 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredExpenses.length === 0 ? (
                        <tr>
                          <td colSpan={12} className="px-6 py-10 text-center text-sm text-slate-500">
                            No shipment expenses recorded yet. Click <strong>+ Add Expense</strong> to add Sea Freight, Customs Duty, Marine Insurance, MPI Inspection, Port Charges, or Local Transport.
                          </td>
                        </tr>
                      ) : (
                        filteredExpenses.map((exp) => {
                          const catDisplay =
                            exp.category === 'Other Expenses' && exp.custom_category
                              ? `${exp.custom_category} (Custom)`
                              : exp.category;
                          const effective = getExpenseEffectiveNzd(exp);
                          return (
                            <tr key={exp.id} className="hover:bg-slate-50/80">
                              <td className="px-3 py-2.5">
                                <span
                                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                    exp.stage === 'Final'
                                      ? 'bg-emerald-50 text-emerald-800'
                                      : 'bg-blue-50 text-blue-800'
                                  }`}
                                >
                                  {exp.stage}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 font-semibold text-slate-900">{catDisplay}</td>
                              <td className="px-3 py-2.5">
                                <div className="font-medium text-slate-800">{exp.description || '—'}</div>
                                <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                                  {exp.invoice_ref && <span className="font-mono">Inv: {exp.invoice_ref}</span>}
                                  {exp.invoice_date && <span>{exp.invoice_date}</span>}
                                  {exp.invoice_attachment?.url && (
                                    <AuthorizedDownloadButton
                                      url={exp.invoice_attachment.url}
                                      filename={exp.invoice_attachment.name}
                                      recordId={activeShipment.id}
                                      onError={(msg) => onNotify(msg)}
                                      className="inline-flex items-center gap-0.5 text-[#1D5CF0] hover:underline cursor-pointer"
                                    >
                                      <Paperclip className="h-3 w-3" /> {exp.invoice_attachment.name}
                                    </AuthorizedDownloadButton>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800">
                                {exp.currency} {safeNum(exp.amount, 0).toFixed(2)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                                {safeNum(exp.exchange_rate, 1).toFixed(4)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-slate-900">
                                ${safeNum(exp.nzd_amount, 0).toFixed(2)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-indigo-700">
                                ${safeNum(exp.recoverable_gst, 0).toFixed(2)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">
                                ${safeNum(exp.non_recoverable_gst, 0).toFixed(2)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-950">
                                ${effective.toFixed(2)}
                              </td>
                              <td className="px-3 py-2.5 text-slate-700">{exp.allocation_method}</td>
                              <td className="px-3 py-2.5">
                                <span
                                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                    exp.payment_status === 'Paid'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : exp.payment_status === 'Scheduled'
                                        ? 'bg-amber-50 text-amber-700'
                                        : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {exp.payment_status}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isLockedFinalised}
                                    onClick={() => openEditExpenseModal(exp)}
                                    className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#1D5CF0] disabled:opacity-40"
                                    title="Edit expense"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isLockedFinalised}
                                    onClick={() => onDeleteExpense(exp.id, activeShipment.reference)}
                                    className="rounded-md p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                                    title="Delete expense"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 5: SKU COST HISTORY                                           */}
          {/* ================================================================= */}
          {activeTab === 'history' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <History className="h-4 w-4 text-[#1D5CF0]" /> Immutable SKU Landed Cost History
                  </h2>
                  <p className="text-xs text-slate-500">
                    Historical landed unit costs recorded whenever a shipment landed cost sheet is finalised.
                  </p>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Filter by SKU, product, shipment, PO..."
                    className="w-72 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm focus:border-[#1D5CF0] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1200px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                        <th className="px-3 py-3">Date Finalised</th>
                        <th className="px-3 py-3">Internal SKU</th>
                        <th className="px-3 py-3">Product Name</th>
                        <th className="px-3 py-3">Shipment / Container</th>
                        <th className="px-3 py-3">PO Ref & Supplier</th>
                        <th className="px-3 py-3 text-right">Qty (Basis)</th>
                        <th className="px-3 py-3 text-right">Orig. Price</th>
                        <th className="px-3 py-3 text-right">FX Rate</th>
                        <th className="px-3 py-3 text-right">Buy NZD/u</th>
                        <th className="px-3 py-3 text-right">Est. Landed/u</th>
                        <th className="px-3 py-3 text-right">Final Landed/u</th>
                        <th className="px-3 py-3 text-right">Diff %</th>
                        <th className="px-3 py-3 text-right">Total Landed NZD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredHistory.length === 0 ? (
                        <tr>
                          <td colSpan={13} className="px-6 py-10 text-center text-sm text-slate-500">
                            No finalised SKU cost history yet. Open the <strong>Final Landed Cost</strong> tab and click <strong>Finalise & Lock Landed Cost</strong> to archive SKU valuations.
                          </td>
                        </tr>
                      ) : (
                        filteredHistory.map((h) => {
                          const diff = h.cost_diff_pct ? safeNum(h.cost_diff_pct, 0) : null;
                          return (
                            <tr key={h.id} className="hover:bg-slate-50/80">
                              <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                                {new Date(h.recorded_at).toLocaleDateString()}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 font-mono font-semibold text-slate-900">
                                {h.internal_sku}
                              </td>
                              <td className="px-3 py-2.5 font-medium text-slate-800">{h.product_name}</td>
                              <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-700">
                                {h.shipment_ref} · {h.container_no}
                              </td>
                              <td className="px-3 py-2.5 text-slate-600">
                                <span className="font-mono font-medium text-slate-800">{h.po_reference}</span> · {h.supplier_name}
                              </td>
                              <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                                {h.applicable_qty.toLocaleString()} ({h.quantity_basis})
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                                {h.original_currency} {safeNum(h.original_unit_price, 0).toFixed(2)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                                {safeNum(h.exchange_rate, 1).toFixed(4)}
                              </td>
                              <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                                ${safeNum(h.purchase_unit_cost_nzd, 0).toFixed(2)}
                              </td>
                              <td className="px-3 py-2.5 text-right tabular-nums text-blue-700">
                                ${safeNum(h.estimated_landed_unit_cost_nzd, 0).toFixed(2)}
                              </td>
                              <td className="px-3 py-2.5 text-right tabular-nums font-bold text-emerald-800">
                                ${safeNum(h.final_landed_unit_cost_nzd, 0).toFixed(2)}
                              </td>
                              <td className="px-3 py-2.5 text-right tabular-nums">
                                {diff !== null ? (
                                  <span
                                    className={
                                      diff > 0
                                        ? 'font-semibold text-rose-600'
                                        : diff < 0
                                          ? 'font-semibold text-emerald-600'
                                          : 'text-slate-500'
                                    }
                                  >
                                    {diff > 0 ? '+' : ''}
                                    {diff.toFixed(1)}%
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-slate-900">
                                ${safeNum(h.total_landed_cost_nzd, 0).toLocaleString('en-NZ', { minimumFractionDigits: 2 })}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 6: SELLING PRICE CALCULATOR                                   */}
          {/* ================================================================= */}
          {activeTab === 'pricing' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <Tag className="h-4 w-4 text-[#1D5CF0]" /> Selling Price & Margin Calculator (Confidential — NZ 15% GST)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Set Target Margin % or override Wholesale (Ex-GST) / Retail (Inc-15% GST) prices per SKU to evaluate gross profit.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => exportSellingPriceCSV(summary, summary.lines, pricingTargetsMap)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" /> Export Pricing CSV
                  </button>
                  <button
                    type="button"
                    disabled={savingSheet}
                    onClick={() =>
                      persistSheetChanges(
                        { selling_price_targets: pricingTargetsMap },
                        'Saved SKU selling price targets & margin configuration.',
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" /> Save Selling Prices
                  </button>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1150px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                        <th className="px-3 py-3">Internal SKU</th>
                        <th className="px-3 py-3">Product Name</th>
                        <th className="px-3 py-3 text-right">Sellable Qty</th>
                        <th className="px-3 py-3 text-right">Landed Unit Cost</th>
                        <th className="px-3 py-3 text-right">Target Margin %</th>
                        <th className="px-3 py-3 text-right">Wholesale (Ex-GST)</th>
                        <th className="px-3 py-3 text-right">Retail (Inc-15% GST)</th>
                        <th className="px-3 py-3 text-right">Profit / Unit</th>
                        <th className="px-3 py-3 text-right">Margin %</th>
                        <th className="px-3 py-3 text-right">Markup %</th>
                        <th className="px-3 py-3 text-right">Projected Gross Profit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {summary.lines.map((line) => {
                        const unitCost =
                          line.final_landed_unit_cost > 0
                            ? line.final_landed_unit_cost
                            : line.estimated_landed_unit_cost;
                        const target = pricingTargetsMap[line.internal_sku] || {
                          target_margin_pct: 40,
                          gst_rate_pct: 15,
                        };
                        const m = calculateSellingPriceMetrics(unitCost, line.sellable_qty, target);
                        return (
                          <tr key={line.allocation_id} className="hover:bg-slate-50/80">
                            <td className="px-3 py-2.5 font-mono font-semibold text-slate-900">
                              {line.internal_sku}
                            </td>
                            <td className="px-3 py-2.5 font-medium text-slate-800">{line.product_name}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                              {line.sellable_qty.toLocaleString()}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-slate-900">
                              ${unitCost.toFixed(2)}
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <input
                                type="number"
                                step="1"
                                min="0"
                                max="95"
                                value={target.target_margin_pct ?? 40}
                                onChange={(e) =>
                                  updateSkuPricingTarget(line.internal_sku, {
                                    target_margin_pct: safeNum(e.target.value, 40),
                                    wholesale_price_ex_gst: null,
                                    retail_price_inc_gst: null,
                                  })
                                }
                                className="w-16 rounded border border-slate-200 px-2 py-1 text-right font-mono text-xs"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={
                                  target.wholesale_price_ex_gst !== undefined &&
                                  target.wholesale_price_ex_gst !== null
                                    ? target.wholesale_price_ex_gst
                                    : m.wholesale_ex_gst
                                }
                                onChange={(e) => {
                                  const w = safeNum(e.target.value, 0);
                                  updateSkuPricingTarget(line.internal_sku, {
                                    wholesale_price_ex_gst: w,
                                    retail_price_inc_gst: round2(w * 1.15),
                                  });
                                }}
                                className="w-24 rounded border border-slate-200 px-2 py-1 text-right font-mono text-xs"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={
                                  target.retail_price_inc_gst !== undefined &&
                                  target.retail_price_inc_gst !== null
                                    ? target.retail_price_inc_gst
                                    : m.retail_inc_gst
                                }
                                onChange={(e) => {
                                  const r = safeNum(e.target.value, 0);
                                  updateSkuPricingTarget(line.internal_sku, {
                                    retail_price_inc_gst: r,
                                    wholesale_price_ex_gst: round2(r / 1.15),
                                  });
                                }}
                                className="w-24 rounded border border-slate-200 px-2 py-1 text-right font-mono text-xs"
                              />
                            </td>
                            <td
                              className={`px-3 py-2.5 text-right tabular-nums font-semibold ${
                                m.gross_profit_per_unit >= 0 ? 'text-emerald-700' : 'text-rose-600'
                              }`}
                            >
                              ${m.gross_profit_per_unit.toFixed(2)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-slate-900">
                              {m.gross_margin_pct.toFixed(1)}%
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                              {m.markup_pct.toFixed(1)}%
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums font-bold text-emerald-800">
                              ${m.projected_gross_profit.toLocaleString('en-NZ', { minimumFractionDigits: 2 })}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* TAB 7: REPORTS & EXPORTS                                          */}
          {/* ================================================================= */}
          {activeTab === 'reports' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Confidential Landed Cost Reports & Exports
                    </h2>
                    <p className="text-xs text-slate-500">
                      Exporting {selectedLineIds.size > 0 ? `${exportLines.length} selected SKU line(s)` : `all ${summary.lines.length} SKU line(s)`} for{' '}
                      <strong>{activeShipment.reference}</strong>.
                    </p>
                  </div>
                  {selectedLineIds.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedLineIds(new Set())}
                      className="text-xs font-semibold text-[#1D5CF0] hover:underline"
                    >
                      Clear selection (export all)
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div>
                      <div className="flex items-center gap-2 font-bold text-slate-900">
                        <FileText className="h-5 w-5 text-rose-600" />
                        Confidential Landed Cost Valuation (PDF)
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        Executive landscape PDF report showing purchase cost, allocated freight/duty/insurance/clearance/transport, final unit landed cost, total landed cost, and excluded Recoverable GST.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        exportLandedCostReportPDF({
                          shipment: activeShipment,
                          summary,
                          lines: exportLines,
                          expenses: activeExpenses,
                          stageLabel: isLockedFinalised ? 'FINALISED' : 'WORKING',
                        })
                      }
                      className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      <Download className="h-4 w-4" /> Download Landed Cost PDF
                    </button>
                  </div>

                  <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div>
                      <div className="flex items-center gap-2 font-bold text-slate-900">
                        <FileSpreadsheet className="h-5 w-5 text-emerald-600" />
                        Full 27-Column SKU Landed Cost Table (CSV / Excel)
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        Complete SKU breakdown including shipped/received/sellable qty, FX rates, per-unit cost buckets, estimated vs final landed cost, previous cost diff %, and Recoverable GST.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        exportLandedCostCSV(
                          summary,
                          exportLines,
                          selectedLineIds.size > 0 ? 'Selected' : 'Full',
                        )
                      }
                      className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      <Download className="h-4 w-4" /> Download 27-Column CSV
                    </button>
                  </div>

                  <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div>
                      <div className="flex items-center gap-2 font-bold text-slate-900">
                        <ArrowUpDown className="h-5 w-5 text-indigo-600" />
                        Shipment Expenses & GST Accounting Ledger (CSV)
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        Itemised freight, customs, port, biosecurity, and local transport invoices with Recoverable vs Non-Recoverable GST columns for Xero / accounting reconciliation.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => exportShipmentExpensesCSV(activeShipment.reference, activeExpenses)}
                      className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      <Download className="h-4 w-4" /> Download Expenses CSV
                    </button>
                  </div>

                  <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div>
                      <div className="flex items-center gap-2 font-bold text-slate-900">
                        <Tag className="h-5 w-5 text-amber-600" />
                        Selling Price & Margin Sheet (CSV)
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        Confidential SKU landed cost vs Wholesale (Ex-GST), Retail (Inc-15% GST), gross margin %, markup %, and total projected gross profit.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => exportSellingPriceCSV(summary, exportLines, pricingTargetsMap)}
                      className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      <Download className="h-4 w-4" /> Download Pricing & Margin CSV
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Add / Edit Shipment Expense Modal */}
          {expenseModalOpen && (
            <ExpenseEditorModal
              shipment={activeShipment}
              defaultStage={expenseModalDefaultStage}
              editingExpense={editingExpense}
              existingExpenses={activeExpenses}
              lines={summary.lines}
              fxMap={effectiveSheet.final_fx_rates}
              estFxMap={effectiveSheet.estimated_fx_rates}
              currentUserName={currentUser.name}
              onClose={() => {
                setExpenseModalOpen(false);
                setEditingExpense(null);
              }}
              onSave={async (expense, isUpdate) => {
                await onSaveExpense(expense, isUpdate);
                setExpenseModalOpen(false);
                setEditingExpense(null);
              }}
            />
          )}

          {previewPhoto && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
              onClick={() => setPreviewPhoto(null)}
            >
              <div
                className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl space-y-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                  <div>
                    <div className="text-sm font-bold text-slate-900">{previewPhoto.name}</div>
                    <div className="text-xs font-mono text-slate-500">SKU: {previewPhoto.sku}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewPhoto(null)}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex max-h-[70vh] items-center justify-center overflow-hidden rounded-xl bg-slate-50 p-3">
                  <AuthorizedImage
                    url={previewPhoto.url}
                    recordId={previewPhoto.recordId}
                    alt={previewPhoto.name}
                    className="max-h-[65vh] w-auto max-w-full rounded-lg object-contain"
                  />
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// =============================================================================
// ADD / EDIT SHIPMENT EXPENSE MODAL
// =============================================================================

interface ExpenseEditorModalProps {
  shipment: SFRecord;
  defaultStage: ExpenseStage;
  editingExpense: ShipmentExpense | null;
  existingExpenses: ShipmentExpense[];
  lines: CalculatedLandedCostLine[];
  fxMap: Record<string, number>;
  estFxMap: Record<string, number>;
  currentUserName: string;
  onClose: () => void;
  onSave: (expense: ShipmentExpense, isUpdate: boolean) => Promise<void>;
}

function ExpenseEditorModal({
  shipment,
  defaultStage,
  editingExpense,
  existingExpenses,
  lines,
  fxMap,
  estFxMap,
  currentUserName,
  onClose,
  onSave,
}: ExpenseEditorModalProps) {
  const [stage, setStage] = useState<ExpenseStage>(editingExpense?.stage || defaultStage);
  const [category, setCategory] = useState<ExpenseCategory>(editingExpense?.category || 'Sea Freight');
  const [customCategory, setCustomCategory] = useState(editingExpense?.custom_category || '');
  const [description, setDescription] = useState(editingExpense?.description || '');
  const [invoiceRef, setInvoiceRef] = useState(editingExpense?.invoice_ref || '');
  const [invoiceDate, setInvoiceDate] = useState(
    editingExpense?.invoice_date || new Date().toISOString().slice(0, 10),
  );
  const [currency, setCurrency] = useState(editingExpense?.currency || 'NZD');
  const [amount, setAmount] = useState(editingExpense?.amount || '');
  const [exchangeRate, setExchangeRate] = useState(
    editingExpense?.exchange_rate ||
      String(getFxRateToNzd(editingExpense?.currency || 'NZD', stage === 'Estimated' ? estFxMap : fxMap)),
  );
  const [recoverableGst, setRecoverableGst] = useState(editingExpense?.recoverable_gst || '0.00');
  const [nonRecoverableGst, setNonRecoverableGst] = useState(editingExpense?.non_recoverable_gst || '0.00');
  const [allocationMethod, setAllocationMethod] = useState<CostAllocationMethod>(
    editingExpense?.allocation_method || getDefaultAllocationMethod(editingExpense?.category || 'Sea Freight'),
  );
  const [specificSkuIds, setSpecificSkuIds] = useState<string[]>(editingExpense?.specific_sku_ids || []);
  const [customPercentages, setCustomPercentages] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(editingExpense?.custom_percentages || {})) out[k] = String(v);
    return out;
  });
  const [manualAllocations, setManualAllocations] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(editingExpense?.manual_allocations || {})) out[k] = String(v);
    return out;
  });
  const [paymentStatus, setPaymentStatus] = useState<ExpensePaymentStatus>(
    editingExpense?.payment_status || 'Unpaid',
  );
  const [notes, setNotes] = useState(editingExpense?.notes || '');
  const [attachment, setAttachment] = useState<MediaAttachment | null>(
    editingExpense?.invoice_attachment || null,
  );
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const nzdAmount = round2(Math.max(0, safeNum(amount, 0)) * Math.max(0, safeNum(exchangeRate, 1)));
  const totalGst = round2(Math.max(0, safeNum(recoverableGst, 0)) + Math.max(0, safeNum(nonRecoverableGst, 0)));
  const effectiveLandedNzd = round2(nzdAmount + Math.max(0, safeNum(nonRecoverableGst, 0)));

  const handleCategoryChange = (nextCat: ExpenseCategory) => {
    setCategory(nextCat);
    if (!editingExpense) {
      setAllocationMethod(getDefaultAllocationMethod(nextCat));
    }
  };

  const handleCurrencyChange = (nextCurr: string) => {
    const code = nextCurr.toUpperCase();
    setCurrency(code);
    const rate = getFxRateToNzd(code, stage === 'Estimated' ? estFxMap : fxMap);
    setExchangeRate(String(rate));
  };

  const handleAutoCalc15PctGst = () => {
    const gst15 = round2(nzdAmount * 0.15);
    setRecoverableGst(gst15.toFixed(2));
    setNonRecoverableGst('0.00');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const uploaded = await uploadFileChunked(file, undefined, {
        recordId: shipment.id,
        supplierId: shipment.supplier_id,
        scope: 'general',
        allowAllFileTypes: true,
      });
      setAttachment({
        id: uploaded.fileId,
        name: uploaded.filename,
        mime_type: uploaded.mime_type,
        size_bytes: uploaded.size_bytes,
        kind: uploaded.kind,
        url: uploaded.url,
      });
    } catch {
      setFormError('Could not attach invoice file. Please try a smaller PDF or image.');
    } finally {
      setUploading(false);
    }
  };

  const customPctSum = lines.reduce((sum, l) => sum + Math.max(0, safeNum(customPercentages[l.allocation_id], 0)), 0);
  const manualAllocSum = round2(
    lines.reduce((sum, l) => sum + Math.max(0, safeNum(manualAllocations[l.allocation_id], 0)), 0),
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const numericAmt = safeNum(amount, 0);
    const numericFx = safeNum(exchangeRate, 0);
    if (numericAmt <= 0) {
      setFormError('Expense amount must be greater than zero.');
      return;
    }
    if (numericFx <= 0) {
      setFormError('Exchange rate must be greater than zero.');
      return;
    }
    if (isPotentialPurchaseDoubleCount(description, customCategory)) {
      setFormError(
        'Product purchase costs are already imported automatically from Purchase Orders. Do not re-enter goods purchase value as a shipment expense.',
      );
      return;
    }
    if (allocationMethod === 'Specific SKU' && specificSkuIds.length === 0) {
      setFormError('Select at least one SKU for Specific SKU allocation.');
      return;
    }

    const dup = findDuplicateExpense(
      {
        id: editingExpense?.id,
        shipment_id: shipment.id,
        stage,
        category,
        custom_category: customCategory,
        invoice_ref: invoiceRef,
        amount: numericAmt.toFixed(2),
        currency,
      },
      existingExpenses,
    );
    if (dup) {
      setFormError(
        `Duplicate expense detected: ${dup.category} with Invoice Ref "${dup.invoice_ref}" (${dup.currency} ${dup.amount}) already exists on this shipment.`,
      );
      return;
    }

    const parsedCustomPcts: Record<string, number> | undefined =
      allocationMethod === 'Custom Percentage'
        ? Object.fromEntries(
            lines.map((l) => [l.allocation_id, Math.max(0, safeNum(customPercentages[l.allocation_id], 0))]),
          )
        : undefined;

    const parsedManualAllocs: Record<string, number> | undefined =
      allocationMethod === 'Manual Allocation'
        ? Object.fromEntries(
            lines.map((l) => [l.allocation_id, round2(Math.max(0, safeNum(manualAllocations[l.allocation_id], 0)))]),
          )
        : undefined;

    const now = new Date().toISOString();
    const record: ShipmentExpense = {
      id: editingExpense?.id || `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      shipment_id: shipment.id,
      shipment_ref: shipment.reference,
      stage,
      category,
      custom_category: category === 'Other Expenses' && customCategory.trim() ? customCategory.trim() : undefined,
      description: description.trim() || category,
      invoice_ref: invoiceRef.trim() || undefined,
      invoice_date: invoiceDate || undefined,
      currency: currency.trim().toUpperCase() || 'NZD',
      amount: numericAmt.toFixed(2),
      exchange_rate: numericFx.toFixed(4),
      nzd_amount: nzdAmount.toFixed(2),
      gst_amount: totalGst.toFixed(2),
      recoverable_gst: Math.max(0, safeNum(recoverableGst, 0)).toFixed(2),
      non_recoverable_gst: Math.max(0, safeNum(nonRecoverableGst, 0)).toFixed(2),
      allocation_method: allocationMethod,
      specific_sku_ids: allocationMethod === 'Specific SKU' ? specificSkuIds : undefined,
      custom_percentages: parsedCustomPcts,
      manual_allocations: parsedManualAllocs,
      payment_status: paymentStatus,
      invoice_attachment: attachment,
      notes: notes.trim() || undefined,
      created_by: editingExpense?.created_by || currentUserName,
      created_at: editingExpense?.created_at || now,
      updated_at: now,
    };

    setSaving(true);
    try {
      await onSave(record, Boolean(editingExpense));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save shipment expense.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {editingExpense ? 'Edit Shipment Expense' : 'Add Shipment Expense'} — {shipment.reference}
            </h2>
            <p className="text-xs text-slate-500">
              Confidential importer expense. Automatically allocates across eligible container SKUs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          {formError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Costing Stage</label>
              <select
                value={stage}
                onChange={(e) => setStage(e.target.value as ExpenseStage)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="Estimated">Estimated (Pre-Departure)</option>
                <option value="Final">Final (Actual Invoice)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">Expense Category</label>
              <select
                value={category}
                onChange={(e) => handleCategoryChange(e.target.value as ExpenseCategory)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {category === 'Other Expenses' && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Custom Expense Category Name (Optional)
              </label>
              <input
                type="text"
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                placeholder="e.g., Forklift Hire, Quarantine Storage..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">Description *</label>
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g., Maersk 40ft HQ Ocean Freight Ningbo -> Auckland"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Payment Status</label>
              <select
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value as ExpensePaymentStatus)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="Unpaid">Unpaid</option>
                <option value="Scheduled">Scheduled</option>
                <option value="Paid">Paid</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Invoice Reference</label>
              <input
                type="text"
                value={invoiceRef}
                onChange={(e) => setInvoiceRef(e.target.value)}
                placeholder="INV-2026-8841"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Invoice Date</label>
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {/* Currency, Amount & Auto NZD */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Currency</label>
                <input
                  list="lc-currencies"
                  value={currency}
                  onChange={(e) => handleCurrencyChange(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm uppercase"
                />
                <datalist id="lc-currencies">
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Amount (Ex-GST) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">FX Rate (NZD/unit)</label>
                <input
                  type="number"
                  step="0.0001"
                  min="0.0001"
                  required
                  value={exchangeRate}
                  onChange={(e) => setExchangeRate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Auto NZD (Ex-GST)</label>
                <div className="rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-2 font-mono text-sm font-bold tabular-nums text-slate-900">
                  ${nzdAmount.toFixed(2)}
                </div>
              </div>
            </div>

            {/* GST Split */}
            <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-3">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-semibold text-indigo-800">Recoverable GST (NZD)</label>
                  <button
                    type="button"
                    onClick={handleAutoCalc15PctGst}
                    className="text-[11px] font-semibold text-[#1D5CF0] hover:underline"
                  >
                    +15% NZ GST
                  </button>
                </div>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={recoverableGst}
                  onChange={(e) => setRecoverableGst(e.target.value)}
                  className="w-full rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
                <div className="mt-0.5 text-[10px] text-indigo-700">Excluded from inventory landed cost</div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-amber-800">Non-Recoverable GST (NZD)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={nonRecoverableGst}
                  onChange={(e) => setNonRecoverableGst(e.target.value)}
                  className="w-full rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
                <div className="mt-0.5 text-[10px] text-amber-700">Included in inventory landed cost</div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Allocated Landed Total</label>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 font-mono text-sm font-bold tabular-nums text-emerald-900">
                  NZD ${effectiveLandedNzd.toFixed(2)}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">Total GST: NZD ${totalGst.toFixed(2)}</div>
              </div>
            </div>
          </div>

          {/* Cost Allocation Method */}
          <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Cost Allocation Method</label>
              <select
                value={allocationMethod}
                onChange={(e) => setAllocationMethod(e.target.value as CostAllocationMethod)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {COST_ALLOCATION_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            {allocationMethod === 'Specific SKU' && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-600">Select Target SKU(s):</div>
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
                  {lines.map((l) => {
                    const checked = specificSkuIds.includes(l.allocation_id);
                    return (
                      <label key={l.allocation_id} className="flex items-center gap-2 text-xs text-slate-800">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSpecificSkuIds((prev) =>
                              checked ? prev.filter((id) => id !== l.allocation_id) : [...prev, l.allocation_id],
                            )
                          }
                          className="h-3.5 w-3.5 rounded text-[#1D5CF0]"
                        />
                        <span className="font-mono font-semibold">{l.internal_sku}</span>
                        <span className="truncate">{l.product_name}</span>
                        <span className="ml-auto text-slate-500">({l.po_reference})</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {allocationMethod === 'Custom Percentage' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-600">Enter Percentage per SKU:</span>
                  <span
                    className={`font-mono font-bold ${
                      Math.abs(customPctSum - 100) < 0.05 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    Sum: {customPctSum.toFixed(2)}% / 100%
                  </span>
                </div>
                <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
                  {lines.map((l) => (
                    <div key={l.allocation_id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate">
                        <strong className="font-mono">{l.internal_sku}</strong> · {l.product_name}
                      </span>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max="100"
                          value={customPercentages[l.allocation_id] ?? ''}
                          onChange={(e) =>
                            setCustomPercentages((prev) => ({ ...prev, [l.allocation_id]: e.target.value }))
                          }
                          placeholder="0"
                          className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs"
                        />
                        <span>%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {allocationMethod === 'Manual Allocation' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-600">Enter Exact NZD Amount per SKU:</span>
                  <span
                    className={`font-mono font-bold ${
                      Math.abs(manualAllocSum - effectiveLandedNzd) <= 0.01
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    Allocated: ${manualAllocSum.toFixed(2)} / ${effectiveLandedNzd.toFixed(2)}
                  </span>
                </div>
                <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
                  {lines.map((l) => (
                    <div key={l.allocation_id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate">
                        <strong className="font-mono">{l.internal_sku}</strong> · {l.product_name}
                      </span>
                      <div className="flex items-center gap-1">
                        <span>$</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={manualAllocations[l.allocation_id] ?? ''}
                          onChange={(e) =>
                            setManualAllocations((prev) => ({ ...prev, [l.allocation_id]: e.target.value }))
                          }
                          placeholder="0.00"
                          className="w-24 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Invoice Attachment & Notes */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Invoice Attachment</label>
              <input
                type="file"
                accept=".pdf,image/*,.xlsx,.csv"
                onChange={handleFileUpload}
                disabled={uploading}
                className="block w-full text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
              />
              {attachment && (
                <div className="mt-1 flex items-center justify-between rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-700">
                  <span className="truncate">{attachment.name}</span>
                  <button
                    type="button"
                    onClick={() => setAttachment(null)}
                    className="ml-2 text-rose-600 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional broker / accounting notes..."
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Saving...' : editingExpense ? 'Update Expense' : 'Save Expense'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
