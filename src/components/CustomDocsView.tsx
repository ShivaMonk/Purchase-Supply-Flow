import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Layers,
  List,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { buildCustomDocLinkIndex, getCustomDocsForRecord } from '../lib/customDocLinks';
import { buildDraftBillOfLadingXlsx, triggerBytesDownload } from '../lib/excelBL';
import {
  formatFileSize,
  isSafePreviewableMime,
  isVideoMime,
  triggerAuthorizedDownload,
  uploadFileChunked,
  validateFileForUpload,
} from '../lib/fileUpload';
import { detectBrowserTimeZone, formatCalendarDate, formatDateTimeInTimezone } from '../lib/timezone';
import type {
  CustomDocCategory,
  CustomDocument,
  SFRecord,
  ShipmentAllocation,
  Supplier,
} from '../lib/types';
import { AuthorizedIframe, AuthorizedImage, AuthorizedVideo } from './AuthorizedMedia';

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

interface StagedUploadFile {
  id: string;
  file: File;
  status: 'pending' | 'uploading' | 'success' | 'failed';
  progressPct: number;
  error?: string;
}

interface UploadDocRow {
  id: string;
  recordId: string;
  docCategory: CustomDocCategory;
  customCategoryDescription: string;
  docTitle: string;
  files: StagedUploadFile[];
}

function makeUploadRow(defaultRecordId: string): UploadDocRow {
  return {
    id: `row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    recordId: defaultRecordId,
    docCategory: 'Certificate of Origin',
    customCategoryDescription: '',
    docTitle: '',
    files: [],
  };
}

interface CustomDocsViewProps {
  documents: CustomDocument[];
  records: SFRecord[];
  suppliers: Supplier[];
  allocations: ShipmentAllocation[];
  isStaff: boolean;
  canUpload: boolean;
  viewerTimezone?: string;
  initialOpenDocId?: string | null;
  onClearInitialOpenDoc?: () => void;
  initialRecordFilterId?: string | null;
  onClearInitialRecordFilter?: () => void;
  onOpenRecord?: (recordId: string) => void;
  onUploadDoc: (
    doc: Omit<CustomDocument, 'id' | 'uploaded_by' | 'uploaded_role' | 'uploaded_at' | 'review_status'>,
  ) => Promise<void> | void;
  onReuploadDoc: (
    docId: string,
    payload: {
      doc_title: string;
      filename: string;
      mime_type: string;
      size_bytes: number;
      data_url?: string;
      fixNote?: string;
    },
  ) => void;
  onReviewDoc: (docId: string, status: CustomDocument['review_status'], notes?: string) => void;
}

export const CustomDocsView: React.FC<CustomDocsViewProps> = ({
  documents,
  records,
  suppliers,
  allocations,
  isStaff,
  canUpload,
  viewerTimezone = detectBrowserTimeZone(),
  initialOpenDocId,
  onClearInitialOpenDoc,
  initialRecordFilterId,
  onClearInitialRecordFilter,
  onOpenRecord,
  onUploadDoc,
  onReuploadDoc,
  onReviewDoc,
}) => {
  const linkableRecords = useMemo(
    () => records.filter((r) => r.kind === 'Shipment' || r.kind === 'PO'),
    [records],
  );
  const purchaseOrders = useMemo(
    () => records.filter((r) => r.kind === 'PO'),
    [records],
  );
  const shipments = useMemo(
    () => records.filter((r) => r.kind === 'Shipment'),
    [records],
  );
  const confirmedShipments = useMemo(
    () => records.filter((r) => r.kind === 'Shipment' && r.importer_confirmed && r.supplier_confirmed),
    [records],
  );
  const correctionsNeededDocs = useMemo(
    () => documents.filter((d) => d.review_status === 'Corrections Requested'),
    [documents],
  );

  // Multi-row batch upload state
  const [uploadRows, setUploadRows] = useState<UploadDocRow[]>(() => [
    makeUploadRow(linkableRecords[0]?.id || ''),
  ]);
  const [uploading, setUploading] = useState(false);
  const [uploadSummary, setUploadSummary] = useState<{
    tone: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  const [downloadError, setDownloadError] = useState('');

  // Ensure initial row defaults to the first linkable record once Firestore loads
  useEffect(() => {
    const firstId = linkableRecords[0]?.id || '';
    if (!firstId) return;
    setUploadRows((prev) => {
      if (prev.length === 0) return [makeUploadRow(firstId)];
      let changed = false;
      const next = prev.map((row) => {
        if (!row.recordId) {
          changed = true;
          return { ...row, recordId: firstId };
        }
        return row;
      });
      return changed ? next : prev;
    });
  }, [linkableRecords]);

  const [search, setSearch] = useState('');
  const [recordFilter, setRecordFilter] = useState<string>('ALL');
  const [catFilter, setCatFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'grouped' | 'table'>(isStaff ? 'grouped' : 'table');
  const [correctionDoc, setCorrectionDoc] = useState<CustomDocument | null>(null);
  const [correctionNote, setCorrectionNote] = useState('');
  const [correctionError, setCorrectionError] = useState('');

  // Document View / Preview & Supplier Fix-and-Reupload Modal State
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [showFixForm, setShowFixForm] = useState(false);
  const [fixTitle, setFixTitle] = useState('');
  const [fixFile, setFixFile] = useState<File | null>(null);
  const [fixNote, setFixNote] = useState('');
  const [fixBusy, setFixBusy] = useState(false);
  const [fixProgressText, setFixProgressText] = useState('');
  const [fixError, setFixError] = useState('');

  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocId) || null,
    [documents, activeDocId],
  );

  const openDocumentModal = (doc: CustomDocument, startInFixMode = false) => {
    setActiveDocId(doc.id);
    setFixTitle(doc.doc_title);
    setFixFile(null);
    setFixNote('');
    setFixError('');
    setDownloadError('');
    setShowFixForm(
      !isStaff &&
        canUpload &&
        doc.review_status === 'Corrections Requested' &&
        (startInFixMode || true),
    );
  };

  useEffect(() => {
    if (!initialOpenDocId) return;
    const match = documents.find((d) => d.id === initialOpenDocId);
    if (match) {
      openDocumentModal(match, match.review_status === 'Corrections Requested');
      onClearInitialOpenDoc?.();
    }
  }, [initialOpenDocId, documents]);

  useEffect(() => {
    if (!initialRecordFilterId) return;
    setRecordFilter(initialRecordFilterId);
    onClearInitialRecordFilter?.();
  }, [initialRecordFilterId]);

  const supplierName = (id: string) => suppliers.find((s) => s.id === id)?.name || 'Unknown';
  const recordById = useMemo(() => new Map(records.map((r) => [r.id, r])), [records]);

  const docLinkMeta = useMemo(
    () => buildCustomDocLinkIndex(documents, records, allocations),
    [documents, records, allocations],
  );

  const docCountByRecordId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of linkableRecords) {
      counts.set(r.id, getCustomDocsForRecord(r.id, documents, docLinkMeta, r.kind).length);
    }
    return counts;
  }, [linkableRecords, documents, docLinkMeta]);

  const activeFilterRecord = recordFilter !== 'ALL' ? recordById.get(recordFilter) || null : null;

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const recordScopedDocs =
      recordFilter !== 'ALL'
        ? getCustomDocsForRecord(recordFilter, documents, docLinkMeta, recordById.get(recordFilter)?.kind)
        : documents;

    return recordScopedDocs.filter((d) => {
      if (catFilter !== 'ALL' && d.doc_category !== catFilter) return false;
      if (statusFilter !== 'ALL' && d.review_status !== statusFilter) return false;
      if (!q) return true;
      const rec = recordById.get(d.record_id);
      const meta = docLinkMeta.get(d.id);
      return [
        d.doc_category,
        d.custom_category_description,
        d.doc_title,
        d.filename,
        d.uploaded_by,
        d.review_notes,
        rec?.reference,
        rec?.title,
        supplierName(d.supplier_id),
        ...(meta?.containerNumbers || []),
        ...(meta?.poReferences || []),
        ...(meta?.shipmentReferences || []),
      ].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [documents, recordFilter, catFilter, statusFilter, search, recordById, docLinkMeta, suppliers]);

  const groupedDocs = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        record: SFRecord | undefined;
        docs: CustomDocument[];
        poIds: string[];
        containerNumbers: string[];
      }
    >();

    for (const d of filteredDocs) {
      const key = d.record_id;
      const rec = recordById.get(key);
      const meta = docLinkMeta.get(d.id);
      let entry = groups.get(key);
      if (!entry) {
        entry = {
          key,
          record: rec,
          docs: [],
          poIds: meta?.poIds || [],
          containerNumbers: meta?.containerNumbers || [],
        };
        groups.set(key, entry);
      }
      entry.docs.push(d);
    }

    return Array.from(groups.values());
  }, [filteredDocs, recordById, docLinkMeta]);

  // Multi-row upload helpers
  const updateRow = (rowId: string, patch: Partial<UploadDocRow>) => {
    setUploadRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, ...patch } : r)));
  };

  const addAnotherDocumentRow = () => {
    setUploadRows((prev) => {
      const lastRecordId = prev[prev.length - 1]?.recordId || linkableRecords[0]?.id || '';
      return [...prev, makeUploadRow(lastRecordId)];
    });
    setUploadSummary(null);
  };

  const removeDocumentRow = (rowId: string) => {
    setUploadRows((prev) => {
      const remaining = prev.filter((r) => r.id !== rowId);
      if (remaining.length === 0) {
        const defaultRecId = prev[0]?.recordId || linkableRecords[0]?.id || '';
        return [makeUploadRow(defaultRecId)];
      }
      return remaining;
    });
    setUploadSummary(null);
  };

  const addFilesToRow = (rowId: string, fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const incomingFiles = Array.from(fileList);
    setUploadRows((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const staged: StagedUploadFile[] = incomingFiles.map((file, idx) => {
          const sizeErr = validateFileForUpload(file, { allowAllFileTypes: true });
          return {
            id: `file-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            file,
            status: sizeErr ? 'failed' : 'pending',
            progressPct: 0,
            error: sizeErr || undefined,
          };
        });
        return { ...row, files: [...row.files, ...staged] };
      }),
    );
    setUploadSummary(null);
  };

  const removeFileFromRow = (rowId: string, fileId: string) => {
    setUploadRows((prev) =>
      prev.map((row) =>
        row.id === rowId ? { ...row, files: row.files.filter((f) => f.id !== fileId) } : row,
      ),
    );
  };

  const updateStagedFile = (
    rowId: string,
    fileId: string,
    patch: Partial<StagedUploadFile>,
  ) => {
    setUploadRows((prev) =>
      prev.map((row) =>
        row.id === rowId
          ? {
              ...row,
              files: row.files.map((f) => (f.id === fileId ? { ...f, ...patch } : f)),
            }
          : row,
      ),
    );
  };

  const totalStagedFiles = useMemo(
    () => uploadRows.reduce((sum, r) => sum + r.files.length, 0),
    [uploadRows],
  );
  const pendingOrFailedCount = useMemo(
    () =>
      uploadRows.reduce(
        (sum, r) => sum + r.files.filter((f) => f.status === 'pending' || f.status === 'failed').length,
        0,
      ),
    [uploadRows],
  );
  const failedFilesCount = useMemo(
    () =>
      uploadRows.reduce(
        (sum, r) => sum + r.files.filter((f) => f.status === 'failed').length,
        0,
      ),
    [uploadRows],
  );
  const succeededFilesCount = useMemo(
    () =>
      uploadRows.reduce(
        (sum, r) => sum + r.files.filter((f) => f.status === 'success').length,
        0,
      ),
    [uploadRows],
  );

  const runBatchUpload = async (onlyFailed: boolean) => {
    setUploadSummary(null);

    const rowsWithWork = uploadRows.filter((row) =>
      row.files.some((f) => (onlyFailed ? f.status === 'failed' : f.status === 'pending' || f.status === 'failed')),
    );

    if (rowsWithWork.length === 0) {
      setUploadSummary({
        tone: 'error',
        message: onlyFailed
          ? 'There are no failed files to retry.'
          : 'Select at least one file in a document row before uploading.',
      });
      return;
    }

    // Validate row metadata before starting uploads
    for (let i = 0; i < uploadRows.length; i += 1) {
      const row = uploadRows[i];
      const hasFilesToSubmit = row.files.some((f) =>
        onlyFailed ? f.status === 'failed' : f.status === 'pending' || f.status === 'failed',
      );
      if (!hasFilesToSubmit) continue;
      const targetRec = recordById.get(row.recordId || linkableRecords[0]?.id || '');
      if (!targetRec) {
        setUploadSummary({
          tone: 'error',
          message: `Document #${i + 1}: select a linked Shipment or Purchase Order first.`,
        });
        return;
      }
      if (row.docCategory === 'Other' && !row.customCategoryDescription.trim()) {
        setUploadSummary({
          tone: 'error',
          message: `Document #${i + 1}: enter a custom description when category is set to "Other".`,
        });
        return;
      }
    }

    setUploading(true);
    let attempted = 0;
    let newlySucceeded = 0;
    let newlyFailed = 0;

    try {
      for (const row of uploadRows) {
        const rec = recordById.get(row.recordId || linkableRecords[0]?.id || '');
        if (!rec) continue;
        const customDesc =
          row.docCategory === 'Other' ? row.customCategoryDescription.trim().slice(0, 160) : undefined;
        const defaultTitle =
          row.docCategory === 'Other' && customDesc
            ? `${customDesc} — ${rec.reference}`
            : `${row.docCategory} — ${rec.reference}`;
        const resolvedTitle = row.docTitle.trim() || defaultTitle;

        for (const staged of row.files) {
          // Never duplicate already-succeeded files
          if (staged.status === 'success') continue;
          if (onlyFailed && staged.status !== 'failed') continue;

          attempted += 1;
          const sizeErr = validateFileForUpload(staged.file, { allowAllFileTypes: true });
          if (sizeErr) {
            newlyFailed += 1;
            updateStagedFile(row.id, staged.id, {
              status: 'failed',
              progressPct: 0,
              error: sizeErr,
            });
            continue;
          }

          updateStagedFile(row.id, staged.id, {
            status: 'uploading',
            progressPct: 1,
            error: undefined,
          });

          try {
            const uploaded = await uploadFileChunked(
              staged.file,
              (pct) => {
                updateStagedFile(row.id, staged.id, { progressPct: pct });
              },
              {
                allowAllFileTypes: true,
                supplierId: rec.supplier_id,
                recordId: rec.id,
                scope: 'custom_doc',
              },
            );

            await onUploadDoc({
              record_id: rec.id,
              supplier_id: rec.supplier_id,
              doc_category: row.docCategory,
              custom_category_description: customDesc,
              doc_title: resolvedTitle,
              filename: uploaded.filename,
              mime_type: uploaded.mime_type || 'application/octet-stream',
              size_bytes: uploaded.size_bytes,
              data_url: uploaded.url,
            });

            newlySucceeded += 1;
            updateStagedFile(row.id, staged.id, {
              status: 'success',
              progressPct: 100,
              error: undefined,
            });
          } catch (err) {
            newlyFailed += 1;
            const msg = err instanceof Error ? err.message : 'Upload failed.';
            updateStagedFile(row.id, staged.id, {
              status: 'failed',
              progressPct: 0,
              error: msg,
            });
          }
        }
      }

      if (newlyFailed === 0 && newlySucceeded > 0) {
        const lastRecId = uploadRows[uploadRows.length - 1]?.recordId || linkableRecords[0]?.id || '';
        setUploadRows([makeUploadRow(lastRecId)]);
        setUploadSummary({
          tone: 'success',
          message: `Uploaded ${newlySucceeded} custom document${newlySucceeded === 1 ? '' : 's'} successfully.`,
        });
      } else if (newlyFailed > 0) {
        setUploadSummary({
          tone: newlySucceeded > 0 ? 'warning' : 'error',
          message:
            newlySucceeded > 0
              ? `Uploaded ${newlySucceeded} of ${attempted} file(s). ${newlyFailed} failed — click "Retry Failed Files" below to retry without duplicating successful uploads.`
              : `${newlyFailed} file${newlyFailed === 1 ? '' : 's'} failed to upload. Review the error below and click "Retry Failed Files".`,
        });
      }
    } finally {
      setUploading(false);
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runBatchUpload(false);
  };

  const handleSubmitFixReupload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDoc) return;
    setFixError('');
    setFixProgressText('');
    if (!fixFile) {
      setFixError('Choose the corrected file to upload.');
      return;
    }
    const sizeErr = validateFileForUpload(fixFile, { allowAllFileTypes: true });
    if (sizeErr) {
      setFixError(sizeErr);
      return;
    }
    setFixBusy(true);
    try {
      const uploaded = await uploadFileChunked(
        fixFile,
        (pct) => {
          setFixProgressText(`Uploading ${fixFile.name} — ${pct}%`);
        },
        {
          allowAllFileTypes: true,
          supplierId: activeDoc.supplier_id,
          recordId: activeDoc.record_id,
          scope: 'custom_doc',
        },
      );
      onReuploadDoc(activeDoc.id, {
        doc_title: fixTitle.trim() || activeDoc.doc_title,
        filename: uploaded.filename,
        mime_type: uploaded.mime_type || 'application/octet-stream',
        size_bytes: uploaded.size_bytes,
        data_url: uploaded.url,
        fixNote: fixNote.trim() || undefined,
      });
      setFixFile(null);
      setFixNote('');
      setShowFixForm(false);
      setActiveDocId(null);
    } catch (err) {
      setFixError(err instanceof Error ? err.message : 'Failed to upload corrected document.');
    } finally {
      setFixBusy(false);
      setFixProgressText('');
    }
  };

  const handleDownloadDoc = async (doc: CustomDocument) => {
    setDownloadError('');
    const rec = recordById.get(doc.record_id);
    if (
      doc.doc_category === 'Draft Bill of Lading' &&
      rec &&
      rec.kind === 'Shipment' &&
      (doc.auto_generated || !doc.data_url)
    ) {
      const allPOs = records.filter((r) => r.kind === 'PO');
      const poLines = allPOs.flatMap((p) => p.po_lines || []);
      const shpAllocs = allocations.filter((a) => a.shipment_id === rec.id);
      const result = await buildDraftBillOfLadingXlsx({
        shipment: rec,
        supplier: suppliers.find((s) => s.id === rec.supplier_id),
        suppliers,
        containers: rec.containers || [],
        allocations: shpAllocs,
        poLines,
        purchaseOrders: allPOs,
      });
      triggerBytesDownload(
        result.filename,
        result.bytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      return;
    }

    if (doc.data_url) {
      try {
        await triggerAuthorizedDownload(doc.data_url, doc.filename, { recordId: doc.record_id });
      } catch (err) {
        setDownloadError(err instanceof Error ? err.message : 'Download failed.');
      }
      return;
    }

    const content = `SupplyFlow – Global Waves Limited Custom Document\nTitle: ${doc.doc_title}\nCategory: ${doc.doc_category}${
      doc.custom_category_description ? ` (${doc.custom_category_description})` : ''
    }\nRecord: ${rec?.reference || doc.record_id}\nUploaded By: ${doc.uploaded_by}\nUploaded At: ${doc.uploaded_at}\n`;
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
    const allPOs = records.filter((r) => r.kind === 'PO');
    const poLines = allPOs.flatMap((p) => p.po_lines || []);
    const shpAllocs = allocations.filter((a) => a.shipment_id === shipment.id);
    const result = await buildDraftBillOfLadingXlsx({
      shipment,
      supplier: suppliers.find((s) => s.id === shipment.supplier_id),
      suppliers,
      containers: shipment.containers || [],
      allocations: shpAllocs,
      poLines,
      purchaseOrders: allPOs,
    });
    triggerBytesDownload(
      result.filename,
      result.bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  };

  const renderCategoryCell = (doc: CustomDocument) => (
    <>
      <div>{doc.doc_category}</div>
      {doc.doc_category === 'Other' && doc.custom_category_description && (
        <div className="text-[11px] font-normal text-[#475569] whitespace-normal max-w-[200px]">
          {doc.custom_category_description}
        </div>
      )}
      {doc.auto_generated && (
        <div className="text-[11px] font-normal text-emerald-700">
          Auto-generated (Both Confirmed)
        </div>
      )}
    </>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Custom Docs &amp; Draft Bills of Lading</h1>
          <p className="text-sm text-[#475569]">
            {isStaff
              ? 'Download, approve, or request corrections on export & customs documents uploaded by suppliers, and download auto-generated Draft Excel Bills of Lading once container details are confirmed by both parties.'
              : 'Upload all export & customs documents for your shipments and purchase orders, fix and re-upload any document flagged for correction, and download auto-generated Draft Excel Bills of Lading.'}
          </p>
        </div>
      </div>

      {downloadError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800">
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
            {downloadError}
          </span>
          <button
            type="button"
            onClick={() => setDownloadError('')}
            className="text-red-700 hover:text-red-900 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Supplier Action Banner: Documents Requiring Correction */}
      {!isStaff && correctionsNeededDocs.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-red-900">
            <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
            Action Required: {correctionsNeededDocs.length} Document
            {correctionsNeededDocs.length === 1 ? '' : 's'} Flagged for Correction by Importer
          </div>
          <div className="space-y-2">
            {correctionsNeededDocs.map((d) => {
              const rec = recordById.get(d.record_id);
              return (
                <div
                  key={d.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-white px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0F172A]">
                      {d.doc_category}
                      {d.doc_category === 'Other' && d.custom_category_description
                        ? ` (${d.custom_category_description})`
                        : ''}{' '}
                      · {d.doc_title}{' '}
                      <span className="font-mono-tabular text-[#64748B]">({rec?.reference || d.record_id})</span>
                    </div>
                    {d.review_notes && (
                      <div className="mt-0.5 text-red-700">
                        <strong>Importer Correction Note:</strong> {d.review_notes}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => openDocumentModal(d, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Open &amp; Fix Document
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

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
                    {supplierName(s.supplier_id)} · {s.vessel || 'Vessel TBD'} · ETA {s.eta ? formatCalendarDate(s.eta) : 'TBD'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleQuickDownloadDraftBL(s)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Draft Excel B/L (.xlsx)
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Multi-Row Upload Custom Documents Form (Supplier Portal Only) */}
      {!isStaff && canUpload && (
        <form onSubmit={handleUploadSubmit} className="rounded-xl border border-[#E2E8F0] bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <div className="flex items-center gap-2">
              <Upload className="h-4 w-4 text-[#1D5CF0]" />
              <h2 className="text-base font-semibold text-[#0F172A]">Upload Custom Documents</h2>
            </div>
            <span className="text-[11px] text-[#64748B]">
              All file types accepted · Max 50 MB per file (500 MB for video)
            </span>
          </div>

          <div className="space-y-3">
            {uploadRows.map((row, rowIndex) => (
              <div
                key={row.id}
                className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]/70 p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#334155]">
                    Document #{rowIndex + 1}
                    {row.files.length > 0 && (
                      <span className="ml-2 font-normal text-[#64748B]">
                        ({row.files.length} {row.files.length === 1 ? 'file' : 'files'} selected)
                      </span>
                    )}
                  </span>
                  {uploadRows.length > 1 && (
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => removeDocumentRow(row.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" /> Remove Row
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <label className="block text-xs font-medium text-[#334155]">
                    Linked Shipment / PO *
                    <select
                      value={row.recordId || linkableRecords[0]?.id || ''}
                      disabled={uploading}
                      onChange={(e) => updateRow(row.id, { recordId: e.target.value })}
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
                      value={row.docCategory}
                      disabled={uploading}
                      onChange={(e) =>
                        updateRow(row.id, {
                          docCategory: e.target.value as CustomDocCategory,
                          customCategoryDescription:
                            e.target.value === 'Other' ? row.customCategoryDescription : '',
                        })
                      }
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
                      value={row.docTitle}
                      disabled={uploading}
                      onChange={(e) => updateRow(row.id, { docTitle: e.target.value })}
                      placeholder="e.g. COO #CN-99281 / Final B/L"
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                    />
                  </label>

                  <label className="block text-xs font-medium text-[#334155]">
                    Select File(s) * (any file type)
                    <input
                      type="file"
                      multiple
                      disabled={uploading}
                      onChange={(e) => {
                        addFilesToRow(row.id, e.target.files);
                        e.currentTarget.value = '';
                      }}
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs file:mr-2 file:rounded file:border-0 file:bg-[#F1F5F9] file:px-2 file:py-1 file:text-xs file:font-medium"
                    />
                  </label>
                </div>

                {row.docCategory === 'Other' && (
                  <label className="block text-xs font-medium text-[#334155]">
                    Custom Document Description * (required for &ldquo;Other&rdquo; category)
                    <input
                      required
                      maxLength={160}
                      disabled={uploading}
                      value={row.customCategoryDescription}
                      onChange={(e) =>
                        updateRow(row.id, { customCategoryDescription: e.target.value })
                      }
                      placeholder="e.g. Battery UN38.3 Test Report, MSDS Sheet, CAD Packaging Drawing"
                      className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                    />
                  </label>
                )}

                {row.files.length > 0 && (
                  <div className="space-y-1.5">
                    {row.files.map((item) => {
                      const isVid = isVideoMime(item.file.type, item.file.name);
                      return (
                        <div
                          key={item.id}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                            item.status === 'success'
                              ? 'border-emerald-200 bg-emerald-50/70'
                              : item.status === 'failed'
                              ? 'border-red-200 bg-red-50/70'
                              : item.status === 'uploading'
                              ? 'border-blue-200 bg-blue-50/60'
                              : 'border-[#E2E8F0] bg-white'
                          }`}
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono-tabular font-medium text-[#0F172A] truncate">
                                {item.file.name}
                              </span>
                              <span className="font-mono-tabular text-[11px] text-[#64748B]">
                                {formatFileSize(item.file.size)}
                                {isVid ? ' · Video' : ''}
                              </span>
                            </div>
                            {item.error && (
                              <div className="text-[11px] font-medium text-red-700">{item.error}</div>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {item.status === 'uploading' && (
                              <span className="font-mono-tabular text-[11px] font-semibold text-[#1D5CF0]">
                                Uploading {item.progressPct}%
                              </span>
                            )}
                            {item.status === 'success' && (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                                <CheckCircle2 className="h-3 w-3" /> Uploaded
                              </span>
                            )}
                            {item.status === 'failed' && (
                              <span className="inline-flex items-center gap-1 rounded bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                                <XCircle className="h-3 w-3" /> Failed
                              </span>
                            )}
                            {item.status === 'pending' && (
                              <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                Ready
                              </span>
                            )}
                            {!uploading && item.status !== 'success' && (
                              <button
                                type="button"
                                onClick={() => removeFileFromRow(row.id, item.id)}
                                title={`Remove ${item.file.name}`}
                                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600 cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>

          {uploadSummary && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                uploadSummary.tone === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : uploadSummary.tone === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {uploadSummary.message}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              disabled={uploading || linkableRecords.length === 0}
              onClick={addAnotherDocumentRow}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 text-[#1D5CF0]" />+ Add Another Document
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {succeededFilesCount > 0 && failedFilesCount > 0 && !uploading && (
                <button
                  type="button"
                  onClick={() => void runBatchUpload(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Retry Failed Files ({failedFilesCount})
                </button>
              )}
              <button
                type="submit"
                disabled={uploading || linkableRecords.length === 0 || pendingOrFailedCount === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                {uploading
                  ? 'Uploading Documents…'
                  : totalStagedFiles > 0
                  ? `Upload All Documents (${pendingOrFailedCount})`
                  : 'Upload All Documents'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by PO number, shipment ref, container no., filename..."
            className="w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 py-2 text-sm"
          />
        </div>

        <select
          value={recordFilter}
          onChange={(e) => setRecordFilter(e.target.value)}
          aria-label="Filter by Purchase Order or Shipment"
          className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] max-w-xs"
        >
          <option value="ALL">All POs &amp; Shipments ({documents.length} docs)</option>
          {purchaseOrders.length > 0 && (
            <optgroup label="Purchase Orders (includes linked shipments)">
              {purchaseOrders.map((po) => {
                const count = docCountByRecordId.get(po.id) || 0;
                return (
                  <option key={po.id} value={po.id}>
                    {po.reference} — {supplierName(po.supplier_id)} ({count} {count === 1 ? 'doc' : 'docs'})
                  </option>
                );
              })}
            </optgroup>
          )}
          {shipments.length > 0 && (
            <optgroup label="Shipments">
              {shipments.map((shp) => {
                const count = docCountByRecordId.get(shp.id) || 0;
                return (
                  <option key={shp.id} value={shp.id}>
                    {shp.reference} — {supplierName(shp.supplier_id)} ({count} {count === 1 ? 'doc' : 'docs'})
                  </option>
                );
              })}
            </optgroup>
          )}
        </select>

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

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155]"
        >
          <option value="ALL">All Review Statuses</option>
          <option value="Uploaded">Pending Review (Uploaded)</option>
          <option value="Corrections Requested">Corrections Requested</option>
          <option value="Approved">Approved</option>
        </select>

        <div className="inline-flex rounded-lg border border-[#CBD5E1] bg-white p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => setViewMode('grouped')}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 cursor-pointer ${
              viewMode === 'grouped' ? 'bg-[#1D5CF0] text-white' : 'text-[#475569] hover:bg-slate-50'
            }`}
          >
            <Layers className="h-3.5 w-3.5" /> By PO / Shipment
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 cursor-pointer ${
              viewMode === 'table' ? 'bg-[#1D5CF0] text-white' : 'text-[#475569] hover:bg-slate-50'
            }`}
          >
            <List className="h-3.5 w-3.5" /> Table
          </button>
        </div>
      </div>

      {/* Active PO / Shipment Filter Banner */}
      {activeFilterRecord && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-[#0F172A]">
            <FolderOpen className="h-4 w-4 text-[#1D5CF0] shrink-0" />
            <span>
              Showing custom documents linked to{' '}
              <strong className="font-mono-tabular">
                {activeFilterRecord.reference} ({activeFilterRecord.kind})
              </strong>
              {' — '}
              {activeFilterRecord.title} ({supplierName(activeFilterRecord.supplier_id)})
            </span>
          </div>
          <div className="flex items-center gap-2">
            {onOpenRecord && (
              <button
                type="button"
                onClick={() => onOpenRecord(activeFilterRecord.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#93C5FD] bg-white px-2.5 py-1 text-xs font-semibold text-[#1D5CF0] hover:bg-blue-50 cursor-pointer"
              >
                Open {activeFilterRecord.kind} <ExternalLink className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setRecordFilter('ALL')}
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#334155] hover:bg-slate-50 cursor-pointer"
            >
              Show All POs &amp; Shipments
            </button>
          </div>
        </div>
      )}

      {/* Documents — Grouped by PO / Shipment View */}
      {viewMode === 'grouped' ? (
        <div className="space-y-4">
          {groupedDocs.map((group) => {
            const rec = group.record;
            const approvedCount = group.docs.filter((d) => d.review_status === 'Approved').length;
            const fixCount = group.docs.filter((d) => d.review_status === 'Corrections Requested').length;
            const pendingCount = group.docs.length - approvedCount - fixCount;

            return (
              <div key={group.key} className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                          rec?.kind === 'PO'
                            ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                            : 'bg-blue-50 text-[#1D5CF0] border border-[#BFDBFE]'
                        }`}
                      >
                        {rec?.kind || 'Record'}
                      </span>
                      {rec && onOpenRecord ? (
                        <button
                          type="button"
                          onClick={() => onOpenRecord(rec.id)}
                          className="inline-flex items-center gap-1 font-mono-tabular text-sm font-bold text-[#0F172A] hover:text-[#1D5CF0] hover:underline cursor-pointer"
                        >
                          {rec.reference}
                          <ExternalLink className="h-3 w-3 text-[#1D5CF0]" />
                        </button>
                      ) : (
                        <span className="font-mono-tabular text-sm font-bold text-[#0F172A]">
                          {rec?.reference || group.key}
                        </span>
                      )}
                      {rec?.title && <span className="text-xs text-[#475569]">· {rec.title}</span>}
                      {rec && (
                        <span className="text-xs font-medium text-[#64748B]">
                          · {supplierName(rec.supplier_id)}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-tabular text-[#64748B]">
                      {group.poIds.length > 0 && (
                        <span className="inline-flex flex-wrap items-center gap-1">
                          <span className="font-sans font-semibold text-[#475569]">Linked PO:</span>
                          {group.poIds.map((poId) => {
                            const poRec = recordById.get(poId);
                            if (!poRec) return null;
                            return onOpenRecord ? (
                              <button
                                key={poId}
                                type="button"
                                onClick={() => onOpenRecord(poId)}
                                className="font-semibold text-[#1D5CF0] hover:underline cursor-pointer"
                              >
                                {poRec.reference}
                              </button>
                            ) : (
                              <span key={poId} className="font-semibold text-[#1D5CF0]">
                                {poRec.reference}
                              </span>
                            );
                          })}
                        </span>
                      )}
                      {group.containerNumbers.length > 0 && (
                        <span>Container: {group.containerNumbers.join(', ')}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1 font-mono-tabular font-semibold text-[#0F172A]">
                      {group.docs.length} {group.docs.length === 1 ? 'doc' : 'docs'}
                    </span>
                    {approvedCount > 0 && (
                      <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800">
                        {approvedCount} Approved
                      </span>
                    )}
                    {pendingCount > 0 && (
                      <span className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-[#334155]">
                        {pendingCount} Pending
                      </span>
                    )}
                    {fixCount > 0 && (
                      <span className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700">
                        {fixCount} Needs Fix
                      </span>
                    )}
                    {rec && onOpenRecord && (
                      <button
                        type="button"
                        onClick={() => onOpenRecord(rec.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-semibold text-[#334155] hover:bg-slate-50 cursor-pointer"
                      >
                        Open {rec.kind}
                      </button>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[13px]">
                    <thead className="bg-white text-[11px] font-semibold text-[#64748B] border-b border-[#F1F5F9]">
                      <tr>
                        <th className="px-4 py-2">Category</th>
                        <th className="px-4 py-2">Title &amp; File</th>
                        <th className="px-4 py-2">Uploaded By</th>
                        <th className="px-4 py-2">Review Status</th>
                        <th className="px-4 py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {group.docs.map((doc) => (
                        <tr key={doc.id} className="hover:bg-slate-50/80">
                          <td className="px-4 py-2.5 font-medium text-[#0F172A] whitespace-nowrap">
                            {renderCategoryCell(doc)}
                          </td>
                          <td className="px-4 py-2.5">
                            <button
                              type="button"
                              onClick={() => openDocumentModal(doc, false)}
                              className="text-left group cursor-pointer"
                            >
                              <div className="font-medium text-[#0F172A] group-hover:text-[#1D5CF0] group-hover:underline">
                                {doc.doc_title}
                              </div>
                              <div className="font-mono-tabular text-xs text-[#64748B]">
                                {doc.filename} · {formatFileSize(doc.size_bytes)}
                              </div>
                            </button>
                          </td>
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
                                onClick={() => openDocumentModal(doc, false)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                              >
                                <Eye className="h-3 w-3" /> Open
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDownloadDoc(doc)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                              >
                                <Download className="h-3 w-3" /> Download
                              </button>
                              {!isStaff && canUpload && doc.review_status === 'Corrections Requested' && (
                                <button
                                  type="button"
                                  onClick={() => openDocumentModal(doc, true)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#1D5CF0] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                                >
                                  <RefreshCw className="h-3 w-3" /> Fix &amp; Re-upload
                                </button>
                              )}
                              {isStaff && doc.review_status !== 'Approved' && (
                                <button
                                  type="button"
                                  onClick={() => onReviewDoc(doc.id, 'Approved')}
                                  className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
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
                                  className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
                                >
                                  Request Fix
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}

          {groupedDocs.length === 0 && (
            <div className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-8 text-center text-sm text-[#64748B]">
              {activeFilterRecord
                ? `No custom documents uploaded yet for ${activeFilterRecord.reference} (${activeFilterRecord.kind}).`
                : isStaff
                ? 'No custom documents match this filter. Supplier uploads and both-party confirmed Draft Excel Bills of Lading will appear here grouped by PO or Shipment.'
                : 'No custom documents uploaded yet. Use the upload form above or confirm a container to auto-generate a Draft Excel B/L.'}
            </div>
          )}
        </div>
      ) : (
        /* Documents Flat Table View */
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
                      {renderCategoryCell(doc)}
                    </td>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => openDocumentModal(doc, false)}
                        className="text-left group cursor-pointer"
                      >
                        <div className="font-medium text-[#0F172A] group-hover:text-[#1D5CF0] group-hover:underline">
                          {doc.doc_title}
                        </div>
                        <div className="font-mono-tabular text-xs text-[#64748B]">
                          {doc.filename} · {formatFileSize(doc.size_bytes)}
                        </div>
                      </button>
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular text-xs space-y-0.5">
                      <div className="font-semibold text-[#0F172A]">
                        {rec && onOpenRecord ? (
                          <button
                            type="button"
                            onClick={() => onOpenRecord(rec.id)}
                            className="inline-flex items-center gap-1 hover:text-[#1D5CF0] hover:underline cursor-pointer"
                          >
                            {rec.reference} ({rec.kind})
                            <ExternalLink className="h-3 w-3 text-[#1D5CF0]" />
                          </button>
                        ) : rec ? (
                          `${rec.reference} (${rec.kind})`
                        ) : (
                          doc.record_id
                        )}
                      </div>
                      {meta && meta.containerNumbers.length > 0 && (
                        <div className="text-[11px] text-[#475569]">
                          Container: {meta.containerNumbers.join(', ')}
                        </div>
                      )}
                      {meta && meta.poIds.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 text-[11px] text-[#1D5CF0]">
                          <span>PO:</span>
                          {meta.poIds.map((poId) => {
                            const poRec = recordById.get(poId);
                            if (!poRec) return null;
                            return onOpenRecord ? (
                              <button
                                key={poId}
                                type="button"
                                onClick={() => onOpenRecord(poId)}
                                className="font-semibold hover:underline cursor-pointer"
                              >
                                {poRec.reference}
                              </button>
                            ) : (
                              <span key={poId}>{poRec.reference}</span>
                            );
                          })}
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
                          onClick={() => openDocumentModal(doc, false)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          <Eye className="h-3 w-3" /> Open
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownloadDoc(doc)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          <Download className="h-3 w-3" /> Download
                        </button>
                        {!isStaff && canUpload && doc.review_status === 'Corrections Requested' && (
                          <button
                            type="button"
                            onClick={() => openDocumentModal(doc, true)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#1D5CF0] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                          >
                            <RefreshCw className="h-3 w-3" /> Fix &amp; Re-upload
                          </button>
                        )}
                        {isStaff && doc.review_status !== 'Approved' && (
                          <button
                            type="button"
                            onClick={() => onReviewDoc(doc.id, 'Approved')}
                            className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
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
                            className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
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
                    {activeFilterRecord
                      ? `No custom documents uploaded yet for ${activeFilterRecord.reference} (${activeFilterRecord.kind}).`
                      : isStaff
                      ? 'No custom documents uploaded by suppliers yet. Supplier uploads and both-party confirmed Draft Excel Bills of Lading will appear here for download and review.'
                      : 'No custom documents uploaded yet. Use the upload form above or confirm a container to auto-generate a Draft Excel B/L.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Document Preview & Supplier Fix / Re-upload Modal */}
      {activeDoc && (() => {
        const rec = recordById.get(activeDoc.record_id);
        const meta = docLinkMeta.get(activeDoc.id);
        const safePreview = Boolean(
          activeDoc.data_url && isSafePreviewableMime(activeDoc.mime_type, activeDoc.filename),
        );
        const lowerMime = (activeDoc.mime_type || '').toLowerCase();
        const isImage = safePreview && lowerMime.startsWith('image/');
        const isVideo = safePreview && lowerMime.startsWith('video/');
        const isPdf = safePreview && (lowerMime === 'application/pdf' || activeDoc.filename.toLowerCase().endsWith('.pdf'));
        const needsFix = activeDoc.review_status === 'Corrections Requested';

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 p-4">
            <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4 shadow-xl">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                    <span className="font-semibold text-[#1D5CF0]">
                      {activeDoc.doc_category}
                      {activeDoc.doc_category === 'Other' && activeDoc.custom_category_description
                        ? ` — ${activeDoc.custom_category_description}`
                        : ''}
                    </span>
                    <span>·</span>
                    <span className="font-mono-tabular font-semibold text-[#0F172A]">
                      {rec ? `${rec.reference} (${rec.kind})` : activeDoc.record_id}
                    </span>
                    <span>·</span>
                    <span>{supplierName(activeDoc.supplier_id)}</span>
                  </div>
                  <h2 className="mt-1 text-lg font-bold text-[#0F172A]">{activeDoc.doc_title}</h2>
                  <div className="mt-0.5 font-mono-tabular text-xs text-[#64748B]">
                    {activeDoc.filename} · {formatFileSize(activeDoc.size_bytes)} · Uploaded by{' '}
                    {activeDoc.uploaded_by} on {formatDateTimeInTimezone(activeDoc.uploaded_at, viewerTimezone)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded px-2.5 py-1 text-xs font-semibold ${
                      activeDoc.review_status === 'Approved'
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : needsFix
                        ? 'bg-red-50 text-red-700 border border-red-200'
                        : 'bg-[#F1F5F9] text-[#334155] border border-[#E2E8F0]'
                    }`}
                  >
                    {activeDoc.review_status}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveDocId(null)}
                    className="rounded-lg border border-[#CBD5E1] p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Linked Container / PO details */}
              {meta && (meta.containerNumbers.length > 0 || meta.poReferences.length > 0) && (
                <div className="flex flex-wrap gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs font-mono-tabular">
                  {meta.containerNumbers.length > 0 && (
                    <span className="text-[#334155]">
                      <strong>Container:</strong> {meta.containerNumbers.join(', ')}
                    </span>
                  )}
                  {meta.poReferences.length > 0 && (
                    <span className="text-[#1D5CF0]">
                      <strong>PO:</strong> {meta.poReferences.join(', ')}
                    </span>
                  )}
                </div>
              )}

              {/* Correction Requested Banner */}
              {needsFix && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 space-y-1 text-xs text-red-900">
                  <div className="flex items-center gap-1.5 font-bold text-red-800">
                    <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
                    Correction Requested by Importer
                  </div>
                  <p className="text-sm font-medium text-red-950">
                    {activeDoc.review_notes || 'Please review and upload a corrected version of this document.'}
                  </p>
                </div>
              )}

              {/* Supplier Fix & Re-upload Form */}
              {!isStaff && canUpload && needsFix && (
                <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/60 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                      <RefreshCw className="h-4 w-4 text-[#1D5CF0]" />
                      Upload Corrected Document Version
                    </div>
                    {!showFixForm && (
                      <button
                        type="button"
                        onClick={() => setShowFixForm(true)}
                        className="rounded-lg bg-[#1D5CF0] px-3 py-1 text-xs font-semibold text-white hover:bg-[#174CD0] cursor-pointer"
                      >
                        Upload Fixed File
                      </button>
                    )}
                  </div>

                  {showFixForm && (
                    <form onSubmit={handleSubmitFixReupload} className="space-y-3 rounded-lg border border-[#CBD5E1] bg-white p-3.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block text-xs font-medium text-[#334155]">
                          Updated Document Title / Ref *
                          <input
                            required
                            value={fixTitle}
                            onChange={(e) => setFixTitle(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs"
                          />
                        </label>
                        <label className="block text-xs font-medium text-[#334155]">
                          Select Corrected File * (any file type · 50 MB / 500 MB video)
                          <input
                            type="file"
                            required
                            onChange={(e) => {
                              setFixFile(e.target.files?.[0] || null);
                              setFixError('');
                            }}
                            className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-2 py-1 text-xs file:mr-2 file:rounded file:border-0 file:bg-[#F1F5F9] file:px-2 file:py-0.5 file:text-xs file:font-medium"
                          />
                        </label>
                      </div>

                      <label className="block text-xs font-medium text-[#334155]">
                        Correction Summary Note (Optional — sent in alert to Importer)
                        <input
                          value={fixNote}
                          onChange={(e) => setFixNote(e.target.value)}
                          placeholder="e.g. Updated consignee address as requested"
                          className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs"
                        />
                      </label>

                      {fixProgressText && (
                        <p className="text-xs font-medium text-[#1D5CF0] font-mono-tabular">{fixProgressText}</p>
                      )}
                      {fixError && <p className="text-xs font-medium text-red-600">{fixError}</p>}

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowFixForm(false)}
                          className="rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-medium text-[#475569] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={fixBusy || !fixFile}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D5CF0] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#174CD0] disabled:opacity-50 cursor-pointer"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          {fixBusy ? fixProgressText || 'Uploading...' : 'Submit Corrected Document'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* Inline Document Preview (Strictly Safe Previewable Types Only; All Others Download-Only) */}
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                {isImage && activeDoc.data_url ? (
                  <AuthorizedImage
                    url={activeDoc.data_url}
                    recordId={activeDoc.record_id}
                    alt={activeDoc.filename}
                    className="max-h-[420px] w-full rounded-lg object-contain bg-white border border-[#E2E8F0]"
                  />
                ) : isVideo && activeDoc.data_url ? (
                  <AuthorizedVideo
                    url={activeDoc.data_url}
                    recordId={activeDoc.record_id}
                    className="max-h-[420px] w-full rounded-lg bg-black border border-[#E2E8F0]"
                  />
                ) : isPdf && activeDoc.data_url ? (
                  <AuthorizedIframe
                    url={activeDoc.data_url}
                    recordId={activeDoc.record_id}
                    title={activeDoc.filename}
                    className="h-[420px] w-full rounded-lg border border-[#E2E8F0] bg-white"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
                    <FileText className="h-10 w-10 text-slate-400" />
                    <div className="text-sm font-semibold text-[#0F172A]">{activeDoc.filename}</div>
                    <p className="max-w-md text-xs text-[#64748B]">
                      {activeDoc.data_url
                        ? 'This file format is served strictly as a download for security and is not rendered in the browser. Click Download File below to save the original file.'
                        : 'This document does not contain embedded preview bytes. Click Download File to save a copy.'}
                    </p>
                  </div>
                )}
              </div>

              {downloadError && (
                <p className="text-xs font-medium text-red-600">{downloadError}</p>
              )}

              {/* Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3">
                <button
                  type="button"
                  onClick={() => void handleDownloadDoc(activeDoc)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> Download File
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  {isStaff && activeDoc.review_status !== 'Approved' && (
                    <button
                      type="button"
                      onClick={() => {
                        onReviewDoc(activeDoc.id, 'Approved');
                        setActiveDocId(null);
                      }}
                      className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                    >
                      Approve Document
                    </button>
                  )}
                  {isStaff && activeDoc.review_status !== 'Corrections Requested' && (
                    <button
                      type="button"
                      onClick={() => {
                        setCorrectionDoc(activeDoc);
                        setCorrectionNote(activeDoc.review_notes || '');
                        setCorrectionError('');
                        setActiveDocId(null);
                      }}
                      className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                    >
                      Request Fix
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveDocId(null)}
                    className="rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Importer Request Correction Modal */}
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
                  className="rounded-lg border border-[#CBD5E1] px-3.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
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
