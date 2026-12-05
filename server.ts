import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');
const UPLOAD_TMP_DIR = path.resolve(UPLOAD_DIR, '.tmp');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });

// Load Firebase project ID & Firestore database ID from firebase-applet-config.json
let FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || '';
let FIRESTORE_DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || '(default)';
try {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (!FIREBASE_PROJECT_ID && typeof parsed.projectId === 'string') {
      FIREBASE_PROJECT_ID = parsed.projectId;
    }
    if (typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()) {
      FIRESTORE_DATABASE_ID = parsed.firestoreDatabaseId.trim();
    }
  }
} catch {
  // Handled at token verification time if unset
}

const BOOTSTRAP_ADMIN_EMAIL = 'patelbiren131095@gmail.com';

// Persist HMAC secret on disk if FILE_SIGNING_SECRET is not provided via env,
// so signed URLs remain consistent across dev server restarts within the container.
function loadOrCreateSigningSecret(): string {
  if (process.env.FILE_SIGNING_SECRET && process.env.FILE_SIGNING_SECRET.trim().length >= 16) {
    return process.env.FILE_SIGNING_SECRET.trim();
  }
  const secretPath = path.resolve(UPLOAD_DIR, '.signing_secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const created = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretPath, created, { mode: 0o600 });
    return created;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const FILE_SIGNING_SECRET = loadOrCreateSigningSecret();

const MAX_NON_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_VIDEO_BYTES = 500 * 1024 * 1024; // 500 MB
const MAX_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB per chunk
const SIGNED_URL_TTL_MS = 20 * 60 * 1000; // 20 minutes
const UPLOAD_SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const PROFILE_CACHE_TTL_MS = 30 * 1000; // 30 seconds

// Only strictly safe, non-scriptable formats may be rendered inline.
// Every other file type (including HTML, SVG, JS, XML, Office docs, archives, binaries)
// is ALWAYS served with Content-Type: application/octet-stream and Content-Disposition: attachment.
const SAFE_INLINE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
]);

const BLOCKED_EXTENSIONS_GENERAL = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.svgz',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.php',
  '.asp',
  '.aspx',
  '.jsp',
  '.sh',
  '.bash',
  '.bat',
  '.cmd',
  '.ps1',
  '.exe',
  '.dll',
  '.msi',
  '.scr',
  '.com',
  '.jar',
  '.xml',
  '.xsl',
  '.xslt',
  '.swf',
]);

const BLOCKED_MIMES_GENERAL = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-javascript',
  'application/x-msdownload',
  'application/x-sh',
  'application/x-executable',
  'text/xml',
  'application/xml',
]);

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

interface UploadSession {
  uploadId: string;
  fileId: string;
  ownerUid: string;
  supplierId: string | null;
  recordId: string | null;
  scope: string;
  filename: string;
  mimeType: string;
  totalSize: number;
  receivedBytes: number;
  tmpPath: string;
  createdAt: number;
}

interface StoredFileMeta {
  fileId: string;
  ownerUid: string;
  supplierId?: string | null;
  recordId?: string | null;
  scope?: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

interface AuthedFirebaseUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
  idToken: string;
}

interface CallerProfile {
  uid: string;
  email?: string;
  approved: boolean;
  isStaff: boolean;
  isSupplier: boolean;
  supplierId: string | null;
  teamRole: string;
  fetchedAt: number;
}

const activeUploadSessions = new Map<string, UploadSession>();
const callerProfileCache = new Map<string, CallerProfile>();

// =============================================================================
// FIREBASE ID TOKEN VERIFICATION (RS256 via Google Public x509 Certs)
// =============================================================================

let cachedCerts: Record<string, string> = {};
let cachedCertsExpiry = 0;

async function getGoogleFirebaseCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCertsExpiry > now && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
  );
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase public keys (${resp.status})`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  cachedCertsExpiry = now + ttlSec * 1000;
  return cachedCerts;
}

function base64UrlDecode(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

async function verifyFirebaseIdToken(token: string): Promise<AuthedFirebaseUser | null> {
  if (!token || !FIREBASE_PROJECT_ID) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || payload.sub.length > 128) return null;
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    let certs = await getGoogleFirebaseCerts();
    let pem = certs[header.kid];
    if (!pem) {
      cachedCertsExpiry = 0;
      certs = await getGoogleFirebaseCerts();
      pem = certs[header.kid];
    }
    if (!pem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const sig = base64UrlDecode(parts[2]);
    if (!verifier.verify(pem, sig)) return null;

    return {
      uid: payload.sub,
      email: payload.email,
      emailVerified: Boolean(payload.email_verified),
      idToken: token,
    };
  } catch {
    return null;
  }
}

function extractBearerToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim() || null;
}

async function authenticateRequest(req: express.Request): Promise<AuthedFirebaseUser | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  return verifyFirebaseIdToken(token);
}

// =============================================================================
// FIRESTORE-BACKED PROFILE & TENANT AUTHORIZATION (USING CALLER BEARER TOKEN)
// =============================================================================

function readFirestoreStringField(fields: Record<string, unknown> | undefined, key: string): string {
  const raw = fields?.[key] as { stringValue?: string } | undefined;
  return typeof raw?.stringValue === 'string' ? raw.stringValue : '';
}

async function fetchCallerProfile(user: AuthedFirebaseUser): Promise<CallerProfile> {
  const cached = callerProfileCache.get(user.uid);
  if (cached && Date.now() - cached.fetchedAt < PROFILE_CACHE_TTL_MS) {
    return cached;
  }

  if (user.emailVerified && (user.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) {
    const adminProfile: CallerProfile = {
      uid: user.uid,
      email: user.email,
      approved: true,
      isStaff: true,
      isSupplier: false,
      supplierId: null,
      teamRole: 'admin',
      fetchedAt: Date.now(),
    };
    callerProfileCache.set(user.uid, adminProfile);
    return adminProfile;
  }

  const deniedProfile: CallerProfile = {
    uid: user.uid,
    email: user.email,
    approved: false,
    isStaff: false,
    isSupplier: false,
    supplierId: null,
    teamRole: '',
    fetchedAt: Date.now(),
  };

  if (!user.emailVerified || !FIREBASE_PROJECT_ID) {
    return deniedProfile;
  }

  try {
    const dbName = encodeURIComponent(FIRESTORE_DATABASE_ID);
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID,
    )}/databases/${dbName}/documents/profiles/${encodeURIComponent(user.uid)}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${user.idToken}` },
    });
    if (!resp.ok) {
      return deniedProfile;
    }
    const docJson = (await resp.json()) as { fields?: Record<string, unknown> };
    const role = readFirestoreStringField(docJson.fields, 'role');
    const approvalStatus = readFirestoreStringField(docJson.fields, 'approval_status');
    const supplierIdRaw = readFirestoreStringField(docJson.fields, 'supplier_id');
    const teamRole = readFirestoreStringField(docJson.fields, 'team_role');
    const approved = approvalStatus === 'approved';
    const isStaff = approved && (role === 'importer' || role === 'employee');
    const isSupplier = approved && role === 'supplier' && Boolean(supplierIdRaw);

    const profile: CallerProfile = {
      uid: user.uid,
      email: user.email,
      approved: isStaff || isSupplier,
      isStaff,
      isSupplier,
      supplierId: isSupplier ? supplierIdRaw : null,
      teamRole,
      fetchedAt: Date.now(),
    };
    callerProfileCache.set(user.uid, profile);
    return profile;
  } catch {
    return deniedProfile;
  }
}

/**
 * Verifies via Firestore REST (using the caller's own Bearer token, so Firestore security
 * rules enforce supplier_id isolation) whether the caller can read a record that references
 * the given fileId. Used for legacy attachments that predate supplierId metadata stamping.
 */
async function verifySupplierRecordReferencesFile(
  user: AuthedFirebaseUser,
  supplierId: string,
  recordId: string,
  fileId: string,
): Promise<boolean> {
  if (!SAFE_ID_RE.test(recordId) || !FIREBASE_PROJECT_ID) return false;
  try {
    const dbName = encodeURIComponent(FIRESTORE_DATABASE_ID);
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID,
    )}/databases/${dbName}/documents/records/${encodeURIComponent(recordId)}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${user.idToken}` },
    });
    if (!resp.ok) return false;
    const rawText = await resp.text();
    const parsed = JSON.parse(rawText) as { fields?: Record<string, unknown> };
    const docSupplierId = readFirestoreStringField(parsed.fields, 'supplier_id');
    if (docSupplierId !== supplierId) return false;
    return rawText.includes(`/api/uploads/${fileId}`);
  } catch {
    return false;
  }
}

/**
 * Enforces private attachment authorization:
 *  - Approved Importer staff: authorized for all workspace files.
 *  - Approved Supplier: authorized ONLY if meta.supplierId === caller.supplierId,
 *    OR (for legacy files without meta.supplierId) if caller owns the upload OR
 *    Firestore confirms an authorized record for caller.supplierId references this fileId.
 *  - All other suppliers / unapproved users: DENIED.
 */
async function canCallerAccessFile(
  user: AuthedFirebaseUser,
  caller: CallerProfile,
  meta: StoredFileMeta,
  contextRecordId?: string | null,
): Promise<boolean> {
  if (!caller.approved) return false;
  if (caller.isStaff) return true;
  if (!caller.isSupplier || !caller.supplierId) return false;

  if (meta.supplierId && meta.supplierId === caller.supplierId) {
    return true;
  }

  // Uploader themselves may access their own upload
  if (meta.ownerUid && meta.ownerUid === caller.uid) {
    return true;
  }

  // If the file is referenced by an authorized record belonging to caller.supplierId
  // (e.g., legacy file without supplierId, or uploaded on a new RFQ before switching the supplier dropdown),
  // Firestore rules verify ownership on the record itself before granting access.
  const candidateRecordId =
    (contextRecordId && SAFE_ID_RE.test(contextRecordId) ? contextRecordId : null) ||
    (meta.recordId && SAFE_ID_RE.test(meta.recordId) ? meta.recordId : null);

  if (candidateRecordId) {
    const matched = await verifySupplierRecordReferencesFile(
      user,
      caller.supplierId,
      candidateRecordId,
      meta.fileId,
    );
    if (matched) {
      // Backfill supplierId & recordId in metadata for fast future authorization checks
      try {
        const metaPath = resolveSafeUploadPath(`${meta.fileId}.json`);
        if (metaPath && fs.existsSync(metaPath)) {
          const updated: StoredFileMeta = {
            ...meta,
            supplierId: caller.supplierId,
            recordId: meta.recordId || candidateRecordId,
          };
          fs.writeFileSync(metaPath, JSON.stringify(updated));
        }
      } catch {
        // Non-fatal metadata backfill error
      }
      return true;
    }
  }

  return false;
}

// =============================================================================
// SIGNED MEDIA URL TOKENS (HMAC-SHA256, USER-BOUND, SHORT-LIVED)
// =============================================================================

function signFileToken(fileId: string, uid: string, expMs: number): string {
  const mac = crypto
    .createHmac('sha256', FILE_SIGNING_SECRET)
    .update(`${fileId}:${uid}:${expMs}`)
    .digest('base64url');
  return `${expMs}.${uid}.${mac}`;
}

function verifyFileToken(fileId: string, token: string): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, uid, mac] = parts;
  if (!expStr || !uid || !mac) return false;
  const expMs = Number(expStr);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return false;
  const expected = crypto
    .createHmac('sha256', FILE_SIGNING_SECRET)
    .update(`${fileId}:${uid}:${expMs}`)
    .digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// =============================================================================
// UPLOAD PATH & FILENAME VALIDATION HELPERS
// =============================================================================

const FILE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveSafeUploadPath(filename: string): string | null {
  const candidate = path.resolve(UPLOAD_DIR, filename);
  if (!candidate.startsWith(UPLOAD_DIR + path.sep)) return null;
  return candidate;
}

function sanitizeDownloadFilename(name: string): string {
  const base = path.basename(String(name || 'attachment')).replace(/[\r\n"\\<>|:*?]/g, '_').trim();
  return (base || 'attachment').slice(0, 180);
}

function formatContentDisposition(disposition: 'inline' | 'attachment', filename: string): string {
  const clean = sanitizeDownloadFilename(filename);
  const asciiFallback = clean.replace(/[^\x20-\x7E]/g, '_') || 'attachment';
  const encoded = encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function validateUploadMetadata(
  filename: string,
  mimeType: string,
  totalSize: number,
  allowAllTypes: boolean,
): string | null {
  const cleanName = sanitizeDownloadFilename(filename);
  const ext = path.extname(cleanName).toLowerCase();
  const normalizedMime = String(mimeType || 'application/octet-stream').toLowerCase().trim();

  if (!allowAllTypes) {
    if (BLOCKED_EXTENSIONS_GENERAL.has(ext) || BLOCKED_MIMES_GENERAL.has(normalizedMime)) {
      return `Unsupported or unsafe file type (${ext || normalizedMime}). Upload images, PDF, Excel, Word, CSV, or video files.`;
    }
  }

  const isVideo = normalizedMime.startsWith('video/');
  const limit = isVideo ? MAX_VIDEO_BYTES : MAX_NON_VIDEO_BYTES;
  if (!Number.isFinite(totalSize) || totalSize < 0) {
    return 'Invalid file size.';
  }
  if (totalSize > limit) {
    return isVideo
      ? 'Video file exceeds the 500 MB limit.'
      : 'File exceeds the 50 MB limit for non-video attachments.';
  }
  return null;
}

function cleanupExpiredUploadSessions() {
  const now = Date.now();
  for (const [id, session] of activeUploadSessions.entries()) {
    if (now - session.createdAt > UPLOAD_SESSION_TTL_MS) {
      activeUploadSessions.delete(id);
      try {
        if (fs.existsSync(session.tmpPath)) fs.unlinkSync(session.tmpPath);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

setInterval(cleanupExpiredUploadSessions, 15 * 60 * 1000).unref();

// =============================================================================
// EXPRESS APP & ROUTES
// =============================================================================

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'supplyflow-backend' });
  });

  // 1. Initiate chunked upload (requires verified + approved Firebase profile)
  app.post('/api/uploads/init', express.json({ limit: '16kb' }), async (req, res) => {
    const user = await authenticateRequest(req);
    if (!user || !user.emailVerified) {
      res.status(401).json({ error: 'Authentication with a verified account is required.' });
      return;
    }
    const caller = await fetchCallerProfile(user);
    if (!caller.approved) {
      res.status(403).json({ error: 'An approved SupplyFlow account is required to upload files.' });
      return;
    }

    const { filename, mimeType, totalSize, supplierId, recordId, scope, allowAllTypes } = req.body || {};
    const allowAll = Boolean(allowAllTypes);
    const validationErr = validateUploadMetadata(
      String(filename || ''),
      String(mimeType || 'application/octet-stream'),
      Number(totalSize),
      allowAll,
    );
    if (validationErr) {
      res.status(400).json({ error: validationErr });
      return;
    }

    // Suppliers are ALWAYS locked to their own supplier_id; staff may specify target supplierId
    const boundSupplierId = caller.isSupplier
      ? caller.supplierId
      : typeof supplierId === 'string' && SAFE_ID_RE.test(supplierId.trim())
      ? supplierId.trim()
      : null;
    const boundRecordId =
      typeof recordId === 'string' && SAFE_ID_RE.test(recordId.trim()) ? recordId.trim() : null;
    const boundScope = typeof scope === 'string' ? scope.slice(0, 40) : 'general';

    const uploadId = crypto.randomUUID();
    const fileId = crypto.randomUUID();
    const tmpPath = path.resolve(UPLOAD_TMP_DIR, `${uploadId}.part`);
    if (!tmpPath.startsWith(UPLOAD_TMP_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid upload path.' });
      return;
    }

    fs.writeFileSync(tmpPath, Buffer.alloc(0));
    activeUploadSessions.set(uploadId, {
      uploadId,
      fileId,
      ownerUid: user.uid,
      supplierId: boundSupplierId,
      recordId: boundRecordId,
      scope: boundScope,
      filename: sanitizeDownloadFilename(String(filename || 'attachment')),
      mimeType: String(mimeType || 'application/octet-stream').slice(0, 120),
      totalSize: Number(totalSize),
      receivedBytes: 0,
      tmpPath,
      createdAt: Date.now(),
    });

    res.json({ uploadId, fileId, chunkSize: MAX_CHUNK_BYTES });
  });

  // 2. Append binary chunk to upload session
  app.post(
    '/api/uploads/chunk/:uploadId',
    express.raw({ type: 'application/octet-stream', limit: '3mb' }),
    async (req, res) => {
      const user = await authenticateRequest(req);
      if (!user || !user.emailVerified) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const uploadId = String(req.params.uploadId || '');
      const session = activeUploadSessions.get(uploadId);
      if (!session || session.ownerUid !== user.uid) {
        res.status(404).json({ error: 'Upload session not found or expired.' });
        return;
      }

      const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (chunk.length === 0) {
        res.status(400).json({ error: 'Empty chunk received.' });
        return;
      }
      if (chunk.length > MAX_CHUNK_BYTES + 1024) {
        res.status(413).json({ error: 'Chunk exceeds maximum chunk size.' });
        return;
      }

      const nextReceived = session.receivedBytes + chunk.length;
      const limit = session.mimeType.startsWith('video/') ? MAX_VIDEO_BYTES : MAX_NON_VIDEO_BYTES;
      if (nextReceived > limit || nextReceived > session.totalSize + 1024) {
        activeUploadSessions.delete(uploadId);
        try {
          if (fs.existsSync(session.tmpPath)) fs.unlinkSync(session.tmpPath);
        } catch {
          // Ignore cleanup failure
        }
        res.status(413).json({ error: 'Upload size exceeded declared file size or server limit.' });
        return;
      }

      fs.appendFileSync(session.tmpPath, chunk);
      session.receivedBytes = nextReceived;
      res.json({ receivedBytes: session.receivedBytes, totalSize: session.totalSize });
    },
  );

  // 3. Finalize chunked upload
  app.post('/api/uploads/complete/:uploadId', express.json({ limit: '4kb' }), async (req, res) => {
    const user = await authenticateRequest(req);
    if (!user || !user.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const uploadId = String(req.params.uploadId || '');
    const session = activeUploadSessions.get(uploadId);
    if (!session || session.ownerUid !== user.uid) {
      res.status(404).json({ error: 'Upload session not found or expired.' });
      return;
    }

    const binPath = resolveSafeUploadPath(`${session.fileId}.bin`);
    const metaPath = resolveSafeUploadPath(`${session.fileId}.json`);
    if (!binPath || !metaPath) {
      res.status(400).json({ error: 'Invalid destination path.' });
      return;
    }

    try {
      fs.renameSync(session.tmpPath, binPath);
      const stat = fs.statSync(binPath);
      const meta: StoredFileMeta = {
        fileId: session.fileId,
        ownerUid: session.ownerUid,
        supplierId: session.supplierId,
        recordId: session.recordId,
        scope: session.scope,
        filename: session.filename,
        mimeType: session.mimeType,
        sizeBytes: stat.size,
        createdAt: new Date().toISOString(),
      };
      fs.writeFileSync(metaPath, JSON.stringify(meta));
      activeUploadSessions.delete(uploadId);

      res.json({
        fileId: meta.fileId,
        url: `/api/uploads/${meta.fileId}`,
        filename: meta.filename,
        mimeType: meta.mimeType,
        sizeBytes: meta.sizeBytes,
      });
    } catch {
      res.status(500).json({ error: 'Failed to finalize uploaded file.' });
    }
  });

  // 3b. Bind uploaded disk files to their saved recordId & final supplierId
  app.post('/api/uploads/bind', express.json({ limit: '16kb' }), async (req, res) => {
    const user = await authenticateRequest(req);
    if (!user || !user.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const caller = await fetchCallerProfile(user);
    if (!caller.approved) {
      res.status(403).json({ error: 'Approved account required.' });
      return;
    }

    const rawIds: unknown[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds.slice(0, 50) : [];
    const targetRecordId =
      typeof req.body?.recordId === 'string' && SAFE_ID_RE.test(req.body.recordId.trim())
        ? req.body.recordId.trim()
        : null;
    const requestedSupplierId =
      typeof req.body?.supplierId === 'string' && SAFE_ID_RE.test(req.body.supplierId.trim())
        ? req.body.supplierId.trim()
        : null;
    const boundSupplierId = caller.isSupplier ? caller.supplierId : requestedSupplierId;

    const updatedIds: string[] = [];
    for (const raw of rawIds) {
      const fileId = String(raw || '').trim();
      if (!FILE_ID_RE.test(fileId)) continue;
      const metaPath = resolveSafeUploadPath(`${fileId}.json`);
      if (!metaPath || !fs.existsSync(metaPath)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as StoredFileMeta;
        if (!caller.isStaff && meta.ownerUid !== user.uid) continue;
        const nextMeta: StoredFileMeta = {
          ...meta,
          recordId: targetRecordId || meta.recordId || null,
          supplierId: boundSupplierId || meta.supplierId || null,
        };
        fs.writeFileSync(metaPath, JSON.stringify(nextMeta));
        updatedIds.push(fileId);
      } catch {
        // Ignore individual file bind errors
      }
    }

    res.json({ updated: updatedIds });
  });

  // 4. Issue short-lived signed URLs ONLY for files the caller is authorized to access
  app.post('/api/uploads/sign', express.json({ limit: '16kb' }), async (req, res) => {
    const user = await authenticateRequest(req);
    if (!user || !user.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const caller = await fetchCallerProfile(user);
    if (!caller.approved) {
      res.status(403).json({ error: 'Approved account required.' });
      return;
    }

    const rawIds: unknown[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds.slice(0, 50) : [];
    const contextRecordId =
      typeof req.body?.recordId === 'string' && SAFE_ID_RE.test(req.body.recordId.trim())
        ? req.body.recordId.trim()
        : null;
    const forceDownload = Boolean(req.body?.download);
    const expMs = Date.now() + SIGNED_URL_TTL_MS;
    const urls: Record<string, string> = {};
    const denied: string[] = [];
    const missing: string[] = [];

    for (const raw of rawIds) {
      const fileId = String(raw || '').trim();
      if (!FILE_ID_RE.test(fileId)) continue;
      const binPath = resolveSafeUploadPath(`${fileId}.bin`);
      const metaPath = resolveSafeUploadPath(`${fileId}.json`);
      if (!binPath || !metaPath || !fs.existsSync(binPath) || !fs.existsSync(metaPath)) {
        missing.push(fileId);
        continue;
      }

      let meta: StoredFileMeta;
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as StoredFileMeta;
      } catch {
        missing.push(fileId);
        continue;
      }

      const allowed = await canCallerAccessFile(user, caller, meta, contextRecordId);
      if (!allowed) {
        denied.push(fileId);
        continue;
      }

      const tok = signFileToken(fileId, user.uid, expMs);
      urls[fileId] = `/api/uploads/${fileId}?token=${encodeURIComponent(tok)}${forceDownload ? '&download=1' : ''}`;
    }

    res.json({ urls, denied, missing, expiresAt: expMs });
  });

  // 5. Serve stored file with strict authorization + safe download headers + Range support
  app.get('/api/uploads/:fileId', async (req, res) => {
    const fileId = String(req.params.fileId || '').trim();
    if (!FILE_ID_RE.test(fileId)) {
      res.status(400).json({ error: 'Invalid file identifier.' });
      return;
    }

    const binPath = resolveSafeUploadPath(`${fileId}.bin`);
    const metaPath = resolveSafeUploadPath(`${fileId}.json`);

    // Verify access via EITHER:
    //  (a) Valid short-lived user-bound HMAC token (issued only after authorization check in /api/uploads/sign)
    //  (b) Direct Bearer ID token + live profile & supplier isolation check
    const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
    const hasValidSignedToken = verifyFileToken(fileId, queryToken);

    let bearerUser: AuthedFirebaseUser | null = null;
    if (!hasValidSignedToken) {
      bearerUser = await authenticateRequest(req);
      if (!bearerUser || !bearerUser.emailVerified) {
        res.status(401).json({ error: 'Unauthorized media request.' });
        return;
      }
    }

    if (!binPath || !metaPath || !fs.existsSync(binPath) || !fs.existsSync(metaPath)) {
      res.status(404).json({ error: 'Attachment file not found.' });
      return;
    }

    let meta: StoredFileMeta;
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as StoredFileMeta;
    } catch {
      res.status(500).json({ error: 'Corrupted attachment metadata.' });
      return;
    }

    if (!hasValidSignedToken && bearerUser) {
      const caller = await fetchCallerProfile(bearerUser);
      const contextRecordId = typeof req.query.recordId === 'string' ? req.query.recordId.trim() : null;
      const allowed = await canCallerAccessFile(bearerUser, caller, meta, contextRecordId);
      if (!allowed) {
        res.status(403).json({ error: 'You do not have permission to access this private attachment.' });
        return;
      }
    }

    const stat = fs.statSync(binPath);
    const total = stat.size;
    const normalizedMime = String(meta.mimeType || 'application/octet-stream').toLowerCase().trim();
    const forceDownload = req.query.download === '1' || req.query.download === 'true';
    const isSafeInline = SAFE_INLINE_MIMES.has(normalizedMime) && !forceDownload;

    // Never serve potentially active/scriptable files (HTML, SVG, JS, XML, etc.) inline or with executable MIME types
    const servedMime = isSafeInline ? normalizedMime : 'application/octet-stream';
    const disposition = isSafeInline ? 'inline' : 'attachment';

    res.setHeader('Content-Type', servedMime);
    res.setHeader('Content-Disposition', formatContentDisposition(disposition, meta.filename));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Accept-Ranges', 'bytes');

    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(binPath, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(total));
    fs.createReadStream(binPath).pipe(res);
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SupplyFlow server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SupplyFlow server:', err);
  process.exit(1);
});
