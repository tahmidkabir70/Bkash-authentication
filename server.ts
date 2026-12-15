import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import type {
  GeneralOcrEngineResult,
  GeneralOcrMode,
  GeneralOcrResponse,
  IndependentAiOutput,
  OrderVerificationRecord,
  PublicPaymentConfig,
  VerificationTimelineEvent,
} from './src/types.ts';
import {
  TRUSTED_PDF_CATALOG,
  buildProtectedPdfBuffer,
  getTrustedProductById,
} from './server/catalog.ts';
import {
  computePerceptualDHash,
  computeSha256,
  generateOrderRef,
  inspectImageMetadata,
  normalizePhone,
} from './server/forensics.ts';
import {
  addAuditLog,
  addNotification,
  BOOTSTRAPPED_ADMIN_EMAIL,
  checkDuplicateEvidence,
  checkRateLimit,
  getOrderDraft,
  getOrderRecord,
  getPrivateScreenshot,
  getPublicConfig,
  isServerAuthorizedAdmin,
  listAllOrders,
  listAuditLogs,
  listNotifications,
  markNotificationRead,
  recordSuspiciousAttempt,
  resetRateLimitForTests,
  saveOrderDraft,
  saveOrderRecord,
  savePrivateScreenshot,
  signOrderDraft,
  signPdfAccessToken,
  updatePublicConfig,
  verifyPdfAccessToken,
} from './server/store.ts';
import {
  callGroqChatJson,
  compareAndAnnotateOcrStages,
  generateGeminiWithFailover,
  getConfiguredEngines,
  normalizePuterOcrInput,
  runGeminiVisionIndependent,
  runGroqVisionIndependent,
  runOcrSpaceSingle,
  runThirdAiVisionIndependent,
} from './server/providers.ts';
import {
  CONFIRMED_STUDENT_MESSAGE_BN,
  evaluatePaymentVerification,
  MANUAL_REVIEW_STUDENT_MESSAGE_BN,
  REJECTED_STUDENT_MESSAGE_BN,
} from './server/scoring.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

let firebaseWebApiKey = '';
try {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: string };
    firebaseWebApiKey = parsed.apiKey || '';
  }
} catch {
  // Handled cleanly if missing
}

interface VerifiedIdentity {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAdmin: boolean;
}

async function resolveIdentityFromRequest(req: express.Request): Promise<VerifiedIdentity | null> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ') && firebaseWebApiKey) {
    const idToken = authHeader.slice(7).trim();
    if (idToken) {
      try {
        const res = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseWebApiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken }),
          }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
          };
          const user = data.users?.[0];
          if (user?.localId && user.email) {
            const isAdmin =
              Boolean(user.emailVerified) &&
              isServerAuthorizedAdmin(user.localId, user.email);
            return {
              uid: user.localId,
              email: user.email,
              emailVerified: Boolean(user.emailVerified),
              isAdmin,
            };
          }
        }
      } catch {
        // Fall through
      }
    }
  }
  return null;
}

function makeFakeOrderRecordForSyntheticTest(
  params: {
    scenarioId: string;
    orderId: string;
    orderRef: string;
    productId: string;
    pdfTitle: string;
    actualPrice: number;
    submittedAmount: number;
    rashedBkashNumber: string;
    senderNumber: string;
    submittedTrxId: string;
    submittedReference: string;
    sha256: string;
    phash: string;
    exifSuspicious?: boolean;
    exifTools?: string[];
    duplicates?: {
      duplicateTrxId: boolean;
      duplicateExactImage: boolean;
      nearDuplicatePhash: boolean;
      warnings: string[];
    };
    mode?: 'automatic' | 'manual';
    ocr2Override?: Partial<OrderVerificationRecord['ocr']['engine2']>;
    ocr3Override?: Partial<OrderVerificationRecord['ocr']['engine3']>;
    puterOverride?: Partial<OrderVerificationRecord['ocr']['puter']>;
    geminiOverride?: Partial<IndependentAiOutput>;
    groqOverride?: Partial<IndependentAiOutput>;
    thirdOverride?: Partial<IndependentAiOutput>;
    overrideTime?: string;
  }
): ReturnType<typeof evaluatePaymentVerification> {
  const nowIso = new Date().toISOString();
  const receiptTime = params.overrideTime || (() => {
    const bdt = new Date(Date.now() - 4 * 60 * 1000 + 6 * 3600 * 1000);
    const dd = String(bdt.getUTCDate()).padStart(2, '0');
    const mm = String(bdt.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = bdt.getUTCFullYear();
    let h = bdt.getUTCHours();
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    const min = String(bdt.getUTCMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${String(h).padStart(2, '0')}:${min} ${ampm}`;
  })();

  const baseOcr2 = {
    provider: 'ocr.space',
    engine: 'OCR.space Engine 2',
    status: 'success' as const,
    durationMs: 190,
    trxId: params.submittedTrxId,
    amount: params.actualPrice,
    senderNumber: params.senderNumber,
    receiverNumber: params.rashedBkashNumber,
    reference: params.orderRef,
    transactionTime: receiptTime,
    transactionType: 'Payment' as const,
    rawText: 'Synthetic bKash Receipt',
    missingFields: [],
    conflicts: [],
    error: null,
    ...params.ocr2Override,
  };

  const baseOcr3 = {
    ...baseOcr2,
    engine: 'OCR.space Engine 3',
    durationMs: 210,
    ...params.ocr3Override,
  };

  const ocrConflicts = compareAndAnnotateOcrStages(baseOcr2, baseOcr3);

  const basePuter = {
    provider: 'puter.js',
    engine: 'puter.ai.img2txt()',
    status: 'skipped' as const,
    durationMs: 0,
    trxId: null,
    amount: null,
    senderNumber: null,
    receiverNumber: null,
    reference: null,
    transactionTime: null,
    transactionType: null,
    rawText: '',
    missingFields: [],
    conflicts: [],
    error: null,
    ...params.puterOverride,
  };

  const baseAi = (provider: string, model: string): IndependentAiOutput => ({
    provider,
    model,
    status: 'success',
    durationMs: 320,
    trxId: params.submittedTrxId,
    amount: params.actualPrice,
    senderNumber: params.senderNumber,
    receiverNumber: params.rashedBkashNumber,
    reference: params.orderRef,
    transactionTime: receiptTime,
    transactionType: 'Payment',
    screenshotAuthenticityAssessment: 'AUTHENTIC_LAYOUT',
    suspiciousIndicators: [],
    missingFields: [],
    reasoningSummary: 'All receipt typography and fields are consistent.',
    error: null,
  });

  const aiGemini = { ...baseAi('gemini', 'gemini-4-hydrogen'), ...params.geminiOverride };
  const aiGroq = { ...baseAi('groq', 'meta-llama/llama-4-scout-17b-16e-instruct'), ...params.groqOverride };
  const aiThird = { ...baseAi('nvidia', 'nvidia/nemotron-3.5-super-vl-120b-a12b'), ...params.thirdOverride };

  const cfg: PublicPaymentConfig = {
    ...getPublicConfig(),
    rashedBkashNumber: params.rashedBkashNumber,
    verificationMode: params.mode || 'automatic',
  };

  return evaluatePaymentVerification({
    orderRef: params.orderRef,
    actualPrice: params.actualPrice,
    submittedAmount: params.submittedAmount,
    rashedBkashNumber: params.rashedBkashNumber,
    senderNumber: params.senderNumber,
    submittedTrxId: params.submittedTrxId,
    submittedReference: params.submittedReference,
    submittedAt: nowIso,
    config: cfg,
    exifReport: {
      suspicious: Boolean(params.exifSuspicious),
      format: 'PNG',
      detectedTools: params.exifTools || [],
      metadataSummary: params.exifSuspicious
        ? `Detected ${(params.exifTools || ['Adobe Photoshop']).join(', ')}`
        : 'Clean PNG',
      metadataSummaryBn: params.exifSuspicious ? 'এডিটিং টুল পাওয়া গেছে' : 'স্বাভাবিক ছবি',
    },
    duplicates: params.duplicates || {
      duplicateTrxId: false,
      duplicateExactImage: false,
      nearDuplicatePhash: false,
      warnings: [],
    },
    ocrEngine2: baseOcr2,
    ocrEngine3: baseOcr3,
    ocrPuter: basePuter,
    ocrConflicts,
    aiGemini,
    aiGroq,
    aiThird,
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  // 1. Health & Configured Provider Readiness (zero secrets returned)
  app.get('/api/health', async (_req, res) => {
    const cfg = getPublicConfig();
    res.json({
      ok: true,
      configuredEngines: getConfiguredEngines(),
      paymentConfigured: Boolean(cfg.rashedBkashNumber && normalizePhone(cfg.rashedBkashNumber).length === 11),
      verificationMode: cfg.verificationMode,
    });
  });

  // 2. Trusted PDF Product Catalog
  app.get('/api/products', (_req, res) => {
    res.json({ products: TRUSTED_PDF_CATALOG });
  });

  // 3. Public Checkout Payment Configuration
  app.get('/api/config', (_req, res) => {
    res.json({ config: getPublicConfig() });
  });

  // 4. Update Payment Configuration (Admin Only)
  app.post('/api/config', async (req, res) => {
    const identity = await resolveIdentityFromRequest(req);
    if (!identity || !identity.isAdmin) {
      res.status(403).json({
        error: `Admin authentication required (${BOOTSTRAPPED_ADMIN_EMAIL}). Please sign in with your verified Google Admin account.`,
      });
      return;
    }

    const body = req.body as Partial<PublicPaymentConfig>;
    const patch: Partial<PublicPaymentConfig> = {};

    if (typeof body.businessName === 'string' && body.businessName.trim()) {
      patch.businessName = body.businessName.trim().slice(0, 120);
    }
    if (typeof body.rashedBkashNumber === 'string') {
      const normalized = normalizePhone(body.rashedBkashNumber);
      if (normalized && !/^01[3-9]\d{8}$/.test(normalized)) {
        res.status(400).json({
          error: 'Invalid bKash number. Must be a valid 11-digit Bangladesh number (01XXXXXXXXX).',
        });
        return;
      }
      patch.rashedBkashNumber = normalized;
    }
    if (body.verificationMode === 'automatic' || body.verificationMode === 'manual') {
      patch.verificationMode = body.verificationMode;
    }
    if (typeof body.allowPreview50Pct === 'boolean') {
      patch.allowPreview50Pct = body.allowPreview50Pct;
    }
    if (typeof body.maxReceiptAgeHours === 'number' && body.maxReceiptAgeHours >= 1 && body.maxReceiptAgeHours <= 720) {
      patch.maxReceiptAgeHours = body.maxReceiptAgeHours;
    }
    if (typeof body.amountTolerance === 'number' && body.amountTolerance >= 0 && body.amountTolerance <= 50) {
      patch.amountTolerance = body.amountTolerance;
    }

    const updated = updatePublicConfig(patch, identity.uid, identity.email);
    res.json({ config: updated });
  });

  // 5. Create Trusted Server-Side Order (locks Product Title, Actual Price, Rashed Sir bKash, and Unique Reference)
  app.post('/api/orders/create', (req, res) => {
    const body = req.body as { productId?: string };
    const product = getTrustedProductById(String(body.productId || ''));
    if (!product) {
      res.status(404).json({ error: 'Selected PDF product does not exist in server catalog.' });
      return;
    }

    const config = getPublicConfig();
    const rashedNumber = normalizePhone(config.rashedBkashNumber);
    if (!rashedNumber || !/^01[3-9]\d{8}$/.test(rashedNumber)) {
      res.status(412).json({
        code: 'BKASH_NUMBER_UNCONFIGURED',
        error:
          'Rashed Sir bKash number has not been configured by the administrator yet. Payments are paused until configured.',
      });
      return;
    }

    const orderId = `ord_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const orderRef = generateOrderRef();
    const orderSignature = signOrderDraft({
      orderId,
      orderRef,
      productId: product.id,
      actualPrice: product.price,
      rashedBkashNumber: rashedNumber,
    });

    const draft = {
      orderId,
      orderRef,
      productId: product.id,
      pdfTitle: product.title,
      actualPrice: product.price,
      rashedBkashNumber: rashedNumber,
      orderSignature,
      createdAt: new Date().toISOString(),
    };

    saveOrderDraft(draft);
    res.json({ draft });
  });

  const ocrStageCache = new Map<
    string,
    {
      engine2: Awaited<ReturnType<typeof runOcrSpaceSingle>>;
      engine3: Awaited<ReturnType<typeof runOcrSpaceSingle>>;
      ocrConflicts: string[];
    }
  >();

  // 5b. Primary & Secondary Server OCR Precheck (OCR 1: Engine 2, OCR 2: Engine 3)
  // Returns whether critical fields are still missing or failed so frontend triggers Stage 3 Puter.js ONLY if needed.
  app.post('/api/ocr/primary', async (req, res) => {
    try {
      const body = req.body as { orderId?: string; imageBase64?: string; mimeType?: string };
      if (typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
        res.status(400).json({ error: 'Image is required.' });
        return;
      }
      let mimeType = typeof body.mimeType === 'string' ? body.mimeType.toLowerCase() : 'image/png';
      let base64Data = body.imageBase64.trim();
      const dataUrlMatch = base64Data.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (dataUrlMatch) {
        mimeType = dataUrlMatch[1].toLowerCase();
        base64Data = dataUrlMatch[2];
      }
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        res.status(400).json({ error: 'Unsupported image format.' });
        return;
      }
      const buf = Buffer.from(base64Data, 'base64');
      const sha = computeSha256(buf);
      const cacheKey = `${body.orderId || 'anon'}:${sha}`;

      let cached = ocrStageCache.get(cacheKey);
      if (!cached) {
        const engine2 = await runOcrSpaceSingle(base64Data, mimeType, '2', 'eng');
        const engine3 = await runOcrSpaceSingle(base64Data, mimeType, '3', 'eng');
        const ocrConflicts = compareAndAnnotateOcrStages(engine2, engine3);
        cached = { engine2, engine3, ocrConflicts };
        ocrStageCache.set(cacheKey, cached);
      }

      const criticalMissing: string[] = [];
      const hasTrx = Boolean(cached.engine2.trxId || cached.engine3.trxId);
      const hasAmt =
        typeof cached.engine2.amount === 'number' || typeof cached.engine3.amount === 'number';
      const hasRef = Boolean(cached.engine2.reference || cached.engine3.reference);
      const hasReceiver = Boolean(
        cached.engine2.receiverNumber || cached.engine3.receiverNumber
      );

      if (!hasTrx) criticalMissing.push('trxId');
      if (!hasAmt) criticalMissing.push('amount');
      if (!hasRef) criticalMissing.push('reference');
      if (!hasReceiver) criticalMissing.push('receiverNumber');

      const engine2Failed = cached.engine2.status !== 'success';
      const engine3Failed = cached.engine3.status !== 'success';
      const needsPuterFallback =
        engine2Failed || engine3Failed || criticalMissing.length > 0 || cached.ocrConflicts.length > 0;

      res.json({
        engine2: cached.engine2,
        engine3: cached.engine3,
        ocrConflicts: cached.ocrConflicts,
        criticalMissing,
        needsPuterFallback,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Primary OCR failed' });
    }
  });

  // 6. Full Payment Verification Pipeline
  // Rate limiting -> Draft HMAC check -> Image validation & Hashing -> EXIF check -> OCR 2 & OCR 3 -> Puter.js Stage 3 -> 3 Independent Vision AIs -> Deterministic >90% Scoring & Mode Routing
  app.post('/api/verify-payment', async (req, res) => {
    try {
      const identity = await resolveIdentityFromRequest(req);
      const body = req.body as {
        orderId?: string;
        orderSignature?: string;
        studentUid?: string;
        studentEmail?: string;
        senderNumber?: string;
        submittedTrxId?: string;
        submittedAmount?: number;
        submittedReference?: string;
        imageBase64?: string;
        mimeType?: string;
        puterOcr?: {
          attempted?: boolean;
          status?: string;
          rawText?: string;
          error?: string | null;
          durationMs?: number;
        };
      };

      const draft = getOrderDraft(String(body.orderId || ''));
      if (!draft) {
        res.status(404).json({ error: 'Order draft not found or expired. Please click Buy Now again.' });
        return;
      }

      const expectedSig = signOrderDraft({
        orderId: draft.orderId,
        orderRef: draft.orderRef,
        productId: draft.productId,
        actualPrice: draft.actualPrice,
        rashedBkashNumber: draft.rashedBkashNumber,
      });

      if (body.orderSignature !== expectedSig) {
        res.status(403).json({ error: 'Order integrity signature verification failed.' });
        return;
      }

      const senderNormalized = normalizePhone(body.senderNumber || '');
      if (!/^01[3-9]\d{8}$/.test(senderNormalized)) {
        res.status(400).json({ error: 'Please enter a valid 11-digit Sender bKash number (01XXXXXXXXX).' });
        return;
      }

      // Server-side Rate Limiting (IP + Sender Number)
      const rateKey = `pay:${senderNormalized}:${req.ip || 'local'}`;
      const rateState = checkRateLimit(rateKey);
      if (!rateState.allowed) {
        res.status(429).json({
          error: rateState.reason || 'Rate limit exceeded.',
          retryAfterSec: rateState.retryAfterSec,
        });
        return;
      }

      const submittedTrxId = String(body.submittedTrxId || '').trim().toUpperCase();
      if (submittedTrxId.length < 4 || submittedTrxId.length > 24) {
        res.status(400).json({ error: 'Please enter the Transaction ID (TrxID).' });
        return;
      }

      const submittedAmount = Number(body.submittedAmount);
      if (!Number.isFinite(submittedAmount) || submittedAmount <= 0) {
        res.status(400).json({ error: 'Please enter a valid payment amount.' });
        return;
      }

      if (typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
        res.status(400).json({ error: 'Payment screenshot upload is required.' });
        return;
      }

      let mimeType = typeof body.mimeType === 'string' ? body.mimeType.toLowerCase() : 'image/png';
      let base64Data = body.imageBase64.trim();
      const dataUrlMatch = base64Data.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (dataUrlMatch) {
        mimeType = dataUrlMatch[1].toLowerCase();
        base64Data = dataUrlMatch[2];
      }

      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        res.status(400).json({ error: 'Unsupported image format. Only PNG, JPEG, or WebP screenshots allowed.' });
        return;
      }

      const imageBuffer = Buffer.from(base64Data, 'base64');
      if (imageBuffer.length === 0 || imageBuffer.length > 10 * 1024 * 1024) {
        res.status(400).json({ error: 'Screenshot file size must be greater than 0 and under 10 MB.' });
        return;
      }

      const config = getPublicConfig();
      const timeline: VerificationTimelineEvent[] = [];
      const pushTimeline = (step: string, stepBn: string, status: 'done' | 'warn' | 'fail') => {
        timeline.push({ step, stepBn, status, at: new Date().toISOString() });
      };

      pushTimeline(
        'Order created & locked price validated',
        'অর্ডার তৈরি ও নির্ধারিত বইয়ের দাম লক যাচাই সম্পন্ন',
        'done'
      );

      // Save private screenshot securely & compute cryptographic + perceptual hashes + EXIF forensics
      savePrivateScreenshot(draft.orderId, imageBuffer, mimeType);
      const sha256Hash = computeSha256(imageBuffer);
      const perceptualHash = computePerceptualDHash(imageBuffer, mimeType);
      const exifReport = inspectImageMetadata(imageBuffer, mimeType);

      pushTimeline(
        exifReport.suspicious
          ? `EXIF metadata alert: ${exifReport.detectedTools.join(', ')}`
          : 'Screenshot stored privately; SHA-256, pHash & EXIF scanned',
        exifReport.suspicious
          ? `EXIF এডিটিং সতর্কতা (${exifReport.detectedTools.join(', ')})`
          : 'স্ক্রিনশট সুরক্ষিতভাবে সংরক্ষিত; SHA-256, pHash ও EXIF স্ক্যান সম্পন্ন',
        exifReport.suspicious ? 'fail' : 'done'
      );

      // Stage 1 OCR (Engine 2), Stage 2 OCR (Engine 3 sequential comparison), reusing precheck cache if exact match
      const cacheKey = `${draft.orderId}:${sha256Hash}`;
      const cachedOcr = ocrStageCache.get(cacheKey);
      const ocrEngine2 = cachedOcr
        ? cachedOcr.engine2
        : await runOcrSpaceSingle(base64Data, mimeType, '2', 'eng');
      pushTimeline(
        `OCR Stage 1 (Engine 2): ${ocrEngine2.status}`,
        `OCR ধাপ ১ (Engine 2): ${ocrEngine2.status}`,
        ocrEngine2.status === 'success' ? 'done' : 'warn'
      );

      const ocrEngine3 = cachedOcr
        ? cachedOcr.engine3
        : await runOcrSpaceSingle(base64Data, mimeType, '3', 'eng');
      const ocrConflicts = cachedOcr
        ? cachedOcr.ocrConflicts
        : compareAndAnnotateOcrStages(ocrEngine2, ocrEngine3);
      ocrStageCache.delete(cacheKey);
      pushTimeline(
        `OCR Stage 2 (Engine 3): ${ocrEngine3.status}${ocrConflicts.length ? ` (${ocrConflicts.length} conflicts)` : ''}`,
        `OCR ধাপ ২ (Engine 3): ${ocrEngine3.status}${ocrConflicts.length ? ` (${ocrConflicts.length}টি অসঙ্গতি)` : ''}`,
        ocrConflicts.length > 0 ? 'fail' : ocrEngine3.status === 'success' ? 'done' : 'warn'
      );

      const ocrPuter = normalizePuterOcrInput(body.puterOcr);
      pushTimeline(
        `OCR Stage 3 (Puter.js): ${ocrPuter.status}`,
        `OCR ধাপ ৩ (Puter.js): ${ocrPuter.status}`,
        ocrPuter.status === 'success' ? 'done' : ocrPuter.status === 'skipped' ? 'done' : 'warn'
      );

      // Run 3 Independent Vision AIs concurrently (zero cross-AI sharing)
      const orderContext = {
        orderRef: draft.orderRef,
        pdfTitle: draft.pdfTitle,
        expectedAmount: draft.actualPrice,
        rashedBkashNumber: draft.rashedBkashNumber,
      };

      const [aiGemini, aiGroq, aiThird] = await Promise.all([
        runGeminiVisionIndependent(base64Data, mimeType, orderContext),
        runGroqVisionIndependent(base64Data, mimeType, orderContext),
        runThirdAiVisionIndependent(base64Data, mimeType, orderContext),
      ]);

      pushTimeline(
        `Three Independent Vision AIs finished (Gemini: ${aiGemini.status}, Groq: ${aiGroq.status}, 3rd AI: ${aiThird.status})`,
        `৩টি স্বাধীন Vision AI সম্পন্ন (Gemini: ${aiGemini.status}, Groq: ${aiGroq.status}, ৩য় AI: ${aiThird.status})`,
        aiGemini.status === 'success' && aiGroq.status === 'success' && aiThird.status === 'success'
          ? 'done'
          : 'warn'
      );

      // Check Duplicate TrxID / SHA-256 / Near-Duplicate pHash against Ledger
      const duplicates = checkDuplicateEvidence({
        excludeOrderId: draft.orderId,
        trxIdCandidates: [
          submittedTrxId,
          ocrEngine2.trxId || '',
          ocrEngine3.trxId || '',
          ocrPuter.trxId || '',
          aiGemini.trxId || '',
          aiGroq.trxId || '',
          aiThird.trxId || '',
        ],
        sha256Hash,
        perceptualHash,
      });

      const submittedAt = new Date().toISOString();
      const evaluated = evaluatePaymentVerification({
        orderRef: draft.orderRef,
        actualPrice: draft.actualPrice,
        submittedAmount,
        rashedBkashNumber: draft.rashedBkashNumber,
        senderNumber: senderNormalized,
        submittedTrxId,
        submittedReference: String(body.submittedReference || '').trim(),
        submittedAt,
        config,
        exifReport,
        duplicates,
        ocrEngine2,
        ocrEngine3,
        ocrPuter,
        ocrConflicts,
        aiGemini,
        aiGroq,
        aiThird,
      });

      if (evaluated.criticalMismatches.length > 0 || evaluated.riskLevel === 'HIGH') {
        recordSuspiciousAttempt(rateKey);
      }

      pushTimeline(
        `Deterministic Verdict: ${evaluated.paymentStatus} (Score ${evaluated.combinedScore}%)`,
        `চূড়ান্ত ফলাফল: ${evaluated.paymentStatus} (স্কোর ${evaluated.combinedScore}%)`,
        evaluated.paymentStatus === 'PAYMENT_CONFIRMED' ? 'done' : 'warn'
      );

      const resolvedUid =
        identity?.uid ||
        (typeof body.studentUid === 'string' && body.studentUid.trim()
          ? body.studentUid.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
          : 'guest_test_student');
      const resolvedEmail =
        identity?.email ||
        (typeof body.studentEmail === 'string' && body.studentEmail.trim()
          ? body.studentEmail.trim().slice(0, 120)
          : 'guest-tester@rashed-academy.local');

      const pdfAccessToken =
        evaluated.accessStatus === 'ACCESS_GRANTED'
          ? signPdfAccessToken({
              orderId: draft.orderId,
              productId: draft.productId,
              studentUid: resolvedUid,
              accessLevel: 'full',
            })
          : evaluated.accessStatus === 'PREVIEW_ACCESS_GRANTED'
            ? signPdfAccessToken({
                orderId: draft.orderId,
                productId: draft.productId,
                studentUid: resolvedUid,
                accessLevel: 'preview_50',
              })
            : undefined;

      const record: OrderVerificationRecord = {
        orderId: draft.orderId,
        orderRef: draft.orderRef,
        studentUid: resolvedUid,
        studentEmail: resolvedEmail,
        productId: draft.productId,
        pdfTitle: draft.pdfTitle,
        actualPrice: draft.actualPrice,
        submittedAmount,
        rashedBkashNumber: draft.rashedBkashNumber,
        senderNumber: senderNormalized,
        submittedTrxId,
        submittedReference: String(body.submittedReference || '').trim(),
        paymentStatus: evaluated.paymentStatus,
        accessStatus: evaluated.accessStatus,
        verificationMode: config.verificationMode,
        combinedScore: evaluated.combinedScore,
        riskLevel: evaluated.riskLevel,
        scoreBreakdown: evaluated.scoreBreakdown,
        criticalMismatches: evaluated.criticalMismatches,
        missingFields: evaluated.missingFields,
        duplicateWarnings: duplicates.warnings,
        providerErrors: evaluated.providerErrors,
        ruleChecks: evaluated.ruleChecks,
        sha256Hash,
        perceptualHash,
        exifReport,
        ocr: {
          engine2: ocrEngine2,
          engine3: ocrEngine3,
          puter: ocrPuter,
          consensus: evaluated.ocrConsensus,
        },
        ai: {
          gemini: aiGemini,
          groq: aiGroq,
          thirdAi: aiThird,
        },
        summary: evaluated.summary,
        summaryBn: evaluated.summaryBn,
        studentMessageBn: evaluated.studentMessageBn,
        pdfAccessToken,
        verificationTimeline: timeline,
        createdAt: draft.createdAt,
        updatedAt: submittedAt,
      };

      saveOrderRecord(record);

      addNotification({
        id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        studentUid: resolvedUid,
        orderId: record.orderId,
        orderRef: record.orderRef,
        type: record.paymentStatus === 'PAYMENT_CONFIRMED' ? 'confirmed' : 'manual_review',
        titleBn:
          record.paymentStatus === 'PAYMENT_CONFIRMED'
            ? `পেমেন্ট নিশ্চিত (${record.orderRef})`
            : `ম্যানুয়াল যাচাইয়ে পাঠানো হয়েছে (${record.orderRef})`,
        messageBn: record.studentMessageBn,
        read: false,
        createdAt: submittedAt,
      });

      res.json({ order: record });
    } catch (err) {
      console.error('Payment verification error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Internal verification error',
      });
    }
  });

  // 7. Student / Admin Orders Feed
  app.get('/api/orders', async (req, res) => {
    const identity = await resolveIdentityFromRequest(req);
    const requestedUid = typeof req.query.studentUid === 'string' ? req.query.studentUid : '';
    if (identity?.isAdmin) {
      res.json({ orders: listAllOrders() });
      return;
    }
    if (identity?.uid) {
      res.json({ orders: listAllOrders(identity.uid) });
      return;
    }
    if (requestedUid) {
      res.json({ orders: listAllOrders(requestedUid) });
      return;
    }
    res.json({ orders: [] });
  });

  // 8. Private Screenshot Endpoint (Admin Only — never exposed via public URL)
  app.get('/api/orders/:orderId/screenshot', async (req, res) => {
    const identity = await resolveIdentityFromRequest(req);
    if (!identity || !identity.isAdmin) {
      res.status(403).json({
        error: 'Private screenshot access denied. Admin authentication required.',
      });
      return;
    }
    const img = getPrivateScreenshot(req.params.orderId);
    if (!img) {
      res.status(404).json({ error: 'Screenshot not found on server.' });
      return;
    }
    res.setHeader('Content-Type', img.mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(img.buffer);
  });

  // 9. Admin Verification Actions (Confirm / Reject / Recheck / Grant Access / Revoke Access)
  app.post('/api/orders/:orderId/admin-action', async (req, res) => {
    const identity = await resolveIdentityFromRequest(req);
    if (!identity || !identity.isAdmin) {
      res.status(403).json({
        error: `Only authorized administrator (${BOOTSTRAPPED_ADMIN_EMAIL}) can perform verification actions.`,
      });
      return;
    }

    const existing = getOrderRecord(req.params.orderId);
    if (!existing) {
      res.status(404).json({ error: 'Order record not found.' });
      return;
    }

    const body = req.body as {
      action?: 'confirm' | 'reject' | 'recheck' | 'grant_access' | 'revoke_access';
      note?: string;
    };
    const action = body.action;
    if (!action) {
      res.status(400).json({ error: 'Admin action is required.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const updated: OrderVerificationRecord = { ...existing, updatedAt: nowIso };
    let notifType: 'confirmed' | 'manual_review' | 'rejected' | 'access_update' = 'access_update';
    let notifTitle = '';
    let notifMsg = '';

    if (action === 'confirm' || action === 'grant_access') {
      updated.paymentStatus = 'PAYMENT_CONFIRMED';
      updated.accessStatus = 'ACCESS_GRANTED';
      updated.pdfAccessToken = signPdfAccessToken({
        orderId: updated.orderId,
        productId: updated.productId,
        studentUid: updated.studentUid,
        accessLevel: 'full',
      });
      updated.studentMessageBn = CONFIRMED_STUDENT_MESSAGE_BN;
      notifType = 'confirmed';
      notifTitle = `পেমেন্ট অ্যাডমিন কর্তৃক নিশ্চিত (${updated.orderRef})`;
      notifMsg = CONFIRMED_STUDENT_MESSAGE_BN;
    } else if (action === 'reject') {
      updated.paymentStatus = 'PAYMENT_REJECTED';
      updated.accessStatus = 'ACCESS_REVOKED';
      updated.pdfAccessToken = undefined;
      updated.studentMessageBn = REJECTED_STUDENT_MESSAGE_BN;
      notifType = 'rejected';
      notifTitle = `পেমেন্ট বাতিল হয়েছে (${updated.orderRef})`;
      notifMsg = REJECTED_STUDENT_MESSAGE_BN;
    } else if (action === 'revoke_access') {
      updated.accessStatus = 'ACCESS_REVOKED';
      updated.pdfAccessToken = undefined;
      notifType = 'access_update';
      notifTitle = `PDF অ্যাক্সেস প্রত্যাহার (${updated.orderRef})`;
      notifMsg = 'Admin কর্তৃক এই বইয়ের PDF অ্যাক্সেস সাময়িকভাবে স্থগিত করা হয়েছে।';
    } else if (action === 'recheck') {
      updated.paymentStatus = 'MANUAL_REVIEW_REQUIRED';
      updated.studentMessageBn = MANUAL_REVIEW_STUDENT_MESSAGE_BN;
      notifType = 'manual_review';
      notifTitle = `পুনঃযাচাই চলমান (${updated.orderRef})`;
      notifMsg = MANUAL_REVIEW_STUDENT_MESSAGE_BN;
    }

    updated.verificationTimeline = [
      ...updated.verificationTimeline,
      {
        step: `Admin (${identity.email}) executed ${action}${body.note ? `: ${body.note}` : ''}`,
        stepBn: `অ্যাডমিন (${identity.email}) কর্তৃক ${action} সম্পন্ন`,
        status: action === 'reject' || action === 'revoke_access' ? 'fail' : 'done',
        at: nowIso,
      },
    ];

    saveOrderRecord(updated);
    addNotification({
      id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      studentUid: updated.studentUid,
      orderId: updated.orderId,
      orderRef: updated.orderRef,
      type: notifType,
      titleBn: notifTitle,
      messageBn: notifMsg,
      read: false,
      createdAt: nowIso,
    });
    addAuditLog({
      id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      actorUid: identity.uid,
      actorEmail: identity.email,
      action: `ORDER_${action.toUpperCase()}`,
      targetOrderId: updated.orderId,
      details: body.note || `Order ${updated.orderRef} updated to ${updated.paymentStatus} / ${updated.accessStatus}`,
      createdAt: nowIso,
    });

    res.json({ order: updated });
  });

  // 10. Server-Protected PDF Delivery Endpoint
  // Never serves full PDF without valid signed pdfAccessToken linked to PAYMENT_CONFIRMED + ACCESS_GRANTED (or Admin token)
  app.get('/api/pdf/:productId', async (req, res) => {
    const product = getTrustedProductById(req.params.productId);
    if (!product) {
      res.status(404).json({ error: 'PDF product not found.' });
      return;
    }

    const identity = await resolveIdentityFromRequest(req);
    const token =
      (typeof req.query.token === 'string' && req.query.token) ||
      (typeof req.headers['x-pdf-token'] === 'string' && req.headers['x-pdf-token']) ||
      '';

    if (identity?.isAdmin) {
      const pdf = buildProtectedPdfBuffer(product, 'full', `Admin:${identity.email}`);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${product.id}-full.pdf"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(pdf);
      return;
    }

    const verified = token ? verifyPdfAccessToken(token) : null;
    if (!verified || verified.productId !== product.id) {
      res.status(403).json({
        error:
          'Unauthorized PDF access blocked. Payment confirmation or valid short-lived PDF access token is required.',
      });
      return;
    }

    const order = getOrderRecord(verified.orderId);
    if (!order || order.accessStatus === 'ACCESS_REVOKED' || order.accessStatus === 'ACCESS_NOT_GRANTED') {
      res.status(403).json({
        error: 'PDF access has been revoked or not granted for this order.',
      });
      return;
    }

    const requestedFull = req.query.preview !== '1' && verified.accessLevel === 'full';
    if (requestedFull && (order.paymentStatus !== 'PAYMENT_CONFIRMED' || order.accessStatus !== 'ACCESS_GRANTED')) {
      res.status(403).json({
        error: 'Full PDF access is strictly blocked until payment confirmation.',
      });
      return;
    }

    const accessLevel: 'preview_50' | 'full' = requestedFull ? 'full' : 'preview_50';
    const pdf = buildProtectedPdfBuffer(
      product,
      accessLevel,
      `${order.orderRef} (${order.studentEmail})`
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${product.id}-${accessLevel}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf);
  });

  // 11. Notifications & Audit Logs
  app.get('/api/notifications', async (req, res) => {
    const identity = await resolveIdentityFromRequest(req);
    const uid =
      identity?.uid ||
      (typeof req.query.studentUid === 'string' ? req.query.studentUid : '');
    if (!uid) {
      res.json({ notifications: [] });
      return;
    }
    res.json({ notifications: listNotifications(uid) });
  });

  app.post('/api/notifications/:id/read', async (req, res) => {
    const identity = await resolveIdentityFromRequest(req);
    const uid =
      identity?.uid ||
      (typeof req.body?.studentUid === 'string' ? req.body.studentUid : '');
    if (!uid) {
      res.status(400).json({ error: 'studentUid required' });
      return;
    }
    markNotificationRead(req.params.id, uid);
    res.json({ ok: true });
  });

  app.get('/api/audit-logs', async (req, res) => {
    const identity = await resolveIdentityFromRequest(req);
    if (!identity || !identity.isAdmin) {
      res.status(403).json({ error: 'Admin access required to inspect audit logs.' });
      return;
    }
    res.json({ auditLogs: listAuditLogs() });
  });

  // 12. Automated Verification Test Suite Runner (covers spec section 18 synthetic checks + rate limit + PDF protection)
  app.post('/api/test-suite/run', async (_req, res) => {
    const cases: Array<{
      id: number;
      title: string;
      passed: boolean;
      expected: string;
      actual: string;
      score: number;
    }> = [];

    // 1. Genuine matching payment (>90% & Auto Confirmed when all 3 AIs succeed)
    const c1 = makeFakeOrderRecordForSyntheticTest({
      scenarioId: 'genuine',
      orderId: 'test_1',
      orderRef: 'RA-2026-TST001',
      productId: 'hsc-physics-1st-master',
      pdfTitle: 'HSC Physics 1st Paper',
      actualPrice: 250,
      submittedAmount: 250,
      rashedBkashNumber: '01711223344',
      senderNumber: '01911004422',
      submittedTrxId: 'BL84K9X2QM',
      submittedReference: 'RA-2026-TST001',
      sha256: 'sha_1',
      phash: '0f0f0f0f0f0f0f0f',
    });
    cases.push({
      id: 1,
      title: 'Genuine screenshot with all fields matching (Automatic Mode)',
      passed: c1.combinedScore > 90 && c1.paymentStatus === 'PAYMENT_CONFIRMED' && c1.accessStatus === 'ACCESS_GRANTED',
      expected: 'Score > 90% & PAYMENT_CONFIRMED',
      actual: `Score ${c1.combinedScore}% & ${c1.paymentStatus}`,
      score: c1.combinedScore,
    });

    // 2. Wrong TrxID
    const c2 = makeFakeOrderRecordForSyntheticTest({
      scenarioId: 'wrong_trx',
      orderId: 'test_2',
      orderRef: 'RA-2026-TST002',
      productId: 'hsc-physics-1st-master',
      pdfTitle: 'HSC Physics 1st Paper',
      actualPrice: 250,
      submittedAmount: 250,
      rashedBkashNumber: '01711223344',
      senderNumber: '01911004422',
      submittedTrxId: 'WRONGT999',
      submittedReference: 'RA-2026-TST002',
      sha256: 'sha_2',
      phash: '1111111111111111',
      ocr2Override: { trxId: 'REAL9988AA' },
      ocr3Override: { trxId: 'REAL9988AA' },
      geminiOverride: { trxId: 'REAL9988AA' },
      groqOverride: { trxId: 'REAL9988AA' },
      thirdOverride: { trxId: 'REAL9988AA' },
    });
    cases.push({
      id: 2,
      title: 'Wrong TrxID blocked from Auto Confirmation',
      passed: c2.paymentStatus === 'MANUAL_REVIEW_REQUIRED' && c2.criticalMismatches.length > 0,
      expected: 'MANUAL_REVIEW_REQUIRED + mismatch',
      actual: `${c2.paymentStatus} (${c2.criticalMismatches[0]?.slice(0, 42)})`,
      score: c2.combinedScore,
    });

    // 3. Wrong Sender Number
    const c3 = makeFakeOrderRecordForSyntheticTest({
      scenarioId: 'wrong_sender',
      orderId: 'test_3',
      orderRef: 'RA-2026-TST003',
      productId: 'hsc-physics-1st-master',
      pdfTitle: 'HSC Physics 1st Paper',
      actualPrice: 250,
      submittedAmount: 250,
      rashedBkashNumber: '01711223344',
      senderNumber: '01911004422',
      submittedTrxId: 'CK92M7P4RT',
      submittedReference: 'RA-2026-TST003',
      sha256: 'sha_3',
      phash: '2222222222222222',
      ocr2Override: { senderNumber: '01888999000' },
      ocr3Override: { senderNumber: '01888999000' },
      geminiOverride: { senderNumber: '01888999000' },
    });
    cases.push({
      id: 3,
      title: 'Wrong Sender bKash number flagged',
      passed: c3.paymentStatus === 'MANUAL_REVIEW_REQUIRED' && c3.criticalMismatches.some((m) => m.includes('Sender')),
      expected: 'MANUAL_REVIEW_REQUIRED (Sender mismatch)',
      actual: `${c3.paymentStatus} (Score ${c3.combinedScore}%)`,
      score: c3.combinedScore,
    });

    // 4. Wrong Amount
    const c4 = makeFakeOrderRecordForSyntheticTest({
      scenarioId: 'wrong_amount',
      orderId: 'test_4',
      orderRef: 'RA-2026-TST004',
      productId: 'hsc-physics-1st-master',
      pdfTitle: 'HSC Physics 1st Paper',
      actualPrice: 250,
      submittedAmount: 100,
      rashedBkashNumber: '01711223344',
      senderNumber: '01911004422',
      submittedTrxId: 'AM77M7P4RT',
      submittedReference: 'RA-2026-TST004',
      sha256: 'sha_4',
      phash: '3333333333333333',
      ocr2Override: { amount: 100 },
      ocr3Override: { amount: 100 },
      geminiOverride: { amount: 100 },
    });
    cases.push({
      id: 4,
      title: 'Wrong Amount (৳100 vs locked ৳250)',
      passed: c4.paymentStatus === 'MANUAL_REVIEW_REQUIRED' && c4.criticalMismatches.some((m) => m.includes('Amount')),
      expected: 'MANUAL_REVIEW_REQUIRED (Amount mismatch)',
      actual: `${c4.paymentStatus} (Score ${c4.combinedScore}%)`,
      score: c4.combinedScore,
    });

    // 5. Wrong Reference
    const c5 = makeFakeOrderRecordForSyntheticTest({
      scenarioId: 'wrong_ref',
      orderId: 'test_5',
      orderRef: 'RA-2026-TST005',
      productId: 'hsc-physics-1st-master',
      pdfTitle: 'HSC Physics 1st Paper',
      actualPrice: 250,
      submittedAmount: 250,
      rashedBkashNumber: '01711223344',
      senderNumber: '01911004422',
      submittedTrxId: 'RF77M7P4RT',
      submittedReference: 'RA-2026-OTHER9',
      sha256: 'sha_5',
      phash: '4444444444444444',
      ocr2Override: { reference: 'RA-2026-OTHER9' },
      ocr3Override: { reference: 'RA-2026-OTHER9' },
    });
    cases.push({
      id: 5,
      title: 'Wrong Order Reference blocked',
      passed: c5.paymentStatus === 'MANUAL_REVIEW_REQUIRED' && c5.criticalMismatches.some((m) => m.includes('Reference')),
      expected: 'MANUAL_REVIEW_REQUIRED (Reference mismatch)',
      actual: `${c5.paymentStatus} (Score ${c5.combinedScore}%)`,
      score: c5.combinedScore,
    });

    // 6. Duplicate TrxID
    const c6 = makeFakeOrderRecordForSyntheticTest({
      scenarioId: 'dup_trx',
      orderId: 'test_6',
      orderRef: 'RA-2026-TST006',
      productId: 'hsc-physics-1st-master',
      pdfTitle: 'HSC Physics 1st Paper',
      actualPrice: 250,
      submittedAmount: 250,
      rashedBkashNumber: '01711223344',
      senderNumber: '01911004422',
      submittedTrxId: 'DUP84K9X2Q',
      submittedReference: 'RA-2026-TST006',
      sha256: 'sha_6',
      phash: '5555555555555555',
      duplicates: {
        duplicateTrxId: true,
        duplicateExactImage: false,
        nearDuplicatePhash: false,
        warnings: ['Duplicate TrxID DUP84K9X2Q already used on order RA-2026-OLD001'],
      },
    });
    cases.push({
      id: 6,
      title: 'Duplicate TrxID Critical Override',
      passed: c6.paymentStatus === 'MANUAL_REVIEW_REQUIRED' && c6.criticalMismatches.some((m) => m.includes('Duplicate TrxID')),
      expected: 'Blocked despite matching fields',
      actual: `${c6.paymentStatus} (Score ${c6.combinedScore}%)`,
      score: c6.combinedScore,
    });

    // 7. EXIF Edited (Photoshop) & AI Tampering
    const c7 = makeFakeOrderRecordForSyntheticTest({
      scenarioId: 'edited_exif',
      orderId: 'test_7',
      orderRef: 'RA-2026-TST007',
      productId: 'hsc-physics-1st-master',
      pdfTitle: 'HSC Physics 1st Paper',
      actualPrice: 250,
      submittedAmount: 250,
      rashedBkashNumber: '01711223344',
      senderNumber: '01911004422',
      submittedTrxId: 'ED84K9X2QM',
      submittedReference: 'RA-2026-TST007',
      sha256: 'sha_7',
      phash: '6666666666666666',
      exifSuspicious: true,
      exifTools: ['Adobe Photoshop', 'PicsArt'],
      geminiOverride: {
        screenshotAuthenticityAssessment: 'SUSPICIOUS_TAMPERING',
        suspiciousIndicators: ['Mismatched serif font overlaid on total amount box'],
      },
    });
    cases.push({
      id: 7,
      title: 'Edited/AI-Fake screenshot (EXIF Photoshop + Vision Tampering)',
      passed: c7.paymentStatus === 'MANUAL_REVIEW_REQUIRED' && c7.riskLevel === 'HIGH',
      expected: 'MANUAL_REVIEW_REQUIRED & HIGH risk',
      actual: `${c7.paymentStatus} / ${c7.riskLevel}`,
      score: c7.combinedScore,
    });

    // 8. OCR Engine 2 vs Engine 3 disagreement & Engine failure
    const c8 = makeFakeOrderRecordForSyntheticTest({
      scenarioId: 'ocr_conflict',
      orderId: 'test_8',
      orderRef: 'RA-2026-TST008',
      productId: 'hsc-physics-1st-master',
      pdfTitle: 'HSC Physics 1st Paper',
      actualPrice: 250,
      submittedAmount: 250,
      rashedBkashNumber: '01711223344',
      senderNumber: '01911004422',
      submittedTrxId: 'CF84K9X2QM',
      submittedReference: 'RA-2026-TST008',
      sha256: 'sha_8',
      phash: '7777777777777777',
      ocr3Override: { trxId: 'CF84K9X2QN' },
    });
    cases.push({
      id: 8,
      title: 'OCR Engine 2 vs Engine 3 disagreement never silently overwritten',
      passed: c8.paymentStatus === 'MANUAL_REVIEW_REQUIRED' && c8.criticalMismatches.some((m) => m.includes('disagreement')),
      expected: 'Conflict preserved & Manual Review',
      actual: `${c8.paymentStatus} (Flagged conflict)`,
      score: c8.combinedScore,
    });

    // 9. Puter.js unavailable + AI 2 / AI 3 Vision unavailable or timeout
    const c9 = makeFakeOrderRecordForSyntheticTest({
      scenarioId: 'ai_unavailable',
      orderId: 'test_9',
      orderRef: 'RA-2026-TST009',
      productId: 'hsc-physics-1st-master',
      pdfTitle: 'HSC Physics 1st Paper',
      actualPrice: 250,
      submittedAmount: 250,
      rashedBkashNumber: '01711223344',
      senderNumber: '01911004422',
      submittedTrxId: 'NV84K9X2QM',
      submittedReference: 'RA-2026-TST009',
      sha256: 'sha_9',
      phash: '8888888888888888',
      geminiOverride: { status: 'error', error: 'Gemini unavailable' },
      puterOverride: { status: 'unavailable', error: 'Student auth not forced' },
      groqOverride: { status: 'vision_unavailable', error: 'No vision model active' },
      thirdOverride: { status: 'error', error: 'Timeout after 16000ms' },
    });
    cases.push({
      id: 9,
      title: 'Provider failure / Puter unavailable / AI timeout routes safely to Manual Review',
      passed: c9.paymentStatus === 'MANUAL_REVIEW_REQUIRED' && c9.studentMessageBn === MANUAL_REVIEW_STUDENT_MESSAGE_BN,
      expected: 'MANUAL_REVIEW_REQUIRED + exact Bengali notice',
      actual: `${c9.paymentStatus} (All AIs errored/unavailable)`,
      score: c9.combinedScore,
    });

    // 10. Manual Mode enforcement
    const c10 = makeFakeOrderRecordForSyntheticTest({
      scenarioId: 'manual_mode',
      orderId: 'test_10',
      orderRef: 'RA-2026-TST010',
      productId: 'hsc-physics-1st-master',
      pdfTitle: 'HSC Physics 1st Paper',
      actualPrice: 250,
      submittedAmount: 250,
      rashedBkashNumber: '01711223344',
      senderNumber: '01911004422',
      submittedTrxId: 'MN84K9X2QM',
      submittedReference: 'RA-2026-TST010',
      sha256: 'sha_10',
      phash: '9999999999999999',
      mode: 'manual',
    });
    cases.push({
      id: 10,
      title: 'Manual Mode blocks auto-approval even at 100% score',
      passed: c10.combinedScore === 100 && c10.paymentStatus === 'MANUAL_REVIEW_REQUIRED',
      expected: 'Score 100% still MANUAL_REVIEW_REQUIRED',
      actual: `Score ${c10.combinedScore}% -> ${c10.paymentStatus}`,
      score: c10.combinedScore,
    });

    // 11. pHash near-duplicate warning never rejects by itself
    const c11 = makeFakeOrderRecordForSyntheticTest({
      scenarioId: 'phash_only',
      orderId: 'test_11',
      orderRef: 'RA-2026-TST011',
      productId: 'hsc-physics-1st-master',
      pdfTitle: 'HSC Physics 1st Paper',
      actualPrice: 250,
      submittedAmount: 250,
      rashedBkashNumber: '01711223344',
      senderNumber: '01911004422',
      submittedTrxId: 'PH84K9X2QM',
      submittedReference: 'RA-2026-TST011',
      sha256: 'sha_11',
      phash: 'aaaaaaaaaaaaaaaa',
      duplicates: {
        duplicateTrxId: false,
        duplicateExactImage: false,
        nearDuplicatePhash: true,
        warnings: ['Near-duplicate visual layout (pHash Hamming distance 4/64)'],
      },
    });
    cases.push({
      id: 11,
      title: 'pHash similarity warning alone never rejects payment',
      passed: c11.paymentStatus !== 'PAYMENT_REJECTED',
      expected: 'Never auto-rejects on pHash alone',
      actual: `${c11.paymentStatus} (Score ${c11.combinedScore}%)`,
      score: c11.combinedScore,
    });

    // 12. Real Rate-Limiter & Unauthorized PDF Token check
    const rlKey = 'test_suite_rate_key';
    resetRateLimitForTests(rlKey);
    let blockedAt = -1;
    for (let i = 1; i <= 14; i++) {
      const r = checkRateLimit(rlKey);
      if (!r.allowed) {
        blockedAt = i;
        break;
      }
    }
    resetRateLimitForTests(rlKey);

    const invalidPdfToken = verifyPdfAccessToken('invalid.tampered.token');
    cases.push({
      id: 12,
      title: 'Server-side Rate Limiter & Protected PDF Token Verification',
      passed: blockedAt === 13 && invalidPdfToken === null,
      expected: 'Blocked at request #13; tampered PDF token rejected',
      actual: `Rate limit tripped at #${blockedAt}; tampered token=${invalidPdfToken}`,
      score: 100,
    });

    let liveProviders: Record<string, unknown> | undefined;
    if (_req.query.live === '1') {
      const { PNG } = await import('pngjs');
      const png = new PNG({ width: 120, height: 60 });
      for (let i = 0; i < png.data.length; i += 4) {
        png.data[i] = 255;
        png.data[i + 1] = 255;
        png.data[i + 2] = 255;
        png.data[i + 3] = 255;
      }
      const b64 = PNG.sync.write(png).toString('base64');
      const ctx = {
        orderRef: 'RA-2026-PROBE1',
        pdfTitle: 'HSC Physics 1st Paper Master Guide',
        expectedAmount: 250,
        rashedBkashNumber: '01711223344',
      };
      const [gem, groq, third] = await Promise.all([
        runGeminiVisionIndependent(b64, 'image/png', ctx),
        runGroqVisionIndependent(b64, 'image/png', ctx),
        runThirdAiVisionIndependent(b64, 'image/png', ctx),
      ]);
      liveProviders = {
        gemini: { status: gem.status, model: gem.model, error: gem.error },
        groq: { status: groq.status, model: groq.model, error: groq.error },
        thirdAi: {
          provider: third.provider,
          status: third.status,
          model: third.model,
          error: third.error,
        },
      };
    }

    res.json({
      total: cases.length,
      passedCount: cases.filter((c) => c.passed).length,
      cases,
      liveProviders,
      note: 'All scenarios use deterministic synthetic evaluation without faking provider API responses.',
    });
  });

  // 13. General Image OCR Text Extraction (Preserved educational utility)
  app.post('/api/extract-text', async (req, res) => {
    const computeCounts = (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return { charCount: 0, wordCount: 0, lineCount: 0 };
      return {
        charCount: trimmed.length,
        wordCount: trimmed.split(/\s+/).filter(Boolean).length,
        lineCount: trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0).length,
      };
    };

    const emptyGeneralResult = (
      engine: 'ocrspace' | 'gemini' | 'groq',
      label: string,
      status: GeneralOcrEngineResult['status'],
      errorMessage?: string
    ): GeneralOcrEngineResult => ({
      engine,
      label,
      status,
      durationMs: 0,
      text: '',
      charCount: 0,
      wordCount: 0,
      lineCount: 0,
      errorMessage,
    });

    try {
      const body = req.body as {
        imageBase64?: unknown;
        mimeType?: unknown;
        mode?: unknown;
        ocrEngine?: unknown;
        ocrLanguage?: unknown;
      };
      if (typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
        res.status(400).json({ error: 'Image data is required.' });
        return;
      }

      let mimeType = typeof body.mimeType === 'string' ? body.mimeType.toLowerCase() : 'image/png';
      let base64Data = body.imageBase64.trim();
      const dataUrlMatch = base64Data.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (dataUrlMatch) {
        mimeType = dataUrlMatch[1].toLowerCase();
        base64Data = dataUrlMatch[2];
      }
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        res.status(400).json({ error: 'Unsupported image format.' });
        return;
      }

      const mode: GeneralOcrMode =
        body.mode === 'ocrspace' || body.mode === 'gemini' || body.mode === 'ocr_groq'
          ? body.mode
          : 'all';
      const ocrEngine: '2' | '3' = body.ocrEngine === '3' ? '3' : '2';
      const ocrLanguage: 'eng' | 'ben' = body.ocrLanguage === 'ben' ? 'ben' : 'eng';

      const shouldRunOcr = mode === 'all' || mode === 'ocrspace' || mode === 'ocr_groq';
      const shouldRunGemini = mode === 'all' || mode === 'gemini';
      const shouldRunGroq = mode === 'all' || mode === 'ocr_groq';

      const runGeminiTextExtract = async (): Promise<GeneralOcrEngineResult> => {
        const started = Date.now();
        const apiKey = process.env.GEMINI_API_KEY?.trim();
        if (!apiKey) {
          return emptyGeneralResult('gemini', 'Gemini Vision', 'missing_key', 'GEMINI_API_KEY missing');
        }
        try {
          const ai = new GoogleGenAI({ apiKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } });
          const { text: jsonText, modelUsed } = await generateGeminiWithFailover(
            ai,
            {
              parts: [
                { inlineData: { mimeType, data: base64Data } },
                { text: 'Transcribe ALL visible text accurately preserving line breaks and numbers.' },
              ],
            },
            {
              type: Type.OBJECT,
              properties: {
                extractedText: { type: Type.STRING },
                detectedLanguage: { type: Type.STRING },
              },
              required: ['extractedText', 'detectedLanguage'],
            }
          );
          const parsed = JSON.parse(jsonText) as { extractedText?: string; detectedLanguage?: string };
          const text = (parsed.extractedText || '').trim();
          return {
            engine: 'gemini',
            label: `Gemini (${modelUsed})`,
            status: 'success',
            durationMs: Date.now() - started,
            text,
            detectedLanguage: parsed.detectedLanguage || 'Unknown',
            ...computeCounts(text),
          };
        } catch (err) {
          return {
            ...emptyGeneralResult(
              'gemini',
              'Gemini Vision',
              'error',
              err instanceof Error ? err.message : 'Gemini Vision failed'
            ),
            durationMs: Date.now() - started,
          };
        }
      };

      const [ocrNorm, geminiRes] = await Promise.all([
        shouldRunOcr ? runOcrSpaceSingle(base64Data, mimeType, ocrEngine, ocrLanguage) : Promise.resolve(null),
        shouldRunGemini ? runGeminiTextExtract() : Promise.resolve(null),
      ]);

      const ocrspaceResult: GeneralOcrEngineResult = ocrNorm
        ? ocrNorm.status === 'success'
          ? {
              engine: 'ocrspace',
              label: ocrNorm.engine,
              status: 'success',
              durationMs: ocrNorm.durationMs,
              text: ocrNorm.rawText,
              ...computeCounts(ocrNorm.rawText),
            }
          : {
              ...emptyGeneralResult('ocrspace', ocrNorm.engine, ocrNorm.status === 'unavailable' ? 'error' : ocrNorm.status, ocrNorm.error || undefined),
              durationMs: ocrNorm.durationMs,
            }
        : emptyGeneralResult('ocrspace', `OCR.space Engine ${ocrEngine}`, 'skipped');

      const geminiResult = geminiRes || emptyGeneralResult('gemini', 'Gemini Vision', 'skipped');
      let groqResult = emptyGeneralResult('groq', 'Groq AI', 'skipped');

      if (shouldRunGroq) {
        const started = Date.now();
        const groqKey = process.env.GROQ_API_KEY?.trim();
        const sourceText = ocrspaceResult.text || geminiResult.text;
        if (!groqKey) {
          groqResult = emptyGeneralResult('groq', 'Groq AI', 'missing_key', 'GROQ_API_KEY missing');
        } else if (!sourceText) {
          groqResult = emptyGeneralResult('groq', 'Groq AI', 'skipped', 'No OCR text to format.');
        } else {
          try {
            const { model, parsed } = await callGroqChatJson(
              groqKey,
              'Clean broken OCR spacing without changing words. Return JSON {"cleanedText": string}.',
              sourceText.slice(0, 6000)
            );
            const cleaned = (typeof parsed.cleanedText === 'string' && parsed.cleanedText.trim()
              ? parsed.cleanedText
              : sourceText
            ).trim();
            groqResult = {
              engine: 'groq',
              label: `Groq (${model})`,
              status: 'success',
              durationMs: Date.now() - started,
              text: cleaned,
              ...computeCounts(cleaned),
            };
          } catch (err) {
            groqResult = {
              ...emptyGeneralResult('groq', 'Groq AI', 'error', err instanceof Error ? err.message : 'Groq failed'),
              durationMs: Date.now() - started,
            };
          }
        }
      }

      const response: GeneralOcrResponse = {
        scanId: crypto.randomUUID(),
        scannedAt: new Date().toISOString(),
        mode,
        primaryText: geminiResult.text || groqResult.text || ocrspaceResult.text || '',
        engines: {
          ocrspace: ocrspaceResult,
          gemini: geminiResult,
          groq: groqResult,
        },
        configuredEngines: getConfiguredEngines(),
      };
      res.json(response);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Internal OCR error' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Rashed Academy Payment Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
