import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FileCheck2,
  ImagePlus,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  ConfiguredEngines,
  OrderVerificationRecord,
  PdfProduct,
  PublicPaymentConfig,
  ServerOrderDraft,
} from '../types';
import { tryPuterOcrFallback } from '../utils/puterOcr';
import { generateSampleReceiptDataUrl, type SampleScenario } from '../utils/sampleReceipt';

interface StoreCheckoutViewProps {
  products: PdfProduct[];
  config: PublicPaymentConfig;
  configuredEngines: ConfiguredEngines;
  currentUser: User | null;
  guestStudentUid: string;
  onOrderCompleted: (order: OrderVerificationRecord) => void;
  onGoToMyPdfs: () => void;
  onGoToAdminSettings: () => void;
}

export const StoreCheckoutView: React.FC<StoreCheckoutViewProps> = ({
  products,
  config,
  configuredEngines,
  currentUser,
  guestStudentUid,
  onOrderCompleted,
  onGoToMyPdfs,
  onGoToAdminSettings,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<PdfProduct | null>(null);
  const [draft, setDraft] = useState<ServerOrderDraft | null>(null);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [senderNumber, setSenderNumber] = useState('01911004422');
  const [submittedTrxId, setSubmittedTrxId] = useState('');
  const [submittedAmount, setSubmittedAmount] = useState('');
  const [submittedReference, setSubmittedReference] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState('image/png');
  const [imageLabel, setImageLabel] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [stageMessage, setStageMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [resultOrder, setResultOrder] = useState<OrderVerificationRecord | null>(null);

  const rashedNumberConfigured = Boolean(
    config.rashedBkashNumber && /^01[3-9]\d{8}$/.test(config.rashedBkashNumber)
  );

  const loadImageFile = useCallback((file: File) => {
    if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(file.type)) {
      setSubmitError('অনুগ্রহ করে PNG, JPEG বা WebP স্ক্রিনশট আপলোড করুন।');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setSubmitError('স্ক্রিনশটের আকার অবশ্যই ১০MB-এর কম হতে হবে।');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageDataUrl(reader.result);
        setImageMime(file.type);
        setImageLabel(file.name);
        setSubmitError(null);
      }
    };
    reader.readAsDataURL(file);
  }, []);

  useEffect(() => {
    if (!draft) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) {
            loadImageFile(f);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [draft, loadImageFile]);

  const handleCopy = async (value: string, key: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Fallback ignored
    }
  };

  const handleBuyClick = async (product: PdfProduct) => {
    setSelectedProduct(product);
    setCreateError(null);
    setSubmitError(null);
    setResultOrder(null);
    setImageDataUrl(null);
    setImageLabel('');
    setCreatingOrder(true);

    try {
      const res = await fetch('/api/orders/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: product.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDraft(null);
        setCreateError(
          data.error || 'অর্ডার তৈরি করা যায়নি। আগে রাশেদ স্যারের বিকাশ নম্বর কনফিগার করুন।'
        );
        return;
      }

      const newDraft = data.draft as ServerOrderDraft;
      setDraft(newDraft);
      setSubmittedAmount(String(newDraft.actualPrice));
      setSubmittedReference(newDraft.orderRef);
      setSubmittedTrxId('');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'সার্ভার ত্রুটি হয়েছে।');
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleLoadTestScreenshot = (scenario: SampleScenario) => {
    if (!draft) return;
    const randomDigits = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    const freshTrx =
      scenario === 'suspicious_tampered'
        ? 'FAKE99'
        : scenario === 'wrong_trx_or_mismatch'
          ? 'ZZ11MISMATCH'
          : `RA${randomDigits}99`.slice(0, 10);

    const url = generateSampleReceiptDataUrl({
      scenario,
      rashedBkashNumber: draft.rashedBkashNumber,
      orderRef: draft.orderRef,
      amount: draft.actualPrice,
      senderNumber: senderNumber || '01911004422',
      trxId: freshTrx,
    });

    setImageDataUrl(url);
    setImageMime('image/png');
    setImageLabel(`test_${scenario}.png`);
    setSubmitError(null);

    if (scenario === 'valid_payment') {
      setSubmittedTrxId(freshTrx);
      setSubmittedAmount(String(draft.actualPrice));
      setSubmittedReference(draft.orderRef);
    } else if (scenario === 'wrong_trx_or_mismatch') {
      setSubmittedTrxId('TYPEDWRONG1');
      setSubmittedAmount(String(draft.actualPrice));
      setSubmittedReference(draft.orderRef);
    } else {
      setSubmittedTrxId('FAKE99');
      setSubmittedAmount('5900');
      setSubmittedReference(draft.orderRef);
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !imageDataUrl) return;
    if (!rashedNumberConfigured) {
      setSubmitError('রাশেদ স্যারের বিকাশ নম্বর সেট করা নেই। পেমেন্ট জমা দেওয়া সম্ভব নয়।');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setResultOrder(null);

    try {
      // Stage 1 & 2 OCR precheck on server (Engine 2 + Engine 3)
      setStageMessage('ধাপ ১ ও ২: OCR.space Engine 2 এবং Engine 3 দিয়ে স্ক্রিনশট পড়া হচ্ছে...');
      let puterOcrPayload:
        | {
            attempted: boolean;
            status: string;
            rawText: string;
            error: string | null;
            durationMs: number;
          }
        | undefined;

      const precheckRes = await fetch('/api/ocr/primary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: draft.orderId,
          imageBase64: imageDataUrl,
          mimeType: imageMime,
        }),
      });

      if (precheckRes.ok) {
        const precheck = (await precheckRes.json()) as {
          needsPuterFallback?: boolean;
          criticalMissing?: string[];
        };

        // Stage 3 OCR (Puter.js): executed strictly when Engine 2 & 3 failed or missed critical fields
        if (precheck.needsPuterFallback) {
          setStageMessage('ধাপ ৩: প্রয়োজনীয় তথ্য অসম্পূর্ণ—নিরাপদ Puter.js ফ্যালব্যাক যাচাই চলছে...');
          puterOcrPayload = await tryPuterOcrFallback(imageDataUrl);
        }
      }

      setStageMessage('ধাপ ৪: ৩টি স্বাধীন Vision AI, SHA-256, pHash, EXIF এবং ডুপ্লিকেট যাচাই চলছে...');
      const idToken = currentUser ? await currentUser.getIdToken() : undefined;

      const res = await fetch('/api/verify-payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          orderId: draft.orderId,
          orderSignature: draft.orderSignature,
          studentUid: currentUser?.uid || guestStudentUid,
          studentEmail: currentUser?.email || 'guest-tester@rashed-academy.local',
          senderNumber,
          submittedTrxId,
          submittedAmount: Number(submittedAmount),
          submittedReference,
          imageBase64: imageDataUrl,
          mimeType: imageMime,
          puterOcr: puterOcrPayload,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      const order = data.order as OrderVerificationRecord;
      setResultOrder(order);
      onOrderCompleted(order);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'পেমেন্ট যাচাই সম্পন্ন করতে সমস্যা হয়েছে।'
      );
    } finally {
      setSubmitting(false);
      setStageMessage(null);
    }
  };

  return (
    <div className="space-y-8">
      {/* Unconfigured bKash Warning Banner */}
      {!rashedNumberConfigured && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-amber-950">
                রাশেদ স্যারের বিকাশ নম্বর এখনো কনফিগার করা হয়নি
              </h2>
              <p className="text-xs text-amber-800 mt-1 leading-relaxed">
                হার্ডকোড করা কোনো নম্বর ব্যবহার করা হয়নি। নিরাপদ পেমেন্ট চালু করতে Admin Dashboard থেকে ১১ ডিজিটের সঠিক বিকাশ নম্বর সেট করুন। নম্বর সেট না করা পর্যন্ত শিক্ষার্থীরা পেমেন্ট জমা দিতে পারবে না।
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onGoToAdminSettings}
            className="px-4 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Admin Settings-এ যান
          </button>
        </div>
      )}

      {/* Section 1: Paid PDF Storefront */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              রাশেদ একাডেমি প্রিমিয়াম PDF বইসমূহ
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              পছন্দের বইয়ের নিচে <span className="font-semibold text-slate-900">কিনুন / Buy Now</span> বাটনে ক্লিক করলে নির্ধারিত আসল দাম, বইয়ের নাম এবং ইউনিক বকাশ রেফারেন্স কোড অটোমেটিক তৈরি হবে (কোনো অতিরিক্ত +১..৯ টাকা যোগ হয় না)।
            </p>
          </div>
          <div className="text-xs text-slate-500 flex items-center gap-2">
            <span>যাচাই মোড:</span>
            <span className="font-semibold text-slate-800">
              {config.verificationMode === 'automatic' ? 'Automatic (>90% Strict)' : 'Manual Only'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {products.map((product) => {
            const isSelected = selectedProduct?.id === product.id;
            return (
              <article
                key={product.id}
                className={`bg-white border rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors ${
                  isSelected ? 'border-[#E2136E]' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs text-slate-500 flex items-center gap-2">
                        <span>{product.subject}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">{product.pages} পৃষ্ঠা</span>
                      </div>
                      <h3 className="text-base font-bold text-slate-900 mt-1 leading-snug">
                        {product.titleBn}
                      </h3>
                      <div className="text-xs text-slate-500 mt-0.5">{product.title}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xl font-bold text-[#E2136E] font-mono-tabular">
                        ৳{product.price}
                      </div>
                      <div className="text-[11px] text-slate-500">সার্ভার নির্ধারিত দাম</div>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">
                    {product.descriptionBn}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-500 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-slate-400" />
                    সুরক্ষিত PDF অ্যাক্সেস
                  </span>
                  <button
                    type="button"
                    disabled={creatingOrder}
                    onClick={() => handleBuyClick(product)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#E2136E] hover:bg-[#C81060] disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <ShoppingBag className="w-3.5 h-3.5" />
                    কিনুন / Buy Now
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {createError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3 text-xs text-red-800">
          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">অর্ডার শুরু করা যায়নি</div>
            <p className="mt-0.5">{createError}</p>
          </div>
        </div>
      )}

      {/* Section 2: Locked Checkout Form & Verification Panel */}
      {draft && (
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Locked Manual bKash Payment Form */}
          <form
            onSubmit={handleSubmitPayment}
            className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  ম্যানুয়াল বিকাশ পেমেন্ট ফর্ম
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  বইয়ের নাম, দাম ও রাশেদ স্যারের বিকাশ নম্বর সার্ভার থেকে লক করা আছে।
                </p>
              </div>
              <span className="text-xs font-mono-tabular font-semibold text-[#E2136E]">
                {draft.orderRef}
              </span>
            </div>

            {/* Locked PDF Title + Locked Exact Price */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
              <div className="sm:col-span-2">
                <div className="text-[11px] font-medium text-slate-500 flex items-center gap-1">
                  <Lock className="w-3 h-3" />
                  নির্বাচিত বই (Locked)
                </div>
                <div className="text-xs font-semibold text-slate-900 mt-1">
                  {draft.pdfTitle}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500 flex items-center gap-1">
                  <Lock className="w-3 h-3" />
                  মূল দাম (Locked)
                </div>
                <div className="text-base font-bold text-[#E2136E] font-mono-tabular mt-0.5">
                  ৳{draft.actualPrice}
                </div>
              </div>
            </div>

            {/* Locked Rashed Sir's bKash Number with extreme-right Copy button */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                রাশেদ স্যারের বিকাশ নম্বর (Locked — এই নম্বরে টাকা পাঠান)
              </label>
              <div className="flex items-stretch border border-slate-300 rounded-lg overflow-hidden bg-slate-50">
                <input
                  type="text"
                  readOnly
                  value={draft.rashedBkashNumber}
                  aria-label="Rashed Sir locked bKash number"
                  className="flex-1 px-3.5 py-2.5 text-sm font-mono-tabular font-bold text-slate-900 bg-transparent focus:outline-none select-all"
                />
                <button
                  type="button"
                  onClick={() => handleCopy(draft.rashedBkashNumber, 'rashed_bkash')}
                  className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedKey === 'rashed_bkash' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      কপি হয়েছে
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Locked Unique Order Reference for bKash Reference field */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                ইউনিক অর্ডার রেফারেন্স কোড (বিকাশের Reference ঘরে লিখুন)
              </label>
              <div className="flex items-stretch border border-slate-300 rounded-lg overflow-hidden bg-slate-50">
                <input
                  type="text"
                  readOnly
                  value={draft.orderRef}
                  aria-label="Locked unique order reference"
                  className="flex-1 px-3.5 py-2.5 text-sm font-mono-tabular font-bold text-[#E2136E] bg-transparent focus:outline-none select-all"
                />
                <button
                  type="button"
                  onClick={() => handleCopy(draft.orderRef, 'order_ref')}
                  className="px-4 py-2.5 bg-white hover:bg-slate-100 border-l border-slate-300 text-slate-800 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedKey === 'order_ref' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      কপি হয়েছে
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Required Student Inputs (NO Student Phone Number field per specification) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  প্রেরকের বিকাশ নম্বর (Sender bKash Number)
                </label>
                <input
                  type="tel"
                  required
                  value={senderNumber}
                  onChange={(e) => setSenderNumber(e.target.value)}
                  placeholder="01XXXXXXXXX"
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#E2136E]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Transaction ID (TrxID)
                </label>
                <input
                  type="text"
                  required
                  value={submittedTrxId}
                  onChange={(e) => setSubmittedTrxId(e.target.value.toUpperCase())}
                  placeholder="যেমন: BL84K9X2QM"
                  className="w-full px-3 py-2 text-sm font-mono-tabular uppercase bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#E2136E]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  প্রদত্ত টাকা (Payment Amount — ৳)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  step="1"
                  value={submittedAmount}
                  onChange={(e) => setSubmittedAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#E2136E]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  বিকাশ রেফারেন্স (bKash Reference)
                </label>
                <input
                  type="text"
                  required
                  value={submittedReference}
                  onChange={(e) => setSubmittedReference(e.target.value.toUpperCase())}
                  placeholder={draft.orderRef}
                  className="w-full px-3 py-2 text-sm font-mono-tabular uppercase bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#E2136E]"
                />
              </div>
            </div>

            {/* Screenshot Upload */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  পেমেন্ট স্ক্রিনশট আপলোড (Payment Screenshot)
                </label>
                {imageDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setImageDataUrl(null);
                      setImageLabel('');
                    }}
                    className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    মুছুন
                  </button>
                )}
              </div>

              {!imageDataUrl ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) loadImageFile(f);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                  }}
                  className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
                    isDragging
                      ? 'border-[#E2136E] bg-pink-50/40'
                      : 'border-slate-200 hover:border-slate-300 bg-slate-50/60'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) loadImageFile(f);
                    }}
                  />
                  <ImagePlus className="w-6 h-6 text-[#E2136E] mx-auto mb-2" />
                  <p className="text-xs font-medium text-slate-800">
                    বিকাশ স্ক্রিনশট ড্র্যাগ করুন অথবা ক্লিক করে আপলোড করুন
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 flex items-center justify-center gap-1">
                    <ClipboardPaste className="w-3 h-3" />
                    PNG, JPG, WebP (সর্বোচ্চ ১০MB) · Ctrl+V পেস্ট সাপোর্টেড
                  </p>
                </div>
              ) : (
                <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                  <div className="px-3 py-2 bg-white border-b border-slate-200 flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 truncate">{imageLabel}</span>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-[#E2136E] font-medium hover:underline cursor-pointer"
                    >
                      বদলান
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) loadImageFile(f);
                      }}
                    />
                  </div>
                  <div className="p-3 flex justify-center max-h-64 overflow-auto">
                    <img
                      src={imageDataUrl}
                      alt="bKash payment screenshot preview"
                      className="max-h-56 w-auto rounded border border-slate-200 object-contain bg-white"
                    />
                  </div>
                </div>
              )}

              {/* Quick Test Receipt Generators for Live Testing */}
              <div className="pt-1 flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-slate-500">টেস্ট স্ক্রিনশট:</span>
                <button
                  type="button"
                  onClick={() => handleLoadTestScreenshot('valid_payment')}
                  className="px-2.5 py-1 text-[11px] font-medium bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-md cursor-pointer"
                >
                  আসল ম্যাচিং রসিদ
                </button>
                <button
                  type="button"
                  onClick={() => handleLoadTestScreenshot('wrong_trx_or_mismatch')}
                  className="px-2.5 py-1 text-[11px] font-medium bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-md cursor-pointer"
                >
                  ভুল TrxID/টাকা টেস্ট
                </button>
                <button
                  type="button"
                  onClick={() => handleLoadTestScreenshot('suspicious_tampered')}
                  className="px-2.5 py-1 text-[11px] font-medium bg-red-50 hover:bg-red-100 text-red-800 border border-red-200 rounded-md cursor-pointer"
                >
                  এডিটেড/ফেক ফন্ট টেস্ট
                </button>
              </div>
            </div>

            {submitError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{submitError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !imageDataUrl || !rashedNumberConfigured}
              className="w-full py-2.5 px-4 bg-[#E2136E] hover:bg-[#C81060] disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  যাচাই চলছে...
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  পেমেন্ট তথ্য জমা দিন ও যাচাই করুন
                </>
              )}
            </button>

            {stageMessage && (
              <div className="text-xs text-slate-600 flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-[#E2136E] shrink-0" />
                <span>{stageMessage}</span>
              </div>
            )}

            <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>সক্রিয় ইঞ্জিন:</span>
              <span className={configuredEngines.ocrspace ? 'text-emerald-700 font-medium' : 'text-amber-700'}>
                OCR.space (E2+E3)
              </span>
              <span>·</span>
              <span className="text-slate-700 font-medium">Puter.js (Stage 3 Fallback)</span>
              <span>·</span>
              <span className={configuredEngines.gemini ? 'text-emerald-700 font-medium' : 'text-amber-700'}>
                Gemini
              </span>
              <span>·</span>
              <span className={configuredEngines.groq ? 'text-emerald-700 font-medium' : 'text-amber-700'}>
                Groq
              </span>
              <span>·</span>
              <span
                className={
                  configuredEngines.nvidia || configuredEngines.openrouter
                    ? 'text-emerald-700 font-medium'
                    : 'text-amber-700'
                }
              >
                {configuredEngines.nvidia
                  ? 'NVIDIA Nemotron'
                  : configuredEngines.openrouter
                    ? 'OpenRouter Vision'
                    : '3rd AI Key Needed'}
              </span>
            </div>
          </form>

          {/* Right: Live Verification Pipeline Report */}
          <div className="xl:col-span-6 space-y-5">
            {!resultOrder ? (
              <div className="bg-white border border-slate-200 rounded-xl p-7 text-center space-y-3">
                <FileCheck2 className="w-10 h-10 text-[#E2136E] mx-auto" />
                <h3 className="text-base font-bold text-slate-900">
                  ৩-ধাপ OCR + ৩-AI স্বাধীন ভেরিফিকেশন প্রস্তুত
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed max-w-md mx-auto">
                  বাম পাশের ফর্মে পেমেন্টের তথ্য ও স্ক্রিনশট জমা দিলে সার্ভার SHA-256, Perceptual dHash, EXIF/XMP ফরেনসিক, OCR Engine 2 & 3, প্রয়োজন হলে Puter.js এবং ৩টি স্বাধীন Vision AI দিয়ে যাচাই করে স্কোর (&gt;৯০%) নির্ণয় করবে।
                </p>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
                {/* Result Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <div className="text-xs text-slate-500 flex items-center gap-2 font-mono-tabular">
                      <span>{resultOrder.orderRef}</span>
                      <span aria-hidden="true">·</span>
                      <span>Mode: {resultOrder.verificationMode}</span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900 mt-1 flex items-center gap-2">
                      {resultOrder.paymentStatus === 'PAYMENT_CONFIRMED' ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                      ) : (
                        <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
                      )}
                      {resultOrder.paymentStatus === 'PAYMENT_CONFIRMED'
                        ? 'পেমেন্ট নিশ্চিত হয়েছে (PAYMENT_CONFIRMED)'
                        : 'Admin Manual Review-এর জন্য পাঠানো হয়েছে'}
                    </h3>
                  </div>

                  <div className="text-right">
                    <div className="text-2xl font-extrabold font-mono-tabular text-slate-900">
                      {resultOrder.combinedScore}%
                    </div>
                    <div className="text-[11px] text-slate-500">
                      লক্ষ্যমাত্রা: &gt; ৯০% (Strict)
                    </div>
                  </div>
                </div>

                {/* Exact Student Notification Message */}
                <div
                  className={`p-4 rounded-lg border text-xs leading-relaxed ${
                    resultOrder.paymentStatus === 'PAYMENT_CONFIRMED'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                      : 'bg-amber-50 border-amber-200 text-amber-950'
                  }`}
                >
                  <div className="font-semibold mb-1">শিক্ষার্থীর নোটিফিকেশন বার্তা:</div>
                  <p>{resultOrder.studentMessageBn}</p>
                </div>

                {/* Protected PDF Access Actions */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                  <div className="text-xs">
                    <div className="font-semibold text-slate-900">
                      PDF অ্যাক্সেস অবস্থা: {resultOrder.accessStatus}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      সার্ভার-সুরক্ষিত `/api/pdf/{resultOrder.productId}` এন্ডপয়েন্ট
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {resultOrder.pdfAccessToken && (
                      <a
                        href={`/api/pdf/${resultOrder.productId}?token=${encodeURIComponent(resultOrder.pdfAccessToken)}${resultOrder.accessStatus === 'PREVIEW_ACCESS_GRANTED' ? '&preview=1' : ''}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {resultOrder.accessStatus === 'ACCESS_GRANTED'
                          ? 'সম্পূর্ণ PDF খুলুন'
                          : '৫০% প্রিভিউ PDF'}
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={onGoToMyPdfs}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      My PDFs দেখুন
                    </button>
                  </div>
                </div>

                {/* Critical Mismatches / Provider Errors */}
                {(resultOrder.criticalMismatches.length > 0 ||
                  resultOrder.duplicateWarnings.length > 0 ||
                  resultOrder.providerErrors.length > 0) && (
                  <div className="space-y-2 text-xs">
                    {resultOrder.criticalMismatches.map((m, i) => (
                      <div
                        key={`cm-${i}`}
                        className="p-2.5 bg-red-50 border border-red-200 text-red-800 rounded-lg"
                      >
                        <strong>Critical Mismatch:</strong> {m}
                      </div>
                    ))}
                    {resultOrder.duplicateWarnings.map((w, i) => (
                      <div
                        key={`dw-${i}`}
                        className="p-2.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg"
                      >
                        <strong>Duplicate Guard:</strong> {w}
                      </div>
                    ))}
                    {resultOrder.providerErrors.map((e, i) => (
                      <div
                        key={`pe-${i}`}
                        className="p-2.5 bg-slate-100 border border-slate-200 text-slate-700 rounded-lg"
                      >
                        <strong>Provider Note:</strong> {e}
                      </div>
                    ))}
                  </div>
                )}

                {/* 3-Stage OCR Summary */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-800">
                    তিন-ধাপ OCR ফলাফল (Engine 2 · Engine 3 · Puter.js)
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    {[resultOrder.ocr.engine2, resultOrder.ocr.engine3, resultOrder.ocr.puter].map(
                      (o, idx) => (
                        <div
                          key={idx}
                          className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1"
                        >
                          <div className="font-semibold text-slate-900 truncate">{o.engine}</div>
                          <div className="text-[11px] font-mono-tabular text-slate-600">
                            Status: {o.status}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-slate-700 truncate">
                            Trx: {o.trxId || 'null'} · ৳{o.amount ?? 'null'}
                          </div>
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* 3-AI Independent Summary */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-800">
                    ৩টি স্বাধীন Vision AI ফলাফল
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    {[resultOrder.ai.gemini, resultOrder.ai.groq, resultOrder.ai.thirdAi].map(
                      (ai, idx) => (
                        <div
                          key={idx}
                          className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1"
                        >
                          <div className="font-semibold text-slate-900 truncate">
                            {ai.provider}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">{ai.model}</div>
                          <div className="text-[11px] font-mono-tabular text-slate-700">
                            {ai.status} · Trx: {ai.trxId || 'null'}
                          </div>
                        </div>
                      )
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
