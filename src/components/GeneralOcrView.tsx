import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FileText,
  ImagePlus,
  Loader2,
  ScanText,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  ConfiguredEngines,
  GeneralOcrEngineResult,
  GeneralOcrMode,
  GeneralOcrResponse,
  MerchantSettings,
} from '../types';
import { generateSampleDocumentDataUrl } from '../utils/sampleReceipt';

interface GeneralOcrViewProps {
  settings: MerchantSettings;
  configuredEngines: ConfiguredEngines;
}

export const GeneralOcrView: React.FC<GeneralOcrViewProps> = ({
  settings,
  configuredEngines,
}) => {
  const bn = settings.language === 'bn';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState<string>('image/png');
  const [imageLabel, setImageLabel] = useState<string>('');
  const [mode, setMode] = useState<GeneralOcrMode>('all');
  const [ocrEngine, setOcrEngine] = useState<'2' | '3'>('2');
  const [ocrLanguage, setOcrLanguage] = useState<'eng' | 'ben'>('eng');

  const [isExtracting, setIsExtracting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<GeneralOcrResponse | null>(null);
  const [activeOutputTab, setActiveOutputTab] = useState<'gemini' | 'ocrspace' | 'groq'>('gemini');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const loadFile = useCallback(
    (file: File) => {
      if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(file.type)) {
        setErrorMsg(
          bn
            ? 'অনুগ্রহ করে PNG, JPEG অথবা WebP ছবি আপলোড করুন।'
            : 'Please upload a PNG, JPEG, or WebP image.'
        );
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        setErrorMsg(bn ? 'ছবির আকার ১০MB-এর কম হতে হবে।' : 'Image size must be under 10 MB.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setImageDataUrl(reader.result);
          setImageMime(file.type);
          setImageLabel(file.name);
          setErrorMsg(null);
          setResult(null);
        }
      };
      reader.readAsDataURL(file);
    },
    [bn]
  );

  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) {
            loadFile(file);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [loadFile]);

  const handleLoadSample = () => {
    const url = generateSampleDocumentDataUrl();
    setImageDataUrl(url);
    setImageMime('image/png');
    setImageLabel('sample_study_notes.png');
    setErrorMsg(null);
    setResult(null);
  };

  const handleExtract = async () => {
    if (!imageDataUrl) return;
    setIsExtracting(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/extract-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: imageDataUrl,
          mimeType: imageMime,
          mode,
          ocrEngine,
          ocrLanguage,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const parsed = data as GeneralOcrResponse;
      setResult(parsed);

      if (parsed.engines.gemini.status === 'success') {
        setActiveOutputTab('gemini');
      } else if (parsed.engines.ocrspace.status === 'success') {
        setActiveOutputTab('ocrspace');
      } else if (parsed.engines.groq.status === 'success') {
        setActiveOutputTab('groq');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : bn
            ? 'টেক্সট এক্সট্র্যাক্ট করতে সমস্যা হয়েছে।'
            : 'Text extraction failed.'
      );
    } finally {
      setIsExtracting(false);
    }
  };

  const handleCopy = async (text: string, key: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard errors
    }
  };

  const handleDownloadTxt = (text: string, engineName: string) => {
    if (!text) return;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `extracted-${engineName}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeEngineResult: GeneralOcrEngineResult | null = result
    ? result.engines[activeOutputTab]
    : null;

  const renderStatusBadge = (eng: GeneralOcrEngineResult) => {
    if (eng.status === 'success') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5" />
          {eng.durationMs}ms
        </span>
      );
    }
    if (eng.status === 'missing_key') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
          <AlertCircle className="w-3.5 h-3.5" />
          {bn ? 'কী প্রয়োজন' : 'Key needed'}
        </span>
      );
    }
    if (eng.status === 'error') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
          <XCircle className="w-3.5 h-3.5" />
          {bn ? 'ত্রুটি' : 'Error'}
        </span>
      );
    }
    return <span className="text-xs text-slate-400">{bn ? 'বাদ' : 'Skipped'}</span>;
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left Column: Upload & OCR Controls */}
      <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {bn ? 'সাধারণ ছবি থেকে টেক্সট এক্সট্র্যাক্ট' : 'General Image Text Extractor'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {bn
                ? 'বইয়ের পাতা, নোট, ডকুমেন্ট বা যেকোনো ছবির লেখা যাচাই করুন'
                : 'Test OCR accuracy on book pages, notes, documents, or screenshots'}
            </p>
          </div>
          {imageDataUrl && (
            <button
              type="button"
              onClick={() => {
                setImageDataUrl(null);
                setImageLabel('');
                setResult(null);
                setErrorMsg(null);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {bn ? 'মুছুন' : 'Clear'}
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
              const file = e.dataTransfer.files?.[0];
              if (file) loadFile(file);
            }}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
            }}
            className={`border-2 border-dashed rounded-xl p-7 text-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2136E] ${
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
                const file = e.target.files?.[0];
                if (file) loadFile(file);
              }}
            />
            <div className="mx-auto w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center mb-3 text-[#E2136E]">
              <ImagePlus className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-slate-800">
              {bn
                ? 'যেকোনো ছবির ফাইল টেনে আনুন বা ক্লিক করে বাছাই করুন'
                : 'Drop any image here or click to browse'}
            </p>
            <p className="text-xs text-slate-500 mt-1 flex items-center justify-center gap-1.5">
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>
                {bn
                  ? 'PNG, JPG, WebP · Ctrl+V দিয়েও পেস্ট করতে পারবেন'
                  : 'PNG, JPG, WebP up to 10MB · Ctrl+V supported'}
              </span>
            </p>
          </div>
        ) : (
          <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
            <div className="px-3 py-2 bg-white border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700 truncate">
                {imageLabel || 'image.png'}
              </span>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="text-xs font-medium text-[#E2136E] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                {bn ? 'ছবি বদলান' : 'Change'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) loadFile(file);
                }}
              />
            </div>
            <div className="p-3 flex justify-center bg-slate-100/80 max-h-[360px] overflow-auto">
              <img
                src={imageDataUrl}
                alt="Uploaded source image for text extraction"
                className="max-h-[330px] w-auto rounded border border-slate-200 object-contain bg-white"
              />
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={handleLoadSample}
          className="w-full py-2 px-3 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors cursor-pointer"
        >
          {bn
            ? 'টেস্ট করার জন্য স্যাম্পল স্টাডি-নোট ছবি লোড করুন'
            : 'Load Sample Printed Study Note Image'}
        </button>

        {/* Engine & OCR Settings */}
        <div className="border-t border-slate-200 pt-4 space-y-3.5">
          <div className="text-xs font-semibold text-slate-800">
            {bn ? 'ইঞ্জিন নির্বাচন' : 'OCR Engine Selection'}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'all', label: bn ? 'সব ইঞ্জিন' : 'All' },
                { id: 'ocrspace', label: 'OCR.space' },
                { id: 'gemini', label: 'Gemini' },
                { id: 'ocr_groq', label: 'OCR+Groq' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                OCR.space Engine
              </label>
              <select
                value={ocrEngine}
                onChange={(e) => setOcrEngine(e.target.value as '2' | '3')}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-[#E2136E]"
              >
                <option value="2">Engine 2 (Standard)</option>
                <option value="3">Engine 3 (Dense/Auto)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {bn ? 'OCR.space ভাষা' : 'OCR.space Language'}
              </label>
              <select
                value={ocrLanguage}
                onChange={(e) => setOcrLanguage(e.target.value as 'eng' | 'ben')}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-[#E2136E]"
              >
                <option value="eng">English (eng)</option>
                <option value="ben">Bengali (ben)</option>
              </select>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
            <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleExtract}
          disabled={!imageDataUrl || isExtracting}
          className="w-full py-2.5 px-4 bg-[#E2136E] hover:bg-[#C81060] disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
        >
          {isExtracting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              {bn ? 'ছবি থেকে লেখা বের করা হচ্ছে...' : 'Extracting Text...'}
            </>
          ) : (
            <>
              <ScanText className="w-4 h-4" />
              {bn ? 'টেক্সট এক্সট্র্যাক্ট করুন' : 'Extract Text'}
            </>
          )}
        </button>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
          <span>{bn ? 'সার্ভার ইঞ্জিন:' : 'Server engines:'}</span>
          <span className={configuredEngines.gemini ? 'text-emerald-700 font-medium' : 'text-amber-700'}>
            Gemini ({configuredEngines.gemini ? 'Ready' : 'Key needed'})
          </span>
          <span aria-hidden="true">·</span>
          <span className={configuredEngines.ocrspace ? 'text-emerald-700 font-medium' : 'text-amber-700'}>
            OCR.space ({configuredEngines.ocrspace ? 'Ready' : 'Key needed'})
          </span>
          <span aria-hidden="true">·</span>
          <span className={configuredEngines.groq ? 'text-emerald-700 font-medium' : 'text-amber-700'}>
            Groq ({configuredEngines.groq ? 'Ready' : 'Key needed'})
          </span>
        </div>
      </section>

      {/* Right Column: Side-by-Side Extraction Output */}
      <section className="xl:col-span-7 space-y-5">
        {isExtracting ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 animate-pulse">
            <div className="grid grid-cols-3 gap-3">
              <div className="h-16 bg-slate-100 rounded-lg" />
              <div className="h-16 bg-slate-100 rounded-lg" />
              <div className="h-16 bg-slate-100 rounded-lg" />
            </div>
            <div className="h-64 bg-slate-100 rounded-lg" />
          </div>
        ) : !result ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
            <div className="mx-auto w-12 h-12 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-[#E2136E]">
              <FileText className="w-6 h-6" />
            </div>
            <h3 className="text-base font-semibold text-slate-900">
              {bn
                ? 'ছবির লেখা যাচাই করার জন্য প্রস্তুত'
                : 'Ready to Test Image Text Extraction'}
            </h3>
            <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
              {bn
                ? 'বাম দিক থেকে বইয়ের পাতা, নোট বা যেকোনো সাধারণ ছবি আপলোড করে "টেক্সট এক্সট্র্যাক্ট করুন" বাটনে চাপুন। প্রতিটি ইঞ্জিন আলাদাভাবে কী টেক্সট পড়েছে তা এখানে পাশাপাশি দেখতে পারবেন।'
                : 'Upload any normal photo, document, or note on the left and run Extract Text. You will see the exact extracted text, word counts, and latency from each engine.'}
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Engine Status & Word Count Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(
                [
                  result.engines.gemini,
                  result.engines.ocrspace,
                  result.engines.groq,
                ] as GeneralOcrEngineResult[]
              ).map((eng) => (
                <button
                  key={eng.engine}
                  type="button"
                  onClick={() => setActiveOutputTab(eng.engine)}
                  className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                    activeOutputTab === eng.engine
                      ? 'bg-pink-50/40 border-[#E2136E]'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {eng.label}
                    </span>
                    {renderStatusBadge(eng)}
                  </div>
                  <div className="mt-2 flex items-center gap-2 text-xs text-slate-500 font-mono-tabular">
                    <span>{eng.wordCount} words</span>
                    <span aria-hidden="true">·</span>
                    <span>{eng.lineCount} lines</span>
                  </div>
                </button>
              ))}
            </div>

            {result.comparisonNote && (
              <div className="px-4 py-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 flex items-center justify-between">
                <span>{bn ? 'ইঞ্জিন তুলনা:' : 'Cross-engine check:'}</span>
                <span className="font-mono-tabular font-medium text-slate-900">
                  {result.comparisonNote}
                </span>
              </div>
            )}

            {/* Main Extracted Text Viewer */}
            {activeEngineResult && (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {activeEngineResult.label} —{' '}
                      {bn ? 'এক্সট্র্যাক্ট করা টেক্সট' : 'Extracted Text'}
                    </h3>
                    <div className="text-xs text-slate-500 mt-0.5 font-mono-tabular">
                      {activeEngineResult.charCount} chars · {activeEngineResult.wordCount} words ·{' '}
                      {activeEngineResult.lineCount} lines
                      {activeEngineResult.detectedLanguage
                        ? ` · ${activeEngineResult.detectedLanguage}`
                        : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={!activeEngineResult.text}
                      onClick={() =>
                        handleCopy(activeEngineResult.text, activeEngineResult.engine)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedId === activeEngineResult.engine ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          {bn ? 'কপি হয়েছে' : 'Copied'}
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          {bn ? 'কপি করুন' : 'Copy'}
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={!activeEngineResult.text}
                      onClick={() =>
                        handleDownloadTxt(
                          activeEngineResult.text,
                          activeEngineResult.engine
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      .txt
                    </button>
                  </div>
                </div>

                {activeEngineResult.status === 'success' ? (
                  <div className="p-5 bg-slate-50/60">
                    <textarea
                      readOnly
                      value={activeEngineResult.text}
                      rows={14}
                      className="w-full p-4 text-sm text-slate-900 bg-white border border-slate-200 rounded-lg font-mono-tabular leading-relaxed focus:outline-none resize-y"
                    />
                  </div>
                ) : (
                  <div className="p-8 text-center text-xs text-slate-600 space-y-1">
                    <div className="font-semibold text-slate-800">
                      {activeEngineResult.status === 'missing_key'
                        ? bn
                          ? 'এই ইঞ্জিনের API কী সেট করা নেই'
                          : 'API key not configured'
                        : activeEngineResult.status === 'skipped'
                          ? bn
                            ? 'এই মোডে ইঞ্জিনটি চালানো হয়নি'
                            : 'Engine skipped in current mode'
                          : bn
                            ? 'টেক্সট এক্সট্র্যাকশনে ত্রুটি হয়েছে'
                            : 'Extraction error'}
                    </div>
                    <p className="text-slate-500">
                      {activeEngineResult.errorMessage ||
                        (bn
                          ? 'Settings > Secrets-এ API কী যুক্ত করলে এই ইঞ্জিনের ফলাফল দেখতে পাবেন।'
                          : 'Add the required key in Settings > Secrets to test this engine.')}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
