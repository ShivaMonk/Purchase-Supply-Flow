import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Search, Upload } from 'lucide-react';
import { buildDraftBillOfLadingXlsx, triggerBytesDownload } from '../lib/excelBL';
import { formatDateTimeInTimezone, NZ_TIMEZONE } from '../lib/timezone';
import type {
  CustomDocCategory,
  CustomDocument,
  SFRecord,
  ShipmentAllocation,
  Supplier,
} from '../lib/types';

const DOC_CATEGORIES: CustomDocCategory[] = [
  'Draft Bill of Lading',
  'Final Bill of Lading',
  'Commercial Invoice',
  'Packing List',
  'Certificate of Origin',
  'Fumigation Certificate',
  'Inspection / Phytosanitary',
  'Export Customs Declaration',
  'Insurance Certificate',
  'Other',
];

interface CustomDocsViewProps {
  documents: CustomDocument[];
  records: SFRecord[];
  suppliers: Supplier[];
  allocations: ShipmentAllocation[];
  isStaff: boolean;
  canUpload: boolean;
  viewerTimezone?: string;
  onUploadDoc: (doc: Omit<CustomDocument, 'id' | 'uploaded_by' | 'uploaded_role' | 'uploaded_at' | 'review_status'>) => void;
  onReviewDoc: (docId: string, status: CustomDocument['review_status'], notes?: string) => void;
}

export const CustomDocsView: React.FC<CustomDocsViewProps> = ({
  documents,
  records,
  suppliers,
  allocations,
  isStaff,
  canUpload,
  viewerTimezone = NZ_TIMEZONE,
  onUploadDoc,
  onReviewDoc,
}) => {
  const linkableRecords = useMemo(
    () => records.filter((r) => r.kind === 'Shipment' || r.kind === 'PO'),
    [records],
  );
  const confirmedShipments = useMemo(
    () => records.filter((r) => r.kind === 'Shipment' && r.importer_confirmed && r.supplier_confirmed),
    [records],
  );

  const [selectedRecordId, setSelectedRecordId] = useState(linkableRecords[0]?.id || '');
  const [docCategory, setDocCategory] = useState<CustomDocCategory>('Certificate of Origin');
  const [docTitle, setDocTitle] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<string>('ALL');
  const [correctionDoc, setCorrectionDoc] = useState<CustomDocument | null>(null);
  const [correctionNote, setCorrectionNote] = useState('');
  const [correctionError, setCorrectionError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || 'Unknown';
  const recordById = useMemo(() => new Map(records.map((r) => [r.id, r])), [records]);

  const docLinkMeta = useMemo(() => {
    const map = new Map<string, { containerNumbers: string[]; poReferences: string[] }>();
    for (const d of documents) {
      const rec = recordById.get(d.record_id);
      const containerSet = new Set<string>();
      const poSet = new Set<string>();

      if (rec?.kind === 'Shipment') {
        for (const c of rec.containers || []) {
          if (c.container_no) containerSet.add(c.container_no);
        }
        if (rec.sf21_purchase_order) {
          const linkedPo = recordById.get(rec.sf21_purchase_order);
          if (linkedPo?.reference) poSet.add(linkedPo.reference);
        }
        for (const a of allocations) {
          if (a.shipment_id === rec.id) {
            const po = recordById.get(a.po_id);
            if (po?.reference) poSet.add(po.reference);
          }
        }
      } else if (rec?.kind === 'PO') {
        poSet.add(rec.reference);
        for (const a of allocations) {
          if (a.po_id === rec.id) {
            const shp = recordById.get(a.shipment_id);
            for (const c of shp?.containers || []) {
              if (c.id === a.container_id && c.container_no) {
                containerSet.add(c.container_no);
              }
            }
          }
        }
      }

      map.set(d.id, {
        containerNumbers: Array.from(containerSet),
        poReferences: Array.from(poSet),
      });
    }
    return map;
  }, [documents, recordById, allocations]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((d) => {
      if (catFilter !== 'ALL' && d.doc_category !== catFilter) return false;
      if (!q) return true;
      const rec = recordById.get(d.record_id);
      const meta = docLinkMeta.get(d.id);
      return [
        d.doc_category,
        d.doc_title,
        d.filename,
        d.uploaded_by,
        rec?.reference,
        supplierName(d.supplier_id),
        ...(meta?.containerNumbers || []),
        ...(meta?.poReferences || []),
      ].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [documents, catFilter, search, recordById, docLinkMeta, suppliers]);

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
      reader.readAsDataURL(file);
    });

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError('');
    const targetId = selectedRecordId || linkableRecords[0]?.id;
    const rec = recordById.get(targetId);
    if (!rec) {
      setUploadError('Select a Shipment or Purchase Order first.');
      return;
    }
    if (!selectedFiles.length) {
      setUploadError('Select one or more custom documents to upload.');
      return;
    }

    setUploading(true);
    try {
      for (const file of selectedFiles) {
        const dataUrl = await readFileAsDataUrl(file);
        onUploadDoc({
          record_id: rec.id,
          supplier_id: rec.supplier_id,
          doc_category: docCategory,
          doc_title: docTitle.trim() || `${docCategory} — ${rec.reference}`,
          filename: file.name,
          mime_type: file.type || 'application/octet-stream',
          size_bytes: file.size,
          data_url: dataUrl,
        });
      }
      setDocTitle('');
      setSelectedFiles([]);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadDoc = async (doc: CustomDocument) => {
    if (doc.data_url) {
      const a = document.createElement('a');
      a.href = doc.data_url;
      a.download = doc.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }

    const rec = recordById.get(doc.record_id);
    if (doc.doc_category === 'Draft Bill of Lading' && rec && rec.kind === 'Shipment') {
      const supPOs = records.filter((r) => r.kind === 'PO' && r.supplier_id === rec.supplier_id);
      const poLines = supPOs.flatMap((p) => p.po_lines || []);
      const shpAllocs = allocations.filter((a) => a.shipment_id === rec.id);
      const result = await buildDraftBillOfLadingXlsx({
        shipment: rec,
        supplier: suppliers.find((s) => s.id === rec.supplier_id),
        containers: rec.containers || [],
        allocations: shpAllocs,
        poLines,
        purchaseOrders: supPOs,
      });
      triggerBytesDownload(
        result.filename,
        result.bytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      return;
    }

    // Fallback text/PDF metadata download for seeded sample document
    const content = `SupplyFlow V2.2 Custom Document\nTitle: ${doc.doc_title}\nCategory: ${doc.doc_category}\nRecord: ${rec?.reference || doc.record_id}\nUploaded By: ${doc.uploaded_by}\nUploaded At: ${doc.uploaded_at}\n`;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleQuickDownloadDraftBL = async (shipment: SFRecord) => {
    const supPOs = records.filter((r) => r.kind === 'PO' && r.supplier_id === shipment.supplier_id);
    const poLines = supPOs.flatMap((p) => p.po_lines || []);
    const shpAllocs = allocations.filter((a) => a.shipment_id === shipment.id);
    const result = await buildDraftBillOfLadingXlsx({
      shipment,
      supplier: suppliers.find((s) => s.id === shipment.supplier_id),
      containers: shipment.containers || [],
      allocations: shpAllocs,
      poLines,
      purchaseOrders: supPOs,
    });
    triggerBytesDownload(
      result.filename,
      result.bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Custom Docs & Draft Bills of Lading</h1>
          <p className="text-sm text-[#475569]">
            Suppliers and logistics teams can upload all export &amp; customs documents and download auto-generated Draft Excel Bills of Lading once container details are confirmed by both parties.
          </p>
        </div>
      </div>

      {/* Confirmed Shipments Ready for Draft Excel B/L */}
      {confirmedShipments.length > 0 && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
            <CheckCircle2 className="h-4 w-4 text-emerald-700" />
            Both-Party Confirmed Shipments — Draft Excel B/L Available
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {confirmedShipments.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3.5 py-2.5 text-xs"
              >
                <div>
                  <div className="font-mono-tabular font-semibold text-[#0F172A]">
                    {s.draft_bl_number || `DRAFT-BL-${s.reference}`} · {s.reference}
                  </div>
                  <div className="text-[#475569]">
                    {supplierName(s.supplier_id)} · {s.vessel || 'Vessel TBD'} · ETA {s.eta || 'TBD'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleQuickDownloadDraftBL(s)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Draft Excel B/L (.xlsx)
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Upload Custom Document Form (Accessible to Suppliers & Staff) */}
      {canUpload && (
        <form onSubmit={handleUploadSubmit} className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
            <Upload className="h-4 w-4 text-[#1D5CF0]" />
            <h2 className="text-base font-semibold text-[#0F172A]">Upload Custom Document</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <label className="block text-xs font-medium text-[#334155]">
              Linked Shipment / PO *
              <select
                value={selectedRecordId || linkableRecords[0]?.id || ''}
                onChange={(e) => setSelectedRecordId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-mono-tabular"
              >
                {linkableRecords.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.reference} ({r.kind}) — {supplierName(r.supplier_id)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-[#334155]">
              Document Category *
              <select
                value={docCategory}
                onChange={(e) => setDocCategory(e.target.value as CustomDocCategory)}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
              >
                {DOC_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-medium text-[#334155]">
              Document Title / Ref
              <input
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder="e.g. COO #CN-99281 / Final B/L"
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
              />
            </label>

            <label className="block text-xs font-medium text-[#334155]">
              Select File(s) *
              <input
                type="file"
                multiple
                accept=".pdf,.xlsx,.xls,.csv,.doc,.docx,.jpg,.jpeg,.png,.webp,image/*,application/pdf"
                onChange={(e) => setSelectedFiles(Array.from(e.target.files || []))}
                className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs file:mr-2 file:rounded file:border-0 file:bg-[#F1F5F9] file:px-2 file:py-1 file:text-xs file:font-medium"
              />
            </label>
          </div>

          {selectedFiles.length > 0 && (
            <div className="flex flex-wrap gap-2 text-xs text-[#334155]">
              {selectedFiles.map((f) => (
                <span key={f.name} className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 font-mono-tabular">
                  {f.name} ({Math.max(1, Math.round(f.size / 1024))} KB)
                </span>
              ))}
            </div>
          )}

          {uploadError && <p className="text-xs font-medium text-red-600">{uploadError}</p>}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={uploading || linkableRecords.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              {uploading ? 'Uploading...' : 'Upload Custom Document(s)'}
            </button>
          </div>
        </form>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by container no., PO number, shipment ref, filename..."
            className="w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <select
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155]"
        >
          <option value="ALL">All Document Categories</option>
          {DOC_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {/* Documents Table */}
      <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white">
        <table className="w-full text-left border-collapse text-[13px]">
          <thead className="bg-[#F8FAFC] text-[11px] font-semibold text-[#475569] border-b border-[#E2E8F0]">
            <tr>
              <th className="px-4 py-2.5">Category</th>
              <th className="px-4 py-2.5">Title &amp; File</th>
              <th className="px-4 py-2.5">Shipment / PO</th>
              <th className="px-4 py-2.5">Supplier</th>
              <th className="px-4 py-2.5">Uploaded By</th>
              <th className="px-4 py-2.5">Review Status</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9]">
            {filteredDocs.map((doc) => {
              const rec = recordById.get(doc.record_id);
              const meta = docLinkMeta.get(doc.id);
              return (
                <tr key={doc.id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-2.5 font-medium text-[#0F172A] whitespace-nowrap">
                    {doc.doc_category}
                    {doc.auto_generated && (
                      <div className="text-[11px] font-normal text-emerald-700">Auto-generated (Both Confirmed)</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-[#0F172A]">{doc.doc_title}</div>
                    <div className="font-mono-tabular text-xs text-[#64748B]">
                      {doc.filename} · {Math.max(1, Math.round(doc.size_bytes / 1024))} KB
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono-tabular text-xs space-y-0.5">
                    <div className="font-semibold text-[#0F172A]">
                      {rec ? `${rec.reference} (${rec.kind})` : doc.record_id}
                    </div>
                    {meta && meta.containerNumbers.length > 0 && (
                      <div className="text-[11px] text-[#475569]">
                        Container: {meta.containerNumbers.join(', ')}
                      </div>
                    )}
                    {meta && meta.poReferences.length > 0 && (
                      <div className="text-[11px] text-[#1D5CF0]">
                        PO: {meta.poReferences.join(', ')}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-[#475569]">{supplierName(doc.supplier_id)}</td>
                  <td className="px-4 py-2.5 text-xs">
                    <div className="font-medium text-[#0F172A]">{doc.uploaded_by}</div>
                    <div className="font-mono-tabular text-[#64748B]">
                      {formatDateTimeInTimezone(doc.uploaded_at, viewerTimezone)}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${
                        doc.review_status === 'Approved'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : doc.review_status === 'Corrections Requested'
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : 'bg-[#F1F5F9] text-[#334155] border border-[#E2E8F0]'
                      }`}
                    >
                      {doc.review_status}
                    </span>
                    {doc.review_notes && (
                      <div className="mt-1 max-w-xs text-[11px] text-red-700 whitespace-normal">
                        <strong>Correction needed:</strong> {doc.review_notes}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleDownloadDoc(doc)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                      >
                        <Download className="h-3 w-3" /> Download
                      </button>
                      {isStaff && doc.review_status !== 'Approved' && (
                        <button
                          type="button"
                          onClick={() => onReviewDoc(doc.id, 'Approved')}
                          className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                        >
                          Approve
                        </button>
                      )}
                      {isStaff && doc.review_status !== 'Corrections Requested' && (
                        <button
                          type="button"
                          onClick={() => {
                            setCorrectionDoc(doc);
                            setCorrectionNote(doc.review_notes || '');
                            setCorrectionError('');
                          }}
                          className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
                        >
                          Request Fix
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {filteredDocs.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-sm text-[#64748B]">
                  No custom documents uploaded yet. Use the upload form above or confirm a container to auto-generate a Draft Excel B/L.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {correctionDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/55 p-4">
          <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-3 shadow-xl">
            <div>
              <h3 className="text-base font-bold text-[#0F172A]">Request Document Correction</h3>
              <p className="text-xs text-[#475569] mt-0.5">
                {correctionDoc.doc_title} (<span className="font-mono-tabular">{correctionDoc.filename}</span>)
              </p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleaned = correctionNote.trim();
                if (!cleaned) {
                  setCorrectionError('Please describe what correction is needed.');
                  return;
                }
                onReviewDoc(correctionDoc.id, 'Corrections Requested', cleaned);
                setCorrectionDoc(null);
                setCorrectionNote('');
                setCorrectionError('');
              }}
              className="space-y-3"
            >
              <label className="block text-xs font-medium text-[#334155]">
                What correction is needed? *
                <textarea
                  rows={3}
                  required
                  value={correctionNote}
                  onChange={(e) => setCorrectionNote(e.target.value)}
                  placeholder="e.g. Update HS code on line 2, match carton gross weight with Packing List, or add exporter chop/stamp."
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
                />
              </label>
              {correctionError && <p className="text-xs font-medium text-red-600">{correctionError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCorrectionDoc(null);
                    setCorrectionError('');
                  }}
                  className="rounded-lg border border-[#CBD5E1] px-3.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  Send Correction Request
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
