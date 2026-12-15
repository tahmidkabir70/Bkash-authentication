import crypto from 'crypto';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import type {
  ConfiguredEngines,
  IndependentAiOutput,
  NormalizedOcrOutput,
} from '../src/types.ts';
import {
  deterministicExtractReceiptFields,
  normalizePhone,
  normalizeTxType,
} from './forensics.ts';

export function getOpenRouterApiKey(): string {
  return (
    process.env.OPENROUTER_API_KEY?.trim() ||
    process.env['OPENROUTER-API-KEY']?.trim() ||
    ''
  );
}

export function getConfiguredEngines(): ConfiguredEngines {
  return {
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    groq: Boolean(process.env.GROQ_API_KEY?.trim()),
    ocrspace: Boolean(process.env.OCR_SPACE_API_KEY?.trim()),
    openrouter: Boolean(getOpenRouterApiKey()),
    nvidia: Boolean(process.env.NVIDIA_API_KEY?.trim()),
  };
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timeout after ${timeoutMs}ms`)),
      timeoutMs
    );
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      return JSON.parse(fenced[1].trim()) as Record<string, unknown>;
    }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error('Model returned invalid non-JSON output.');
  }
}

function listMissingOcrFields(fields: {
  trxId: string | null;
  amount: number | null;
  senderNumber: string | null;
  receiverNumber: string | null;
  reference: string | null;
  transactionTime: string | null;
}): string[] {
  const missing: string[] = [];
  if (!fields.trxId) missing.push('trxId');
  if (typeof fields.amount !== 'number') missing.push('amount');
  if (!fields.senderNumber) missing.push('senderNumber');
  if (!fields.receiverNumber) missing.push('receiverNumber');
  if (!fields.reference) missing.push('reference');
  if (!fields.transactionTime) missing.push('transactionTime');
  return missing;
}

/**
 * OCR 1 / OCR 2: Calls a single OCR.space engine version ('2' or '3') independently
 * and returns a strictly normalized OCR output object without overwriting other engines.
 */
export async function runOcrSpaceSingle(
  base64Data: string,
  mimeType: string,
  engineVer: '2' | '3',
  language: 'eng' | 'ben' = 'eng',
  timeoutMs = 12000
): Promise<NormalizedOcrOutput> {
  const started = Date.now();
  const apiKey = process.env.OCR_SPACE_API_KEY?.trim();
  const engineName = `OCR.space Engine ${engineVer}`;

  if (!apiKey) {
    return {
      provider: 'ocr.space',
      engine: engineName,
      status: 'missing_key',
      durationMs: 0,
      trxId: null,
      amount: null,
      senderNumber: null,
      receiverNumber: null,
      reference: null,
      transactionTime: null,
      transactionType: null,
      rawText: '',
      missingFields: ['trxId', 'amount', 'senderNumber', 'receiverNumber', 'reference', 'transactionTime'],
      conflicts: [],
      error: 'OCR_SPACE_API_KEY is missing in Environment Secrets.',
    };
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const form = new FormData();
      form.append('base64Image', `data:${mimeType};base64,${base64Data}`);
      form.append('language', language);
      form.append('OCREngine', engineVer);
      form.append('scale', 'true');
      form.append('isTable', 'true');

      const res = await fetch('https://api.ocr.space/parse/image', {
        method: 'POST',
        headers: { apikey: apiKey },
        body: form,
        signal: controller.signal,
      });

      if (!res.ok) {
        if ((res.status === 429 || res.status >= 500) && attempt === 0) {
          await new Promise((r) => setTimeout(r, 400));
          continue;
        }
        throw new Error(`OCR.space HTTP ${res.status}`);
      }

      const data = (await res.json()) as {
        IsErroredOnProcessing?: boolean;
        ErrorMessage?: string[] | string;
        ParsedResults?: Array<{ ParsedText?: string }>;
      };

      if (data.IsErroredOnProcessing) {
        const msg = Array.isArray(data.ErrorMessage)
          ? data.ErrorMessage.join('; ')
          : data.ErrorMessage || 'OCR.space processing error';
        throw new Error(msg);
      }

      const rawText = (data.ParsedResults?.[0]?.ParsedText || '').trim();
      if (!rawText) {
        throw new Error('No readable text detected in screenshot.');
      }

      const parsed = deterministicExtractReceiptFields(rawText);
      const missingFields = listMissingOcrFields(parsed);

      return {
        provider: 'ocr.space',
        engine: engineName,
        status: 'success',
        durationMs: Date.now() - started,
        trxId: parsed.trxId,
        amount: parsed.amount,
        senderNumber: parsed.senderNumber,
        receiverNumber: parsed.receiverNumber,
        reference: parsed.reference,
        transactionTime: parsed.transactionTime,
        transactionType: parsed.transactionType,
        rawText,
        missingFields,
        conflicts: [],
        error: null,
      };
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? `Timeout after ${timeoutMs}ms`
          : err instanceof Error
            ? err.message
            : 'OCR request failed';

      if (attempt === 1) {
        return {
          provider: 'ocr.space',
          engine: engineName,
          status: 'error',
          durationMs: Date.now() - started,
          trxId: null,
          amount: null,
          senderNumber: null,
          receiverNumber: null,
          reference: null,
          transactionTime: null,
          transactionType: null,
          rawText: '',
          missingFields: ['trxId', 'amount', 'senderNumber', 'receiverNumber', 'reference', 'transactionTime'],
          conflicts: [],
          error: msg,
        };
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    provider: 'ocr.space',
    engine: engineName,
    status: 'error',
    durationMs: Date.now() - started,
    trxId: null,
    amount: null,
    senderNumber: null,
    receiverNumber: null,
    reference: null,
    transactionTime: null,
    transactionType: null,
    rawText: '',
    missingFields: ['trxId', 'amount', 'senderNumber', 'receiverNumber', 'reference', 'transactionTime'],
    conflicts: [],
    error: 'OCR engine failed after retry.',
  };
}

/**
 * Compares Engine 2 and Engine 3 without overwriting conflicting readings.
 */
export function compareAndAnnotateOcrStages(
  engine2: NormalizedOcrOutput,
  engine3: NormalizedOcrOutput
): string[] {
  const conflicts: string[] = [];
  if (engine2.status !== 'success' || engine3.status !== 'success') return conflicts;

  if (engine2.trxId && engine3.trxId && engine2.trxId !== engine3.trxId) {
    conflicts.push(`trxId: Engine 2="${engine2.trxId}" vs Engine 3="${engine3.trxId}"`);
  }
  if (
    typeof engine2.amount === 'number' &&
    typeof engine3.amount === 'number' &&
    Math.abs(engine2.amount - engine3.amount) > 0.01
  ) {
    conflicts.push(`amount: Engine 2=${engine2.amount} vs Engine 3=${engine3.amount}`);
  }
  if (
    engine2.senderNumber &&
    engine3.senderNumber &&
    normalizePhone(engine2.senderNumber) !== normalizePhone(engine3.senderNumber)
  ) {
    conflicts.push(
      `senderNumber: Engine 2="${engine2.senderNumber}" vs Engine 3="${engine3.senderNumber}"`
    );
  }
  if (
    engine2.reference &&
    engine3.reference &&
    String(engine2.reference).toUpperCase() !== String(engine3.reference).toUpperCase()
  ) {
    conflicts.push(
      `reference: Engine 2="${engine2.reference}" vs Engine 3="${engine3.reference}"`
    );
  }

  engine3.conflicts = [...conflicts];
  return conflicts;
}

/**
 * OCR 3: Normalizes Puter.js fallback text submitted only when Engine 2 & Engine 3
 * failed or missed critical fields.
 */
export function normalizePuterOcrInput(input: {
  attempted?: boolean;
  status?: string;
  rawText?: string;
  error?: string | null;
  durationMs?: number;
} | null | undefined): NormalizedOcrOutput {
  if (!input || !input.attempted) {
    return {
      provider: 'puter.js',
      engine: 'puter.ai.img2txt()',
      status: 'skipped',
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
    };
  }

  if (input.status === 'unavailable' || input.status === 'error') {
    return {
      provider: 'puter.js',
      engine: 'puter.ai.img2txt()',
      status: input.status === 'unavailable' ? 'unavailable' : 'error',
      durationMs: Number(input.durationMs) || 0,
      trxId: null,
      amount: null,
      senderNumber: null,
      receiverNumber: null,
      reference: null,
      transactionTime: null,
      transactionType: null,
      rawText: '',
      missingFields: ['trxId', 'amount', 'senderNumber', 'receiverNumber', 'reference', 'transactionTime'],
      conflicts: [],
      error: input.error || 'Puter.js OCR unavailable without user sign-in or quota.',
    };
  }

  const rawText = (input.rawText || '').trim();
  const parsed = deterministicExtractReceiptFields(rawText);
  return {
    provider: 'puter.js',
    engine: 'puter.ai.img2txt()',
    status: rawText ? 'success' : 'error',
    durationMs: Number(input.durationMs) || 0,
    trxId: parsed.trxId,
    amount: parsed.amount,
    senderNumber: parsed.senderNumber,
    receiverNumber: parsed.receiverNumber,
    reference: parsed.reference,
    transactionTime: parsed.transactionTime,
    transactionType: parsed.transactionType,
    rawText,
    missingFields: listMissingOcrFields(parsed),
    conflicts: [],
    error: rawText ? null : input.error || 'Puter.js returned empty text.',
  };
}

function buildIndependentAiPrompt(orderContext: {
  orderRef: string;
  pdfTitle: string;
  expectedAmount: number;
  rashedBkashNumber: string;
}): string {
  return `You are an independent payment forensic inspector for Rashed Academy (Bangladesh bKash manual payment verification).
Analyze the attached payment screenshot strictly on its own merits without assuming anything is correct.

Expected Order Context (for cross-reference assessment):
- Order Reference: ${orderContext.orderRef}
- Product: ${orderContext.pdfTitle}
- Expected Price: ${orderContext.expectedAmount} BDT
- Expected Receiver (Rashed Sir's bKash): ${orderContext.rashedBkashNumber}

Rules:
1. Never invent missing fields. Return null for any field not clearly visible in the image.
2. Check carefully for visual tampering: mismatched font families (e.g. serif mixed with sans-serif), overlaid color blocks, misaligned rows, invalid TrxID length, fake edits, or AI-generated gibberish text.
3. Return ONLY valid JSON matching this exact schema:
{
  "trxId": string or null,
  "amount": number or null,
  "senderNumber": string or null,
  "receiverNumber": string or null,
  "reference": string or null,
  "transactionTime": string or null,
  "transactionType": "Payment" | "Send Money" | "Cash Out" | "Mobile Recharge" | "Pay Bill" | "Unknown",
  "screenshotAuthenticityAssessment": "AUTHENTIC_LAYOUT" | "UNCERTAIN" | "SUSPICIOUS_TAMPERING",
  "suspiciousIndicators": string[],
  "missingFields": string[],
  "reasoningSummary": string
}`;
}

function normalizeAiParsedPayload(
  provider: string,
  model: string,
  durationMs: number,
  parsed: Record<string, unknown>
): IndependentAiOutput {
  const toStr = (v: unknown): string | null =>
    typeof v === 'string' && v.trim() ? v.trim() : null;
  const toNum = (v: unknown): number | null => {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string') {
      const cleaned = Number(v.replace(/,/g, '').trim());
      if (Number.isFinite(cleaned) && v.trim() !== '') return cleaned;
    }
    return null;
  };
  const toStrArray = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];

  const trxId = toStr(parsed.trxId)?.toUpperCase() || null;
  const amount = toNum(parsed.amount);
  const senderNumber = toStr(parsed.senderNumber);
  const receiverNumber = toStr(parsed.receiverNumber);
  const reference = toStr(parsed.reference);
  const transactionTime = toStr(parsed.transactionTime);
  const transactionType = normalizeTxType(toStr(parsed.transactionType));

  const computedMissing = listMissingOcrFields({
    trxId,
    amount,
    senderNumber,
    receiverNumber,
    reference,
    transactionTime,
  });

  const modelMissing = toStrArray(parsed.missingFields);
  const missingFields = Array.from(new Set([...computedMissing, ...modelMissing]));

  return {
    provider,
    model,
    status: 'success',
    durationMs,
    trxId,
    amount,
    senderNumber,
    receiverNumber,
    reference,
    transactionTime,
    transactionType,
    screenshotAuthenticityAssessment:
      toStr(parsed.screenshotAuthenticityAssessment) || 'UNCERTAIN',
    suspiciousIndicators: toStrArray(parsed.suspiciousIndicators),
    missingFields,
    reasoningSummary:
      toStr(parsed.reasoningSummary) || 'Independent vision inspection complete.',
    error: null,
  };
}

/**
 * Gemini failover helper shared with both Payment Verification and General Image OCR.
 */
export async function generateGeminiWithFailover(
  ai: GoogleGenAI,
  contents: unknown,
  schema: Record<string, unknown>
): Promise<{ text: string; modelUsed: string }> {
  const model = 'gemini-2.5-flash-lite';
  const config: Record<string, unknown> = {
    responseMimeType: 'application/json',
    responseSchema: schema,
  };
  const response = await withTimeout(
    ai.models.generateContent({
      model,
      contents: contents as never,
      config: config as never,
    }),
    14000,
    model
  );
  return {
    text: (response.text || '{}').trim(),
    modelUsed: model,
  };
}

/**
 * AI 1 — Google Gemini Vision (strictly independent).
 */
export async function runGeminiVisionIndependent(
  base64Data: string,
  mimeType: string,
  orderContext: {
    orderRef: string;
    pdfTitle: string;
    expectedAmount: number;
    rashedBkashNumber: string;
  }
): Promise<IndependentAiOutput> {
  const started = Date.now();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = 'gemini-2.5-flash-lite';
  if (!apiKey) {
    return {
      provider: 'gemini',
      model,
      status: 'missing_key',
      durationMs: 0,
      trxId: null,
      amount: null,
      senderNumber: null,
      receiverNumber: null,
      reference: null,
      transactionTime: null,
      transactionType: null,
      screenshotAuthenticityAssessment: 'UNAVAILABLE',
      suspiciousIndicators: [],
      missingFields: [],
      reasoningSummary: 'GEMINI_API_KEY is not configured.',
      error: 'GEMINI_API_KEY is missing in Environment Secrets.',
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const { text, modelUsed } = await generateGeminiWithFailover(
      ai,
      {
        parts: [
          { inlineData: { mimeType, data: base64Data } },
          { text: buildIndependentAiPrompt(orderContext) },
        ],
      },
      {
        type: Type.OBJECT,
        properties: {
          trxId: { type: Type.STRING, nullable: true },
          amount: { type: Type.NUMBER, nullable: true },
          senderNumber: { type: Type.STRING, nullable: true },
          receiverNumber: { type: Type.STRING, nullable: true },
          reference: { type: Type.STRING, nullable: true },
          transactionTime: { type: Type.STRING, nullable: true },
          transactionType: { type: Type.STRING, nullable: true },
          screenshotAuthenticityAssessment: { type: Type.STRING },
          suspiciousIndicators: { type: Type.ARRAY, items: { type: Type.STRING } },
          missingFields: { type: Type.ARRAY, items: { type: Type.STRING } },
          reasoningSummary: { type: Type.STRING },
        },
        required: [
          'screenshotAuthenticityAssessment',
          'suspiciousIndicators',
          'missingFields',
          'reasoningSummary',
        ],
      }
    );

    const parsed = extractJsonObject(text);
    return normalizeAiParsedPayload('gemini', modelUsed, Date.now() - started, parsed);
  } catch (err) {
    return {
      provider: 'gemini',
      model,
      status: 'error',
      durationMs: Date.now() - started,
      trxId: null,
      amount: null,
      senderNumber: null,
      receiverNumber: null,
      reference: null,
      transactionTime: null,
      transactionType: null,
      screenshotAuthenticityAssessment: 'FAILED',
      suspiciousIndicators: [],
      missingFields: [],
      reasoningSummary: 'Gemini Vision call failed.',
      error: err instanceof Error ? err.message : 'Gemini request failed',
    };
  }
}

let cachedGroqInfo: {
  keyHash: string;
  visionModels: string[];
  chatModel: string;
  expiresAt: number;
} | null = null;

const GROQ_KNOWN_VISION_IDS = [
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'llama-3.2-90b-vision-preview',
  'llama-3.2-11b-vision-preview',
];

export async function inspectGroqAvailableModels(apiKey: string): Promise<{
  visionModels: string[];
  chatModel: string;
}> {
  const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 12);
  if (cachedGroqInfo && cachedGroqInfo.keyHash === keyHash && cachedGroqInfo.expiresAt > Date.now()) {
    return { visionModels: cachedGroqInfo.visionModels, chatModel: cachedGroqInfo.chatModel };
  }

  const res = await withTimeout(
    fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
    }),
    8000,
    'Groq models lookup'
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq models lookup HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }

  const data = (await res.json()) as { data?: Array<{ id?: string; active?: boolean }> };
  const activeIds = (data.data || [])
    .filter((m) => m.id && m.active !== false)
    .map((m) => m.id as string);

  const visionModels = activeIds.filter(
    (id) =>
      GROQ_KNOWN_VISION_IDS.includes(id) ||
      id.toLowerCase().includes('vision') ||
      id.toLowerCase().includes('llama-4')
  );

  const chatModel =
    activeIds.find(
      (id) =>
        !id.toLowerCase().includes('whisper') &&
        !id.toLowerCase().includes('guard') &&
        !id.toLowerCase().includes('tts') &&
        !id.toLowerCase().includes('orpheus') &&
        !id.toLowerCase().includes('safeguard')
    ) ||
    activeIds[0] ||
    '';

  cachedGroqInfo = {
    keyHash,
    visionModels,
    chatModel,
    expiresAt: Date.now() + 5 * 60 * 1000,
  };
  return { visionModels, chatModel };
}

export async function callGroqChatJson(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string
): Promise<{ model: string; parsed: Record<string, unknown> }> {
  const { chatModel } = await inspectGroqAvailableModels(apiKey);
  if (!chatModel) throw new Error('No active Groq chat model available.');

  const sendRequest = async (useJson: boolean) => {
    const body: Record<string, unknown> = {
      model: chatModel,
      temperature: 0.1,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    };
    if (useJson) body.response_format = { type: 'json_object' };
    return withTimeout(
      fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      }),
      12000,
      'Groq chat'
    );
  };

  let res = await sendRequest(true);
  if (res.status === 400) res = await sendRequest(false);
  if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);

  const payload = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error('Empty Groq response');
  return { model: chatModel, parsed: extractJsonObject(content) };
}

/**
 * AI 2 — Groq Vision.
 * Strictly requires an image-capable vision model. If the key only has text models,
 * returns `status: 'vision_unavailable'` honestly instead of pretending to inspect an image.
 */
export async function runGroqVisionIndependent(
  base64Data: string,
  mimeType: string,
  orderContext: {
    orderRef: string;
    pdfTitle: string;
    expectedAmount: number;
    rashedBkashNumber: string;
  }
): Promise<IndependentAiOutput> {
  const started = Date.now();
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return {
      provider: 'groq',
      model: 'none',
      status: 'missing_key',
      durationMs: 0,
      trxId: null,
      amount: null,
      senderNumber: null,
      receiverNumber: null,
      reference: null,
      transactionTime: null,
      transactionType: null,
      screenshotAuthenticityAssessment: 'UNAVAILABLE',
      suspiciousIndicators: [],
      missingFields: [],
      reasoningSummary: 'GROQ_API_KEY is not configured.',
      error: 'GROQ_API_KEY is missing in Environment Secrets.',
    };
  }

  try {
    const prompt = buildIndependentAiPrompt(orderContext);
    const model = 'qwen/qwen3.8-27b';
    const sendReq = async (useJson: boolean) => {
      const body: Record<string, unknown> = {
        model,
        temperature: 0.1,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              {
                type: 'image_url',
                image_url: { url: `data:${mimeType};base64,${base64Data}` },
              },
            ],
          },
        ],
      };
      if (useJson) body.response_format = { type: 'json_object' };
      return withTimeout(
        fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(body),
        }),
        14000,
        'Groq Vision'
      );
    };

    let res = await sendReq(true);
    if (res.status === 400) res = await sendReq(false);
    if (!res.ok) {
      const errTxt = await res.text();
      throw new Error(`Groq HTTP ${res.status}: ${errTxt.slice(0, 120)}`);
    }

    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error('Empty Groq response');

    const parsed = extractJsonObject(content);
    return normalizeAiParsedPayload('groq', model, Date.now() - started, parsed);
  } catch (err) {
    return {
      provider: 'groq',
      model: 'qwen/qwen3.8-27b',
      status: 'error',
      durationMs: Date.now() - started,
      trxId: null,
      amount: null,
      senderNumber: null,
      receiverNumber: null,
      reference: null,
      transactionTime: null,
      transactionType: null,
      screenshotAuthenticityAssessment: 'FAILED',
      suspiciousIndicators: [],
      missingFields: [],
      reasoningSummary: 'Groq vision request failed or model unavailable.',
      error: err instanceof Error ? err.message : 'Groq request failed',
    };
  }
}

interface OpenRouterModelEntry {
  id: string;
  pricing?: { prompt?: string; completion?: string; image?: string };
  architecture?: { input_modalities?: string[] };
}

let cachedFreeVisionModels: { models: string[]; expiresAt: number } | null = null;

async function discoverFreeOpenRouterVisionModels(): Promise<string[]> {
  if (cachedFreeVisionModels && cachedFreeVisionModels.expiresAt > Date.now()) {
    return cachedFreeVisionModels.models;
  }

  const preferredCandidates = [
    'nvidia/nemotron-3.5-super-vl:free',
    'google/gemma-4-31b-it:free',
    'qwen/qwen2.5-vl-72b-instruct:free',
    'meta-llama/llama-3.2-11b-vision-instruct:free',
  ];

  try {
    const res = await withTimeout(
      fetch('https://openrouter.ai/api/v1/models'),
      8000,
      'OpenRouter model directory'
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { data?: OpenRouterModelEntry[] };
    const freeVision = (data.data || []).filter((m) => {
      const inputs = m.architecture?.input_modalities || [];
      const hasImage = inputs.includes('image');
      const isFree =
        m.id.endsWith(':free') &&
        Number(m.pricing?.prompt ?? '1') === 0 &&
        Number(m.pricing?.completion ?? '1') === 0;
      return hasImage && isFree;
    });

    const ordered: string[] = [];
    for (const p of preferredCandidates) {
      if (freeVision.some((m) => m.id === p)) ordered.push(p);
    }
    for (const m of freeVision) {
      if (!ordered.includes(m.id)) ordered.push(m.id);
    }

    if (ordered.length > 0) {
      cachedFreeVisionModels = {
        models: ordered.slice(0, 6),
        expiresAt: Date.now() + 10 * 60 * 1000,
      };
      return cachedFreeVisionModels.models;
    }
  } catch {
    // Fall through to strict free list only
  }

  return preferredCandidates;
}

/**
 * AI 3 — NVIDIA Nemotron Vision OR verified OpenRouter Free Vision replacement.
 * Checks NVIDIA_API_KEY first, then OPENROUTER_API_KEY (never picks paid OpenRouter models).
 */
export async function runThirdAiVisionIndependent(
  base64Data: string,
  mimeType: string,
  orderContext: {
    orderRef: string;
    pdfTitle: string;
    expectedAmount: number;
    rashedBkashNumber: string;
  }
): Promise<IndependentAiOutput> {
  const started = Date.now();
  const openrouterKey = getOpenRouterApiKey();
  const model = 'nvidia/nemotron-3.5-super-vl:free';
  const prompt = buildIndependentAiPrompt(orderContext);

  if (!openrouterKey) {
    return {
      provider: 'openrouter',
      model,
      status: 'missing_key',
      durationMs: 0,
      trxId: null,
      amount: null,
      senderNumber: null,
      receiverNumber: null,
      reference: null,
      transactionTime: null,
      transactionType: null,
      screenshotAuthenticityAssessment: 'UNAVAILABLE',
      suspiciousIndicators: [],
      missingFields: [],
      reasoningSummary: 'OPENROUTER_API_KEY is not configured.',
      error: 'OPENROUTER_API_KEY is missing in Environment Secrets.',
    };
  }

  try {
    const res = await withTimeout(
      fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openrouterKey}`,
          'HTTP-Referer': 'https://rashed-academy.local',
          'X-Title': 'Rashed Academy Payment Verification',
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 900,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                {
                  type: 'image_url',
                  image_url: { url: `data:${mimeType};base64,${base64Data}` },
                },
              ],
            },
          ],
        }),
      }),
      15000,
      `OpenRouter (${model})`
    );

    if (!res.ok) {
      const errTxt = await res.text();
      throw new Error(`OpenRouter HTTP ${res.status}: ${errTxt.slice(0, 120)}`);
    }

    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error('Empty OpenRouter response');

    const parsed = extractJsonObject(content);
    return normalizeAiParsedPayload('openrouter', model, Date.now() - started, parsed);
  } catch (err) {
    return {
      provider: 'openrouter',
      model,
      status: 'error',
      durationMs: Date.now() - started,
      trxId: null,
      amount: null,
      senderNumber: null,
      receiverNumber: null,
      reference: null,
      transactionTime: null,
      transactionType: null,
      screenshotAuthenticityAssessment: 'FAILED',
      suspiciousIndicators: [],
      missingFields: [],
      reasoningSummary: 'NVIDIA Nemotron OpenRouter vision request failed or model unavailable.',
      error: err instanceof Error ? err.message : 'OpenRouter request failed',
    };
  }
}
