export type PipelineMode = 'consensus' | 'gemini' | 'ocr_groq';

export type EngineId = 'ocrspace' | 'groq' | 'gemini';

export type TransactionType =
  | 'Payment'
  | 'Send Money'
  | 'Cash Out'
  | 'Mobile Recharge'
  | 'Pay Bill'
  | 'Unknown';

export type VerificationVerdict = 'VERIFIED' | 'WARNING' | 'SUSPICIOUS' | 'ERROR';

export type PaymentStatus =
  | 'ORDER_CREATED'
  | 'AWAITING_PAYMENT'
  | 'PAYMENT_SUBMITTED'
  | 'ANALYSIS_PENDING'
  | 'ANALYSIS_FAILED'
  | 'AI_SCREENING_PASSED'
  | 'MANUAL_REVIEW_REQUIRED'
  | 'PAYMENT_CONFIRMED'
  | 'PAYMENT_REJECTED';

export type AccessStatus =
  | 'ACCESS_NOT_GRANTED'
  | 'PREVIEW_ACCESS_GRANTED'
  | 'ACCESS_GRANTED'
  | 'ACCESS_REVOKED';

export type VerificationMode = 'automatic' | 'manual';

export interface PdfProduct {
  id: string;
  title: string;
  titleBn: string;
  subject: string;
  pages: number;
  price: number;
  descriptionBn: string;
  sampleTopics: string[];
}

export interface ServerOrderDraft {
  orderId: string;
  orderRef: string;
  productId: string;
  pdfTitle: string;
  actualPrice: number;
  rashedBkashNumber: string;
  orderSignature: string;
  createdAt: string;
}

export interface AmountCandidate {
  value: number;
  currency: string;
  source: string;
  context: string;
  locationDescription: string;
}

export interface NormalizedOcrOutput {
  provider: string;
  engine: string;
  status: 'success' | 'missing_key' | 'unavailable' | 'error' | 'skipped';
  durationMs: number;
  trxId: string | null;
  amount: number | null;
  amountCandidates?: AmountCandidate[];
  senderNumber: string | null;
  receiverNumber: string | null;
  reference: string | null;
  transactionTime: string | null;
  transactionType: TransactionType | null;
  rawText: string;
  missingFields: string[];
  conflicts: string[];
  error: string | null;
}

export interface IndependentAiOutput {
  provider: string;
  model: string;
  status: 'success' | 'missing_key' | 'vision_unavailable' | 'error' | 'skipped';
  durationMs: number;
  trxId: string | null;
  amount: number | null;
  amountCandidates?: AmountCandidate[];
  senderNumber: string | null;
  receiverNumber: string | null;
  reference: string | null;
  transactionTime: string | null;
  transactionType: TransactionType | null;
  screenshotAuthenticityAssessment: string;
  suspiciousIndicators: string[];
  missingFields: string[];
  reasoningSummary: string;
  error: string | null;
}

export interface ExifForensicReport {
  suspicious: boolean;
  format: string;
  detectedTools: string[];
  metadataSummary: string;
  metadataSummaryBn: string;
}

export interface ScoreFactor {
  id: string;
  factor: string;
  factorBn: string;
  points: number;
  maxPoints: number;
  passed: boolean;
}

export interface RuleCheck {
  id: string;
  label: string;
  labelBn: string;
  severity: 'pass' | 'warn' | 'fail';
  detail: string;
  detailBn: string;
}

export interface ConfiguredEngines {
  gemini: boolean;
  groq: boolean;
  ocrspace: boolean;
  openrouter: boolean;
  nvidia: boolean;
}

export interface PublicPaymentConfig {
  businessName: string;
  rashedBkashNumber: string;
  verificationMode: VerificationMode;
  allowPreview50Pct: boolean;
  maxReceiptAgeHours: number;
  amountTolerance: number;
  updatedBy?: string;
  updatedAt?: string;
}

export interface VerificationTimelineEvent {
  step: string;
  stepBn: string;
  status: 'done' | 'warn' | 'fail';
  at: string;
}

export interface OrderVerificationRecord {
  orderId: string;
  orderRef: string;
  studentUid: string;
  studentEmail: string;
  productId: string;
  pdfTitle: string;
  actualPrice: number;
  submittedAmount: number;
  rashedBkashNumber: string;
  senderNumber: string;
  submittedTrxId: string;
  submittedReference: string;
  paymentStatus: PaymentStatus;
  accessStatus: AccessStatus;
  verificationMode: VerificationMode;
  combinedScore: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  scoreBreakdown: ScoreFactor[];
  criticalMismatches: string[];
  missingFields: string[];
  duplicateWarnings: string[];
  providerErrors: string[];
  ruleChecks: RuleCheck[];
  sha256Hash: string;
  perceptualHash: string;
  exifReport: ExifForensicReport;
  ocr: {
    engine2: NormalizedOcrOutput;
    engine3: NormalizedOcrOutput;
    puter: NormalizedOcrOutput;
    consensus: {
      trxId: string | null;
      amount: number | null;
      senderNumber: string | null;
      receiverNumber: string | null;
      reference: string | null;
      transactionTime: string | null;
      transactionType: TransactionType;
    };
  };
  ai: {
    gemini: IndependentAiOutput;
    groq: IndependentAiOutput;
    thirdAi: IndependentAiOutput;
  };
  summary: string;
  summaryBn: string;
  studentMessageBn: string;
  pdfAccessToken?: string;
  verificationTimeline: VerificationTimelineEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface StudentNotification {
  id: string;
  studentUid: string;
  orderId: string;
  orderRef: string;
  type: 'confirmed' | 'manual_review' | 'rejected' | 'access_update';
  titleBn: string;
  messageBn: string;
  read: boolean;
  createdAt: string;
}

export interface AdminAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetOrderId: string;
  details: string;
  createdAt: string;
}

export interface MerchantSettings {
  businessName: string;
  merchantNumber: string;
  amountTolerance: number;
  blockDuplicateTrxId: boolean;
  blockDuplicateImage: boolean;
  maxReceiptAgeHours: number;
  language: 'bn' | 'en';
}

export type GeneralOcrMode = 'all' | 'ocrspace' | 'gemini' | 'ocr_groq';

export interface GeneralOcrEngineResult {
  engine: EngineId;
  label: string;
  status: 'success' | 'missing_key' | 'error' | 'skipped';
  durationMs: number;
  text: string;
  charCount: number;
  wordCount: number;
  lineCount: number;
  detectedLanguage?: string;
  errorMessage?: string;
}

export interface GeneralOcrResponse {
  scanId: string;
  scannedAt: string;
  mode: GeneralOcrMode;
  primaryText: string;
  comparisonNote?: string;
  engines: {
    ocrspace: GeneralOcrEngineResult;
    gemini: GeneralOcrEngineResult;
    groq: GeneralOcrEngineResult;
  };
  configuredEngines: ConfiguredEngines;
}
