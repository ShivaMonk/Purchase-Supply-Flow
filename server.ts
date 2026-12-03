import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const MAX_DOC_IMAGE_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_VIDEO_BYTES = 500 * 1024 * 1024; // 500 MB
const MAX_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MB per HTTP chunk (under Cloud Run 32 MB limit)
const MAX_RANGE_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB per open-ended video Range response
const SIGNED_URL_TTL_SEC = 6 * 60 * 60; // 6 hours
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

const UPLOAD_DIR = path.resolve(__dirname, 'uploads');
const TMP_UPLOAD_DIR = path.resolve(UPLOAD_DIR, '.tmp');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Load Firebase projectId from firebase-applet-config.json for ID token verification
interface FirebaseAppletConfig {
  projectId?: string;
}
const firebaseConfigRaw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
const firebaseConfig = JSON.parse(firebaseConfigRaw) as FirebaseAppletConfig;
const FIREBASE_PROJECT_ID = firebaseConfig.projectId || '';

// HMAC signing secret for short-lived file access tokens (read from env or ephemeral random bytes)
const FILE_SIGNING_SECRET =
  process.env.FILE_SIGNING_SECRET && process.env.FILE_SIGNING_SECRET.length >= 32
    ? Buffer.from(process.env.FILE_SIGNING_SECRET, 'utf8')
    : crypto.randomBytes(32);

const BLOCKED_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.xml',
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.msi',
  '.dll',
  '.ps1',
  '.php',
  '.jsp',
]);

const BLOCKED_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-msdownload',
  'application/x-sh',
]);

const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.avi', '.mkv', '.ogv', '.3gp', '.mpeg', '.mpg']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif']);
const SAFE_INLINE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'application/pdf',
]);

type FileKind = 'image' | 'video' | 'file';

interface UploadSession {
  fileId: string;
  ownerUid: string;
  filename: string;
  mimeType: string;
  kind: FileKind;
  expectedSize: number;
  maxAllowedBytes: number;
  receivedBytes: number;
  nextChunkIndex: number;
  tempPath: string;
  createdAt: number;
}

interface StoredFileMeta {
  fileId: string;
  ownerUid: string;
  filename: string;
  mimeType: string;
  kind: FileKind;
  sizeBytes: number;
  uploadedAt: string;
}

const activeSessions = new Map<string, UploadSession>();

// Cache Google Firebase Auth X.509 signing certificates
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
  );
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase public certificates (${resp.status})`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = Date.now() + Math.max(60, maxAgeSec) * 1000;
  return cachedCerts;
}

interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
}

function base64UrlDecode(str: string): Buffer {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase project ID is not configured.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token algorithm.');
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Unknown signing key.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = base64UrlDecode(sigB64);
  if (!verifier.verify(certPem, signature)) {
    throw new Error('Invalid token signature.');
  }

  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;

  if (payload.aud !== FIREBASE_PROJECT_ID) throw new Error('Token audience mismatch.');
  if (payload.iss !== expectedIss) throw new Error('Token issuer mismatch.');
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Missing subject.');
  if (!payload.exp || payload.exp <= nowSec) throw new Error('Token expired.');
  if (!payload.iat || payload.iat > nowSec + 300) throw new Error('Token issued in the future.');

  return { uid: payload.sub, email: payload.email };
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

async function requireFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  try {
    const user = await verifyFirebaseIdToken(token);
    (req as Request & { firebaseUser?: VerifiedFirebaseUser }).firebaseUser = user;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

function signFileToken(fileId: string): string {
  const exp = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SEC;
  const mac = crypto
    .createHmac('sha256', FILE_SIGNING_SECRET)
    .update(`${fileId}:${exp}`)
    .digest('base64url');
  return `${exp}.${mac}`;
}

function verifyFileToken(fileId: string, token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return false;

  const expectedMac = crypto
    .createHmac('sha256', FILE_SIGNING_SECRET)
    .update(`${fileId}:${exp}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedMac, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}

function sanitizeFilename(raw: string): string {
  const base = path.basename(String(raw || 'file')).replace(/[\r\n\0/\\:*?"<>|]/g, '_').trim();
  return (base || 'file').slice(0, 180);
}

function detectKind(filename: string, mimeType: string): FileKind {
  const ext = path.extname(filename).toLowerCase();
  const mime = mimeType.toLowerCase();
  if (mime.startsWith('video/') || VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (mime.startsWith('image/') || IMAGE_EXTENSIONS.has(ext)) return 'image';
  return 'file';
}

function resolveSafeUploadPath(baseDir: string, leafName: string): string {
  const resolved = path.resolve(baseDir, leafName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid file path.');
  }
  return resolved;
}

function cleanupExpiredSessions(): void {
  const cutoff = Date.now() - SESSION_TTL_MS;
  for (const [id, session] of activeSessions.entries()) {
    if (session.createdAt < cutoff) {
      activeSessions.delete(id);
      void fsp.unlink(session.tempPath).catch(() => undefined);
    }
  }
}

async function startServer(): Promise<void> {
  await fsp.mkdir(UPLOAD_DIR, { recursive: true });
  await fsp.mkdir(TMP_UPLOAD_DIR, { recursive: true });

  setInterval(cleanupExpiredSessions, 15 * 60 * 1000).unref();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      maxDocumentImageBytes: MAX_DOC_IMAGE_BYTES,
      maxVideoBytes: MAX_VIDEO_BYTES,
    });
  });

  // 1. Initialize chunked upload session
  app.post(
    '/api/uploads/init',
    express.json({ limit: '64kb' }),
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = (req as Request & { firebaseUser: VerifiedFirebaseUser }).firebaseUser;
      const body = (req.body || {}) as {
        filename?: unknown;
        mimeType?: unknown;
        sizeBytes?: unknown;
      };

      const filename = sanitizeFilename(typeof body.filename === 'string' ? body.filename : 'file');
      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      const mimeType = (rawMime || 'application/octet-stream').slice(0, 120);
      const expectedSize = Number(body.sizeBytes);

      if (!Number.isFinite(expectedSize) || expectedSize <= 0) {
        res.status(400).json({ error: 'Invalid file size.' });
        return;
      }

      const ext = path.extname(filename).toLowerCase();
      if (BLOCKED_EXTENSIONS.has(ext) || BLOCKED_MIMES.has(mimeType)) {
        res.status(400).json({ error: 'This file format is not allowed for security reasons.' });
        return;
      }

      const kind = detectKind(filename, mimeType);
      const maxAllowedBytes = kind === 'video' ? MAX_VIDEO_BYTES : MAX_DOC_IMAGE_BYTES;

      if (expectedSize > maxAllowedBytes) {
        const limitLabel = kind === 'video' ? '500 MB' : '50 MB';
        res.status(413).json({
          error: `${filename} exceeds the ${limitLabel} limit for ${kind === 'video' ? 'videos' : 'documents and images'}.`,
        });
        return;
      }

      const fileId = crypto.randomUUID();
      const tempPath = resolveSafeUploadPath(TMP_UPLOAD_DIR, `${fileId}.part`);
      await fsp.writeFile(tempPath, Buffer.alloc(0));

      activeSessions.set(fileId, {
        fileId,
        ownerUid: user.uid,
        filename,
        mimeType,
        kind,
        expectedSize,
        maxAllowedBytes,
        receivedBytes: 0,
        nextChunkIndex: 0,
        tempPath,
        createdAt: Date.now(),
      });

      res.json({ fileId, maxAllowedBytes, kind });
    },
  );

  // 2. Append binary chunk directly to disk (streaming, zero large RAM buffers)
  app.put(
    '/api/uploads/:fileId/chunk',
    requireFirebaseAuth,
    (req: Request, res: Response) => {
      const user = (req as Request & { firebaseUser: VerifiedFirebaseUser }).firebaseUser;
      const fileId = String(req.params.fileId || '');
      if (!UUID_RE.test(fileId)) {
        res.status(400).json({ error: 'Invalid upload ID.' });
        return;
      }

      const session = activeSessions.get(fileId);
      if (!session) {
        res.status(404).json({ error: 'Upload session not found or expired.' });
        return;
      }
      if (session.ownerUid !== user.uid) {
        res.status(403).json({ error: 'Not authorized for this upload session.' });
        return;
      }

      const index = Number(req.query.index);
      if (!Number.isInteger(index) || index !== session.nextChunkIndex) {
        res.status(409).json({
          error: `Out-of-order chunk (expected ${session.nextChunkIndex}, got ${String(req.query.index)}).`,
        });
        return;
      }

      let chunkBytes = 0;
      let aborted = false;
      const ws = fs.createWriteStream(session.tempPath, { flags: 'a' });

      const fail = (status: number, message: string) => {
        if (aborted) return;
        aborted = true;
        ws.destroy();
        activeSessions.delete(fileId);
        void fsp.unlink(session.tempPath).catch(() => undefined);
        if (!res.headersSent) {
          res.status(status).json({ error: message });
        }
      };

      req.on('data', (chunk: Buffer) => {
        if (aborted) return;
        chunkBytes += chunk.length;
        if (chunkBytes > MAX_CHUNK_BYTES) {
          fail(413, 'Upload chunk exceeds maximum chunk size.');
          req.destroy();
          return;
        }
        if (session.receivedBytes + chunkBytes > session.maxAllowedBytes) {
          const limitLabel = session.kind === 'video' ? '500 MB' : '50 MB';
          fail(413, `File exceeds the ${limitLabel} size limit.`);
          req.destroy();
          return;
        }
        if (!ws.write(chunk)) {
          req.pause();
          ws.once('drain', () => {
            if (!aborted) req.resume();
          });
        }
      });

      req.on('end', () => {
        if (aborted) return;
        ws.end();
      });

      req.on('error', () => {
        fail(400, 'Upload stream interrupted.');
      });

      ws.on('finish', () => {
        if (aborted) return;
        session.receivedBytes += chunkBytes;
        session.nextChunkIndex += 1;
        res.json({
          ok: true,
          receivedBytes: session.receivedBytes,
          nextChunkIndex: session.nextChunkIndex,
        });
      });

      ws.on('error', () => {
        fail(500, 'Failed writing upload chunk to storage.');
      });
    },
  );

  // 3. Finalize upload session
  app.post(
    '/api/uploads/:fileId/complete',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = (req as Request & { firebaseUser: VerifiedFirebaseUser }).firebaseUser;
      const fileId = String(req.params.fileId || '');
      if (!UUID_RE.test(fileId)) {
        res.status(400).json({ error: 'Invalid upload ID.' });
        return;
      }

      const session = activeSessions.get(fileId);
      if (!session) {
        res.status(404).json({ error: 'Upload session not found or already completed.' });
        return;
      }
      if (session.ownerUid !== user.uid) {
        res.status(403).json({ error: 'Not authorized for this upload session.' });
        return;
      }

      try {
        const stat = await fsp.stat(session.tempPath);
        if (stat.size <= 0) {
          activeSessions.delete(fileId);
          await fsp.unlink(session.tempPath).catch(() => undefined);
          res.status(400).json({ error: 'Uploaded file is empty.' });
          return;
        }
        if (stat.size > session.maxAllowedBytes) {
          activeSessions.delete(fileId);
          await fsp.unlink(session.tempPath).catch(() => undefined);
          res.status(413).json({ error: 'Uploaded file exceeds maximum allowed size.' });
          return;
        }

        const finalBinPath = resolveSafeUploadPath(UPLOAD_DIR, `${fileId}.bin`);
        const finalMetaPath = resolveSafeUploadPath(UPLOAD_DIR, `${fileId}.json`);
        await fsp.rename(session.tempPath, finalBinPath);

        const meta: StoredFileMeta = {
          fileId,
          ownerUid: session.ownerUid,
          filename: session.filename,
          mimeType: session.mimeType,
          kind: session.kind,
          sizeBytes: stat.size,
          uploadedAt: new Date().toISOString(),
        };
        await fsp.writeFile(finalMetaPath, JSON.stringify(meta), 'utf8');
        activeSessions.delete(fileId);

        const token = signFileToken(fileId);
        res.json({
          fileId,
          url: `/api/uploads/${fileId}`,
          signedUrl: `/api/uploads/${fileId}?token=${encodeURIComponent(token)}`,
          token,
          filename: meta.filename,
          mime_type: meta.mimeType,
          size_bytes: meta.sizeBytes,
          kind: meta.kind,
        });
      } catch {
        activeSessions.delete(fileId);
        await fsp.unlink(session.tempPath).catch(() => undefined);
        res.status(500).json({ error: 'Could not finalize uploaded file.' });
      }
    },
  );

  // 4. Issue short-lived signed access tokens for authenticated users
  app.post(
    '/api/uploads/sign',
    express.json({ limit: '32kb' }),
    requireFirebaseAuth,
    (req: Request, res: Response) => {
      const body = (req.body || {}) as { fileIds?: unknown };
      const rawIds = Array.isArray(body.fileIds) ? body.fileIds : [];
      const tokens: Record<string, string> = {};
      for (const raw of rawIds.slice(0, 100)) {
        const id = String(raw || '').trim();
        if (UUID_RE.test(id)) {
          tokens[id] = signFileToken(id);
        }
      }
      res.json({ tokens, ttlSeconds: SIGNED_URL_TTL_SEC });
    },
  );

  // 5. Serve / Range-stream uploaded file (supports 50 MB docs/images & 500 MB videos)
  app.get('/api/uploads/:fileId', async (req: Request, res: Response) => {
    const fileId = String(req.params.fileId || '');
    if (!UUID_RE.test(fileId)) {
      res.status(400).json({ error: 'Invalid file ID.' });
      return;
    }

    // Authorize via signed query token OR Firebase Bearer token
    let authorized = false;
    const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
    if (queryToken && verifyFileToken(fileId, queryToken)) {
      authorized = true;
    } else {
      const bearer = extractBearerToken(req);
      if (bearer) {
        try {
          await verifyFirebaseIdToken(bearer);
          authorized = true;
        } catch {
          authorized = false;
        }
      }
    }

    if (!authorized) {
      res.status(401).json({ error: 'Unauthorized file access.' });
      return;
    }

    try {
      const binPath = resolveSafeUploadPath(UPLOAD_DIR, `${fileId}.bin`);
      const metaPath = resolveSafeUploadPath(UPLOAD_DIR, `${fileId}.json`);
      const [stat, metaRaw] = await Promise.all([
        fsp.stat(binPath),
        fsp.readFile(metaPath, 'utf8'),
      ]);
      const meta = JSON.parse(metaRaw) as StoredFileMeta;
      const totalSize = stat.size;
      const forceDownload = req.query.download === '1' || req.query.download === 'true';

      const canInline =
        !forceDownload &&
        (SAFE_INLINE_MIMES.has(meta.mimeType) || meta.mimeType.startsWith('video/'));
      const dispositionType = canInline ? 'inline' : 'attachment';
      const safeHeaderFilename = meta.filename.replace(/["\\\r\n]/g, '_');

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `${dispositionType}; filename="${safeHeaderFilename}"; filename*=UTF-8''${encodeURIComponent(meta.filename)}`,
      );

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
        if (!match) {
          res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
          return;
        }
        const start = match[1] ? Number(match[1]) : 0;
        const requestedEnd = match[2] ? Number(match[2]) : Math.min(totalSize - 1, start + MAX_RANGE_CHUNK_BYTES - 1);
        const end = Math.min(requestedEnd, totalSize - 1);

        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= totalSize) {
          res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
          return;
        }

        const chunkLength = end - start + 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(chunkLength));
        fs.createReadStream(binPath, { start, end }).pipe(res);
        return;
      }

      res.setHeader('Content-Length', String(totalSize));
      fs.createReadStream(binPath).pipe(res);
    } catch {
      res.status(404).json({ error: 'File not found.' });
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SupplyFlow server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
