import React, { useState } from 'react';
import {
  CheckCircle2,
  FlaskConical,
  Loader2,
  Lock,
  Play,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { ConfiguredEngines } from '../types';

interface TestCaseResult {
  id: number;
  title: string;
  passed: boolean;
  expected: string;
  actual: string;
  score: number;
}

interface TestSuiteViewProps {
  configuredEngines: ConfiguredEngines;
}

export const TestSuiteView: React.FC<TestSuiteViewProps> = ({ configuredEngines }) => {
  const [running, setRunning] = useState(false);
  const [suiteResult, setSuiteResult] = useState<{
    total: number;
    passedCount: number;
    cases: TestCaseResult[];
    note: string;
  } | null>(null);
  const [pdfBlockCheck, setPdfBlockCheck] = useState<{
    tested: boolean;
    statusCode: number;
    message: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleRunSuite = async () => {
    setRunning(true);
    setErrorMsg(null);
    try {
      const [suiteRes, pdfRes] = await Promise.all([
        fetch('/api/test-suite/run', { method: 'POST' }),
        fetch('/api/pdf/hsc-physics-1st-master'), // Unauthorized request test (no token!)
      ]);

      const suiteJson = await suiteRes.json();
      if (!suiteRes.ok) throw new Error(suiteJson.error || 'Test suite failed');
      setSuiteResult(suiteJson);

      const pdfJson = await pdfRes.json().catch(() => ({}));
      setPdfBlockCheck({
        tested: true,
        statusCode: pdfRes.status,
        message: pdfJson.error || `HTTP ${pdfRes.status}`,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Test runner failed');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-5 h-5 text-[#E2136E]" />
            <h2 className="text-base font-bold text-slate-900">
              স্বয়ংক্রিয় পেমেন্ট ভেরিফিকেশন টেস্ট স্যুট
            </h2>
          </div>
          <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
            এই টেস্ট স্যুট স্পেসিফিকেশনের সকল প্রধান কেস (আসল রসিদ &gt;৯০%, ভুল TrxID, ভুল প্রেরক নম্বর, ভুল টাকা, ভুল রেফারেন্স, ডুপ্লিকেট TrxID, EXIF Photoshop/এডিটেড ফন্ট, OCR কনফ্লিক্ট, AI/Puter ব্যর্থতা, Manual Mode, pHash সুরক্ষা, Rate Limit এবং Unauthorized PDF 403 ব্লক) সিন্থেটিক ও আসল এন্ডপয়েন্টের মাধ্যমে যাচাই করে।
          </p>
        </div>

        <button
          type="button"
          disabled={running}
          onClick={handleRunSuite}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#E2136E] hover:bg-[#C81060] disabled:bg-slate-300 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
        >
          {running ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              টেস্ট চলছে...
            </>
          ) : (
            <>
              <Play className="w-4 h-4" />
              সব টেস্ট চালান
            </>
          )}
        </button>
      </section>

      {/* Secrets & Live Readiness Overview */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-900">ইন্টিগ্রেশন ও Environment Secrets অবস্থা</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          {[
            { name: 'GEMINI_API_KEY (AI 1)', ok: configuredEngines.gemini },
            { name: 'GROQ_API_KEY (AI 2)', ok: configuredEngines.groq },
            { name: 'OCR_SPACE_API_KEY (E2+E3)', ok: configuredEngines.ocrspace },
            { name: 'OPENROUTER_API_KEY (AI 3)', ok: configuredEngines.openrouter },
            { name: 'NVIDIA_API_KEY (AI 3)', ok: configuredEngines.nvidia },
          ].map((item) => (
            <div
              key={item.name}
              className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between gap-2"
            >
              <span className="font-mono-tabular text-[11px] font-medium text-slate-800 truncate">
                {item.name}
              </span>
              {item.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-amber-600 shrink-0" />
              )}
            </div>
          ))}
        </div>
      </section>

      {errorMsg && (
        <div className="p-4 bg-red-50 border border-red-200 text-red-800 rounded-xl text-xs">
          {errorMsg}
        </div>
      )}

      {/* Results Table */}
      {suiteResult && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                ফলাফল: {suiteResult.passedCount} / {suiteResult.total} পাস
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">{suiteResult.note}</p>
            </div>
            {pdfBlockCheck && (
              <div className="inline-flex items-center gap-1.5 text-xs font-mono-tabular px-3 py-1.5 bg-slate-100 border border-slate-200 rounded-lg">
                <Lock className="w-3.5 h-3.5 text-slate-700" />
                Unauthorized `/api/pdf`: HTTP {pdfBlockCheck.statusCode}
              </div>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {suiteResult.cases.map((c) => (
              <div
                key={c.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {c.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">
                      {c.id}. {c.title}
                    </div>
                    <div className="text-slate-500 font-mono-tabular mt-0.5">
                      Expected: {c.expected} · Actual: {c.actual}
                    </div>
                  </div>
                </div>
                <span className="font-mono-tabular font-bold text-slate-800 shrink-0">
                  Score: {c.score}%
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
