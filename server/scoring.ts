import type {
  ExifForensicReport,
  IndependentAiOutput,
  NormalizedOcrOutput,
  OrderVerificationRecord,
  PublicPaymentConfig,
  RuleCheck,
  ScoreFactor,
  TransactionType,
} from '../src/types.ts';
import {
  normalizePhone,
  parseReceiptTimestampBdt,
  phonesMatchWithMasking,
} from './forensics.ts';

export const MANUAL_REVIEW_STUDENT_MESSAGE_BN =
  'তোমার পেমেন্টের তথ্য জমা হয়েছে। আমাদের স্বয়ংক্রিয় যাচাই প্রক্রিয়ায় পেমেন্টটি নিশ্চিত করা সম্ভব হয়নি। তাই অর্ডারটি Admin-এর Manual Verification-এর জন্য পাঠানো হয়েছে। অনুগ্রহ করে অপেক্ষা করো। যাচাই সম্পন্ন হলে তোমাকে জানানো হবে।';

export const CONFIRMED_STUDENT_MESSAGE_BN =
  'অভিনন্দন! তোমার পেমেন্ট সফলভাবে যাচাই ও নিশ্চিত হয়েছে। এখন My PDFs থেকে সম্পূর্ণ PDF বইটি পড়তে ও ডাউনলোড করতে পারবে।';

export const REJECTED_STUDENT_MESSAGE_BN =
  'দুঃখিত, যাচাই শেষে তোমার পেমেন্টটি গ্রহণ করা সম্ভব হয়নি। অনুগ্রহ করে সঠিক TrxID, রেফারেন্স ও আসল স্ক্রিনশটসহ আবার চেষ্টা করো বা Admin-এর সাথে যোগাযোগ করো।';

export interface EvaluateVerificationInput {
  orderRef: string;
  actualPrice: number;
  submittedAmount: number;
  rashedBkashNumber: string;
  senderNumber: string;
  submittedTrxId: string;
  submittedReference: string;
  submittedAt: string;
  config: PublicPaymentConfig;
  exifReport: ExifForensicReport;
  duplicates: {
    duplicateTrxId: boolean;
    duplicateExactImage: boolean;
    nearDuplicatePhash: boolean;
    warnings: string[];
  };
  ocrEngine2: NormalizedOcrOutput;
  ocrEngine3: NormalizedOcrOutput;
  ocrPuter: NormalizedOcrOutput;
  ocrConflicts: string[];
  aiGemini: IndependentAiOutput;
  aiGroq: IndependentAiOutput;
  aiThird: IndependentAiOutput;
}

export interface EvaluatedVerificationResult {
  ocrConsensus: OrderVerificationRecord['ocr']['consensus'];
  scoreBreakdown: ScoreFactor[];
  combinedScore: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  criticalMismatches: string[];
  missingFields: string[];
  providerErrors: string[];
  ruleChecks: RuleCheck[];
  paymentStatus: OrderVerificationRecord['paymentStatus'];
  accessStatus: OrderVerificationRecord['accessStatus'];
  summary: string;
  summaryBn: string;
  studentMessageBn: string;
}

function pickModeString(values: Array<string | null | undefined>): string | null {
  const counts = new Map<string, number>();
  for (const v of values) {
    const clean = v?.trim();
    if (!clean) continue;
    counts.set(clean, (counts.get(clean) || 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [val, cnt] of counts.entries()) {
    if (cnt > bestCount) {
      best = val;
      bestCount = cnt;
    }
  }
  return best;
}

function pickModeNumber(values: Array<number | null | undefined>): number | null {
  const counts = new Map<number, number>();
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    counts.set(v, (counts.get(v) || 0) + 1);
  }
  let best: number | null = null;
  let bestCount = 0;
  for (const [val, cnt] of counts.entries()) {
    if (cnt > bestCount) {
      best = val;
      bestCount = cnt;
    }
  }
  return best;
}

export function evaluatePaymentVerification(
  input: EvaluateVerificationInput
): EvaluatedVerificationResult {
  const aiList = [input.aiGemini, input.aiGroq, input.aiThird];
  const ocrList = [input.ocrEngine2, input.ocrEngine3, input.ocrPuter];

  const successfulAis = aiList.filter((a) => a.status === 'success');
  const successfulOcrs = ocrList.filter((o) => o.status === 'success');

  // Build consensus primarily from OCR + independent AIs without modifying individual outputs
  const consensusTrxId = pickModeString([
    input.ocrEngine2.trxId,
    input.ocrEngine3.trxId,
    input.ocrPuter.trxId,
    input.aiGemini.trxId,
    input.aiGroq.trxId,
    input.aiThird.trxId,
  ])?.toUpperCase() || null;

  const consensusAmount = pickModeNumber([
    input.ocrEngine2.amount,
    input.ocrEngine3.amount,
    input.ocrPuter.amount,
    input.aiGemini.amount,
    input.aiGroq.amount,
    input.aiThird.amount,
  ]);

  const consensusSender = pickModeString([
    input.ocrEngine2.senderNumber,
    input.ocrEngine3.senderNumber,
    input.ocrPuter.senderNumber,
    input.aiGemini.senderNumber,
    input.aiGroq.senderNumber,
    input.aiThird.senderNumber,
  ]);

  const consensusReceiver = pickModeString([
    input.ocrEngine2.receiverNumber,
    input.ocrEngine3.receiverNumber,
    input.ocrPuter.receiverNumber,
    input.aiGemini.receiverNumber,
    input.aiGroq.receiverNumber,
    input.aiThird.receiverNumber,
  ]);

  const consensusRef = pickModeString([
    input.ocrEngine2.reference,
    input.ocrEngine3.reference,
    input.ocrPuter.reference,
    input.aiGemini.reference,
    input.aiGroq.reference,
    input.aiThird.reference,
  ]);

  const consensusTime = pickModeString([
    input.ocrEngine2.transactionTime,
    input.ocrEngine3.transactionTime,
    input.ocrPuter.transactionTime,
    input.aiGemini.transactionTime,
    input.aiGroq.transactionTime,
    input.aiThird.transactionTime,
  ]);

  const txTypes = [
    input.aiGemini.transactionType,
    input.aiGroq.transactionType,
    input.aiThird.transactionType,
    input.ocrEngine2.transactionType,
    input.ocrEngine3.transactionType,
  ].filter((t): t is TransactionType => Boolean(t && t !== 'Unknown'));

  const ocrConsensus: OrderVerificationRecord['ocr']['consensus'] = {
    trxId: consensusTrxId,
    amount: consensusAmount,
    senderNumber: consensusSender,
    receiverNumber: consensusReceiver,
    reference: consensusRef,
    transactionTime: consensusTime,
    transactionType: txTypes[0] || 'Unknown',
  };

  const criticalMismatches: string[] = [];
  const missingFields: string[] = [];
  const providerErrors: string[] = [];
  const ruleChecks: RuleCheck[] = [];

  for (const ocr of ocrList) {
    if (ocr.status === 'error' || ocr.status === 'missing_key' || ocr.status === 'unavailable') {
      if (ocr.error) providerErrors.push(`${ocr.engine}: ${ocr.error}`);
    }
  }
  for (const ai of aiList) {
    if (ai.status !== 'success') {
      providerErrors.push(
        `${ai.provider} (${ai.model}): ${ai.error || ai.status}`
      );
    }
  }

  // Factor 1: Exact TrxID format & agreement (18 pts)
  const cleanSubmittedTrx = input.submittedTrxId.trim().toUpperCase();
  const validTrxFormat = /^[A-Z0-9]{8,12}$/.test(cleanSubmittedTrx);
  const extractedTrxs = [
    input.ocrEngine2.trxId,
    input.ocrEngine3.trxId,
    input.ocrPuter.trxId,
    ...successfulAis.map((a) => a.trxId),
  ]
    .map((t) => t?.trim().toUpperCase())
    .filter((t): t is string => Boolean(t));

  const trxMatchesConsensus =
    Boolean(cleanSubmittedTrx && consensusTrxId && cleanSubmittedTrx === consensusTrxId);
  const allExtractedTrxsAgree =
    extractedTrxs.length > 0 && extractedTrxs.every((t) => t === cleanSubmittedTrx);

  if (!cleanSubmittedTrx || !consensusTrxId) {
    missingFields.push('trxId');
    criticalMismatches.push('Transaction ID (TrxID) missing from screenshot or form.');
  } else if (!validTrxFormat || !trxMatchesConsensus || !allExtractedTrxsAgree) {
    criticalMismatches.push(
      `TrxID mismatch: form="${cleanSubmittedTrx}", extracted=[${Array.from(new Set(extractedTrxs)).join(', ') || 'none'}].`
    );
  }

  const trxPoints =
    validTrxFormat && trxMatchesConsensus && allExtractedTrxsAgree
      ? 18
      : trxMatchesConsensus
        ? 10
        : 0;

  ruleChecks.push({
    id: 'trx_match',
    label: 'TrxID Format & Cross-Agreement',
    labelBn: 'TrxID ফরম্যাট ও মিল যাচাই',
    severity: trxPoints === 18 ? 'pass' : 'fail',
    detail:
      trxPoints === 18
        ? `Valid TrxID ${cleanSubmittedTrx} matched across form, OCR, and AI.`
        : `TrxID mismatch or invalid format (${cleanSubmittedTrx} vs ${consensusTrxId || 'missing'}).`,
    detailBn:
      trxPoints === 18
        ? `সঠিক TrxID (${cleanSubmittedTrx}) ফর্ম, OCR ও AI-তে মিলেছে।`
        : `TrxID-তে গরমিল বা অনুপস্থিতি (${cleanSubmittedTrx} বনাম ${consensusTrxId || 'নেই'})।`,
  });

  // Factor 2: Exact PDF Price vs Submitted & Screenshot Amount (18 pts)
  const tol = Math.max(0, Number(input.config.amountTolerance) || 0);
  const formPriceOk = Math.abs(input.submittedAmount - input.actualPrice) <= tol;
  const screenshotPriceOk =
    typeof consensusAmount === 'number' &&
    Math.abs(consensusAmount - input.actualPrice) <= tol;
  const allAiAmountsOk =
    successfulAis.length > 0 &&
    successfulAis.every(
      (a) => typeof a.amount === 'number' && Math.abs(a.amount - input.actualPrice) <= tol
    );

  if (typeof consensusAmount !== 'number') {
    missingFields.push('amount');
    criticalMismatches.push('Amount could not be read reliably from screenshot.');
  } else if (!formPriceOk || !screenshotPriceOk || !allAiAmountsOk) {
    criticalMismatches.push(
      `Amount mismatch: expected ${input.actualPrice} BDT, form=${input.submittedAmount}, screenshot=${consensusAmount}.`
    );
  }

  const amountPoints =
    formPriceOk && screenshotPriceOk && allAiAmountsOk ? 18 : formPriceOk ? 6 : 0;

  ruleChecks.push({
    id: 'amount_match',
    label: 'Locked PDF Price vs Paid Amount',
    labelBn: 'নির্ধারিত বইয়ের দাম ও প্রদত্ত টাকার মিল',
    severity: amountPoints === 18 ? 'pass' : 'fail',
    detail:
      amountPoints === 18
        ? `Exact locked PDF price ৳${input.actualPrice} confirmed across form and screenshot.`
        : `Expected ৳${input.actualPrice}; got form ৳${input.submittedAmount}, screenshot ৳${consensusAmount ?? 'missing'}.`,
    detailBn:
      amountPoints === 18
        ? `বইয়ের নির্ধারিত দাম ৳${input.actualPrice} ফর্ম ও স্ক্রিনশটে হুবহু মিলেছে।`
        : `নির্ধারিত দাম ৳${input.actualPrice}, ফর্মে ৳${input.submittedAmount}, স্ক্রিনশটে ৳${consensusAmount ?? 'পাওয়া যায়নি'}।`,
  });

  // Factor 3: Sender bKash Number agreement (14 pts)
  const senderState = phonesMatchWithMasking(input.senderNumber, consensusSender);
  if (senderState === 'missing') {
    missingFields.push('senderNumber');
  } else if (senderState === 'mismatch') {
    criticalMismatches.push(
      `Sender bKash number mismatch: form=${normalizePhone(input.senderNumber)}, screenshot=${consensusSender}.`
    );
  }

  const senderPoints =
    senderState === 'exact' ? 14 : senderState === 'masked_match' ? 12 : senderState === 'missing' ? 4 : 0;

  ruleChecks.push({
    id: 'sender_match',
    label: 'Sender bKash Number Match',
    labelBn: 'প্রেরকের বিকাশ নম্বর মিল',
    severity:
      senderState === 'exact' || senderState === 'masked_match'
        ? 'pass'
        : senderState === 'missing'
          ? 'warn'
          : 'fail',
    detail: `Sender number comparison: ${senderState} (form: ${normalizePhone(input.senderNumber)}, receipt: ${consensusSender || 'none'}).`,
    detailBn:
      senderState === 'exact' || senderState === 'masked_match'
        ? `প্রেরক নম্বর (${normalizePhone(input.senderNumber)}) রসিদের সাথে মিলেছে।`
        : senderState === 'missing'
          ? `রসিদে প্রেরকের নম্বর স্পষ্টভাবে পাওয়া যায়নি।`
          : `প্রেরক নম্বরে গরমিল (${normalizePhone(input.senderNumber)} বনাম ${consensusSender})।`,
  });

  // Factor 4: Rashed Sir Receiver Number agreement (14 pts)
  const receiverState = phonesMatchWithMasking(
    input.rashedBkashNumber,
    consensusReceiver
  );
  if (receiverState === 'missing') {
    missingFields.push('receiverNumber');
    criticalMismatches.push('Receiver (Rashed Sir) number missing on screenshot.');
  } else if (receiverState === 'mismatch') {
    criticalMismatches.push(
      `Wrong receiver number: expected ${normalizePhone(input.rashedBkashNumber)}, screenshot shows ${consensusReceiver}.`
    );
  }

  const receiverPoints =
    receiverState === 'exact' ? 14 : receiverState === 'masked_match' ? 12 : 0;

  ruleChecks.push({
    id: 'receiver_match',
    label: "Rashed Sir's Receiver bKash Match",
    labelBn: 'রাশেদ স্যারের প্রাপক বিকাশ নম্বর মিল',
    severity: receiverPoints >= 12 ? 'pass' : 'fail',
    detail: `Receiver comparison: ${receiverState} (expected: ${normalizePhone(input.rashedBkashNumber)}, receipt: ${consensusReceiver || 'none'}).`,
    detailBn:
      receiverPoints >= 12
        ? `প্রাপক নম্বর (${normalizePhone(input.rashedBkashNumber)}) হুবহু মিলেছে।`
        : `প্রাপক নম্বরে গরমিল বা অনুপস্থিত (প্রত্যাশিত ${normalizePhone(input.rashedBkashNumber)}, রসিদে ${consensusReceiver || 'নেই'})।`,
  });

  // Factor 5: Unique Order Reference RA-2026-XXXXXX match (12 pts)
  const cleanSubmittedRef = input.submittedReference.trim().toUpperCase();
  const expectedRef = input.orderRef.trim().toUpperCase();
  const refMatchesForm = cleanSubmittedRef === expectedRef;
  const refMatchesReceipt =
    Boolean(consensusRef && consensusRef.toUpperCase().includes(expectedRef));

  if (!consensusRef) {
    missingFields.push('reference');
    criticalMismatches.push(`Order reference ${expectedRef} not detected on screenshot.`);
  } else if (!refMatchesForm || !refMatchesReceipt) {
    criticalMismatches.push(
      `Reference mismatch: expected ${expectedRef}, form="${cleanSubmittedRef}", receipt="${consensusRef}".`
    );
  }

  const refPoints = refMatchesForm && refMatchesReceipt ? 12 : refMatchesForm ? 5 : 0;

  ruleChecks.push({
    id: 'reference_match',
    label: 'Unique Order Reference Match',
    labelBn: 'ইউনিক অর্ডার রেফারেন্স মিল',
    severity: refPoints === 12 ? 'pass' : 'fail',
    detail:
      refPoints === 12
        ? `Order reference ${expectedRef} verified in both form and screenshot.`
        : `Reference mismatch (expected ${expectedRef}, form=${cleanSubmittedRef}, receipt=${consensusRef || 'none'}).`,
    detailBn:
      refPoints === 12
        ? `ইউনিক রেফারেন্স ${expectedRef} ফর্ম ও স্ক্রিনশটে মিলেছে।`
        : `রেফারেন্স গরমিল বা রসিদে অনুপস্থিত (প্রত্যাশিত ${expectedRef})।`,
  });

  // Factor 6: Receipt Timestamp Freshness (8 pts)
  const maxAge = input.config.maxReceiptAgeHours || 24;
  const parsedTime = parseReceiptTimestampBdt(consensusTime);
  let freshnessOk = false;
  if (parsedTime) {
    const submittedMs = new Date(input.submittedAt).getTime();
    const ageHours = (submittedMs - parsedTime.getTime()) / (1000 * 60 * 60);
    if (ageHours >= -0.25 && ageHours <= maxAge) {
      freshnessOk = true;
    } else {
      criticalMismatches.push(
        `Receipt timestamp out of valid window (${consensusTime}, age ${ageHours.toFixed(1)}h).`
      );
    }
  } else {
    missingFields.push('transactionTime');
  }
  const timePoints = freshnessOk ? 8 : 0;

  ruleChecks.push({
    id: 'timestamp_freshness',
    label: 'Receipt Timestamp Freshness',
    labelBn: 'রসিদের সময় ও মেয়াদ যাচাই',
    severity: freshnessOk ? 'pass' : parsedTime ? 'fail' : 'warn',
    detail: freshnessOk
      ? `Receipt time (${consensusTime}) is within ${maxAge}h submission window.`
      : `Could not validate freshness (${consensusTime || 'missing'}).`,
    detailBn: freshnessOk
      ? `রসিদের সময় (${consensusTime}) নির্ধারিত ${maxAge} ঘণ্টার মধ্যে রয়েছে।`
      : `রসিদের সময় (${consensusTime || 'পাওয়া যায়নি'}) নিশ্চিত করা যায়নি।`,
  });

  // Factor 7: 3-Stage OCR Consistency (8 pts)
  if (input.ocrConflicts.length > 0) {
    criticalMismatches.push(
      `OCR engine disagreement: ${input.ocrConflicts.join('; ')}`
    );
  }
  const ocrConsistent =
    successfulOcrs.length >= 2 && input.ocrConflicts.length === 0;
  const ocrPoints = ocrConsistent ? 8 : successfulOcrs.length >= 1 ? 4 : 0;

  ruleChecks.push({
    id: 'ocr_consistency',
    label: 'Three-Stage OCR Consistency',
    labelBn: 'তিন-ধাপ OCR সামঞ্জস্য',
    severity: ocrConsistent ? 'pass' : input.ocrConflicts.length > 0 ? 'fail' : 'warn',
    detail:
      input.ocrConflicts.length > 0
        ? `Conflicting OCR readings: ${input.ocrConflicts.join(' | ')}`
        : `${successfulOcrs.length}/3 OCR stages completed cleanly without conflict.`,
    detailBn:
      input.ocrConflicts.length > 0
        ? `OCR ইঞ্জিনগুলোর তথ্যে অসঙ্গতি পাওয়া গেছে।`
        : `${successfulOcrs.length}টি OCR ধাপ কোনো বিরোধ ছাড়াই সম্পন্ন হয়েছে।`,
  });

  // Factor 8: Independent Vision AI & Forensics Agreement (8 pts)
  const primaryAiSucceeded = input.aiGemini.status === 'success';
  const anyTamperingFlag =
    input.exifReport.suspicious ||
    successfulAis.some(
      (a) =>
        a.screenshotAuthenticityAssessment === 'SUSPICIOUS_TAMPERING' ||
        a.suspiciousIndicators.length > 0
    );

  if (input.exifReport.suspicious) {
    criticalMismatches.push(
      `EXIF/Metadata editor signature: ${input.exifReport.detectedTools.join(', ')}.`
    );
  }
  for (const a of successfulAis) {
    if (a.screenshotAuthenticityAssessment === 'SUSPICIOUS_TAMPERING') {
      criticalMismatches.push(
        `${a.provider} flagged visual tampering (${a.suspiciousIndicators.join(', ') || a.reasoningSummary}).`
      );
    }
  }

  if (input.duplicates.duplicateTrxId) {
    criticalMismatches.push('Duplicate TrxID detected in payment ledger.');
  }
  if (input.duplicates.duplicateExactImage) {
    criticalMismatches.push('Duplicate screenshot SHA-256 hash already exists.');
  }
  if (!primaryAiSucceeded && successfulAis.length === 0) {
    criticalMismatches.push(
      'Primary Vision AI (Gemini) must succeed to verify receipt authenticity.'
    );
  }

  // Check disagreement among Vision AIs if multiple succeeded
  const aiTrxSet = new Set(successfulAis.map((a) => a.trxId).filter(Boolean));
  const aiAmtSet = new Set(
    successfulAis.map((a) => a.amount).filter((n): n is number => typeof n === 'number')
  );
  if (aiTrxSet.size > 1 || aiAmtSet.size > 1) {
    criticalMismatches.push('Independent AI models disagreed on extracted screenshot values.');
  }

  const aiPoints =
    primaryAiSucceeded && !anyTamperingFlag && aiTrxSet.size <= 1 && aiAmtSet.size <= 1
      ? 8
      : successfulAis.length >= 1 && !anyTamperingFlag
        ? 6
        : 3;

  ruleChecks.push({
    id: 'three_ai_consensus',
    label: 'Vision AI & EXIF Forensics',
    labelBn: 'Vision AI ও EXIF ফরেনসিক',
    severity:
      anyTamperingFlag
        ? 'fail'
        : primaryAiSucceeded && !anyTamperingFlag
          ? 'pass'
          : 'warn',
    detail: anyTamperingFlag
      ? `Forensic tampering warning detected.`
      : `Vision AI verified successfully (${successfulAis.length} model(s) active).`,
    detailBn: anyTamperingFlag
      ? `ছবিতে এডিটিং বা টেম্পারিংয়ের লক্ষণ শনাক্ত হয়েছে।`
      : `Vision AI সফলভাবে যাচাই সম্পন্ন করেছে।`,
  });

  if (input.duplicates.warnings.length > 0) {
    ruleChecks.push({
      id: 'duplicate_guard',
      label: 'TrxID & Hash Deduplication Guard',
      labelBn: 'ডুপ্লিকেট TrxID ও হ্যাশ সুরক্ষা',
      severity:
        input.duplicates.duplicateTrxId || input.duplicates.duplicateExactImage
          ? 'fail'
          : 'warn',
      detail: input.duplicates.warnings.join(' | '),
      detailBn: input.duplicates.warnings.join(' | '),
    });
  } else {
    ruleChecks.push({
      id: 'duplicate_guard',
      label: 'TrxID & Hash Deduplication Guard',
      labelBn: 'ডুপ্লিকেট TrxID ও হ্যাশ সুরক্ষা',
      severity: 'pass',
      detail: 'No duplicate TrxID, SHA-256, or near-duplicate pHash found.',
      detailBn: 'কোনো ডুপ্লিকেট TrxID, SHA-256 বা কাছাকাছি pHash পাওয়া যায়নি।',
    });
  }

  const scoreBreakdown: ScoreFactor[] = [
    {
      id: 'trx',
      factor: 'TrxID Format & Cross-Match',
      factorBn: 'TrxID ফরম্যাট ও মিল',
      points: trxPoints,
      maxPoints: 18,
      passed: trxPoints === 18,
    },
    {
      id: 'amount',
      factor: 'Locked PDF Price Agreement',
      factorBn: 'বইয়ের দাম ও প্রদত্ত টাকা',
      points: amountPoints,
      maxPoints: 18,
      passed: amountPoints === 18,
    },
    {
      id: 'sender',
      factor: 'Sender bKash Number Match',
      factorBn: 'প্রেরক বিকাশ নম্বর',
      points: senderPoints,
      maxPoints: 14,
      passed: senderPoints >= 12,
    },
    {
      id: 'receiver',
      factor: "Rashed Sir's Receiver Match",
      factorBn: 'রাশেদ স্যারের নম্বর মিল',
      points: receiverPoints,
      maxPoints: 14,
      passed: receiverPoints >= 12,
    },
    {
      id: 'reference',
      factor: 'Unique Order Reference Match',
      factorBn: 'ইউনিক রেফারেন্স মিল',
      points: refPoints,
      maxPoints: 12,
      passed: refPoints === 12,
    },
    {
      id: 'freshness',
      factor: 'Transaction Time Freshness',
      factorBn: 'সময়সীমা যাচাই',
      points: timePoints,
      maxPoints: 8,
      passed: timePoints === 8,
    },
    {
      id: 'ocr',
      factor: '3-Stage OCR Consistency',
      factorBn: '৩-ধাপ OCR সামঞ্জস্য',
      points: ocrPoints,
      maxPoints: 8,
      passed: ocrPoints === 8,
    },
    {
      id: 'ai',
      factor: '3 Independent Vision AIs + Forensics',
      factorBn: '৩-AI ভিশন ও ফরেনসিক',
      points: aiPoints,
      maxPoints: 8,
      passed: aiPoints === 8,
    },
  ];

  const combinedScore = Math.min(
    100,
    scoreBreakdown.reduce((acc, f) => acc + f.points, 0)
  );

  const uniqueCriticals = Array.from(new Set(criticalMismatches));
  const uniqueMissing = Array.from(new Set(missingFields));

  const strictAutoEligible =
    input.config.verificationMode === 'automatic' &&
    combinedScore > 90 &&
    uniqueCriticals.length === 0 &&
    !input.duplicates.duplicateTrxId &&
    !input.duplicates.duplicateExactImage &&
    !anyTamperingFlag &&
    primaryAiSucceeded;

  let paymentStatus: OrderVerificationRecord['paymentStatus'] = 'MANUAL_REVIEW_REQUIRED';
  let accessStatus: OrderVerificationRecord['accessStatus'] =
    input.config.allowPreview50Pct ? 'PREVIEW_ACCESS_GRANTED' : 'ACCESS_NOT_GRANTED';
  let studentMessageBn = MANUAL_REVIEW_STUDENT_MESSAGE_BN;
  let riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' = 'MEDIUM';

  if (strictAutoEligible) {
    paymentStatus = 'PAYMENT_CONFIRMED';
    accessStatus = 'ACCESS_GRANTED';
    studentMessageBn = CONFIRMED_STUDENT_MESSAGE_BN;
    riskLevel = 'LOW';
  } else if (
    input.duplicates.duplicateTrxId ||
    input.duplicates.duplicateExactImage ||
    anyTamperingFlag ||
    combinedScore < 55
  ) {
    riskLevel = 'HIGH';
    // Never reject merely because an API failed; only route cleanly to Manual Review
    paymentStatus = 'MANUAL_REVIEW_REQUIRED';
    studentMessageBn = MANUAL_REVIEW_STUDENT_MESSAGE_BN;
  } else {
    riskLevel = combinedScore >= 80 ? 'LOW' : 'MEDIUM';
    paymentStatus = 'MANUAL_REVIEW_REQUIRED';
    studentMessageBn = MANUAL_REVIEW_STUDENT_MESSAGE_BN;
  }

  const summary =
    paymentStatus === 'PAYMENT_CONFIRMED'
      ? `Automatic confirmation succeeded (${combinedScore}% > 90% with zero critical mismatches across 3 OCR & 3 AI checks).`
      : `Routed to Admin Manual Review (Score: ${combinedScore}%, Mode: ${input.config.verificationMode}, Critical flags: ${uniqueCriticals.length}).`;

  const summaryBn =
    paymentStatus === 'PAYMENT_CONFIRMED'
      ? `অটোমেটিক যাচাইয়ে পেমেন্ট নিশ্চিত হয়েছে (স্কোর ${combinedScore}% > ৯০%, কোনো ক্রিটিকাল গরমিল নেই)।`
      : `অ্যাডমিন ম্যানুয়াল রিভিউয়ের জন্য পাঠানো হয়েছে (স্কোর ${combinedScore}%, মোড: ${input.config.verificationMode === 'automatic' ? 'Automatic' : 'Manual'})।`;

  return {
    ocrConsensus,
    scoreBreakdown,
    combinedScore,
    riskLevel,
    criticalMismatches: uniqueCriticals,
    missingFields: uniqueMissing,
    providerErrors: Array.from(new Set(providerErrors)),
    ruleChecks,
    paymentStatus,
    accessStatus,
    summary,
    summaryBn,
    studentMessageBn,
  };
}
