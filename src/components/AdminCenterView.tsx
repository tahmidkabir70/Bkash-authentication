import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileSearch,
  KeyRound,
  Lock,
  RefreshCw,
  Settings,
  ShieldCheck,
  Unlock,
  XCircle,
} from 'lucide-react';
import type {
  AdminAuditLog,
  ConfiguredEngines,
  OrderVerificationRecord,
  PublicPaymentConfig,
  VerificationMode,
} from '../types';
import {
  ADMIN_EMAIL,
  isVerifiedAdminUser,
  syncAdminOrderActionToFirestore,
  syncAuditLogToFirestore,
  syncConfigToFirestore,
} from '../firebase';

interface AdminCenterViewProps {
  currentUser: User | null;
  onSignIn: () => Promise<void>;
  config: PublicPaymentConfig;
  configuredEngines: ConfiguredEngines;
  onConfigUpdated: (cfg: PublicPaymentConfig) => void;
  orders: OrderVerificationRecord[];
  onRefreshOrders: () => Promise<void>;
}

type AdminSubTab = 'orders' | 'settings' | 'audit';

export const AdminCenterView: React.FC<AdminCenterViewProps> = ({
  currentUser,
  onSignIn,
  config,
  configuredEngines,
  onConfigUpdated,
  orders,
  onRefreshOrders,
}) => {
  const isAdmin = isVerifiedAdminUser(currentUser);
  const [subTab, setSubTab] = useState<AdminSubTab>('orders');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<string>('ALL');

  // Config draft state
  const [rashedBkashInput, setRashedBkashInput] = useState(config.rashedBkashNumber);
  const [businessNameInput, setBusinessNameInput] = useState(config.businessName);
  const [allowPreview50, setAllowPreview50] = useState(config.allowPreview50Pct);
  const [maxAgeHours, setMaxAgeHours] = useState(config.maxReceiptAgeHours);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configMsg, setConfigMsg] = useState<string | null>(null);

  // Confirmation modal state (sensitive actions + mode switching)
  const [pendingConfirm, setPendingConfirm] = useState<
    | { type: 'mode'; nextMode: VerificationMode }
    | {
        type: 'order_action';
        order: OrderVerificationRecord;
        action: 'confirm' | 'reject' | 'recheck' | 'grant_access' | 'revoke_access';
        labelBn: string;
      }
    | null
  >(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Authenticated private screenshot preview blob URL
  const [screenshotUrl, setScreenshotUrl] = useState<string | null>(null);
  const [screenshotLoading, setScreenshotLoading] = useState(false);

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);

  useEffect(() => {
    setRashedBkashInput(config.rashedBkashNumber);
    setBusinessNameInput(config.businessName);
    setAllowPreview50(config.allowPreview50Pct);
    setMaxAgeHours(config.maxReceiptAgeHours);
  }, [config]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.orderId === selectedOrderId) || orders[0] || null,
    [orders, selectedOrderId]
  );

  // Fetch private screenshot via authenticated Bearer token (never public URL)
  useEffect(() => {
    let revokedUrl: string | null = null;
    if (!isAdmin || !currentUser || !selectedOrder) {
      setScreenshotUrl(null);
      return;
    }

    let cancelled = false;
    setScreenshotLoading(true);
    currentUser
      .getIdToken()
      .then((token) =>
        fetch(`/api/orders/${selectedOrder.orderId}/screenshot`, {
          headers: { Authorization: `Bearer ${token}` },
        })
      )
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (cancelled) return;
        if (blob) {
          revokedUrl = URL.createObjectURL(blob);
          setScreenshotUrl(revokedUrl);
        } else {
          setScreenshotUrl(null);
        }
      })
      .catch(() => {
        if (!cancelled) setScreenshotUrl(null);
      })
      .finally(() => {
        if (!cancelled) setScreenshotLoading(false);
      });

    return () => {
      cancelled = true;
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [isAdmin, currentUser, selectedOrder?.orderId]);

  const loadAuditLogs = async () => {
    if (!isAdmin || !currentUser) return;
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/audit-logs', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setAuditLogs(data.auditLogs || []);
      }
    } catch {
      // Ignored cleanly
    }
  };

  useEffect(() => {
    if (subTab === 'audit' && isAdmin) {
      loadAuditLogs();
    }
  }, [subTab, isAdmin]);

  const handleSaveConfig = async (overrideMode?: VerificationMode) => {
    if (!isAdmin || !currentUser) return;
    setSavingConfig(true);
    setConfigMsg(null);
    setActionError(null);
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          businessName: businessNameInput,
          rashedBkashNumber: rashedBkashInput,
          verificationMode: overrideMode || config.verificationMode,
          allowPreview50Pct: allowPreview50,
          maxReceiptAgeHours: Number(maxAgeHours) || 24,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      const updatedCfg = data.config as PublicPaymentConfig;
      onConfigUpdated(updatedCfg);
      await syncConfigToFirestore(updatedCfg, currentUser);
      setConfigMsg('অ্যাডমিন কনফিগারেশন নিরাপদভাবে সংরক্ষিত হয়েছে।');
      if (overrideMode) {
        await syncAuditLogToFirestore(
          {
            id: `audit_${Date.now()}`,
            actorUid: currentUser.uid,
            actorEmail: currentUser.email || ADMIN_EMAIL,
            action: 'MODE_SWITCH',
            targetOrderId: 'system_config',
            details: `Switched mode to ${overrideMode}`,
            createdAt: new Date().toISOString(),
          },
          currentUser
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'কনফিগারেশন সংরক্ষণে সমস্যা হয়েছে।');
    } finally {
      setSavingConfig(false);
    }
  };

  const executeConfirmedOrderAction = async () => {
    if (!pendingConfirm || pendingConfirm.type !== 'order_action' || !currentUser) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch(`/api/orders/${pendingConfirm.order.orderId}/admin-action`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: pendingConfirm.action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      const updatedOrder = data.order as OrderVerificationRecord;
      await syncAdminOrderActionToFirestore(updatedOrder, currentUser);
      await syncAuditLogToFirestore(
        {
          id: `audit_${Date.now()}`,
          actorUid: currentUser.uid,
          actorEmail: currentUser.email || ADMIN_EMAIL,
          action: `ORDER_${pendingConfirm.action.toUpperCase()}`,
          targetOrderId: updatedOrder.orderId,
          details: `${pendingConfirm.order.orderRef} -> ${updatedOrder.paymentStatus} / ${updatedOrder.accessStatus}`,
          createdAt: new Date().toISOString(),
        },
        currentUser
      );
      await onRefreshOrders();
      setPendingConfirm(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'অ্যাকশন ব্যর্থ হয়েছে।');
    } finally {
      setActionBusy(false);
    }
  };

  const filteredOrders = useMemo(() => {
    if (filterStatus === 'ALL') return orders;
    return orders.filter((o) => o.paymentStatus === filterStatus);
  }, [orders, filterStatus]);

  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 max-w-xl mx-auto text-center space-y-4">
        <KeyRound className="w-10 h-10 text-[#E2136E] mx-auto" />
        <h2 className="text-lg font-bold text-slate-900">
          Admin Verification Center — অনুমোদিত লগইন প্রয়োজন
        </h2>
        <p className="text-xs text-slate-600 leading-relaxed">
          রাশেদ স্যারের বিকাশ নম্বর সেট করা, প্রাইভেট পেমেন্ট স্ক্রিনশট দেখা, পেমেন্ট নিশ্চিত/বাতিল করা এবং Automatic/Manual মোড পরিবর্তন করার জন্য অনুমোদিত অ্যাডমিন গুগল অ্যাকাউন্ট (
          <span className="font-mono-tabular font-semibold">{ADMIN_EMAIL}</span>) দিয়ে সাইন-ইন করুন।
        </p>
        {currentUser && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
            বর্তমানে লগইনকৃত ইমেইল: <span className="font-mono-tabular">{currentUser.email}</span> (অ্যাডমিন অনুমোদিত নয়)
          </div>
        )}
        <button
          type="button"
          onClick={onSignIn}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#E2136E] hover:bg-[#C81060] rounded-lg cursor-pointer"
        >
          Google Admin অ্যাকাউন্ট দিয়ে সাইন-ইন করুন
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Admin Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-3 sm:px-5">
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('orders')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              subTab === 'orders' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            পেমেন্ট যাচাই ({orders.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('settings')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              subTab === 'settings' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            বিকাশ নম্বর ও মোড সেটিংস
          </button>
          <button
            type="button"
            onClick={() => setSubTab('audit')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              subTab === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            অডিট লগ
          </button>
        </div>

        <button
          type="button"
          onClick={() => onRefreshOrders()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          রিফ্রেশ
        </button>
      </div>

      {/* Confirmation Dialog Modal */}
      {pendingConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {pendingConfirm.type === 'mode'
                    ? 'ভেরিফিকেশন মোড পরিবর্তনের নিশ্চিতকরণ'
                    : `অ্যাডমিন অ্যাকশন নিশ্চিত করুন: ${pendingConfirm.labelBn}`}
                </h3>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  {pendingConfirm.type === 'mode'
                    ? `আপনি কি মোড পরিবর্তন করে "${pendingConfirm.nextMode}" চালু করতে চান? এটি অডিট লগে সংরক্ষিত হবে এবং পূর্বের পেন্ডিং অর্ডার স্বয়ংক্রিয়ভাবে অনুমোদিত হবে না।`
                    : `অর্ডার ${pendingConfirm.order.orderRef} (${pendingConfirm.order.pdfTitle}) — ৳${pendingConfirm.order.actualPrice}-এর ওপর "${pendingConfirm.labelBn}" প্রয়োগ করা হবে এবং অডিট লগে রেকর্ড হবে।`}
                </p>
              </div>
            </div>
            {actionError && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {actionError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setPendingConfirm(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={async () => {
                  if (pendingConfirm.type === 'mode') {
                    await handleSaveConfig(pendingConfirm.nextMode);
                    setPendingConfirm(null);
                  } else {
                    await executeConfirmedOrderAction();
                  }
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#E2136E] hover:bg-[#C81060] rounded-lg cursor-pointer"
              >
                {actionBusy ? 'সম্পন্ন হচ্ছে...' : 'হ্যাঁ, নিশ্চিত করছি'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 1: PAYMENT VERIFICATION ORDERS CENTER */}
      {subTab === 'orders' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Orders List */}
          <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">অর্ডার তালিকা</h3>
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
              >
                <option value="ALL">সব অর্ডার</option>
                <option value="MANUAL_REVIEW_REQUIRED">Manual Review Needed</option>
                <option value="PAYMENT_CONFIRMED">Confirmed</option>
                <option value="PAYMENT_REJECTED">Rejected</option>
              </select>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                এই ফিল্টারে কোনো অর্ডার নেই।
              </div>
            ) : (
              <div className="space-y-2 max-h-[680px] overflow-y-auto pr-1">
                {filteredOrders.map((ord) => {
                  const isSel = selectedOrder?.orderId === ord.orderId;
                  return (
                    <button
                      key={ord.orderId}
                      type="button"
                      onClick={() => setSelectedOrderId(ord.orderId)}
                      className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                        isSel
                          ? 'bg-pink-50/40 border-[#E2136E]'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-mono-tabular">
                        <span className="font-bold text-slate-900">{ord.orderRef}</span>
                        <span
                          className={`font-bold ${
                            ord.combinedScore > 90
                              ? 'text-emerald-700'
                              : ord.combinedScore >= 60
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }`}
                        >
                          {ord.combinedScore}%
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-slate-800 truncate">
                        {ord.pdfTitle}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-tabular flex flex-wrap gap-x-2">
                        <span>৳{ord.submittedAmount} / ৳{ord.actualPrice}</span>
                        <span>·</span>
                        <span>Trx: {ord.submittedTrxId}</span>
                        <span>·</span>
                        <span>{ord.paymentStatus}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Full Order Inspection Panel */}
          <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
            {!selectedOrder ? (
              <div className="py-12 text-center text-xs text-slate-500 space-y-2">
                <FileSearch className="w-8 h-8 text-slate-300 mx-auto" />
                <div>বাম দিক থেকে যেকোনো অর্ডার নির্বাচন করে সম্পূর্ণ তথ্য দেখুন।</div>
              </div>
            ) : (
              <>
                {/* Header & Core Fields */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <div className="text-xs font-mono-tabular text-slate-500">
                      {selectedOrder.orderRef} · {selectedOrder.studentEmail} ({selectedOrder.studentUid})
                    </div>
                    <h3 className="text-base font-bold text-slate-900 mt-1">
                      {selectedOrder.pdfTitle}
                    </h3>
                  </div>
                  <div className="text-right font-mono-tabular">
                    <div className="text-2xl font-extrabold text-slate-900">
                      {selectedOrder.combinedScore}%
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {selectedOrder.paymentStatus} · {selectedOrder.accessStatus}
                    </div>
                  </div>
                </div>

                {/* Action Bar (Confirmation-gated) */}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        type: 'order_action',
                        order: selectedOrder,
                        action: 'confirm',
                        labelBn: 'Confirm Payment & Grant Full PDF',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Confirm Payment
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        type: 'order_action',
                        order: selectedOrder,
                        action: 'reject',
                        labelBn: 'Reject Payment & Revoke Access',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Reject Payment
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        type: 'order_action',
                        order: selectedOrder,
                        action: 'recheck',
                        labelBn: 'Request Recheck',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Request Recheck
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        type: 'order_action',
                        order: selectedOrder,
                        action: 'grant_access',
                        labelBn: 'Grant Full PDF Access',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    Grant PDF
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        type: 'order_action',
                        order: selectedOrder,
                        action: 'revoke_access',
                        labelBn: 'Revoke PDF Access',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    Revoke PDF
                  </button>
                </div>

                {/* Key Transaction & Hashing Metadata Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3.5 font-mono-tabular">
                  <div>
                    <span className="text-slate-500">Actual Price:</span> ৳{selectedOrder.actualPrice}
                  </div>
                  <div>
                    <span className="text-slate-500">Submitted Amount:</span> ৳{selectedOrder.submittedAmount}
                  </div>
                  <div>
                    <span className="text-slate-500">Sender bKash:</span> {selectedOrder.senderNumber}
                  </div>
                  <div>
                    <span className="text-slate-500">Rashed Sir bKash:</span> {selectedOrder.rashedBkashNumber}
                  </div>
                  <div>
                    <span className="text-slate-500">Submitted TrxID:</span> {selectedOrder.submittedTrxId}
                  </div>
                  <div>
                    <span className="text-slate-500">Submitted Ref:</span> {selectedOrder.submittedReference}
                  </div>
                  <div className="sm:col-span-2 truncate">
                    <span className="text-slate-500">SHA-256:</span> {selectedOrder.sha256Hash}
                  </div>
                  <div>
                    <span className="text-slate-500">pHash (64-bit):</span> {selectedOrder.perceptualHash}
                  </div>
                  <div>
                    <span className="text-slate-500">EXIF Status:</span>{' '}
                    {selectedOrder.exifReport.suspicious
                      ? `SUSPICIOUS (${selectedOrder.exifReport.detectedTools.join(', ')})`
                      : 'Clean'}
                  </div>
                </div>

                {/* Private Screenshot Preview */}
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-[#E2136E]" />
                    প্রাইভেট স্ক্রিনশট প্রিভিউ (অ্যাডমিন-সুরক্ষিত)
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3 bg-slate-100 flex justify-center">
                    {screenshotLoading ? (
                      <div className="py-8 text-xs text-slate-500">লোড হচ্ছে...</div>
                    ) : screenshotUrl ? (
                      <img
                        src={screenshotUrl}
                        alt={`Receipt for ${selectedOrder.orderRef}`}
                        className="max-h-80 w-auto rounded border border-slate-200 bg-white"
                      />
                    ) : (
                      <div className="py-8 text-xs text-slate-500">
                        প্রাইভেট স্ক্রিনশট পাওয়া যায়নি।
                      </div>
                    )}
                  </div>
                </div>

                {/* Critical Mismatches, Duplicates, Missing Fields, Provider Errors */}
                {(selectedOrder.criticalMismatches.length > 0 ||
                  selectedOrder.duplicateWarnings.length > 0 ||
                  selectedOrder.missingFields.length > 0 ||
                  selectedOrder.providerErrors.length > 0) && (
                  <div className="space-y-2 text-xs">
                    {selectedOrder.criticalMismatches.map((m, i) => (
                      <div key={i} className="p-2.5 bg-red-50 border border-red-200 text-red-800 rounded-lg">
                        <strong>Critical Mismatch:</strong> {m}
                      </div>
                    ))}
                    {selectedOrder.duplicateWarnings.map((w, i) => (
                      <div key={i} className="p-2.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg">
                        <strong>Duplicate Warning:</strong> {w}
                      </div>
                    ))}
                    {selectedOrder.missingFields.length > 0 && (
                      <div className="p-2.5 bg-slate-100 border border-slate-200 text-slate-700 rounded-lg">
                        <strong>Missing Fields:</strong> {selectedOrder.missingFields.join(', ')}
                      </div>
                    )}
                    {selectedOrder.providerErrors.map((e, i) => (
                      <div key={i} className="p-2.5 bg-slate-100 border border-slate-200 text-slate-700 rounded-lg">
                        <strong>Provider Error:</strong> {e}
                      </div>
                    ))}
                  </div>
                )}

                {/* OCR Engine 2, Engine 3, Puter.js */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-800">
                    OCR তুলনা (Engine 2 · Engine 3 · Puter.js)
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                    {[selectedOrder.ocr.engine2, selectedOrder.ocr.engine3, selectedOrder.ocr.puter].map(
                      (o, i) => (
                        <div key={i} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                          <div className="font-bold text-slate-900">{o.engine}</div>
                          <div>Status: {o.status} ({o.durationMs}ms)</div>
                          <div className="font-mono-tabular">TrxID: {o.trxId || 'null'}</div>
                          <div className="font-mono-tabular">Amount: {o.amount ?? 'null'}</div>
                          <div className="font-mono-tabular">Sender: {o.senderNumber || 'null'}</div>
                          <div className="font-mono-tabular">Receiver: {o.receiverNumber || 'null'}</div>
                          <div className="font-mono-tabular">Ref: {o.reference || 'null'}</div>
                          {o.conflicts.length > 0 && (
                            <div className="text-red-700 font-semibold">
                              Conflicts: {o.conflicts.join('; ')}
                            </div>
                          )}
                          {o.error && <div className="text-amber-800">{o.error}</div>}
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* 3 Independent AI Vision Results */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-800">
                    ৩টি স্বাধীন AI বিশ্লেষণ (Gemini · Groq · NVIDIA / OpenRouter)
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                    {[selectedOrder.ai.gemini, selectedOrder.ai.groq, selectedOrder.ai.thirdAi].map(
                      (a, i) => (
                        <div key={i} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                          <div className="font-bold text-slate-900">{a.provider}</div>
                          <div className="text-slate-500 truncate">{a.model}</div>
                          <div>Status: {a.status}</div>
                          <div className="font-mono-tabular">TrxID: {a.trxId || 'null'}</div>
                          <div className="font-mono-tabular">Amount: {a.amount ?? 'null'}</div>
                          <div>Layout: {a.screenshotAuthenticityAssessment}</div>
                          <div className="text-slate-600">{a.reasoningSummary}</div>
                          {a.error && <div className="text-amber-800">{a.error}</div>}
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* Score Breakdown */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-800">স্কোর বিভাজন (Score Breakdown)</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {selectedOrder.scoreBreakdown.map((f) => (
                      <div
                        key={f.id}
                        className="flex items-center justify-between p-2.5 bg-slate-50 border border-slate-200 rounded-lg"
                      >
                        <span className="text-slate-700">{f.factorBn}</span>
                        <span
                          className={`font-mono-tabular font-bold ${
                            f.passed ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {f.points}/{f.maxPoints}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* SMS Forwarder Note */}
                <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <strong>SMS Forwarder নোট:</strong> শিক্ষকের অনুরোধ অনুযায়ী Android SMS Forwarder সেটআপ ঐচ্ছিকভাবে বাদ রাখা হয়েছে—তাই প্রতিটি সন্দেহজনক বা আংশিক অমিল পেমেন্ট স্বয়ংক্রিয়ভাবে Manual Review-এ থাকে।
                </div>

                {/* Timeline */}
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-slate-800">ভেরিফিকেশন টাইমলাইন</h4>
                  <div className="space-y-1 text-[11px] font-mono-tabular">
                    {selectedOrder.verificationTimeline.map((ev, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 text-slate-600">
                        <span>{ev.stepBn}</span>
                        <span className="text-slate-400 shrink-0">
                          {new Date(ev.at).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 2: ADMIN PAYMENT & MODE SETTINGS */}
      {subTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3.5">
              <Settings className="w-4 h-4 text-[#E2136E]" />
              <h3 className="text-base font-bold text-slate-900">
                রাশেদ স্যারের বিকাশ নম্বর ও পেমেন্ট নীতি
              </h3>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  প্রতিষ্ঠানের নাম
                </label>
                <input
                  type="text"
                  value={businessNameInput}
                  onChange={(e) => setBusinessNameInput(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  রাশেদ স্যারের বিকাশ নম্বর (১১ ডিজিট — চেকআউটে লকড থাকবে)
                </label>
                <input
                  type="tel"
                  value={rashedBkashInput}
                  onChange={(e) => setRashedBkashInput(e.target.value)}
                  placeholder="017XXXXXXXX"
                  className="w-full px-3.5 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  নিরাপত্তার স্বার্থে কোনো নম্বর হার্ডকোড করা হয়নি। শুধুমাত্র অ্যাডমিন এখান থেকে নম্বর সেট বা পরিবর্তন করতে পারবেন।
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    সর্বোচ্চ রসিদ সময়সীমা (ঘণ্টা)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={maxAgeHours}
                    onChange={(e) => setMaxAgeHours(Number(e.target.value))}
                    className="w-full px-3.5 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                  />
                </div>

                <label className="flex items-center gap-2.5 pt-6 text-xs text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowPreview50}
                    onChange={(e) => setAllowPreview50(e.target.checked)}
                    className="w-4 h-4 accent-[#E2136E]"
                  />
                  <span>পেন্ডিং অবস্থায় ৫০% PDF প্রিভিউ অনুমোদন</span>
                </label>
              </div>

              {configMsg && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg">
                  {configMsg}
                </div>
              )}
              {actionError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
                  {actionError}
                </div>
              )}

              <button
                type="button"
                disabled={savingConfig}
                onClick={() => handleSaveConfig()}
                className="px-5 py-2.5 text-xs font-semibold text-white bg-[#E2136E] hover:bg-[#C81060] rounded-lg cursor-pointer"
              >
                {savingConfig ? 'সংরক্ষণ হচ্ছে...' : 'সেটিংস সংরক্ষণ করুন'}
              </button>
            </div>
          </div>

          {/* Automatic vs Manual Mode Switcher */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3.5">
              <ShieldCheck className="w-4 h-4 text-[#E2136E]" />
              <h3 className="text-base font-bold text-slate-900">
                ভেরিফিকেশন মোড (Automatic vs Manual)
              </h3>
            </div>

            <div className="space-y-3 text-xs">
              <div
                className={`p-3.5 rounded-lg border ${
                  config.verificationMode === 'automatic'
                    ? 'bg-pink-50/40 border-[#E2136E]'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">Automatic Mode (&gt; 90% Strict)</span>
                  {config.verificationMode !== 'automatic' && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingConfirm({ type: 'mode', nextMode: 'automatic' })
                      }
                      className="px-3 py-1 bg-slate-900 text-white rounded-md font-semibold cursor-pointer"
                    >
                      চালু করুন
                    </button>
                  )}
                </div>
                <p className="text-slate-600 mt-1 leading-relaxed">
                  ৩-ধাপ OCR, ৩টি স্বাধীন Vision AI এবং ফরেনসিক মিলিয়ে স্কোর ৯০%-এর বেশি (&gt;90%) হলে ও কোনো ক্রিটিকাল গরমিল না থাকলে স্বয়ংক্রিয়ভাবে কনফার্ম করবে।
                </p>
              </div>

              <div
                className={`p-3.5 rounded-lg border ${
                  config.verificationMode === 'manual'
                    ? 'bg-pink-50/40 border-[#E2136E]'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">Manual Mode (Admin Only)</span>
                  {config.verificationMode !== 'manual' && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingConfirm({ type: 'mode', nextMode: 'manual' })
                      }
                      className="px-3 py-1 bg-slate-900 text-white rounded-md font-semibold cursor-pointer"
                    >
                      চালু করুন
                    </button>
                  )}
                </div>
                <p className="text-slate-600 mt-1 leading-relaxed">
                  অটো-অ্যাপ্রুভ সম্পূর্ণ বন্ধ থাকবে। প্রতিটি অর্ডার স্কোর ও AI রিপোর্টসহ Admin Verification Center-এ জমা হবে।
                </p>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600 space-y-1">
                <div className="font-semibold text-slate-800">Environment Secrets অবস্থা:</div>
                <div>GEMINI_API_KEY: {configuredEngines.gemini ? 'Configured' : 'Missing'}</div>
                <div>GROQ_API_KEY: {configuredEngines.groq ? 'Configured' : 'Missing'}</div>
                <div>OCR_SPACE_API_KEY: {configuredEngines.ocrspace ? 'Configured' : 'Missing'}</div>
                <div>OPENROUTER_API_KEY: {configuredEngines.openrouter ? 'Configured' : 'Missing'}</div>
                <div>NVIDIA_API_KEY: {configuredEngines.nvidia ? 'Configured' : 'Missing'}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 3: AUDIT LOGS */}
      {subTab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <h3 className="text-base font-bold text-slate-900">অ্যাডমিন অডিট লগ</h3>
          {auditLogs.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              এখনো কোনো অডিট লগ তৈরি হয়নি।
            </div>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-mono-tabular font-bold text-slate-900">
                      {log.action}
                    </span>{' '}
                    <span className="text-slate-600">· {log.details}</span>
                    <div className="text-[11px] text-slate-400 font-mono-tabular">
                      Actor: {log.actorEmail} · Target: {log.targetOrderId}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                    {new Date(log.createdAt).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
