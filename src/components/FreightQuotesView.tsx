import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  MessageSquare,
  Plane,
  Plus,
  RefreshCw,
  Search,
  Ship,
  X,
  XCircle,
} from 'lucide-react';
import { detectBrowserTimeZone, formatDateTimeInTimezone } from '../lib/timezone';
import type {
  CurrencyCode,
  FreightMode,
  FreightQuote,
  FreightQuoteStatus,
  SFRecord,
  Supplier,
} from '../lib/types';

export interface FreightQuoteSubmitPayload {
  quote_ref: string;
  freight_mode: FreightMode;
  container_size?: string;
  carrier_name: string;
  pol: string;
  pod: string;
  currency: CurrencyCode;
  quoted_price: string;
  sailing_days: number | null;
  eta: string;
  valid_until: string;
  linked_po_id: string | null;
  notes: string;
}

interface FreightQuotesViewProps {
  quotes: FreightQuote[];
  purchaseOrders: SFRecord[];
  shipments: SFRecord[];
  suppliers: Supplier[];
  isStaff: boolean;
  canSubmitQuote: boolean;
  canReviewQuote: boolean;
  viewerTimezone?: string;
  onCreateQuote: (payload: FreightQuoteSubmitPayload) => void;
  onReviseQuote: (quoteId: string, payload: FreightQuoteSubmitPayload) => void;
  onReviewQuote: (
    quoteId: string,
    decision: 'Accepted' | 'Negotiating' | 'Declined',
    options?: { counter_offer_price?: string; negotiation_note?: string },
  ) => void;
  onBookShipmentFromQuote?: (quote: FreightQuote) => void;
  onOpenShipment?: (shipmentId: string) => void;
}

const CONTAINER_SIZES = [
  '20GP (Standard)',
  '40GP (Standard)',
  '40HC (High Cube)',
  '45HC (High Cube)',
  'LCL (Consolidated)',
];

const AIR_RATE_TIERS = [
  'Full Air Consignment',
  'Air Express (Door-to-Port)',
  '45+ kg Tier',
  '100+ kg Tier',
  '300+ kg Tier',
  '500+ kg Tier',
];

export const FreightQuotesView: React.FC<FreightQuotesViewProps> = ({
  quotes,
  purchaseOrders,
  shipments,
  suppliers,
  isStaff,
  canSubmitQuote,
  canReviewQuote,
  viewerTimezone = detectBrowserTimeZone(),
  onCreateQuote,
  onReviseQuote,
  onReviewQuote,
  onBookShipmentFromQuote,
  onOpenShipment,
}) => {
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'All' | FreightMode>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | FreightQuoteStatus>('All');

  // Create / Revise modal state (Supplier)
  const [showQuoteModal, setShowQuoteModal] = useState(false);
  const [editingQuote, setEditingQuote] = useState<FreightQuote | null>(null);
  const [quoteRef, setQuoteRef] = useState('');
  const [freightMode, setFreightMode] = useState<FreightMode>('Container');
  const [containerSize, setContainerSize] = useState(CONTAINER_SIZES[2]);
  const [carrierName, setCarrierName] = useState('');
  const [pol, setPol] = useState('Yantian, CN');
  const [pod, setPod] = useState('Auckland, NZ');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [quotedPrice, setQuotedPrice] = useState('');
  const [sailingDays, setSailingDays] = useState('18');
  const [eta, setEta] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [linkedPoId, setLinkedPoId] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');

  // Negotiate / Decline modal state (Importer)
  const [reviewModalQuote, setReviewModalQuote] = useState<FreightQuote | null>(null);
  const [reviewMode, setReviewMode] = useState<'Negotiating' | 'Declined'>('Negotiating');
  const [counterOfferPrice, setCounterOfferPrice] = useState('');
  const [negotiationNote, setNegotiationNote] = useState('');
  const [reviewError, setReviewError] = useState('');

  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || 'Unknown';
  const poRefById = (id?: string | null) =>
    id ? purchaseOrders.find((p) => p.id === id)?.reference || '' : '';
  const shipmentById = (id?: string | null) =>
    id ? shipments.find((s) => s.id === id) || null : null;

  const openNewQuoteModal = (defaultMode: FreightMode = 'Container') => {
    setEditingQuote(null);
    setQuoteRef(`FQ-2026-${Math.floor(100 + Math.random() * 890)}`);
    setFreightMode(defaultMode);
    setContainerSize(defaultMode === 'Container' ? CONTAINER_SIZES[2] : AIR_RATE_TIERS[0]);
    setCarrierName(defaultMode === 'Container' ? 'Maersk / MSC' : 'Air New Zealand Cargo');
    setPol(defaultMode === 'Container' ? 'Yantian, CN' : 'Shenzhen (SZX), CN');
    setPod(defaultMode === 'Container' ? 'Auckland, NZ' : 'Auckland (AKL), NZ');
    setCurrency('USD');
    setQuotedPrice('');
    const days = defaultMode === 'Container' ? 18 : 5;
    setSailingDays(String(days));
    setEta(new Date(Date.now() + days * 86400000).toISOString().slice(0, 10));
    setValidUntil(new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10));
    setLinkedPoId('');
    setNotes('');
    setFormError('');
    setShowQuoteModal(true);
  };

  const openReviseQuoteModal = (q: FreightQuote) => {
    setEditingQuote(q);
    setQuoteRef(q.quote_ref);
    setFreightMode(q.freight_mode);
    setContainerSize(
      q.container_size || (q.freight_mode === 'Container' ? CONTAINER_SIZES[2] : AIR_RATE_TIERS[0]),
    );
    setCarrierName(q.carrier_name);
    setPol(q.pol);
    setPod(q.pod);
    setCurrency(q.currency);
    setQuotedPrice(q.counter_offer_price || q.quoted_price);
    setSailingDays(q.sailing_days !== undefined && q.sailing_days !== null ? String(q.sailing_days) : '');
    setEta(q.eta || '');
    setValidUntil(q.valid_until || '');
    setLinkedPoId(q.linked_po_id || '');
    setNotes(q.notes || '');
    setFormError('');
    setShowQuoteModal(true);
  };

  const handleQuoteModalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const priceNum = Number(quotedPrice);
    if (!quoteRef.trim() || !carrierName.trim() || !pol.trim() || !pod.trim()) {
      setFormError('Fill in Quote Ref, Carrier / Shipping Line, Origin, and Destination.');
      return;
    }
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setFormError('Enter a valid freight quote price greater than 0.');
      return;
    }
    const parsedDays = sailingDays.trim() === '' ? null : Number(sailingDays);
    if (parsedDays !== null && (!Number.isFinite(parsedDays) || parsedDays < 0 || parsedDays > 365)) {
      setFormError('Sailing / transit days must be between 0 and 365.');
      return;
    }
    if (parsedDays === null && !eta.trim()) {
      setFormError('Provide either Sailing / Transit Days or an Estimated ETA date.');
      return;
    }

    const payload: FreightQuoteSubmitPayload = {
      quote_ref: quoteRef.trim().toUpperCase(),
      freight_mode: freightMode,
      container_size: containerSize.trim() || undefined,
      carrier_name: carrierName.trim(),
      pol: pol.trim(),
      pod: pod.trim(),
      currency,
      quoted_price: priceNum.toFixed(2),
      sailing_days: parsedDays !== null ? Math.round(parsedDays) : null,
      eta: eta.trim(),
      valid_until: validUntil.trim(),
      linked_po_id: linkedPoId || null,
      notes: notes.trim(),
    };

    if (editingQuote) {
      onReviseQuote(editingQuote.id, payload);
    } else {
      onCreateQuote(payload);
    }
    setShowQuoteModal(false);
  };

  const openReviewModal = (q: FreightQuote, mode: 'Negotiating' | 'Declined') => {
    setReviewModalQuote(q);
    setReviewMode(mode);
    setCounterOfferPrice(mode === 'Negotiating' ? q.counter_offer_price || q.quoted_price : '');
    setNegotiationNote(q.negotiation_note || '');
    setReviewError('');
  };

  const handleReviewModalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewModalQuote) return;
    setReviewError('');

    if (reviewMode === 'Negotiating') {
      const counterNum = counterOfferPrice.trim() ? Number(counterOfferPrice) : NaN;
      if (counterOfferPrice.trim() && (!Number.isFinite(counterNum) || counterNum <= 0)) {
        setReviewError('Enter a valid counter-offer price or leave it blank.');
        return;
      }
      if (!negotiationNote.trim() && !counterOfferPrice.trim()) {
        setReviewError('Enter a target counter-offer price or negotiation note for the supplier.');
        return;
      }
      onReviewQuote(reviewModalQuote.id, 'Negotiating', {
        counter_offer_price: counterOfferPrice.trim() ? counterNum.toFixed(2) : '',
        negotiation_note: negotiationNote.trim(),
      });
    } else {
      onReviewQuote(reviewModalQuote.id, 'Declined', {
        negotiation_note: negotiationNote.trim() || 'Quote declined by importer.',
      });
    }
    setReviewModalQuote(null);
  };

  const filteredQuotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return quotes.filter((item) => {
      if (modeFilter !== 'All' && item.freight_mode !== modeFilter) return false;
      if (statusFilter !== 'All' && item.status !== statusFilter) return false;
      if (!q) return true;
      return [
        item.quote_ref,
        item.carrier_name,
        item.container_size,
        item.pol,
        item.pod,
        item.quoted_price,
        item.notes,
        item.negotiation_note,
        supplierName(item.supplier_id),
        poRefById(item.linked_po_id),
      ].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [quotes, modeFilter, statusFilter, search, suppliers, purchaseOrders]);

  const stats = useMemo(
    () => ({
      total: quotes.length,
      quoted: quotes.filter((q) => q.status === 'Quoted').length,
      negotiating: quotes.filter((q) => q.status === 'Negotiating').length,
      accepted: quotes.filter((q) => q.status === 'Accepted').length,
    }),
    [quotes],
  );

  const renderStatusBadge = (status: FreightQuoteStatus) => {
    if (status === 'Accepted') {
      return (
        <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="h-3 w-3" /> Accepted
        </span>
      );
    }
    if (status === 'Negotiating') {
      return (
        <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
          <MessageSquare className="h-3 w-3" /> Negotiating
        </span>
      );
    }
    if (status === 'Declined') {
      return (
        <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
          <XCircle className="h-3 w-3" /> Declined
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-semibold text-[#1D5CF0]">
        <Clock className="h-3 w-3" /> Quoted
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div className="text-[11px] font-medium text-slate-500">Total Freight Quotes</div>
          <div className="mt-1 text-xl font-bold font-mono-tabular text-[#0F172A]">{stats.total}</div>
        </div>
        <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/60 px-4 py-3">
          <div className="text-[11px] font-medium text-[#1D5CF0]">
            {isStaff ? 'Awaiting Importer Review' : 'Submitted / Awaiting Review'}
          </div>
          <div className="mt-1 text-xl font-bold font-mono-tabular text-[#1D5CF0]">{stats.quoted}</div>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3">
          <div className="text-[11px] font-medium text-amber-800">
            {isStaff ? 'In Negotiation' : 'Negotiation Requested'}
          </div>
          <div className="mt-1 text-xl font-bold font-mono-tabular text-amber-900">{stats.negotiating}</div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
          <div className="text-[11px] font-medium text-emerald-800">Accepted for Booking</div>
          <div className="mt-1 text-xl font-bold font-mono-tabular text-emerald-900">{stats.accepted}</div>
        </div>
      </div>

      {/* Filters & Supplier Submit Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search quote ref, container size, carrier, route, PO..."
              className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-[#0F172A]"
            />
          </div>

          <div className="flex rounded-lg border border-slate-200 bg-white p-1 text-xs font-medium">
            {(['All', 'Container', 'Air Freight'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setModeFilter(m)}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 transition-colors cursor-pointer ${
                  modeFilter === m ? 'bg-[#1D5CF0] text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                {m === 'Container' && <Ship className="h-3.5 w-3.5" />}
                {m === 'Air Freight' && <Plane className="h-3.5 w-3.5" />}
                <span>{m === 'All' ? 'All Modes' : m === 'Container' ? 'Sea Container' : 'Air Freight'}</span>
              </button>
            ))}
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'All' | FreightQuoteStatus)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-[#334155]"
          >
            <option value="All">All Statuses</option>
            <option value="Quoted">Quoted</option>
            <option value="Negotiating">Negotiating</option>
            <option value="Accepted">Accepted</option>
            <option value="Declined">Declined</option>
          </select>
        </div>

        {!isStaff && canSubmitQuote && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openNewQuoteModal('Container')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Quote Sea Container
            </button>
            <button
              type="button"
              onClick={() => openNewQuoteModal('Air Freight')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1D5CF0] bg-white px-3.5 py-2 text-xs font-semibold text-[#1D5CF0] hover:bg-[#EFF6FF] cursor-pointer"
            >
              <Plane className="h-3.5 w-3.5" /> Quote Air Freight
            </button>
          </div>
        )}
      </div>

      {/* Quotes Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left border-collapse text-[13px]">
          <thead className="bg-[#F8FAFC] text-xs font-semibold text-slate-500 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3">Quote Ref &amp; Mode</th>
              {isStaff && <th className="px-4 py-3">Supplier</th>}
              <th className="px-4 py-3">Container Size / Tier</th>
              <th className="px-4 py-3">Route &amp; Carrier</th>
              <th className="px-4 py-3 text-right">Quoted Price</th>
              <th className="px-4 py-3">Sailing Days / ETA</th>
              <th className="px-4 py-3">Status &amp; Negotiation</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredQuotes.map((q) => {
              const isAir = q.freight_mode === 'Air Freight';
              const poRef = poRefById(q.linked_po_id);
              const bookedShp = shipmentById(q.booked_shipment_id);

              return (
                <tr key={q.id} className="hover:bg-[#F8FAFC] align-top">
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <div className="font-mono-tabular font-semibold text-[#0F172A]">{q.quote_ref}</div>
                    <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-slate-500">
                      {isAir ? (
                        <Plane className="h-3 w-3 text-[#1D5CF0]" />
                      ) : (
                        <Ship className="h-3 w-3 text-[#1D5CF0]" />
                      )}
                      <span>{isAir ? 'Air Freight' : 'Sea Container'}</span>
                    </div>
                    {poRef && (
                      <div className="mt-0.5 font-mono-tabular text-[11px] text-[#1D5CF0]">
                        PO: {poRef}
                      </div>
                    )}
                  </td>

                  {isStaff && (
                    <td className="px-4 py-3.5 text-xs">
                      <div className="font-medium text-[#0F172A]">{supplierName(q.supplier_id)}</div>
                      <div className="text-[11px] text-slate-500">{q.quoted_by}</div>
                    </td>
                  )}

                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <div className="font-semibold text-[#0F172A]">
                      {q.container_size || (isAir ? 'Air Freight' : 'Standard Container')}
                    </div>
                    {q.valid_until && (
                      <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
                        Valid until {q.valid_until}
                      </div>
                    )}
                  </td>

                  <td className="px-4 py-3.5 text-xs">
                    <div className="font-medium text-[#0F172A]">{q.carrier_name}</div>
                    <div className="text-slate-600">
                      {q.pol} → {q.pod}
                    </div>
                    {q.notes && (
                      <div className="mt-1 max-w-xs text-[11px] text-slate-500 whitespace-normal">
                        {q.notes}
                      </div>
                    )}
                  </td>

                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    <div className="font-mono-tabular text-sm font-bold text-[#0F172A]">
                      {q.currency}{' '}
                      {Number(q.quoted_price).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </div>
                    {q.counter_offer_price && q.status === 'Negotiating' && (
                      <div className="mt-0.5 font-mono-tabular text-[11px] font-semibold text-amber-800">
                        Importer Target: {q.currency}{' '}
                        {Number(q.counter_offer_price).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </div>
                    )}
                  </td>

                  <td className="px-4 py-3.5 whitespace-nowrap text-xs">
                    {q.sailing_days !== undefined && q.sailing_days !== null && (
                      <div className="font-mono-tabular font-semibold text-[#0F172A]">
                        {q.sailing_days} {isAir ? 'transit' : 'sailing'} day
                        {q.sailing_days === 1 ? '' : 's'}
                      </div>
                    )}
                    <div className="font-mono-tabular text-slate-600">
                      ETA: {q.eta || 'TBD'}
                    </div>
                  </td>

                  <td className="px-4 py-3.5 text-xs">
                    <div>{renderStatusBadge(q.status)}</div>
                    {q.negotiation_note && (
                      <div className="mt-1.5 max-w-xs rounded border border-amber-200 bg-amber-50/80 px-2 py-1 text-[11px] text-amber-900 whitespace-normal">
                        <strong>Importer Note:</strong> {q.negotiation_note}
                      </div>
                    )}
                    {q.reviewed_by && (
                      <div className="mt-1 text-[11px] text-slate-500">
                        {q.status} by {q.reviewed_by}
                        {q.reviewed_at ? ` · ${formatDateTimeInTimezone(q.reviewed_at, viewerTimezone)}` : ''}
                      </div>
                    )}
                    {bookedShp && (
                      <div className="mt-1">
                        {onOpenShipment ? (
                          <button
                            type="button"
                            onClick={() => onOpenShipment(bookedShp.id)}
                            className="font-mono-tabular text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                          >
                            Booked: {bookedShp.reference} →
                          </button>
                        ) : (
                          <span className="font-mono-tabular text-[11px] font-semibold text-emerald-700">
                            Booked: {bookedShp.reference}
                          </span>
                        )}
                      </div>
                    )}
                  </td>

                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      {/* Importer Actions: Accept / Negotiate / Decline */}
                      {isStaff && canReviewQuote && (q.status === 'Quoted' || q.status === 'Negotiating') && (
                        <>
                          <button
                            type="button"
                            onClick={() => onReviewQuote(q.id, 'Accepted')}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Accept
                          </button>
                          <button
                            type="button"
                            onClick={() => openReviewModal(q, 'Negotiating')}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                          >
                            <MessageSquare className="h-3.5 w-3.5" /> Negotiate
                          </button>
                          <button
                            type="button"
                            onClick={() => openReviewModal(q, 'Declined')}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                          >
                            Decline
                          </button>
                        </>
                      )}

                      {/* Supplier Actions: Revise & Re-quote when Quoted/Negotiating, or Book Shipment when Accepted */}
                      {!isStaff && canSubmitQuote && (q.status === 'Quoted' || q.status === 'Negotiating') && (
                        <button
                          type="button"
                          onClick={() => openReviseQuoteModal(q)}
                          className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                            q.status === 'Negotiating'
                              ? 'bg-[#1D5CF0] text-white hover:bg-[#174CD0]'
                              : 'border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <RefreshCw className="h-3 w-3" />
                          {q.status === 'Negotiating' ? 'Revise & Re-quote' : 'Edit Quote'}
                        </button>
                      )}

                      {!isStaff && q.status === 'Accepted' && !q.booked_shipment_id && onBookShipmentFromQuote && (
                        <button
                          type="button"
                          onClick={() => onBookShipmentFromQuote(q)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                        >
                          <Ship className="h-3.5 w-3.5" /> Book Shipment
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}

            {filteredQuotes.length === 0 && (
              <tr>
                <td colSpan={isStaff ? 8 : 7} className="px-4 py-10 text-center text-sm text-slate-500">
                  {isStaff
                    ? 'No freight booking quotes from suppliers yet. When suppliers submit Sea Container or Air Freight quotes, they will appear here for you to Accept or Negotiate.'
                    : 'No freight booking quotes submitted yet. Click "+ Quote Sea Container" or "Quote Air Freight" above to send container pricing, size, and sailing days / ETA to the importer.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Supplier Create / Revise Quote Modal */}
      {showQuoteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3">
              <div>
                <h2 className="text-lg font-bold text-[#0F172A]">
                  {editingQuote
                    ? `Revise Freight Quote — ${editingQuote.quote_ref}`
                    : 'Submit Freight Booking Quote'}
                </h2>
                <p className="text-xs text-[#475569]">
                  Provide container size, freight price, sailing/transit days, and ETA so the importer can Accept or Negotiate before booking.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowQuoteModal(false)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {editingQuote?.negotiation_note && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 space-y-1">
                <div className="font-semibold">Importer Negotiation Feedback</div>
                {editingQuote.counter_offer_price && (
                  <div className="font-mono-tabular">
                    Target Price: {editingQuote.currency}{' '}
                    {Number(editingQuote.counter_offer_price).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </div>
                )}
                <div>{editingQuote.negotiation_note}</div>
              </div>
            )}

            <form onSubmit={handleQuoteModalSubmit} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="font-medium text-[#334155] mb-1">Freight Mode *</div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setFreightMode('Container');
                        if (!CONTAINER_SIZES.includes(containerSize)) {
                          setContainerSize(CONTAINER_SIZES[2]);
                        }
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer ${
                        freightMode === 'Container'
                          ? 'border-[#1D5CF0] bg-[#EFF6FF] text-[#1D5CF0]'
                          : 'border-[#CBD5E1] bg-white text-[#334155]'
                      }`}
                    >
                      <Ship className="h-3.5 w-3.5" /> Sea Container
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFreightMode('Air Freight');
                        if (!AIR_RATE_TIERS.includes(containerSize)) {
                          setContainerSize(AIR_RATE_TIERS[0]);
                        }
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer ${
                        freightMode === 'Air Freight'
                          ? 'border-[#1D5CF0] bg-[#EFF6FF] text-[#1D5CF0]'
                          : 'border-[#CBD5E1] bg-white text-[#334155]'
                      }`}
                    >
                      <Plane className="h-3.5 w-3.5" /> Air Freight
                    </button>
                  </div>
                </div>

                <label className="block font-medium text-[#334155]">
                  Quote Reference *
                  <input
                    required
                    value={quoteRef}
                    onChange={(e) => setQuoteRef(e.target.value)}
                    disabled={Boolean(editingQuote)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular disabled:bg-[#F8FAFC]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block font-medium text-[#334155]">
                  {freightMode === 'Container' ? 'Container Size *' : 'Air Freight Tier / Basis *'}
                  <select
                    value={containerSize}
                    onChange={(e) => setContainerSize(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  >
                    {(freightMode === 'Container' ? CONTAINER_SIZES : AIR_RATE_TIERS).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block font-medium text-[#334155]">
                  Currency *
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  >
                    <option value="USD">USD</option>
                    <option value="NZD">NZD</option>
                    <option value="CNY">CNY</option>
                  </select>
                </label>

                <label className="block font-medium text-[#334155]">
                  {freightMode === 'Container' ? 'Container Price *' : 'Air Freight Price *'}
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={quotedPrice}
                    onChange={(e) => setQuotedPrice(e.target.value)}
                    placeholder={freightMode === 'Container' ? 'e.g. 2850.00' : 'e.g. 1420.00'}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block font-medium text-[#334155]">
                  {freightMode === 'Container' ? 'Sailing Days' : 'Transit Days'}
                  <input
                    type="number"
                    min="0"
                    max="365"
                    step="1"
                    value={sailingDays}
                    onChange={(e) => {
                      setSailingDays(e.target.value);
                      const d = Number(e.target.value);
                      if (Number.isFinite(d) && d > 0 && d <= 365) {
                        setEta(new Date(Date.now() + d * 86400000).toISOString().slice(0, 10));
                      }
                    }}
                    placeholder={freightMode === 'Container' ? 'e.g. 18' : 'e.g. 5'}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>

                <label className="block font-medium text-[#334155]">
                  Estimated ETA
                  <input
                    type="date"
                    value={eta}
                    onChange={(e) => setEta(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>

                <label className="block font-medium text-[#334155]">
                  Quote Valid Until
                  <input
                    type="date"
                    value={validUntil}
                    onChange={(e) => setValidUntil(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block font-medium text-[#334155]">
                  {freightMode === 'Container' ? 'Shipping Line / Carrier *' : 'Airline / Forwarder *'}
                  <input
                    required
                    value={carrierName}
                    onChange={(e) => setCarrierName(e.target.value)}
                    placeholder={freightMode === 'Container' ? 'Maersk / COSCO / MSC' : 'Air New Zealand Cargo / DHL'}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Origin (POL / Airport) *
                  <input
                    required
                    value={pol}
                    onChange={(e) => setPol(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  />
                </label>
                <label className="block font-medium text-[#334155]">
                  Destination (POD / Airport) *
                  <input
                    required
                    value={pod}
                    onChange={(e) => setPod(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <label className="block font-medium text-[#334155]">
                Linked Purchase Order (Optional)
                <select
                  value={linkedPoId}
                  onChange={(e) => setLinkedPoId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                >
                  <option value="">General / Multiple POs</option>
                  {purchaseOrders.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.reference} — {po.title}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block font-medium text-[#334155]">
                Notes / Included Charges (THC, BAF, Cut-off Date, Free Detention Days, etc.)
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Includes FOB local charges, 14 days free detention at Auckland, ETD next Friday..."
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                />
              </label>

              {formError && <p className="text-xs font-medium text-red-600">{formError}</p>}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowQuoteModal(false)}
                  className="rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#334155] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                >
                  {editingQuote ? 'Submit Revised Quote' : 'Send Freight Quote to Importer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Importer Negotiate / Decline Modal */}
      {reviewModalQuote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="w-full max-w-lg rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3">
              <div>
                <h2 className="text-lg font-bold text-[#0F172A]">
                  {reviewMode === 'Negotiating'
                    ? `Negotiate Quote — ${reviewModalQuote.quote_ref}`
                    : `Decline Quote — ${reviewModalQuote.quote_ref}`}
                </h2>
                <p className="text-xs text-[#475569]">
                  {supplierName(reviewModalQuote.supplier_id)} ·{' '}
                  {reviewModalQuote.container_size || reviewModalQuote.freight_mode} · Quoted{' '}
                  <strong className="font-mono-tabular">
                    {reviewModalQuote.currency}{' '}
                    {Number(reviewModalQuote.quoted_price).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewModalQuote(null)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleReviewModalSubmit} className="space-y-3 text-xs">
              {reviewMode === 'Negotiating' && (
                <label className="block font-medium text-[#334155]">
                  Target Counter-Offer Price ({reviewModalQuote.currency})
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={counterOfferPrice}
                    onChange={(e) => setCounterOfferPrice(e.target.value)}
                    placeholder={reviewModalQuote.quoted_price}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                  />
                </label>
              )}

              <label className="block font-medium text-[#334155]">
                {reviewMode === 'Negotiating'
                  ? 'Negotiation Note to Supplier *'
                  : 'Reason for Declining (Optional)'}
                <textarea
                  rows={3}
                  required={reviewMode === 'Negotiating'}
                  value={negotiationNote}
                  onChange={(e) => setNegotiationNote(e.target.value)}
                  placeholder={
                    reviewMode === 'Negotiating'
                      ? 'e.g. Can you match USD 2,550 for 40HC with an earlier sailing or faster transit?'
                      : 'e.g. Selected another carrier / sailing date does not fit warehouse schedule.'
                  }
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                />
              </label>

              {reviewError && <p className="text-xs font-medium text-red-600">{reviewError}</p>}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setReviewModalQuote(null)}
                  className="rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#334155] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`rounded-lg px-4 py-2 text-xs font-semibold text-white cursor-pointer ${
                    reviewMode === 'Negotiating'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-red-600 hover:bg-red-700'
                  }`}
                >
                  {reviewMode === 'Negotiating' ? 'Send Negotiation to Supplier' : 'Confirm Decline'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
