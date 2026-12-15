import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Bell,
  BookOpen,
  FlaskConical,
  LogIn,
  LogOut,
  Menu,
  ScanText,
  ShieldCheck,
  ShoppingBag,
  X,
} from 'lucide-react';
import {
  auth,
  isVerifiedAdminUser,
  signInWithGoogle,
  signOutUser,
  syncNotificationToFirestore,
  syncOrderToFirestore,
  testFirebaseConnection,
} from './firebase';
import { AdminCenterView } from './components/AdminCenterView';
import { GeneralOcrView } from './components/GeneralOcrView';
import { MyPdfsNotificationsView } from './components/MyPdfsNotificationsView';
import { StoreCheckoutView } from './components/StoreCheckoutView';
import { TestSuiteView } from './components/TestSuiteView';
import type {
  ConfiguredEngines,
  MerchantSettings,
  OrderVerificationRecord,
  PdfProduct,
  PublicPaymentConfig,
  StudentNotification,
} from './types';

type NavTab = 'store' | 'mypdfs' | 'admin' | 'tests' | 'general_ocr';

const GUEST_UID_KEY = 'rashed_academy_guest_uid_v1';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; errorMsg: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMsg: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, errorMsg: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-md w-full space-y-3 text-center">
            <h2 className="text-base font-bold text-slate-900">
              সিস্টেমে অপ্রত্যাশিত ত্রুটি দেখা দিয়েছে
            </h2>
            <p className="text-xs text-slate-600">{this.state.errorMsg}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#E2136E] rounded-lg cursor-pointer"
            >
              পুনরায় লোড করুন
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function getOrCreateGuestUid(): string {
  try {
    const saved = localStorage.getItem(GUEST_UID_KEY);
    if (saved) return saved;
    const generated = `guest_${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(GUEST_UID_KEY, generated);
    return generated;
  } catch {
    return 'guest_test_student';
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('store');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [guestStudentUid] = useState<string>(() => getOrCreateGuestUid());
  const [authError, setAuthError] = useState<string | null>(null);

  const [products, setProducts] = useState<PdfProduct[]>([]);
  const [config, setConfig] = useState<PublicPaymentConfig>({
    businessName: 'Rashed Academy',
    rashedBkashNumber: '',
    verificationMode: 'automatic',
    allowPreview50Pct: true,
    maxReceiptAgeHours: 24,
    amountTolerance: 0,
  });
  const [configuredEngines, setConfiguredEngines] = useState<ConfiguredEngines>({
    gemini: false,
    groq: false,
    ocrspace: false,
    openrouter: false,
    nvidia: false,
  });

  const [orders, setOrders] = useState<OrderVerificationRecord[]>([]);
  const [notifications, setNotifications] = useState<StudentNotification[]>([]);

  useEffect(() => {
    testFirebaseConnection();
    const unsub = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });
    return () => unsub();
  }, []);

  const refreshAllData = useCallback(async () => {
    try {
      const idToken = currentUser ? await currentUser.getIdToken() : undefined;
      const uidParam = currentUser?.uid || guestStudentUid;

      const [healthRes, prodRes, cfgRes, ordersRes, notifRes] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/products'),
        fetch('/api/config'),
        fetch(`/api/orders?studentUid=${encodeURIComponent(uidParam)}`, {
          headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
        }),
        fetch(`/api/notifications?studentUid=${encodeURIComponent(uidParam)}`, {
          headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
        }),
      ]);

      if (healthRes.ok) {
        const h = await healthRes.json();
        if (h.configuredEngines) setConfiguredEngines(h.configuredEngines);
      }
      if (prodRes.ok) {
        const p = await prodRes.json();
        if (Array.isArray(p.products)) setProducts(p.products);
      }
      if (cfgRes.ok) {
        const c = await cfgRes.json();
        if (c.config) setConfig(c.config);
      }
      if (ordersRes.ok) {
        const o = await ordersRes.json();
        if (Array.isArray(o.orders)) setOrders(o.orders);
      }
      if (notifRes.ok) {
        const n = await notifRes.json();
        if (Array.isArray(n.notifications)) setNotifications(n.notifications);
      }
    } catch {
      // Transient startup network guard
    }
  }, [currentUser, guestStudentUid]);

  useEffect(() => {
    refreshAllData();
  }, [refreshAllData]);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Google সাইন-ইন সম্পন্ন হয়নি (পপআপ ব্লক থাকলে অনুমতি দিন)।'
      );
    }
  };

  const handleOrderCompleted = async (order: OrderVerificationRecord) => {
    setOrders((prev) => [order, ...prev.filter((o) => o.orderId !== order.orderId)]);
    await syncOrderToFirestore(order, currentUser);
    const createdNotif: StudentNotification = {
      id: `notif_${order.orderId}`,
      studentUid: order.studentUid,
      orderId: order.orderId,
      orderRef: order.orderRef,
      type: order.paymentStatus === 'PAYMENT_CONFIRMED' ? 'confirmed' : 'manual_review',
      titleBn:
        order.paymentStatus === 'PAYMENT_CONFIRMED'
          ? `পেমেন্ট নিশ্চিত (${order.orderRef})`
          : `ম্যানুয়াল যাচাইয়ে পাঠানো হয়েছে (${order.orderRef})`,
      messageBn: order.studentMessageBn,
      read: false,
      createdAt: order.updatedAt,
    };
    await syncNotificationToFirestore(createdNotif, currentUser);
    await refreshAllData();
  };

  const handleMarkNotificationRead = async (id: string) => {
    const idToken = currentUser ? await currentUser.getIdToken() : undefined;
    await fetch(`/api/notifications/${id}/read`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify({ studentUid: currentUser?.uid || guestStudentUid }),
    });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  };

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const isAdmin = isVerifiedAdminUser(currentUser);

  const generalOcrCompatSettings: MerchantSettings = {
    businessName: config.businessName,
    merchantNumber: config.rashedBkashNumber,
    amountTolerance: config.amountTolerance,
    blockDuplicateTrxId: true,
    blockDuplicateImage: true,
    maxReceiptAgeHours: config.maxReceiptAgeHours,
    language: 'bn',
  };

  const navItems: Array<{
    id: NavTab;
    labelBn: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'store', labelBn: 'বই কিনুন ও পেমেন্ট', icon: ShoppingBag },
    { id: 'mypdfs', labelBn: 'My PDFs ও বার্তা', icon: BookOpen, badge: unreadCount },
    { id: 'admin', labelBn: 'Admin প্যানেল', icon: ShieldCheck },
    { id: 'tests', labelBn: 'টেস্ট স্যুট', icon: FlaskConical },
    { id: 'general_ocr', labelBn: 'সাধারণ ছবি OCR', icon: ScanText },
  ];

  const activeMeta = navItems.find((i) => i.id === activeTab) || navItems[0];

  const selectTab = (tab: NavTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  return (
    <AppErrorBoundary>
      <div className="min-h-screen bg-slate-50 text-slate-900 flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-white border-r border-slate-200 shrink-0">
          <div className="h-16 px-5 border-b border-slate-200 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#E2136E] flex items-center justify-center text-white shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-display text-sm font-bold text-slate-900 truncate">
                {config.businessName || 'Rashed Academy'}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                Manual bKash & PDF Access
              </div>
            </div>
          </div>

          <nav className="flex-1 p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTab(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-pink-50 text-[#E2136E]'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.labelBn}</span>
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="font-mono-tabular text-xs font-bold text-[#E2136E]">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-200 space-y-1 text-xs">
            <div className="text-slate-500">রাশেদ স্যারের বিকাশ:</div>
            <div className="font-mono-tabular font-bold text-slate-900">
              {config.rashedBkashNumber || 'কনফিগার করা নেই'}
            </div>
          </div>
        </aside>

        {/* Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-900/35"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative z-50 w-64 bg-white h-full border-r border-slate-200 flex flex-col">
              <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-[#E2136E] flex items-center justify-center text-white">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <span className="font-display text-sm font-bold text-slate-900">
                    Rashed Academy
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1.5 text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectTab(item.id)}
                      className={`w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium rounded-lg ${
                        isActive ? 'bg-pink-50 text-[#E2136E]' : 'text-slate-700'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.labelBn}</span>
                      </span>
                      {typeof item.badge === 'number' && item.badge > 0 && (
                        <span className="font-mono-tabular text-xs font-bold text-[#E2136E]">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </aside>
          </div>
        )}

        {/* Main Content Column */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open menu"
                className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
              >
                <Menu className="w-5 h-5" />
              </button>
              <h1 className="font-display font-bold text-sm sm:text-base text-slate-900 truncate">
                {activeMeta.labelBn}
              </h1>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <button
                type="button"
                onClick={() => selectTab('mypdfs')}
                className="relative p-2 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#E2136E]" />
                )}
              </button>

              {currentUser ? (
                <div className="flex items-center gap-2">
                  <span className="hidden sm:inline text-xs text-slate-600 font-mono-tabular truncate max-w-[180px]">
                    {currentUser.email} {isAdmin ? '(Admin)' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => signOutUser()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    সাইন-আউট
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Google সাইন-ইন
                </button>
              )}
            </div>
          </header>

          {authError && (
            <div className="bg-red-50 border-b border-red-200 px-6 py-2.5 text-xs text-red-800 flex items-center justify-between">
              <span>{authError}</span>
              <button
                type="button"
                onClick={() => setAuthError(null)}
                className="font-semibold underline cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>
          )}

          <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
            {activeTab === 'store' && (
              <StoreCheckoutView
                products={products}
                config={config}
                configuredEngines={configuredEngines}
                currentUser={currentUser}
                guestStudentUid={guestStudentUid}
                onOrderCompleted={handleOrderCompleted}
                onGoToMyPdfs={() => selectTab('mypdfs')}
                onGoToAdminSettings={() => selectTab('admin')}
              />
            )}

            {activeTab === 'mypdfs' && (
              <MyPdfsNotificationsView
                orders={orders}
                notifications={notifications}
                onMarkNotificationRead={handleMarkNotificationRead}
                onGoToStore={() => selectTab('store')}
              />
            )}

            {activeTab === 'admin' && (
              <AdminCenterView
                currentUser={currentUser}
                onSignIn={handleSignIn}
                config={config}
                configuredEngines={configuredEngines}
                onConfigUpdated={(cfg) => setConfig(cfg)}
                orders={orders}
                onRefreshOrders={refreshAllData}
              />
            )}

            {activeTab === 'tests' && (
              <TestSuiteView configuredEngines={configuredEngines} />
            )}

            {activeTab === 'general_ocr' && (
              <GeneralOcrView
                settings={generalOcrCompatSettings}
                configuredEngines={configuredEngines}
              />
            )}
          </main>
        </div>
      </div>
    </AppErrorBoundary>
  );
}
