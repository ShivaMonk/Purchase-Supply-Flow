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
          <div key={att.id} className="rounded-lg border border-[#D5CEBE] bg-white p-2 space-y-1.5">
            {att.kind === 'image' && (
              <button
                type="button"
                onClick={() => setLightboxImage(att)}
                className="block w-full overflow-hidden rounded border border-slate-100 bg-[#FAF8F4]"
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
              <div className="flex h-20 items-center justify-center rounded bg-[#FAF8F4] text-xs text-[#6D675C]">
                {att.name}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#5C584F]">
              <span className="truncate font-mono-tabular" title={att.name}>
                {att.name}
              </span>
              <a
                href={att.url}
                download={att.name}
                className="inline-flex items-center gap-1 text-[#1B365D] hover:underline shrink-0"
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
          <h1 className="text-2xl font-bold text-[#1C242B]">Claims &amp; Support Tickets</h1>
          <p className="text-sm text-[#5C584F]">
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
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#132744]"
          >
            <Plus className="h-3.5 w-3.5" /> Raise Claim Ticket
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-[#D5CEBE] bg-white p-1">
          <button
            type="button"
            onClick={() => setClaimTab('active')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              claimTab === 'active' ? 'bg-[#1B365D] text-white' : 'text-[#36332C] hover:bg-[#FAF8F4]'
            }`}
          >
            <AlertCircle className="h-3.5 w-3.5" />
            Open Claims ({activeClaims.length})
          </button>
          <button
            type="button"
            onClick={() => setClaimTab('past')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              claimTab === 'past' ? 'bg-slate-800 text-white' : 'text-[#36332C] hover:bg-[#FAF8F4]'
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
            className="w-full rounded-lg border border-[#B8AE9A] bg-white pl-9 pr-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[#D5CEBE] bg-white">
        <table className="w-full text-left border-collapse text-[13px]">
          <thead className="bg-[#FAF8F4] text-[11px] font-semibold text-[#5C584F] border-b border-[#D5CEBE]">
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
          <tbody className="divide-y divide-[#E6E0D4]">
            {displayedClaims.map((c) => {
              const msgs = messages.filter((m) => m.record_id === c.id);
              const mediaCount =
                (c.claim_attachments?.length || 0) +
                msgs.reduce((sum, m) => sum + (m.attachments?.length || 0), 0);
              return (
                <tr key={c.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-2.5 font-mono-tabular font-semibold whitespace-nowrap">{c.reference}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-[#1C242B]">{c.title}</div>
                    <div className="text-xs text-[#6D675C]">{c.claim_category || 'General Claim'}</div>
                  </td>
                  <td className="px-4 py-2.5 text-[#5C584F]">{supplierName(c.supplier_id)}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${
                        c.priority === 'Critical' || c.priority === 'High'
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : 'bg-[#EFECE4] text-[#36332C] border border-[#D5CEBE]'
                      }`}
                    >
                      {c.priority || 'Medium'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular">
                    {c.currency} {Number(c.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-tabular text-xs text-[#5C584F]">
                    {msgs.length} msg · {mediaCount} file(s)
                  </td>
                  <td className="px-4 py-2.5 font-medium">
                    <span
                      className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${
                        isPastStatus(c.status)
                          ? 'bg-[#EFECE4] text-[#36332C] border border-[#D5CEBE]'
                          : 'bg-[#F2F5FA] text-[#1B365D] border border-[#C4D0E2]'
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
                        className="rounded-lg border border-[#B8AE9A] bg-white px-3 py-1 text-xs font-medium hover:bg-[#FAF8F4]"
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
                <td colSpan={8} className="px-4 py-8 text-center text-sm text-[#6D675C]">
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
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#D5CEBE] bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#D5CEBE] pb-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-5 w-5 text-[#1B365D]" />
                <h2 className="text-lg font-bold text-[#1C242B]">Raise Claim Ticket</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg border border-[#B8AE9A] p-1.5 text-[#6D675C] hover:text-[#1C242B]"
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
                <label className="block text-xs font-medium text-[#36332C]">
                  Ticket Reference *
                  <input
                    required
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
                <label className="block text-xs font-medium text-[#36332C]">
                  Supplier *
                  <select
                    disabled={Boolean(lockedSupplierId)}
                    value={lockedSupplierId || supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-sm disabled:bg-[#FAF8F4]"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block text-xs font-medium text-[#36332C]">
                Ticket Title *
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Water damage on 12 cartons in MSKU4829104"
                  className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block text-xs font-medium text-[#36332C]">
                  Category
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-xs"
                  >
                    {CLAIM_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#36332C]">
                  Priority
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as 'Low' | 'Medium' | 'High' | 'Critical')}
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-xs"
                  >
                    {['Low', 'Medium', 'High', 'Critical'].map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#36332C]">
                  Linked PO / Shipment
                  <select
                    value={linkedRecordId}
                    onChange={(e) => setLinkedRecordId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-xs font-mono-tabular"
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
                <label className="block text-xs font-medium text-[#36332C]">
                  Currency
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] bg-white px-3 py-2 text-sm"
                  >
                    <option value="USD">USD</option>
                    <option value="NZD">NZD</option>
                    <option value="CNY">CNY</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-[#36332C]">
                  Claimed Amount
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm font-mono-tabular"
                  />
                </label>
              </div>

              <label className="block text-xs font-medium text-[#36332C]">
                Issue Description *
                <textarea
                  required
                  rows={3}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Describe affected SKUs, carton numbers, and requested credit or replacement..."
                  className="mt-1 w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm"
                />
              </label>

              <div className="rounded-lg border border-dashed border-[#B8AE9A] bg-[#FAF8F4] p-3 space-y-2">
                <label className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#36332C]">
                  <span className="inline-flex items-center gap-1.5">
                    <FileImage className="h-4 w-4 text-[#1B365D]" />
                    <Film className="h-4 w-4 text-[#1B365D]" />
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
                  className="rounded-lg border border-[#B8AE9A] px-4 py-2 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744]"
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
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-[#D5CEBE] bg-white p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#D5CEBE] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#6D675C]">
                  <span className="font-mono-tabular font-bold text-[#1C242B]">{activeClaim.reference}</span>
                  <span>·</span>
                  <span>{supplierName(activeClaim.supplier_id)}</span>
                  <span>·</span>
                  <span>{activeClaim.claim_category || 'Claim Ticket'}</span>
                  <span>·</span>
                  <span className="font-semibold text-[#292621]">{activeClaim.priority || 'Medium'} Priority</span>
                </div>
                <h2 className="mt-1 text-xl font-bold text-[#1C242B]">{activeClaim.title}</h2>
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
                    className="inline-flex items-center gap-1 rounded-lg border border-[#B8AE9A] bg-white px-3 py-1.5 text-xs font-semibold text-[#36332C] hover:bg-[#FAF8F4]"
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
                  className="rounded-lg border border-[#B8AE9A] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#292621]"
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
                  className="rounded-lg border border-[#B8AE9A] p-1.5 text-[#6D675C] hover:text-[#1C242B]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {isPastStatus(activeClaim.status) && (
              <div className="flex items-center gap-2 rounded-lg border border-[#D5CEBE] bg-[#EFECE4] px-3.5 py-2 text-xs font-medium text-[#36332C]">
                <Archive className="h-4 w-4 text-[#5C584F]" />
                This claim case is {activeClaim.status} and archived under Closed Cases.
              </div>
            )}

            <div className="rounded-xl border border-[#D5CEBE] bg-[#FAF8F4] p-4 space-y-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6D675C]">
                <span>
                  Claim Amount:{' '}
                  <strong className="font-mono-tabular text-[#1C242B]">
                    {activeClaim.currency} {Number(activeClaim.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </strong>
                </span>
                <span className="font-mono-tabular">Opened {formatDateTimeInTimezone(activeClaim.created_at, viewerTimezone)}</span>
              </div>
              <p className="text-[#292621]">{activeClaim.details || 'No additional description.'}</p>
              {renderAttachmentBlock(activeClaim.claim_attachments)}
            </div>

            {/* Ticket Messages Thread */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#1C242B]">
                <MessageSquare className="h-4 w-4 text-[#1B365D]" />
                Ticket Discussion &amp; Media Attachments ({claimMessages.length})
              </div>

              <div className="space-y-3 max-h-80 overflow-y-auto rounded-xl border border-[#D5CEBE] bg-slate-50/70 p-3">
                {claimMessages.map((m) => (
                  <div key={m.id} className="rounded-lg border border-[#D5CEBE] bg-white p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1C242B]">{m.author_name}</span>
                      <span className="font-mono-tabular text-[11px] text-[#6D675C]">
                        {formatDateTimeInTimezone(m.created_at, viewerTimezone)}
                      </span>
                    </div>
                    {m.body && <p className="text-sm text-[#292621]">{m.body}</p>}
                    {renderAttachmentBlock(m.attachments)}
                  </div>
                ))}
                {claimMessages.length === 0 && (
                  <p className="text-xs text-[#6D675C] py-4 text-center">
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
                  className="rounded-xl border border-[#D5CEBE] bg-white p-3.5 space-y-3"
                >
                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a reply on this claim ticket..."
                    className="w-full rounded-lg border border-[#B8AE9A] px-3 py-2 text-sm"
                  />
                  {renderAttachmentBlock(replyAttachments)}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#B8AE9A] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#36332C] hover:bg-[#EFECE4]">
                      <Paperclip className="h-3.5 w-3.5 text-[#1B365D]" />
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
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B365D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132744]"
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
