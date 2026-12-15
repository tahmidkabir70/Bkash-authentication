import React from 'react';
import {
  Bell,
  BookCheck,
  CheckCircle2,
  Clock,
  Download,
  Lock,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { OrderVerificationRecord, StudentNotification } from '../types';

interface MyPdfsNotificationsViewProps {
  orders: OrderVerificationRecord[];
  notifications: StudentNotification[];
  onMarkNotificationRead: (id: string) => void;
  onGoToStore: () => void;
}

export const MyPdfsNotificationsView: React.FC<MyPdfsNotificationsViewProps> = ({
  orders,
  notifications,
  onMarkNotificationRead,
  onGoToStore,
}) => {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: My PDFs Library */}
      <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div>
            <h2 className="text-base font-bold text-slate-900">আমার PDF লাইব্রেরি (My PDFs)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              সার্ভার-যাচাইকৃত বইসমূহ। পেমেন্ট নিশ্চিত না হলে সম্পূর্ণ PDF সার্ভার থেকে লক থাকে।
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToStore}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-[#E2136E] hover:bg-[#C81060] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            বই কিনুন
          </button>
        </div>

        {orders.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 space-y-2">
            <BookCheck className="w-8 h-8 text-slate-300 mx-auto" />
            <div>এখনো কোনো PDF অর্ডার পাওয়া যায়নি।</div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {orders.map((order) => {
              const hasFull =
                order.paymentStatus === 'PAYMENT_CONFIRMED' &&
                order.accessStatus === 'ACCESS_GRANTED' &&
                Boolean(order.pdfAccessToken);
              const hasPreview =
                !hasFull &&
                order.accessStatus === 'PREVIEW_ACCESS_GRANTED' &&
                Boolean(order.pdfAccessToken);

              return (
                <div
                  key={order.orderId}
                  className="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2 font-mono-tabular">
                      <span>{order.orderRef}</span>
                      <span aria-hidden="true">·</span>
                      <span>TrxID: {order.submittedTrxId}</span>
                      <span aria-hidden="true">·</span>
                      <span>৳{order.actualPrice}</span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 truncate">
                      {order.pdfTitle}
                    </h3>
                    <div className="text-xs flex items-center gap-1.5">
                      {hasFull ? (
                        <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          সম্পূর্ণ PDF আনলকড
                        </span>
                      ) : order.paymentStatus === 'PAYMENT_REJECTED' ||
                        order.accessStatus === 'ACCESS_REVOKED' ? (
                        <span className="text-red-700 font-medium inline-flex items-center gap-1">
                          <XCircle className="w-3.5 h-3.5" />
                          বাতিল / অ্যাক্সেস প্রত্যাহার ({order.accessStatus})
                        </span>
                      ) : (
                        <span className="text-amber-700 font-medium inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          ম্যানুয়াল যাচাই অপেক্ষমাণ ({order.accessStatus})
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0">
                    {hasFull && order.pdfAccessToken ? (
                      <a
                        href={`/api/pdf/${order.productId}?token=${encodeURIComponent(order.pdfAccessToken)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        সম্পূর্ণ PDF ডাউনলোড
                      </a>
                    ) : hasPreview && order.pdfAccessToken ? (
                      <a
                        href={`/api/pdf/${order.productId}?preview=1&token=${encodeURIComponent(order.pdfAccessToken)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        ৫০% প্রিভিউ দেখুন
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-500 bg-slate-100 rounded-lg whitespace-nowrap">
                        <Lock className="w-3.5 h-3.5" />
                        অ্যাক্সেস লকড
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Right: Student Website Notification Center */}
      <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#E2136E]" />
            <h2 className="text-base font-bold text-slate-900">নোটিফিকেশন সেন্টার</h2>
          </div>
          <span className="text-xs font-mono-tabular text-slate-500">
            {notifications.filter((n) => !n.read).length} অপঠিত
          </span>
        </div>

        {notifications.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            কোনো পেমেন্ট নোটিফিকেশন এখনো আসেনি।
          </div>
        ) : (
          <div className="space-y-3">
            {notifications.map((notif) => (
              <div
                key={notif.id}
                className={`p-3.5 rounded-lg border space-y-1.5 ${
                  notif.read
                    ? 'bg-white border-slate-200'
                    : 'bg-pink-50/40 border-[#E2136E]/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    {notif.type === 'confirmed' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : notif.type === 'rejected' ? (
                      <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    )}
                    <span>{notif.titleBn}</span>
                  </div>
                  {!notif.read && (
                    <button
                      type="button"
                      onClick={() => onMarkNotificationRead(notif.id)}
                      className="text-[11px] font-semibold text-[#E2136E] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      পড়া হয়েছে
                    </button>
                  )}
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">{notif.messageBn}</p>
                <div className="text-[11px] text-slate-400 font-mono-tabular">
                  {new Date(notif.createdAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
