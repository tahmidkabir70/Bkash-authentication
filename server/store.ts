import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type {
  AdminAuditLog,
  OrderVerificationRecord,
  PublicPaymentConfig,
  ServerOrderDraft,
  StudentNotification,
} from '../src/types.ts';
import { hammingDistanceHex } from './forensics.ts';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'irinkabir79@gmail.com';

interface RateLimitBucket {
  timestamps: number[];
  suspiciousCount: number;
  cooldownUntil: number;
}

interface PersistedDatabase {
  config: PublicPaymentConfig;
  drafts: Record<string, ServerOrderDraft>;
  orders: Record<string, OrderVerificationRecord>;
  screenshotMeta: Record<string, { path: string; mimeType: string }>;
  notifications: StudentNotification[];
  auditLogs: AdminAuditLog[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const SCREENSHOTS_DIR = path.join(DATA_DIR, 'screenshots');
const DB_FILE = path.join(DATA_DIR, 'payment-store.json');

const HMAC_SECRET =
  process.env.SESSION_SECRET?.trim() ||
  process.env.ORDER_SIGNING_SECRET?.trim() ||
  crypto
    .createHash('sha256')
    .update(`${process.cwd()}-${process.env.GEMINI_API_KEY || 'rashed-academy-local-secret'}`)
    .digest('hex');

function ensureStorageDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(SCREENSHOTS_DIR)) fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

const DEFAULT_DB: PersistedDatabase = {
  config: {
    businessName: 'Rashed Academy',
    rashedBkashNumber: '',
    verificationMode: 'automatic',
    allowPreview50Pct: true,
    maxReceiptAgeHours: 24,
    amountTolerance: 0,
    updatedBy: 'system',
    updatedAt: new Date().toISOString(),
  },
  drafts: {},
  orders: {},
  screenshotMeta: {},
  notifications: [],
  auditLogs: [],
};

let dbCache: PersistedDatabase | null = null;
const rateLimits = new Map<string, RateLimitBucket>();

function loadDb(): PersistedDatabase {
  if (dbCache) return dbCache;
  ensureStorageDirs();
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
      dbCache = {
        config: { ...DEFAULT_DB.config, ...(parsed.config || {}) },
        drafts: parsed.drafts || {},
        orders: parsed.orders || {},
        screenshotMeta: parsed.screenshotMeta || {},
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      };
      return dbCache;
    } catch {
      // Fall back cleanly if corrupted
    }
  }
  dbCache = structuredClone(DEFAULT_DB);
  saveDb();
  return dbCache;
}

function saveDb() {
  if (!dbCache) return;
  ensureStorageDirs();
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(dbCache, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function getPublicConfig(): PublicPaymentConfig {
  return loadDb().config;
}

export function updatePublicConfig(
  patch: Partial<PublicPaymentConfig>,
  actorUid: string,
  actorEmail: string
): PublicPaymentConfig {
  const db = loadDb();
  const prevMode = db.config.verificationMode;
  db.config = {
    ...db.config,
    ...patch,
    updatedBy: actorUid,
    updatedAt: new Date().toISOString(),
  };
  if (patch.verificationMode && patch.verificationMode !== prevMode) {
    db.auditLogs.unshift({
      id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      actorUid,
      actorEmail,
      action: 'MODE_SWITCH',
      targetOrderId: 'system_config',
      details: `Switched verification mode from ${prevMode} to ${patch.verificationMode}`,
      createdAt: new Date().toISOString(),
    });
  } else {
    db.auditLogs.unshift({
      id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      actorUid,
      actorEmail,
      action: 'CONFIG_UPDATE',
      targetOrderId: 'system_config',
      details: `Updated settings (bKash: ${db.config.rashedBkashNumber ? '***' + db.config.rashedBkashNumber.slice(-4) : 'unset'}, preview50%: ${db.config.allowPreview50Pct})`,
      createdAt: new Date().toISOString(),
    });
  }
  saveDb();
  return db.config;
}

export function signOrderDraft(payload: {
  orderId: string;
  orderRef: string;
  productId: string;
  actualPrice: number;
  rashedBkashNumber: string;
}): string {
  const canonical = `${payload.orderId}|${payload.orderRef}|${payload.productId}|${payload.actualPrice}|${payload.rashedBkashNumber}`;
  return crypto.createHmac('sha256', HMAC_SECRET).update(canonical).digest('hex');
}

export function saveOrderDraft(draft: ServerOrderDraft) {
  const db = loadDb();
  db.drafts[draft.orderId] = draft;
  saveDb();
}

export function getOrderDraft(orderId: string): ServerOrderDraft | null {
  return loadDb().drafts[orderId] || null;
}

export function signPdfAccessToken(payload: {
  orderId: string;
  productId: string;
  studentUid: string;
  accessLevel: 'preview_50' | 'full';
}): string {
  const exp = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const body = Buffer.from(
    JSON.stringify({ ...payload, exp }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', HMAC_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyPdfAccessToken(token: string): {
  orderId: string;
  productId: string;
  studentUid: string;
  accessLevel: 'preview_50' | 'full';
  exp: number;
} | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', HMAC_SECRET).update(body).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof decoded.exp !== 'number' || decoded.exp < Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function savePrivateScreenshot(
  orderId: string,
  buffer: Buffer,
  mimeType: string
): void {
  ensureStorageDirs();
  const ext = mimeType.includes('jpeg') || mimeType.includes('jpg')
    ? 'jpg'
    : mimeType.includes('webp')
      ? 'webp'
      : 'png';
  const filePath = path.join(SCREENSHOTS_DIR, `${orderId}.${ext}`);
  fs.writeFileSync(filePath, buffer);
  const db = loadDb();
  db.screenshotMeta[orderId] = { path: filePath, mimeType };
  saveDb();
}

export function getPrivateScreenshot(orderId: string): { buffer: Buffer; mimeType: string } | null {
  const meta = loadDb().screenshotMeta[orderId];
  if (!meta || !fs.existsSync(meta.path)) return null;
  return {
    buffer: fs.readFileSync(meta.path),
    mimeType: meta.mimeType,
  };
}

export function saveOrderRecord(order: OrderVerificationRecord) {
  const db = loadDb();
  db.orders[order.orderId] = order;
  saveDb();
}

export function getOrderRecord(orderId: string): OrderVerificationRecord | null {
  return loadDb().orders[orderId] || null;
}

export function listAllOrders(studentUid?: string): OrderVerificationRecord[] {
  const orders = Object.values(loadDb().orders);
  const filtered = studentUid
    ? orders.filter((o) => o.studentUid === studentUid)
    : orders;
  return filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function checkDuplicateEvidence(params: {
  excludeOrderId: string;
  trxIdCandidates: string[];
  sha256Hash: string;
  perceptualHash: string;
}): {
  duplicateTrxId: boolean;
  duplicateExactImage: boolean;
  nearDuplicatePhash: boolean;
  warnings: string[];
} {
  const db = loadDb();
  const warnings: string[] = [];
  let duplicateTrxId = false;
  let duplicateExactImage = false;
  let nearDuplicatePhash = false;

  const normalizedCandidates = new Set(
    params.trxIdCandidates.map((t) => t.trim().toUpperCase()).filter(Boolean)
  );

  for (const existing of Object.values(db.orders)) {
    if (existing.orderId === params.excludeOrderId) continue;

    const existingTrxs = [
      existing.submittedTrxId,
      existing.ocr?.consensus?.trxId,
      existing.ai?.gemini?.trxId,
      existing.ai?.groq?.trxId,
      existing.ai?.thirdAi?.trxId,
    ]
      .map((t) => (t || '').trim().toUpperCase())
      .filter(Boolean);

    for (const cand of normalizedCandidates) {
      if (existingTrxs.includes(cand)) {
        duplicateTrxId = true;
        warnings.push(
          `Duplicate TrxID ${cand} already used on order ${existing.orderRef} (${existing.paymentStatus}).`
        );
        break;
      }
    }

    if (existing.sha256Hash && existing.sha256Hash === params.sha256Hash) {
      duplicateExactImage = true;
      warnings.push(
        `Exact duplicate screenshot SHA-256 matches order ${existing.orderRef}.`
      );
    } else if (existing.perceptualHash && params.perceptualHash) {
      const dist = hammingDistanceHex(existing.perceptualHash, params.perceptualHash);
      if (dist <= 6) {
        nearDuplicatePhash = true;
        warnings.push(
          `Near-duplicate visual layout (pHash Hamming distance ${dist}/64) matches order ${existing.orderRef}.`
        );
      }
    }
  }

  return {
    duplicateTrxId,
    duplicateExactImage,
    nearDuplicatePhash,
    warnings: Array.from(new Set(warnings)),
  };
}

export function addNotification(n: StudentNotification) {
  const db = loadDb();
  db.notifications.unshift(n);
  if (db.notifications.length > 500) db.notifications.length = 500;
  saveDb();
}

export function listNotifications(studentUid: string): StudentNotification[] {
  return loadDb().notifications.filter((n) => n.studentUid === studentUid);
}

export function markNotificationRead(id: string, studentUid: string): boolean {
  const db = loadDb();
  const target = db.notifications.find((n) => n.id === id && n.studentUid === studentUid);
  if (!target) return false;
  target.read = true;
  saveDb();
  return true;
}

export function addAuditLog(log: AdminAuditLog) {
  const db = loadDb();
  db.auditLogs.unshift(log);
  if (db.auditLogs.length > 500) db.auditLogs.length = 500;
  saveDb();
}

export function listAuditLogs(): AdminAuditLog[] {
  return loadDb().auditLogs;
}

export function checkRateLimit(key: string): { allowed: boolean; retryAfterSec: number; reason?: string } {
  const now = Date.now();
  const bucket = rateLimits.get(key) || { timestamps: [], suspiciousCount: 0, cooldownUntil: 0 };

  if (bucket.cooldownUntil > now) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((bucket.cooldownUntil - now) / 1000),
      reason: 'Too many suspicious or failed attempts. Sender cooldown active.',
    };
  }

  bucket.timestamps = bucket.timestamps.filter((t) => now - t < 5 * 60 * 1000);
  if (bucket.timestamps.length >= 12) {
    bucket.cooldownUntil = now + 120 * 1000;
    rateLimits.set(key, bucket);
    return {
      allowed: false,
      retryAfterSec: 120,
      reason: 'Rate limit exceeded (max 12 payment verification requests per 5 minutes).',
    };
  }

  bucket.timestamps.push(now);
  rateLimits.set(key, bucket);
  return { allowed: true, retryAfterSec: 0 };
}

export function recordSuspiciousAttempt(key: string) {
  const now = Date.now();
  const bucket = rateLimits.get(key) || { timestamps: [], suspiciousCount: 0, cooldownUntil: 0 };
  bucket.suspiciousCount += 1;
  if (bucket.suspiciousCount >= 4) {
    bucket.cooldownUntil = now + 300 * 1000; // 5 minute cooldown after 4 suspicious/mismatched hits
    bucket.suspiciousCount = 0;
  }
  rateLimits.set(key, bucket);
}

export function resetRateLimitForTests(key?: string) {
  if (key) {
    rateLimits.delete(key);
  } else {
    rateLimits.clear();
  }
}

export function isServerAuthorizedAdmin(uid?: string | null, email?: string | null): boolean {
  if (!email) return false;
  if (email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) return true;
  if (uid && uid === 'local-admin') return true;
  return false;
}
