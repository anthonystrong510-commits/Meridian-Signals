import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { LogOut, Moon, Sun } from 'lucide-react';
import { ADMIN_EMAIL, auth, signInWithGoogle, signOutUser, testConnection } from './lib/firebase';
import { safeReadJson } from './lib/http';
import { MarketEngine } from './server/marketEngine';
import {
  ensureUserProfile,
  listAlertRules,
  listPayments,
  listPushCampaigns,
  listSignals,
} from './lib/db';
import { playAlertSound, showBrowserNotification } from './lib/notifications';
import {
  AlertRule,
  MarketCategory,
  MarketInstrument,
  PaymentRecord,
  PushCampaign,
  SignalAction,
  SignalRecord,
  ToastNotification,
  UserProfile,
} from './types/trading';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastHost } from './components/ToastHost';
import { BotHubView } from './components/BotHubView';
import { RiskCalculatorView } from './components/RiskCalculatorView';
import { AlertsView } from './components/AlertsView';
import { PricingView } from './components/PricingView';
import { AdminConsole } from './components/AdminConsole';

type MainView = 'bot' | 'risk' | 'alerts' | 'pricing' | 'admin';

function AppShell() {
  const [darkMode, setDarkMode] = useState(true);
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);

  const localEngineRef = useRef<MarketEngine | null>(null);
  if (!localEngineRef.current) {
    localEngineRef.current = new MarketEngine();
  }
  const [view, setView] = useState<MainView>('bot');
  const [markets, setMarkets] = useState<MarketInstrument[]>(() =>
    localEngineRef.current ? localEngineRef.current.getAllMarkets() : []
  );
  const [signals, setSignals] = useState<SignalRecord[]>([]);
  const [alertRules, setAlertRules] = useState<AlertRule[]>([]);
  const [campaigns, setCampaigns] = useState<PushCampaign[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [riskSymbol, setRiskSymbol] = useState<string>('EUR/USD');
  const [alertPair, setAlertPair] = useState<MarketInstrument | null>(null);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);

  const prevActionsRef = useRef<Map<string, SignalAction>>(new Map());
  const alertRulesRef = useRef<AlertRule[]>([]);
  const userProfileRef = useRef<UserProfile | null>(null);

  useEffect(() => {
    alertRulesRef.current = alertRules;
  }, [alertRules]);

  useEffect(() => {
    userProfileRef.current = userProfile;
  }, [userProfile]);

  const isAdmin =
    Boolean(firebaseUser) &&
    firebaseUser?.emailVerified === true &&
    firebaseUser?.email === ADMIN_EMAIL;

  // Theme sync
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const pushToast = useCallback(
    (
      title: string,
      body: string,
      action?: SignalAction,
      market?: MarketCategory,
      urgency: 'standard' | 'urgent' = 'standard'
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setToasts((prev) => [{ id, title, body, action, market, urgency, timestamp }, ...prev].slice(0, 4));
      showBrowserNotification(title, body);
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 5500);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Firestore startup connectivity check
  useEffect(() => {
    void testConnection();
  }, []);

  // Auth listener
  const loadUserProfile = useCallback(async (u: User | null) => {
    if (!u) {
      setUserProfile(null);
      setAlertRules([]);
      setPayments([]);
      return;
    }
    try {
      const profile = await ensureUserProfile(
        u.uid,
        u.email || '',
        u.displayName || 'Trader'
      );
      setUserProfile(profile);
    } catch {
      // Keep UI functional even if offline
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setFirebaseUser(u);
      await loadUserProfile(u);
      setAuthReady(true);
      if (u && u.emailVerified && u.email === ADMIN_EMAIL) {
        // Default admin into their scalable control sidebar cleanly on login
        setView((prev) => (prev === 'bot' ? 'admin' : prev));
      } else {
        setView((prev) => (prev === 'admin' ? 'bot' : prev));
      }
    });
    return unsub;
  }, [loadUserProfile]);

  const refreshSignals = useCallback(async () => {
    try {
      const data = await listSignals();
      setSignals(data);
    } catch {
      // Ignore transient permission/offline issues
    }
  }, []);

  const refreshAlerts = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      const data = await listAlertRules(firebaseUser.uid, isAdmin);
      setAlertRules(data);
    } catch {
      // Ignore
    }
  }, [firebaseUser, isAdmin]);

  const refreshCampaigns = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      const data = await listPushCampaigns();
      setCampaigns(data);
    } catch {
      // Ignore
    }
  }, [firebaseUser]);

  const refreshPayments = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      const data = await listPayments(firebaseUser.uid, isAdmin);
      setPayments(data);
    } catch {
      // Ignore
    }
  }, [firebaseUser, isAdmin]);

  useEffect(() => {
    void refreshSignals();
  }, [refreshSignals]);

  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    void refreshAlerts();
    void refreshCampaigns();
    void refreshPayments();
  }, [authReady, firebaseUser, refreshAlerts, refreshCampaigns, refreshPayments]);

  // Real-time market sync: /api/markets + SSE (with automatic serverless polling & local fallback)
  useEffect(() => {
    let active = true;
    let eventSource: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let apiAvailable = false;

    const applySnapshot = (nextMarkets: MarketInstrument[]) => {
      if (!active || !Array.isArray(nextMarkets) || nextMarkets.length === 0) return;
      setMarkets(nextMarkets);

      // Evaluate user alert rules on live signal shifts
      const prevMap = prevActionsRef.current;
      const rules = alertRulesRef.current;
      const prof = userProfileRef.current;
      if (prevMap.size > 0 && rules.length > 0 && prof?.notificationsEnabled !== false) {
        for (const inst of nextMarkets) {
          const prevAction = prevMap.get(inst.symbol);
          if (prevAction && prevAction !== inst.action && inst.action !== 'NEUTRAL') {
            const matching = rules.find(
              (r) =>
                r.enabled &&
                r.symbol === inst.symbol &&
                (r.condition === 'any_signal' ||
                  (r.condition === 'high_confidence' && inst.confidence >= r.threshold))
            );
            if (matching) {
              playAlertSound(matching.sound);
              pushToast(
                `${inst.symbol} flipped to ${inst.action}`,
                `Confidence ${inst.confidence}% · Price ${inst.price.toFixed(inst.decimals)}`,
                inst.action,
                inst.market,
                'urgent'
              );
            }
          }
        }
      }
      const newMap = new Map<string, SignalAction>();
      nextMarkets.forEach((m) => newMap.set(m.symbol, m.action));
      prevActionsRef.current = newMap;
    };

    const startPollingOrLocalTick = () => {
      if (pollTimer) return;
      pollTimer = setInterval(async () => {
        if (!active) return;
        if (apiAvailable) {
          try {
            const res = await fetch('/api/markets');
            if (res.ok) {
              const { data } = await safeReadJson<{ markets?: MarketInstrument[] }>(res);
              if (data?.markets && data.markets.length > 0) {
                applySnapshot(data.markets);
                return;
              }
            }
          } catch {
            // Fall through to local tick so UI remains smooth
          }
        }
        if (localEngineRef.current) {
          applySnapshot(localEngineRef.current.stepLocalTick());
        }
      }, 4000);
    };

    const boot = async () => {
      try {
        const res = await fetch('/api/markets');
        if (res.ok) {
          const { data } = await safeReadJson<{ markets?: MarketInstrument[] }>(res);
          if (data?.markets && data.markets.length > 0) {
            apiAvailable = true;
            applySnapshot(data.markets);
            // Open SSE stream only when backend /api/markets is live and returns valid JSON
            eventSource = new EventSource('/api/markets/stream');
            eventSource.onmessage = (event) => {
              try {
                const parsed = JSON.parse(event.data) as { markets?: MarketInstrument[] };
                if (parsed.markets) applySnapshot(parsed.markets);
              } catch {
                // Skip malformed chunk
              }
            };
            eventSource.onerror = () => {
              // Serverless environments close SSE after 1 snapshot — switch cleanly to polling
              eventSource?.close();
              eventSource = null;
              startPollingOrLocalTick();
            };
            return;
          }
        }
      } catch {
        // Offline or network changed — keep local 18-pair feed ticking cleanly
      }
      startPollingOrLocalTick();
    };

    void boot();

    return () => {
      active = false;
      eventSource?.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [pushToast]);

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch {
      pushToast('Sign-in cancelled', 'Google sign-in is required to save alerts, Telegram chat IDs, and subscriptions.');
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    setView('bot');
    pushToast('Signed out', 'You are now viewing the public market signals hub.');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#0B1120] dark:text-slate-100 flex flex-col">
      <ToastHost toasts={toasts} onDismiss={dismissToast} />

      {/* Top Bar Contract: Single-line Wordmark — 4–5 Nav Links — Primary Action */}
      <header className="sticky top-0 z-30 h-16 border-b border-slate-200 dark:border-slate-800/90 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-md">
        <div className="h-full max-w-[1440px] mx-auto px-4 sm:px-6 flex items-center justify-between gap-6">
          {/* Zone 1: Wordmark */}
          <button
            onClick={() => setView('bot')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            Meridian Signals
          </button>

          {/* Zone 2: Clean single-line typography nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {[
              { id: 'bot' as MainView, label: 'Bot Signals' },
              { id: 'risk' as MainView, label: 'Risk Tools' },
              { id: 'alerts' as MainView, label: 'Push Alerts' },
              { id: 'pricing' as MainView, label: 'Subscriptions' },
              ...(isAdmin ? [{ id: 'admin' as MainView, label: 'Admin Panel' }] : []),
            ].map((link) => (
              <button
                key={link.id}
                onClick={() => setView(link.id)}
                className={`relative py-1 transition-colors whitespace-nowrap shrink-0 ${
                  view === link.id
                    ? 'text-sky-600 dark:text-sky-400'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {link.label}
                {view === link.id && (
                  <span className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-sky-500" />
                )}
              </button>
            ))}
          </nav>

          {/* Zone 3: Theme + Primary Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Toggle color theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {firebaseUser ? (
              <button
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            ) : (
              <button
                onClick={handleSignIn}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950 text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile View Switcher (keeps sticky height tight) */}
      <div className="md:hidden border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] px-4 py-2 flex items-center gap-2 overflow-x-auto">
        {[
          { id: 'bot' as MainView, label: 'Signals' },
          { id: 'risk' as MainView, label: 'Risk' },
          { id: 'alerts' as MainView, label: 'Alerts' },
          { id: 'pricing' as MainView, label: 'Plans' },
          ...(isAdmin ? [{ id: 'admin' as MainView, label: 'Admin' }] : []),
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => setView(item.id)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
              view === item.id
                ? 'bg-sky-500 text-slate-950 font-semibold'
                : 'text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Main Content Area */}
      {view === 'admin' && isAdmin && firebaseUser ? (
        <main className="flex-1">
          <AdminConsole
            adminUid={firebaseUser.uid}
            adminEmail={firebaseUser.email || ADMIN_EMAIL}
            markets={markets}
            signals={signals}
            payments={payments}
            campaigns={campaigns}
            onRefreshSignals={refreshSignals}
            onRefreshPayments={refreshPayments}
            onRefreshCampaigns={refreshCampaigns}
            onExitToBotHub={() => setView('bot')}
            onNotify={(title, body, action, market) =>
              pushToast(title, body, action, market)
            }
          />
        </main>
      ) : (
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-6 sm:py-8">
          {view === 'bot' && (
            <BotHubView
              markets={markets}
              signals={signals}
              userProfile={userProfile}
              isAdmin={isAdmin}
              onRequireSignIn={handleSignIn}
              onOpenRisk={(sym) => {
                setRiskSymbol(sym);
                setView('risk');
              }}
              onOpenAlertForPair={(inst) => {
                setAlertPair(inst);
                setView('alerts');
              }}
              onOpenPricing={() => setView('pricing')}
              onNotify={(title, body, action, market) =>
                pushToast(title, body, action, market)
              }
              onRefreshProfile={() => {
                void loadUserProfile(firebaseUser);
              }}
            />
          )}

          {view === 'risk' && (
            <RiskCalculatorView markets={markets} selectedSymbol={riskSymbol} />
          )}

          {view === 'alerts' && (
            <AlertsView
              markets={markets}
              alertRules={alertRules}
              campaigns={campaigns}
              userProfile={userProfile}
              defaultPair={alertPair}
              onRequireSignIn={handleSignIn}
              onRefreshAlerts={() => {
                void refreshAlerts();
              }}
              onRefreshProfile={() => {
                void loadUserProfile(firebaseUser);
              }}
              onNotify={(title, body) => pushToast(title, body)}
            />
          )}

          {view === 'pricing' && (
            <PricingView
              userProfile={userProfile}
              payments={payments}
              onRequireSignIn={handleSignIn}
              onRefreshPayments={() => {
                void refreshPayments();
              }}
              onNotify={(title, body) => pushToast(title, body)}
            />
          )}
        </main>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
