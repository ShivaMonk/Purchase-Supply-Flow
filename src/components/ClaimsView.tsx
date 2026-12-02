import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Download,
  FileImage,
  Film,
  MessageSquare,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Send,
  X,
} from 'lucide-react';
import { formatDateTimeInTimezone, NZ_TIMEZONE } from '../lib/timezone';
import type { CurrencyCode, MediaAttachment, MessageItem, SFRecord, Supplier } from '../lib/types';

interface ClaimsViewProps {
  claims: SFRecord[];
  ordersAndShipments: SFRecord[];
  suppliers: Supplier[];
  messages: MessageItem[];
  isStaff: boolean;
  canRaiseClaim: boolean;
  canChat: boolean;
  viewerTimezone?: string;
  lockedSupplierId?: string | null;
  onRaiseClaimTicket: (payload: {
    reference: string;
    title: string;
    supplier_id: string;
    linked_record_id?: string;
    claim_category: string;
    priority: 'Low' | 'Medium' | 'High' | 'Critical';
    currency: CurrencyCode;
    amount: string;
    details: string;
    attachments: MediaAttachment[];
  }) => void;
  onSendClaimMessage: (claimId: string, body: string, attachments: MediaAttachment[]) => void;
  onUpdateClaimStatus: (claimId: string, status: string) => void;
}

const CLAIM_CATEGORIES = [
  'Damaged Goods',
  'Short Shipment / Missing Cartons',
  'Quality Defect',
  'Wrong SKU / Spec',
  'Container Seal / Moisture',
  'Delay / Demurrage',
  'Other',
];

async function filesToMediaAttachments(files: File[]): Promise<MediaAttachment[]> {
  const readAsDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
      reader.readAsDataURL(file);
    });

  const out: MediaAttachment[] = [];
  for (const file of files) {
    const url = await readAsDataUrl(file);
    const kind: MediaAttachment['kind'] = file.type.startsWith('image/')
      ? 'image'
      : file.type.startsWith('video/')
      ? 'video'
      : 'file';
    out.push({
      id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      mime_type: file.type || 'application/octet-stream',
      kind,
      size_bytes: file.size,
      url,
    });
  }
  return out;
}

export const ClaimsView: React.FC<ClaimsViewProps> = ({
  claims,
  ordersAndShipments,
  suppliers,
  messages,
  isStaff,
  canRaiseClaim,
  canChat,
  viewerTimezone = NZ_TIMEZONE,
  lockedSupplierId,
  onRaiseClaimTicket,
  onSendClaimMessage,
  onUpdateClaimStatus,
}) => {
  const [search, setSearch] = useState('');
  const [claimTab, setClaimTab] = useState<'active' | 'past'>('active');
  const [activeClaimId, setActiveClaimId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<MediaAttachment | null>(null);

  const isPastStatus = (status: string) => status === 'Closed' || status === 'Resolved';

  // Create ticket form state
  const [reference, setReference] = useState(`CLM-2026-${Math.floor(15 + Math.random() * 80)}`);
  const [supplierId, setSupplierId] = useState(lockedSupplierId || suppliers[0]?.id || '');
  const [linkedRecordId, setLinkedRecordId] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(CLAIM_CATEGORIES[0]);
  const [priority, setPriority] = useState<'Low' | 'Medium' | 'High' | 'Critical'>('High');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [amount, setAmount] = useState('0.00');
  const [details, setDetails] = useState('');
  const [ticketFiles, setTicketFiles] = useState<MediaAttachment[]>([]);

  // Reply thread state
  const [replyText, setReplyText] = useState('');
  const [replyAttachments, setReplyAttachments] = useState<MediaAttachment[]>([]);

  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || 'Unknown';
  const activeClaim = useMemo(() => claims.find((c) => c.id === activeClaimId) || null, [claims, activeClaimId]);
  const claimMessages = useMemo(
    () => (activeClaim ? messages.filter((m) => m.record_id === activeClaim.id) : []),
    [messages, activeClaim],
  );

  const filteredClaims = useMemo(() => {
    const q = search.trim().toLowerCase();
    return claims.filter(
      (c) =>
        !q ||
        [c.reference, c.title, c.claim_category, c.status, c.priority, supplierName(c.supplier_id)].some((v) =>
          String(v || '').toLowerCase().includes(q),
        ),
    );
  }, [claims, search, suppliers]);

  const activeClaims = useMemo(() => filteredClaims.filter((c) => !isPastStatus(c.status)), [filteredClaims]);
  const pastClaims = useMemo(() => filteredClaims.filter((c) => isPastStatus(c.status)), [filteredClaims]);
  const displayedClaims = claimTab === 'active' ? activeClaims : pastClaims;

  const handleStageTicketFiles = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    const media = await filesToMediaAttachments(Array.from(fileList));
    setTicketFiles((prev) => [...prev, ...media]);
  };

  const handleStageReplyFiles = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    const media = await filesToMediaAttachments(Array.from(fileList));
    setReplyAttachments((prev) => [...prev, ...media]);
  };

  const renderAttachmentBlock = (atts?: MediaAttachment[]) => {
    if (!atts || !atts.length) return null;
    return (
      <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {atts.map((att) => (
          <div key={att.id} className="rounded-lg border border-[#E2E8F0] bg-white p-2 space-y-1.5">
            {att.kind === 'image' && (
              <button
                type="button"
                onClick={() => setLightboxImage(att)}
                className="block w-full overflow-hidden rounded border border-slate-100 bg-[#F8FAFC]"
              >
                <img src={att.url} alt={att.name} className="h-36 w-full object-cover" />
              </button>
            )}
            {att.kind === 'video' && (
              <video
                src={att.url}
                controls
                preload="metadata"
                className="h-40 w-full rounded border border-slate-100 bg-black object-contain"
              />
            )}
            {att.kind === 'file' && (
              <div className="flex h-20 items-center justify-center rounded bg-[#F8FAFC] text-xs text-[#64748B]">
                {att.name}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#475569]">
              <span className="truncate font-mono-tabular" title={att.name}>
                {att.name}
              </span>
              <a
                href={att.url}
                download={att.name}
                className="inline-flex items-center gap-1 text-[#1D5CF0] hover:underline shrink-0"
              >
                <Download className="h-3 w-3" /> Save
              </a>
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Claims &amp; Support Tickets</h1>
          <p className="text-sm text-[#475569]">
            Raise claim tickets for damaged cargo, short shipments, or defects with threaded messages and image/video evidence.
          </p>
        </div>
        {canRaiseClaim && (
          <button
            type="button"
            onClick={() => {
              setReference(`CLM-2026-${Math.floor(15 + Math.random() * 80)}`);
              setSupplierId(lockedSupplierId || suppliers[0]?.id || '');
              setTicketFiles([]);
              setTitle('');
              setDetails('');
              setShowCreateModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#174CD0]"
          >
            <Plus className="h-3.5 w-3.5" /> Raise Claim Ticket
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-[#E2E8F0] bg-white p-1">
          <button
            type="button"
            onClick={() => setClaimTab('active')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              claimTab === 'active' ? 'bg-[#1D5CF0] text-white' : 'text-[#334155] hover:bg-[#F8FAFC]'
            }`}
          >
            <AlertCircle className="h-3.5 w-3.5" />
            Open Claims ({activeClaims.length})
          </button>
          <button
            type="button"
            onClick={() => setClaimTab('past')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              claimTab === 'past' ? 'bg-slate-800 text-white' : 'text-[#334155] hover:bg-[#F8FAFC]'
            }`}
          >
            <Archive className="h-3.5 w-3.5" />
            Closed Cases ({pastClaims.length})
          </button>
        </div>

        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search claim ref, title, category, supplier..."
            className="w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white">
        <table className="w-full text-left border-collapse text-[13px]">
          <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
            <tr>
              <th className="px-4 py-2.5">Ticket Ref</th>
              <th className="px-4 py-2.5">Title &amp; Category</th>
              <th className="px-4 py-2.5">Supplier</th>
              <th className="px-4 py-2.5">Priority</th>
              <th className="px-4 py-2.5 text-right">Claim Amount</th>
              <th className="px-4 py-2.5 text-right">Messages / Media</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9]">
            {displayedClaims.map((c) => {
              const msgs = messages.filter((m) => m.record_id === c.id);
              const mediaCount =
                (c.claim_attachments?.length || 0) +
                msgs.reduce((sum, m) => sum + (m.attachments?.length || 0), 0);
              return (
                <tr key={c.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-2.5 font-mono-tabular font-semibold whitespace-nowrap">{c.reference}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-[#0F172A]">{c.title}</div>
                    <div className="text-xs text-[#64748B]">{c.claim_category || 'General Claim'}</div>
                  </td>
                  <td className="px-4 py-2.5 text-[#475569]">{supplierName(c.supplier_id)}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${
                        c.priority === 'Critical' || c.priority === 'High'
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : 'bg-[#F1F5F9] text-[#334155] border border-[#E2E8F0]'
                      }`}
                    >
                      {c.priority || 'Medium'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular">
                    {c.currency} {Number(c.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular text-xs text-[#475569]">
                    {msgs.length} msg · {mediaCount} file(s)
                  </td>
                  <td className="px-4 py-2.5 font-medium">
                    <span
                      className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${
                        isPastStatus(c.status)
                          ? 'bg-[#F1F5F9] text-[#334155] border border-[#E2E8F0]'
                          : 'bg-[#EFF6FF] text-[#1D5CF0] border border-[#BFDBFE]'
                      }`}
                    >
                      {c.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveClaimId(c.id);
                          setReplyText('');
                          setReplyAttachments([]);
                        }}
                        className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1 text-xs font-medium hover:bg-[#F8FAFC]"
                      >
                        Open Ticket
                      </button>
                      {isStaff && !isPastStatus(c.status) && (
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateClaimStatus(c.id, 'Closed');
                            setClaimTab('past');
                          }}
                          className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          Close Case
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {displayedClaims.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-sm text-[#64748B]">
                  {claimTab === 'active'
                    ? 'No pending open claims. Click "+ Raise Claim Ticket" to submit a new claim, or view Closed Cases.'
                    : 'No closed cases yet. Closed or resolved claim tickets automatically move here.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Raise Claim Ticket Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-5 w-5 text-[#1D5CF0]" />
                <h2 className="text-lg font-bold text-[#0F172A]">Raise Claim Ticket</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                onRaiseClaimTicket({
                  reference: reference.trim(),
                  title: title.trim(),
                  supplier_id: lockedSupplierId || supplierId,
                  linked_record_id: linkedRecordId || undefined,
                  claim_category: category,
                  priority,
                  currency,
                  amount: amount || '0.00',
                  details: details.trim(),
                  attachments: ticketFiles,
                });
                setShowCreateModal(false);
              }}
              className="space-y-3.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Ticket Reference *
                  <input
                    required
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Supplier *
                  <select
                    disabled={Boolean(lockedSupplierId)}
                    value={lockedSupplierId || supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm disabled:bg-[#F8FAFC]"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block text-xs font-medium text-[#334155]">
                Ticket Title *
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Water damage on 12 cartons in MSKU4829104"
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Category
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  >
                    {CLAIM_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Priority
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as 'Low' | 'Medium' | 'High' | 'Critical')}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                  >
                    {['Low', 'Medium', 'High', 'Critical'].map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Linked PO / Shipment
                  <select
                    value={linkedRecordId}
                    onChange={(e) => setLinkedRecordId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
                  >
                    <option value="">Optional...</option>
                    {ordersAndShipments
                      .filter((r) => r.supplier_id === (lockedSupplierId || supplierId))
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.reference} ({r.kind})
                        </option>
                      ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-[#334155]">
                  Currency
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                  >
                    <option value="USD">USD</option>
                    <option value="NZD">NZD</option>
                    <option value="CNY">CNY</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#334155]">
                  Claimed Amount
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
              </div>

              <label className="block text-xs font-medium text-[#334155]">
                Issue Description *
                <textarea
                  required
                  rows={3}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Describe affected SKUs, carton numbers, and requested credit or replacement..."
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </label>

              <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-3 space-y-2">
                <label className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#334155]">
                  <span className="inline-flex items-center gap-1.5">
                    <FileImage className="h-4 w-4 text-[#1D5CF0]" />
                    <Film className="h-4 w-4 text-[#1D5CF0]" />
                    Attach Image &amp; Video Evidence (JPG, PNG, WEBP, MP4, MOV, WEBM)
                  </span>
                  <input
                    type="file"
                    multiple
                    accept="image/*,video/*"
                    onChange={(e) => handleStageTicketFiles(e.target.files)}
                    className="text-xs"
                  />
                </label>
                {renderAttachmentBlock(ticketFiles)}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0]"
                >
                  Submit Claim Ticket
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Ticket Detail & Threaded Messages with Image/Video Attachments */}
      {activeClaim && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                  <span className="font-mono-tabular font-bold text-[#0F172A]">{activeClaim.reference}</span>
                  <span>·</span>
                  <span>{supplierName(activeClaim.supplier_id)}</span>
                  <span>·</span>
                  <span>{activeClaim.claim_category || 'Claim Ticket'}</span>
                  <span>·</span>
                  <span className="font-semibold text-[#0F172A]">{activeClaim.priority || 'Medium'} Priority</span>
                </div>
                <h2 className="mt-1 text-xl font-bold text-[#0F172A]">{activeClaim.title}</h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isStaff && !isPastStatus(activeClaim.status) && (
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateClaimStatus(activeClaim.id, 'Closed');
                      setActiveClaimId(null);
                      setClaimTab('past');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Close Case
                  </button>
                )}
                {isStaff && isPastStatus(activeClaim.status) && (
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateClaimStatus(activeClaim.id, 'Open');
                      setClaimTab('active');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Reopen Claim
                  </button>
                )}
                <select
                  value={activeClaim.status}
                  onChange={(e) => {
                    const next = e.target.value;
                    onUpdateClaimStatus(activeClaim.id, next);
                    if (isPastStatus(next)) {
                      setClaimTab('past');
                    }
                  }}
                  className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A]"
                >
                  {(isStaff
                    ? ['Open', 'Reviewing', 'Supplier Responded', 'Resolved', 'Closed']
                    : [activeClaim.status, 'Supplier Responded']
                  )
                    .filter((v, i, arr) => arr.indexOf(v) === i)
                    .map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={() => setActiveClaimId(null)}
                  className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {isPastStatus(activeClaim.status) && (
              <div className="flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] px-3.5 py-2 text-xs font-medium text-[#334155]">
                <Archive className="h-4 w-4 text-[#475569]" />
                This claim case is {activeClaim.status} and archived under Closed Cases.
              </div>
            )}

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
                <span>
                  Claim Amount:{' '}
                  <strong className="font-mono-tabular text-[#0F172A]">
                    {activeClaim.currency} {Number(activeClaim.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </strong>
                </span>
                <span className="font-mono-tabular">Opened {formatDateTimeInTimezone(activeClaim.created_at, viewerTimezone)}</span>
              </div>
              <p className="text-[#0F172A]">{activeClaim.details || 'No additional description.'}</p>
              {renderAttachmentBlock(activeClaim.claim_attachments)}
            </div>

            {/* Ticket Messages Thread */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                <MessageSquare className="h-4 w-4 text-[#1D5CF0]" />
                Ticket Discussion &amp; Media Attachments ({claimMessages.length})
              </div>

              <div className="space-y-3 max-h-80 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-slate-50/70 p-3">
                {claimMessages.map((m) => (
                  <div key={m.id} className="rounded-lg border border-[#E2E8F0] bg-white p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F172A]">{m.author_name}</span>
                      <span className="font-mono-tabular text-[11px] text-[#64748B]">
                        {formatDateTimeInTimezone(m.created_at, viewerTimezone)}
                      </span>
                    </div>
                    {m.body && <p className="text-sm text-[#0F172A]">{m.body}</p>}
                    {renderAttachmentBlock(m.attachments)}
                  </div>
                ))}
                {claimMessages.length === 0 && (
                  <p className="text-xs text-[#64748B] py-4 text-center">
                    No messages on this ticket yet. Send a message or attach photos/videos below.
                  </p>
                )}
              </div>

              {canChat && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!replyText.trim() && replyAttachments.length === 0) return;
                    onSendClaimMessage(
                      activeClaim.id,
                      replyText.trim() || `Attached ${replyAttachments.length} media file(s)`,
                      replyAttachments,
                    );
                    setReplyText('');
                    setReplyAttachments([]);
                  }}
                  className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 space-y-3"
                >
                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a reply on this claim ticket..."
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                  {renderAttachmentBlock(replyAttachments)}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9]">
                      <Paperclip className="h-3.5 w-3.5 text-[#1D5CF0]" />
                      Attach Image / Video
                      <input
                        type="file"
                        multiple
                        accept="image/*,video/*"
                        onChange={(e) => handleStageReplyFiles(e.target.files)}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0]"
                    >
                      <Send className="h-3.5 w-3.5" /> Post Reply
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Image Lightbox */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 p-6"
        >
          <div className="max-w-4xl space-y-2 text-center" onClick={(e) => e.stopPropagation()}>
            <img src={lightboxImage.url} alt={lightboxImage.name} className="max-h-[80vh] rounded-lg object-contain mx-auto" />
            <div className="flex items-center justify-center gap-3 text-xs text-white">
              <span>{lightboxImage.name}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="rounded border border-white/40 px-3 py-1 hover:bg-white/10"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
