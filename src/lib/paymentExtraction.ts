import JSZip from 'jszip';
import { formatCentsPlain, parseAmountCents } from './paymentEngine';
import type {
  CurrencyCode,
  PaymentExtractedFields,
  PaymentExtractionStatus,
  PaymentSubmissionType,
} from './types';

export interface PaymentDocumentExtractionResult {
  status: PaymentExtractionStatus;
  summary: string;
  fields: PaymentExtractedFields;
  detectedType?: PaymentSubmissionType;
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function toIsoDate(raw: string): string | undefined {
  const s = String(raw || '').trim();
  if (!s) return undefined;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(s);
  if (m) {
    const mm = Number(m[2]);
    const dd = Number(m[3]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${m[1]}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY (NZ/international default; if first > 12 it's definitely DD)
  m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/.exec(s);
  if (m) {
    const p1 = Number(m[1]);
    const p2 = Number(m[2]);
    const dd = p1 <= 12 && p2 > 12 ? p2 : p1;
    const mm = p1 <= 12 && p2 > 12 ? p1 : p2;
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${m[3]}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  // DD Mon YYYY (e.g. 15 Dec 2026)
  m = /\b(\d{1,2})\s+([A-Za-z]{3,9})[,\s]+(20\d{2})\b/.exec(s);
  if (m) {
    const mon = MONTH_MAP[m[2].toLowerCase()];
    const dd = Number(m[1]);
    if (mon && dd >= 1 && dd <= 31) {
      return `${m[3]}-${mon}-${String(dd).padStart(2, '0')}`;
    }
  }

  // Mon DD, YYYY (e.g. Dec 15, 2026)
  m = /\b([A-Za-z]{3,9})\s+(\d{1,2})[,\s]+(20\d{2})\b/.exec(s);
  if (m) {
    const mon = MONTH_MAP[m[1].toLowerCase()];
    const dd = Number(m[2]);
    if (mon && dd >= 1 && dd <= 31) {
      return `${m[3]}-${mon}-${String(dd).padStart(2, '0')}`;
    }
  }

  return undefined;
}

function normalizeExtractedAmount(raw: string): string | undefined {
  const cleaned = String(raw || '')
    .replace(/[^\d.,]/g, '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned || !/^\d+(\.\d{1,2})?$/.test(cleaned)) return undefined;
  const cents = parseAmountCents(cleaned);
  if (cents <= 0n) return undefined;
  return formatCentsPlain(cents);
}

/**
 * Parses invoice or payment/receipt metadata from extracted plain text and filename.
 * Pure & deterministic so it can be unit tested directly.
 */
export function parsePaymentFieldsFromText(
  text: string,
  filename = '',
): PaymentDocumentExtractionResult {
  const combined = `${text || ''}\n${filename || ''}`;
  const body = String(text || '');
  const fields: PaymentExtractedFields = {};

  // Detect document type hint
  let detectedType: PaymentSubmissionType | undefined;
  if (/\b(remittance|wire\s*transfer|payment\s*receipt|tt\s*slip|bank\s*receipt|amount\s*paid|paid\s*on)\b/i.test(combined)) {
    detectedType = 'payment_receipt';
  } else if (/\b(commercial\s*invoice|proforma\s*invoice|tax\s*invoice|invoice\s*(no|number|#)|due\s*date)\b/i.test(combined)) {
    detectedType = 'invoice';
  }

  // PO reference (e.g., PO-2026-163, PO# 2026-163, Purchase Order: PO-2026-163)
  const poPatterns = [
    /\b(PO[-_/]?\d{4}[-_/]?\d{2,6}[A-Z0-9-]*)\b/i,
    /(?:purchase\s*order|po\s*(?:no\.?|number|#|ref\.?))\s*[:#-]?\s*([A-Z0-9][A-Z0-9/_-]{2,32})/i,
  ];
  for (const re of poPatterns) {
    const m = re.exec(combined);
    if (m && m[1]) {
      fields.po_ref = m[1].trim().toUpperCase();
      break;
    }
  }

  // Invoice or Payment Reference
  const refPatterns = [
    /(?:invoice\s*(?:no\.?|number|#|ref\.?)|inv\s*(?:no\.?|#))\s*[:#-]?\s*([A-Z0-9][A-Z0-9/_-]{2,40})/i,
    /(?:payment\s*(?:ref\.?|reference|no\.?|id)|wire\s*(?:ref\.?|reference)|tt\s*(?:ref\.?|no\.?)|receipt\s*(?:no\.?|ref\.?))\s*[:#-]?\s*([A-Z0-9][A-Z0-9/_-]{2,40})/i,
    /\b((?:INV|CI|PI|PAY|TT|RCPT|WIRE)[-_]\d{4}[-_][A-Z0-9-]{2,20})\b/i,
  ];
  for (const re of refPatterns) {
    const m = re.exec(combined);
    if (m && m[1] && m[1].trim().toUpperCase() !== fields.po_ref) {
      fields.reference = m[1].trim().toUpperCase();
      break;
    }
  }

  // Currency
  if (/\bNZD\b|NZ\$/i.test(combined)) {
    fields.currency = 'NZD';
  } else if (/\bCNY\b|\bRMB\b|¥|CN¥/i.test(combined)) {
    fields.currency = 'CNY';
  } else if (/\bUSD\b|US\$|\$/i.test(combined)) {
    fields.currency = 'USD';
  }

  // Amount (prioritize labeled totals / paid amounts over arbitrary numbers)
  const amountPatterns = [
    /(?:grand\s*total|invoice\s*total|total\s*due|balance\s*due|total\s*amount|amount\s*paid|payment\s*amount|remittance\s*amount|net\s*payable|amount)\s*[:=-]?\s*(?:USD|NZD|CNY|RMB|US\$|NZ\$|\$|¥)?\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.\d{1,2})|[0-9]+(?:\.\d{1,2})?)/i,
    /\b(?:USD|NZD|CNY|RMB)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.\d{1,2})|[0-9]+(?:\.\d{1,2}))\b/i,
  ];
  for (const re of amountPatterns) {
    const m = re.exec(body);
    if (m && m[1]) {
      const normalized = normalizeExtractedAmount(m[1]);
      if (normalized) {
        fields.amount = normalized;
        break;
      }
    }
  }

  // Payment method
  if (/\b(?:tt|telegraphic|wire\s*transfer|swift)\b/i.test(body)) {
    fields.payment_method = 'TT Wire Transfer';
  } else if (/\b(?:letter\s*of\s*credit|l\/c)\b/i.test(body)) {
    fields.payment_method = 'Letter of Credit (L/C)';
  } else if (/\bcredit\s*note\b/i.test(body)) {
    fields.payment_method = 'Credit Note Offset';
  }

  // Dates (labeled first)
  const invDateMatch = /(?:invoice\s*date|issue\s*date|dated)\s*[:=-]?\s*([0-9A-Za-z,/\-. ]{6,24})/i.exec(body);
  if (invDateMatch) {
    fields.invoice_date = toIsoDate(invDateMatch[1]);
  }
  const dueDateMatch = /(?:due\s*date|payment\s*due|payable\s*by|maturity\s*date)\s*[:=-]?\s*([0-9A-Za-z,/\-. ]{6,24})/i.exec(body);
  if (dueDateMatch) {
    fields.due_date = toIsoDate(dueDateMatch[1]);
  }
  const payDateMatch = /(?:payment\s*date|paid\s*on|value\s*date|transfer\s*date|remittance\s*date)\s*[:=-]?\s*([0-9A-Za-z,/\-. ]{6,24})/i.exec(body);
  if (payDateMatch) {
    fields.payment_date = toIsoDate(payDateMatch[1]);
  }

  const extractedKeys = Object.entries(fields)
    .filter(([, v]) => Boolean(v))
    .map(([k]) => k);

  if (extractedKeys.length >= 3) {
    return {
      status: 'extracted',
      summary: `Auto-extracted ${extractedKeys.length} fields (${extractedKeys.join(', ')}). Review and edit before submitting.`,
      fields,
      detectedType,
    };
  }
  if (extractedKeys.length > 0) {
    return {
      status: 'partial',
      summary: `Partially extracted ${extractedKeys.join(', ')}. Complete remaining fields manually before submitting.`,
      fields,
      detectedType,
    };
  }
  return {
    status: 'manual_required',
    summary: 'Automatic extraction could not read fields from this file. Enter the details manually below.',
    fields,
    detectedType,
  };
}

/**
 * Safely extracts text tokens from uncompressed/text-layer PDF bytes without external PDF parsers.
 * Scanned/image-only PDFs gracefully yield an empty string and trigger manual entry.
 */
function extractTextFromPdfBytes(bytes: Uint8Array): string {
  // Decode Latin-1 safely for scanning ASCII text operators
  const maxScan = Math.min(bytes.byteLength, 2 * 1024 * 1024);
  let latin = '';
  const step = 0x8000;
  for (let i = 0; i < maxScan; i += step) {
    const chunk = bytes.subarray(i, Math.min(i + step, maxScan));
    latin += String.fromCharCode(...chunk);
  }

  const parts: string[] = [];
  // Match literal text strings inside PDF text showing operators: (text) Tj or [(t1) -10 (t2)] TJ
  const tjRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = tjRe.exec(latin)) !== null) {
    const cleaned = m[1]
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\\([()\\])/g, '$1')
      .trim();
    if (cleaned) parts.push(cleaned);
    if (parts.length > 2000) break;
  }

  const tjArrayRe = /\[([^\]]{1,2000})\]\s*TJ/g;
  while ((m = tjArrayRe.exec(latin)) !== null) {
    const inner = m[1];
    const litRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let lm: RegExpExecArray | null;
    const row: string[] = [];
    while ((lm = litRe.exec(inner)) !== null) {
      row.push(lm[1].replace(/\\([()\\])/g, '$1'));
    }
    if (row.length) parts.push(row.join(''));
    if (parts.length > 2500) break;
  }

  if (parts.length > 0) {
    return parts.join('\n');
  }

  // Fallback for plain ASCII text embedded directly in simple/generated PDFs
  const printableRuns = latin.match(/[A-Za-z0-9][A-Za-z0-9 :/#.,$-]{4,120}/g) || [];
  const filtered = printableRuns.filter(
    (line) => !/^(?:endobj|endstream|stream|xref|trailer|startxref|\/Type|\/Font|\/Filter|\/Length)/i.test(line.trim()),
  );
  return filtered.slice(0, 400).join('\n');
}

function stripXmlTags(xml: string): string {
  return xml
    .replace(/<\/(?:w:p|row|tr|si|t|p|div)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

async function extractTextFromDocxOrXlsx(file: File, ext: '.docx' | '.xlsx'): Promise<string> {
  try {
    const buf = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const chunks: string[] = [];

    if (ext === '.docx') {
      const docFile = zip.file('word/document.xml');
      if (docFile) {
        chunks.push(stripXmlTags(await docFile.async('text')));
      }
      for (const name of Object.keys(zip.files)) {
        if (/^word\/(?:header|footer)\d*\.xml$/i.test(name)) {
          chunks.push(stripXmlTags(await zip.files[name].async('text')));
        }
      }
    } else {
      const shared = zip.file('xl/sharedStrings.xml');
      if (shared) {
        chunks.push(stripXmlTags(await shared.async('text')));
      }
      for (const name of Object.keys(zip.files)) {
        if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(name)) {
          chunks.push(stripXmlTags(await zip.files[name].async('text')));
        }
      }
    }
    return chunks.join('\n').slice(0, 60_000);
  } catch {
    return '';
  }
}

/**
 * Extracts invoice/receipt fields from uploaded File objects where supported:
 *  - CSV / TXT (plain text)
 *  - DOCX / XLSX (Office Open XML via JSZip)
 *  - Text-layer PDF (embedded PDF text extraction)
 * For images, scanned PDFs, legacy binary .doc/.xls, or .zip archives, checks filename hints
 * and clearly signals manual entry when readable text isn't available.
 */
export async function extractPaymentFieldsFromFile(
  file: File,
): Promise<PaymentDocumentExtractionResult> {
  const lower = (file.name || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();

  try {
    if (lower.endsWith('.csv') || lower.endsWith('.txt') || mime === 'text/csv' || mime === 'text/plain') {
      const raw = (await file.text()).slice(0, 60_000);
      return parsePaymentFieldsFromText(raw, file.name);
    }

    if (lower.endsWith('.docx')) {
      const text = await extractTextFromDocxOrXlsx(file, '.docx');
      return parsePaymentFieldsFromText(text, file.name);
    }

    if (lower.endsWith('.xlsx')) {
      const text = await extractTextFromDocxOrXlsx(file, '.xlsx');
      return parsePaymentFieldsFromText(text, file.name);
    }

    if (lower.endsWith('.pdf') || mime === 'application/pdf') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const text = extractTextFromPdfBytes(bytes);
      const parsed = parsePaymentFieldsFromText(text, file.name);
      if (parsed.status === 'manual_required') {
        return {
          ...parsed,
          summary:
            'Scanned or compressed PDF could not be auto-extracted. Enter invoice/receipt fields manually below.',
        };
      }
      return parsed;
    }

    // Images, ZIPs, legacy .doc/.xls: check filename hints only and mark manual entry if incomplete
    const filenameOnly = parsePaymentFieldsFromText('', file.name);
    if (filenameOnly.status === 'manual_required') {
      return {
        ...filenameOnly,
        summary: `Auto-extraction is not available for ${file.name} (${mime || 'binary format'}). Enter invoice/receipt fields manually below.`,
      };
    }
    return {
      status: 'partial',
      summary: `Prefilled reference hints from filename (${file.name}). Complete amount and dates manually below.`,
      fields: filenameOnly.fields,
      detectedType: filenameOnly.detectedType,
    };
  } catch {
    return {
      status: 'manual_required',
      summary: 'Document could not be read automatically. Enter invoice/receipt fields manually below.',
      fields: {},
    };
  }
}
