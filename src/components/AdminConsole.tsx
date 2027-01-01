import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  BarChart3,
  BellRing,
  Bot,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Eye,
  EyeOff,
  LayoutDashboard,
  Menu,
  Radio,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  BotConfig,
  MarketCategory,
  MarketInstrument,
  PaymentRecord,
  PushCampaign,
  SignalAction,
  SignalRecord,
  SoundPreset,
  SubscriptionPlan,
  Timeframe,
  UserProfile,
} from '../types/trading';
import {
  adminUpdatePaymentStatus,
  adminUpdateUserPlan,
  createPushCampaignAdmin,
  createSignalAdmin,
  deleteSignalAdmin,
  listAllUsersAdmin,
  loadBotConfigAdmin,
  saveBotConfigAdmin,
  updateSignalStatusAdmin,
} from '../lib/db';
import { getAuthHeader } from '../lib/firebase';
import { extractApiError, fetchWithRetry, safeReadJson } from '../lib/http';
import adminAvatar from '../assets/images/admin_avatar_1798821076961.jpg';
import {
  DEFAULT_SIGNAL_TEMPLATE,
  formatPrice,
  formatTelegramSignalMessage,
  formatUsd,
  marketLabel,
  timeAgo,
} from '../lib/formatters';
import { playAlertSound } from '../lib/notifications';

type AdminTab =
  | 'overview'
  | 'bot_config'
  | 'signals'
  | 'subscribers'
  | 'campaigns'
  | 'analytics';

interface AdminConsoleProps {
  adminUid: string;
  adminEmail: string;
  markets: MarketInstrument[];
  signals: SignalRecord[];
  payments: PaymentRecord[];
  campaigns: PushCampaign[];
  onRefreshSignals: () => void;
  onRefreshPayments: () => void;
  onRefreshCampaigns: () => void;
  onExitToBotHub: () => void;
  onNotify: (title: string, body: string, action?: SignalAction, market?: MarketCategory) => void;
}

const EQUITY_CURVE = [
  { day: 'D1', pips: 0 },
  { day: 'D5', pips: 185 },
  { day: 'D10', pips: 340 },
  { day: 'D15', pips: 295 },
  { day: 'D20', pips: 560 },
  { day: 'D25', pips: 745 },
  { day: 'D30', pips: 920 },
];

export function AdminConsole({
  adminUid,
  adminEmail,
  markets,
  signals,
  payments,
  campaigns,
  onRefreshSignals,
  onRefreshPayments,
  onRefreshCampaigns,
  onExitToBotHub,
  onNotify,
}: AdminConsoleProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Bot Configuration state
  const [botConfig, setBotConfig] = useState<BotConfig>({
    botToken: '',
    defaultChatId: '',
    vipChatId: '',
    webhookUrl: '',
    messageTemplate: DEFAULT_SIGNAL_TEMPLATE,
    botUsername: '',
    autoBroadcast: true,
    botConnected: false,
  });
  const [showToken, setShowToken] = useState(false);
  const [serverTokenPreview, setServerTokenPreview] = useState('');
  const [savingBot, setSavingBot] = useState(false);
  const [testingBot, setTestingBot] = useState(false);
  const [settingWebhook, setSettingWebhook] = useState(false);
  const [sendingMenu, setSendingMenu] = useState(false);
  const [avatarImgFailed, setAvatarImgFailed] = useState(false);

  // Users directory state
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);

  // Signal Composer state
  const [composerSymbol, setComposerSymbol] = useState('XAU/USD');
  const [composerAction, setComposerAction] = useState<SignalAction>('BUY');
  const [composerTf, setComposerTf] = useState<Timeframe>('1H');
  const [composerTarget, setComposerTarget] = useState<'default' | 'vip' | 'both'>('both');
  const [composerRationale, setComposerRationale] = useState('');
  const [publishingSignal, setPublishingSignal] = useState(false);

  // Push Campaign Composer state
  const [campTitle, setCampTitle] = useState('');
  const [campMessage, setCampMessage] = useState('');
  const [campMarket, setCampMarket] = useState<'all' | MarketCategory>('all');
  const [campAudience, setCampAudience] = useState<'all' | 'premium' | 'free'>('all');
  const [campUrgency, setCampUrgency] = useState<'standard' | 'urgent'>('standard');
  const [campSound, setCampSound] = useState<SoundPreset>('chime');
  const [campTelegram, setCampTelegram] = useState(true);
  const [sendingCampaign, setSendingCampaign] = useState(false);

  const selectedComposerInst = useMemo(
    () => markets.find((m) => m.symbol === composerSymbol) || markets[0],
    [markets, composerSymbol]
  );

  // Load admin bot config and server Telegram status
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const cfg = await loadBotConfigAdmin();
        if (active) setBotConfig(cfg);
      } catch {
        // Ignore if not yet initialized
      }
      try {
        const headers = await getAuthHeader();
        const res = await fetchWithRetry('/api/telegram/status', { headers });
        if (res.ok && active) {
          const { data: st } = await safeReadJson<{
            tokenPreview?: string;
            botUsername?: string;
            botConnected?: boolean;
            defaultChatId?: string;
            vipChatId?: string;
            webhookUrl?: string;
          }>(res);
          if (st) {
            setServerTokenPreview(st.tokenPreview || '');
            setBotConfig((prev) => ({
              ...prev,
              botUsername: st.botUsername || prev.botUsername,
              botConnected: Boolean(st.botConnected || prev.botConnected),
              defaultChatId: prev.defaultChatId || st.defaultChatId || '',
              vipChatId: prev.vipChatId || st.vipChatId || '',
              webhookUrl: prev.webhookUrl || st.webhookUrl || '',
            }));
          }
        }
      } catch {
        // Server sync optional on initial paint
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'subscribers' || activeTab === 'overview') {
      setLoadingUsers(true);
      listAllUsersAdmin()
        .then((list) => setUsers(list))
        .catch(() => {})
        .finally(() => setLoadingUsers(false));
    }
  }, [activeTab]);

  useEffect(() => {
    if (selectedComposerInst) {
      setComposerAction(selectedComposerInst.action);
      setComposerRationale(selectedComposerInst.rationale);
    }
  }, [composerSymbol]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSaveBotConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBot(true);
    try {
      const headers = await getAuthHeader();
      const syncRes = await fetchWithRetry('/api/telegram/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          botToken: botConfig.botToken || undefined,
          defaultChatId: botConfig.defaultChatId,
          vipChatId: botConfig.vipChatId,
          webhookUrl: botConfig.webhookUrl,
        }),
      });
      const { data: syncData, rawText } = await safeReadJson<{
        tokenPreview?: string;
        botUsername?: string;
        botConnected?: boolean;
        error?: string;
      }>(syncRes);
      const nextCfg: BotConfig = {
        ...botConfig,
        botUsername: syncData?.botUsername || botConfig.botUsername,
        botConnected: Boolean(syncData?.botConnected),
      };
      await saveBotConfigAdmin(adminUid, nextCfg);
      setBotConfig(nextCfg);
      if (syncData?.tokenPreview) setServerTokenPreview(syncData.tokenPreview);
      if (!syncRes.ok) {
        onNotify(
          'Saved to database only',
          extractApiError(syncRes, syncData, rawText, 'API sync unavailable')
        );
      } else {
        onNotify(
          'Bot configuration saved',
          nextCfg.botConnected
            ? `Connected as @${nextCfg.botUsername || 'telegram_bot'}.`
            : 'Configuration stored securely. Run Test Connection to verify token.'
        );
      }
    } catch {
      onNotify('Save failed', 'Check your Telegram Bot Token and try again.');
    } finally {
      setSavingBot(false);
    }
  };

  const handleTestBot = async () => {
    setTestingBot(true);
    try {
      const headers = await getAuthHeader();
      const res = await fetchWithRetry('/api/telegram/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          botToken: botConfig.botToken || undefined,
          chatId: botConfig.defaultChatId || undefined,
        }),
      });
      const { data, rawText } = await safeReadJson<{
        ok?: boolean;
        botUsername?: string;
        messageSent?: boolean;
        sendError?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data) {
        onNotify(
          'Connection failed',
          extractApiError(res, data, rawText, 'Telegram rejected the Bot Token.')
        );
        return;
      }
      setBotConfig((prev) => ({
        ...prev,
        botConnected: true,
        botUsername: data.botUsername || prev.botUsername,
      }));
      onNotify(
        `Verified @${data.botUsername || 'bot'}`,
        data.messageSent
          ? `Live test message delivered to chat ${botConfig.defaultChatId}.`
          : data.sendError || 'Bot token is valid. Add a Default Chat ID to receive test messages.'
      );
    } catch {
      onNotify('Network error', 'Unable to reach Telegram verification endpoint.');
    } finally {
      setTestingBot(false);
    }
  };

  const handleSetWebhook = async () => {
    setSettingWebhook(true);
    try {
      const headers = await getAuthHeader();
      const res = await fetchWithRetry('/api/telegram/set-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          webhookUrl: botConfig.webhookUrl,
          botToken: botConfig.botToken || undefined,
          defaultChatId: botConfig.defaultChatId || undefined,
          vipChatId: botConfig.vipChatId || undefined,
        }),
      });
      const { data, rawText } = await safeReadJson<{
        ok?: boolean;
        menuDeliveredCount?: number;
        commandsRegistered?: boolean;
        error?: string;
      }>(res);
      if (!res.ok) {
        onNotify(
          'Webhook error',
          extractApiError(res, data, rawText, 'Could not register Telegram webhook.')
        );
      } else {
        const extra =
          data?.menuDeliveredCount && data.menuDeliveredCount > 0
            ? ` All 18 market buttons sent to ${data.menuDeliveredCount} chat(s).`
            : ' Commands (/start, /all, /forex, /commodities, /crypto) and all 18 buttons are active.';
        onNotify('Webhook registered', `Updates routed to ${botConfig.webhookUrl}.${extra}`);
      }
    } catch {
      onNotify('Network error', 'Could not reach webhook registration endpoint.');
    } finally {
      setSettingWebhook(false);
    }
  };

  const handleSendFullMenu = async () => {
    setSendingMenu(true);
    try {
      const headers = await getAuthHeader();
      const res = await fetchWithRetry('/api/telegram/send-menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          mode: 'all',
          target: 'both',
          botToken: botConfig.botToken || undefined,
          defaultChatId: botConfig.defaultChatId || undefined,
          vipChatId: botConfig.vipChatId || undefined,
        }),
      });
      const { data, rawText } = await safeReadJson<{ deliveredCount?: number; error?: string }>(res);
      if (!res.ok) {
        onNotify(
          'Menu push failed',
          extractApiError(res, data, rawText, 'Unable to send full button menu.')
        );
      } else {
        onNotify('All buttons sent', `Delivered all 18 market buttons to ${data?.deliveredCount || 1} chat(s).`);
      }
    } catch {
      onNotify('Network error', 'Could not reach menu dispatch endpoint.');
    } finally {
      setSendingMenu(false);
    }
  };

  const handlePublishSignal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedComposerInst) return;
    setPublishingSignal(true);
    try {
      const inst = selectedComposerInst;
      const dir = composerAction === 'SELL' ? -1 : 1;
      const dist = Math.abs(inst.entryPrice - inst.stopLoss);
      const sl = Number((inst.entryPrice - dir * dist).toFixed(inst.decimals));
      const tp1 = Number((inst.entryPrice + dir * dist * 1.5).toFixed(inst.decimals));
      const tp2 = Number((inst.entryPrice + dir * dist * 2.4).toFixed(inst.decimals));
      const tp3 = Number((inst.entryPrice + dir * dist * 3.6).toFixed(inst.decimals));

      await createSignalAdmin(adminUid, {
        symbol: inst.symbol,
        displayName: inst.displayName,
        market: inst.market,
        action: composerAction,
        entryPrice: inst.entryPrice,
        stopLoss: sl,
        tp1,
        tp2,
        tp3,
        riskReward: 2.4,
        confidence: inst.confidence,
        timeframe: composerTf,
        rationale: composerRationale || inst.rationale,
        status: 'active',
        pipsResult: 0,
        source: 'admin',
      });

      const msg = formatTelegramSignalMessage(
        { ...inst, action: composerAction, stopLoss: sl, tp1, tp2, tp3, rationale: composerRationale || inst.rationale },
        inst.decimals,
        botConfig.messageTemplate
      );
      const headers = await getAuthHeader();
      const bRes = await fetch('/api/telegram/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          text: msg,
          target: composerTarget,
          includeMarketButtons: true,
          symbol: inst.symbol,
          botToken: botConfig.botToken || undefined,
          defaultChatId: botConfig.defaultChatId || undefined,
          vipChatId: botConfig.vipChatId || undefined,
        }),
      });
      const { data: bData } = await safeReadJson<{ delivered?: boolean; message?: string }>(bRes);

      playAlertSound('chime');
      onRefreshSignals();
      onNotify(
        `${inst.symbol} ${composerAction} published`,
        bData?.delivered
          ? `Saved and broadcast live to Telegram (${composerTarget}).`
          : bData?.message || 'Signal saved to desk feed.',
        composerAction,
        inst.market
      );
    } finally {
      setPublishingSignal(false);
    }
  };

  const handleSendCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campTitle.trim() || !campMessage.trim()) return;
    setSendingCampaign(true);
    try {
      const targetCount =
        campAudience === 'all'
          ? Math.max(1, users.length)
          : users.filter((u) => (campAudience === 'premium' ? u.plan !== 'free' : u.plan === 'free')).length;
      await createPushCampaignAdmin(adminUid, {
        title: campTitle.trim(),
        message: campMessage.trim(),
        market: campMarket,
        audience: campAudience,
        urgency: campUrgency,
        sound: campSound,
        sentCount: targetCount,
      });

      if (campTelegram) {
        const headers = await getAuthHeader();
        await fetch('/api/telegram/broadcast', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            text: `${campUrgency === 'urgent' ? '[URGENT] ' : ''}${campTitle.trim()}\n\n${campMessage.trim()}`,
            target: campAudience === 'premium' ? 'vip' : 'default',
            includeMarketButtons: true,
            botToken: botConfig.botToken || undefined,
            defaultChatId: botConfig.defaultChatId || undefined,
            vipChatId: botConfig.vipChatId || undefined,
          }),
        });
      }

      playAlertSound(campSound);
      setCampTitle('');
      setCampMessage('');
      onRefreshCampaigns();
      onNotify('Push campaign dispatched', `Delivered to ${campAudience} audience.`, undefined, campMarket === 'all' ? undefined : campMarket);
    } finally {
      setSendingCampaign(false);
    }
  };

  const handleChangePlan = async (uid: string, plan: SubscriptionPlan) => {
    await adminUpdateUserPlan(uid, plan);
    setUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, plan } : u)));
    onNotify('Subscription updated', `Subscriber plan changed to ${plan}.`);
  };

  const handlePaymentDecision = async (id: string, status: PaymentRecord['status']) => {
    await adminUpdatePaymentStatus(id, status);
    onRefreshPayments();
    onNotify('Payment status updated', `Receipt marked ${status}.`);
  };

  const kpis = useMemo(() => {
    const activeCount = signals.filter((s) => s.status === 'active').length;
    const avgWinRate =
      markets.reduce((sum, m) => sum + m.winRate30d, 0) / Math.max(1, markets.length);
    const completedRevenue = payments
      .filter((p) => p.status === 'completed')
      .reduce((sum, p) => sum + p.amountUsd, 0);
    const premiumUsers = users.filter((u) => u.plan !== 'free').length;
    return { activeCount, avgWinRate, completedRevenue, premiumUsers };
  }, [signals, markets, payments, users]);

  const navItems: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'bot_config', label: 'Bot Token & ID', icon: Bot },
    { id: 'signals', label: 'Signal Desk', icon: Radio },
    { id: 'subscribers', label: 'Users & Billing', icon: Users },
    { id: 'campaigns', label: 'Push Alerts', icon: BellRing },
    { id: 'analytics', label: 'Risk Analytics', icon: BarChart3 },
  ];

  const winRateChartData = useMemo(
    () =>
      markets.slice(0, 10).map((m) => ({
        symbol: m.symbol.replace('/USDT', '').replace('/USD', ''),
        winRate: m.winRate30d,
      })),
    [markets]
  );

  const marketDistribution = useMemo(() => {
    return (['forex', 'commodities', 'crypto'] as MarketCategory[]).map((cat) => ({
      market: marketLabel(cat),
      buy: markets.filter((m) => m.market === cat && m.action === 'BUY').length,
      sell: markets.filter((m) => m.market === cat && m.action === 'SELL').length,
    }));
  }, [markets]);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#0E1628] border-r border-slate-200 dark:border-slate-800/90">
      <div className={`flex items-center ${sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4'} h-16 border-b border-slate-200 dark:border-slate-800`}>
        {!sidebarCollapsed && (
          <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Admin Console
          </span>
        )}
        <button
          onClick={() => setSidebarCollapsed((v) => !v)}
          className="hidden lg:flex p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          aria-label="Toggle sidebar width"
        >
          {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>
        <button
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-500"
          aria-label="Close menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              title={sidebarCollapsed ? item.label : undefined}
              className={`w-full flex items-center ${sidebarCollapsed ? 'justify-center px-2' : 'gap-3 px-3'} py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-sky-500/12 text-sky-600 dark:text-sky-400'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
        <button
          onClick={onExitToBotHub}
          className={`w-full flex items-center ${sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'} py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap`}
        >
          <Activity className="w-3.5 h-3.5 shrink-0" />
          {!sidebarCollapsed && <span>Subscriber Bot View</span>}
        </button>

        <div className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'gap-2.5 px-2'} py-1`}>
          {!avatarImgFailed ? (
            <img
              src={adminAvatar}
              alt="Administrator profile"
              referrerPolicy="no-referrer"
              onError={() => setAvatarImgFailed(true)}
              className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700"
            />
          ) : (
            <div className="w-8 h-8 rounded-full shrink-0 border border-slate-200 dark:border-slate-700 bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center text-[11px] font-semibold">
              AD
            </div>
          )}
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                Administrator
              </p>
              <p className="text-[11px] text-slate-500 truncate">{adminEmail}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-[calc(100vh-4rem)] relative">
      {/* Desktop Scalable Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-[252px]'
        }`}
      >
        <div className="sticky top-16 h-[calc(100vh-4rem)]">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-[260px] h-full shadow-2xl">{sidebarContent}</div>
          <div
            className="flex-1 bg-black/50"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 space-y-6">
        {/* Contextual Admin Bar */}
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              aria-label="Open admin navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Admin · {navItems.find((i) => i.id === activeTab)?.label}
              </p>
              <h1 className="font-display text-xl sm:text-2xl font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeTab === 'overview' && 'Desk Overview'}
                {activeTab === 'bot_config' && 'Telegram Bot Token & Chat IDs'}
                {activeTab === 'signals' && 'Signal Desk & Broadcast'}
                {activeTab === 'subscribers' && 'Subscribers & Payment Receipts'}
                {activeTab === 'campaigns' && 'Custom Push Alert Campaigns'}
                {activeTab === 'analytics' && 'Market Risk & Win-Rate Analytics'}
              </h1>
            </div>
          </div>

          <span className="hidden sm:inline text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
            {botConfig.botConnected
              ? `Bot @${botConfig.botUsername || 'connected'}`
              : 'Bot token pending'}
          </span>
        </div>

        {/* ---------- OVERVIEW ---------- */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">Active Signals</p>
                <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {kpis.activeCount}
                </p>
                <p className="mt-1 text-xs text-slate-500">{signals.length} total logged</p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">Avg 30d Win Rate</p>
                <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {kpis.avgWinRate.toFixed(1)}%
                </p>
                <p className="mt-1 text-xs text-slate-500">Across 18 pairs</p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">Subscribers</p>
                <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {users.length}
                </p>
                <p className="mt-1 text-xs text-slate-500">{kpis.premiumUsers} premium tier</p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">Verified Revenue</p>
                <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-sky-600 dark:text-sky-400">
                  {formatUsd(kpis.completedRevenue)}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {payments.filter((p) => p.status === 'pending').length} pending review
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
              <div className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
                  30-Day Cumulative Signal Output (Pips)
                </h2>
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={EQUITY_CURVE}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" strokeOpacity={0.25} />
                      <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }} axisLine={false} tickLine={false} width={44} />
                      <Tooltip
                        contentStyle={{ backgroundColor: '#0F172A', borderColor: '#334155', borderRadius: 10, fontFamily: 'JetBrains Mono', fontSize: 12, color: '#F8FAFC' }}
                      />
                      <Line type="monotone" dataKey="pips" stroke="#0EA5E9" strokeWidth={2.5} dot={{ r: 3, fill: '#0EA5E9' }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
                  Buy vs Sell Signals by Market
                </h2>
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={marketDistribution}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" strokeOpacity={0.25} />
                      <XAxis dataKey="market" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }} axisLine={false} tickLine={false} width={30} allowDecimals={false} />
                      <Tooltip
                        contentStyle={{ backgroundColor: '#0F172A', borderColor: '#334155', borderRadius: 10, fontFamily: 'JetBrains Mono', fontSize: 12, color: '#F8FAFC' }}
                      />
                      <Bar dataKey="buy" name="BUY" fill="#10B981" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="sell" name="SELL" fill="#F43F5E" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ---------- BOT TOKEN & CHAT ID CONFIG ---------- */}
        {activeTab === 'bot_config' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={handleSaveBotConfig}
              className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5"
            >
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                    Bot Credentials & Routing
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Stored in an admin-only Firestore document and masked on server endpoints. Regular users never see your Bot Token.
                  </p>
                </div>
                <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Telegram Bot Token (from @BotFather)
                </label>
                <div className="relative">
                  <input
                    type={showToken ? 'text' : 'password'}
                    value={botConfig.botToken}
                    onChange={(e) => setBotConfig({ ...botConfig, botToken: e.target.value })}
                    placeholder={serverTokenPreview ? `Active: ${serverTokenPreview}` : '1234567890:AAH...'}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-3 pr-10 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    aria-label="Toggle token visibility"
                  >
                    {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {serverTokenPreview && (
                  <p className="mt-1 text-[11px] font-mono text-slate-500">
                    Active server token: {serverTokenPreview}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Default Broadcast Chat ID
                  </label>
                  <input
                    type="text"
                    value={botConfig.defaultChatId}
                    onChange={(e) => setBotConfig({ ...botConfig, defaultChatId: e.target.value })}
                    placeholder="e.g. -1001928374650"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    VIP / Premium Channel Chat ID
                  </label>
                  <input
                    type="text"
                    value={botConfig.vipChatId}
                    onChange={(e) => setBotConfig({ ...botConfig, vipChatId: e.target.value })}
                    placeholder="e.g. -1002291847361"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Telegram Webhook URL (HTTPS)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setBotConfig({
                        ...botConfig,
                        webhookUrl: `${window.location.origin}/api/telegram/webhook`,
                      })
                    }
                    className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    Use App Webhook URL
                  </button>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={botConfig.webhookUrl}
                    onChange={(e) => setBotConfig({ ...botConfig, webhookUrl: e.target.value })}
                    placeholder="https://your-domain.com/api/telegram/webhook"
                    className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <button
                    type="button"
                    onClick={handleSetWebhook}
                    disabled={settingWebhook}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {settingWebhook ? 'Registering...' : 'Set Webhook'}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Setting the webhook registers bot commands and sends all 18 Forex, Commodities, and Crypto buttons to your linked chat IDs.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Signal Message Template
                </label>
                <textarea
                  rows={7}
                  value={botConfig.messageTemplate}
                  onChange={(e) => setBotConfig({ ...botConfig, messageTemplate: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={botConfig.autoBroadcast}
                  onChange={(e) => setBotConfig({ ...botConfig, autoBroadcast: e.target.checked })}
                  className="rounded border-slate-300 text-sky-500 focus:ring-sky-500"
                />
                Automatically broadcast newly published signals to Telegram channels
              </label>

              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="submit"
                  disabled={savingBot}
                  className="px-5 py-2.5 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors disabled:opacity-50"
                >
                  {savingBot ? 'Saving...' : 'Save Configuration'}
                </button>
                <button
                  type="button"
                  onClick={handleTestBot}
                  disabled={testingBot}
                  className="px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                >
                  {testingBot ? 'Verifying...' : 'Test Connection & Send Ping'}
                </button>
                <button
                  type="button"
                  onClick={handleSendFullMenu}
                  disabled={sendingMenu}
                  className="px-4 py-2.5 rounded-lg border border-sky-500/40 bg-sky-500/10 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 transition-colors disabled:opacity-50"
                >
                  {sendingMenu ? 'Sending...' : 'Send All 18 Buttons'}
                </button>
              </div>
            </form>

            <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Live Telegram Keyboard Preview
                </h3>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {markets.length} pair buttons
                </span>
              </div>
              <pre className="whitespace-pre-wrap rounded-lg bg-slate-900 text-slate-100 p-4 text-xs font-mono leading-relaxed overflow-x-auto">
                {markets[0]
                  ? formatTelegramSignalMessage(markets[0], markets[0].decimals, botConfig.messageTemplate)
                  : botConfig.messageTemplate}
              </pre>
              <div className="grid grid-cols-2 gap-1.5 max-h-[260px] overflow-y-auto pr-0.5">
                {markets.map((m) => (
                  <div
                    key={m.symbol}
                    className="py-1.5 px-2 text-center rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap truncate"
                  >
                    {m.symbol} · {m.action === 'NEUTRAL' ? 'HOLD' : m.action}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                {['Forex', 'Commodities', 'Crypto'].map((cat) => (
                  <div
                    key={cat}
                    className="py-1.5 text-center rounded-md bg-sky-500/10 text-[11px] font-medium text-sky-700 dark:text-sky-300"
                  >
                    {cat}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div className="py-1.5 text-center rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Live Summary
                </div>
                <div className="py-1.5 text-center rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Main Menu
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Every button shown above renders inside Telegram when the webhook is set or when users run /start, /all, /forex, /commodities, or /crypto.
              </p>
            </div>
          </div>
        )}

        {/* ---------- SIGNAL DESK & COMPOSER ---------- */}
        {activeTab === 'signals' && (
          <div className="space-y-6">
            <form
              onSubmit={handlePublishSignal}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
            >
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Publish & Broadcast Signal
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Pair</label>
                  <select
                    value={composerSymbol}
                    onChange={(e) => setComposerSymbol(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  >
                    {markets.map((m) => (
                      <option key={m.symbol} value={m.symbol}>
                        {m.symbol} ({formatPrice(m.price, m.decimals)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Direction</label>
                  <select
                    value={composerAction}
                    onChange={(e) => setComposerAction(e.target.value as SignalAction)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  >
                    <option value="BUY">BUY</option>
                    <option value="SELL">SELL</option>
                    <option value="NEUTRAL">NEUTRAL</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Timeframe</label>
                  <select
                    value={composerTf}
                    onChange={(e) => setComposerTf(e.target.value as Timeframe)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  >
                    <option value="15m">15m</option>
                    <option value="1H">1H</option>
                    <option value="4H">4H</option>
                    <option value="1D">1D</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Telegram Channel</label>
                  <select
                    value={composerTarget}
                    onChange={(e) => setComposerTarget(e.target.value as 'default' | 'vip' | 'both')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="both">Default + VIP Channels</option>
                    <option value="default">Default Chat Only</option>
                    <option value="vip">VIP Channel Only</option>
                  </select>
                </div>
              </div>
              <textarea
                rows={2}
                value={composerRationale}
                onChange={(e) => setComposerRationale(e.target.value)}
                placeholder="Trade rationale and key levels..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-mono text-slate-500">
                  Entry {selectedComposerInst ? formatPrice(selectedComposerInst.entryPrice, selectedComposerInst.decimals) : '—'} · R:R 1:2.40
                </p>
                <button
                  type="submit"
                  disabled={publishingSignal}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {publishingSignal ? 'Publishing...' : 'Publish & Broadcast'}
                </button>
              </div>
            </form>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500">
                      <th className="py-3 px-4">Pair</th>
                      <th className="py-3 px-3">Signal</th>
                      <th className="py-3 px-3 text-right">Entry</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="text-xs font-mono tabular-nums">
                    {signals.map((s) => (
                      <tr key={s.id} className="border-b border-slate-100 dark:border-slate-800/60 last:border-0">
                        <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                          {s.symbol} <span className="font-sans font-normal text-slate-500">· {s.timeframe}</span>
                        </td>
                        <td className={s.action === 'BUY' ? 'py-2.5 px-3 text-emerald-500 font-semibold' : 'py-2.5 px-3 text-rose-500 font-semibold'}>
                          {s.action}
                        </td>
                        <td className="py-2.5 px-3 text-right">{s.entryPrice}</td>
                        <td className="py-2.5 px-3 font-sans capitalize">{s.status.replace('_', ' ')}</td>
                        <td className="py-2.5 px-4">
                          <div className="flex items-center justify-end gap-1.5 font-sans">
                            <button
                              onClick={async () => {
                                await updateSignalStatusAdmin(s.id, 'hit_tp', 65);
                                onRefreshSignals();
                              }}
                              className="px-2 py-1 rounded border border-emerald-500/30 text-[11px] text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                            >
                              Hit TP
                            </button>
                            <button
                              onClick={async () => {
                                await updateSignalStatusAdmin(s.id, 'stopped', -25);
                                onRefreshSignals();
                              }}
                              className="px-2 py-1 rounded border border-rose-500/30 text-[11px] text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                            >
                              Stopped
                            </button>
                            <button
                              onClick={async () => {
                                await deleteSignalAdmin(s.id);
                                onRefreshSignals();
                              }}
                              className="p-1 text-slate-400 hover:text-rose-500"
                              aria-label="Delete signal"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {signals.length === 0 && (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No signals published yet. Use the composer above to broadcast your first setup.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ---------- SUBSCRIBERS & PAYMENT RECEIPTS ---------- */}
        {activeTab === 'subscribers' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Registered Subscribers
                </h2>
                <span className="text-xs font-mono text-slate-500">
                  {loadingUsers ? 'Loading...' : `${users.length} users`}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500">
                      <th className="py-2.5 px-5">User</th>
                      <th className="py-2.5 px-3">Telegram ID</th>
                      <th className="py-2.5 px-5 text-right">Tier Access</th>
                    </tr>
                  </thead>
                  <tbody className="text-xs">
                    {users.map((u) => (
                      <tr key={u.uid} className="border-b border-slate-100 dark:border-slate-800/60 last:border-0">
                        <td className="py-2.5 px-5">
                          <p className="font-medium text-slate-900 dark:text-slate-100">{u.displayName}</p>
                          <p className="text-[11px] text-slate-500">{u.email}</p>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-400">
                          {u.telegramChatId || '—'}
                        </td>
                        <td className="py-2.5 px-5 text-right">
                          <select
                            value={u.plan}
                            onChange={(e) => handleChangePlan(u.uid, e.target.value as SubscriptionPlan)}
                            className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1 text-xs capitalize"
                          >
                            <option value="free">Free</option>
                            <option value="pro">Pro</option>
                            <option value="institutional">Institutional</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-sky-500" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Payment Gateway Receipts
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500">
                      <th className="py-2.5 px-5">Reference</th>
                      <th className="py-2.5 px-3">Subscriber</th>
                      <th className="py-2.5 px-3">Plan / Gateway</th>
                      <th className="py-2.5 px-3 text-right">Amount</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-5 text-right">Review</th>
                    </tr>
                  </thead>
                  <tbody className="text-xs font-mono tabular-nums">
                    {payments.map((p) => (
                      <tr key={p.id} className="border-b border-slate-100 dark:border-slate-800/60 last:border-0">
                        <td className="py-2.5 px-5">{p.referenceId}</td>
                        <td className="py-2.5 px-3 font-sans text-slate-600 dark:text-slate-400">{p.userEmail}</td>
                        <td className="py-2.5 px-3 font-sans capitalize">
                          {p.plan} · {p.gateway}
                        </td>
                        <td className="py-2.5 px-3 text-right">{formatUsd(p.amountUsd)}</td>
                        <td className="py-2.5 px-3 font-sans capitalize">{p.status}</td>
                        <td className="py-2.5 px-5 text-right font-sans">
                          <div className="inline-flex gap-1.5">
                            {p.status === 'pending' && (
                              <button
                                onClick={async () => {
                                  await handlePaymentDecision(p.id, 'completed');
                                  await handleChangePlan(p.userId, p.plan);
                                }}
                                className="px-2.5 py-1 rounded bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 text-[11px] font-medium hover:bg-emerald-500/20"
                              >
                                Approve
                              </button>
                            )}
                            {p.status !== 'refunded' && (
                              <button
                                onClick={() => handlePaymentDecision(p.id, 'refunded')}
                                className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] text-slate-500 hover:text-rose-500"
                              >
                                Refund
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {payments.length === 0 && (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No subscription payment receipts submitted yet.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ---------- PUSH CAMPAIGNS ---------- */}
        {activeTab === 'campaigns' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={handleSendCampaign}
              className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
            >
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Compose Push Alert Broadcast
              </h2>
              <input
                type="text"
                required
                value={campTitle}
                onChange={(e) => setCampTitle(e.target.value)}
                placeholder="Alert headline (e.g. Gold Breakout Setup)"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
              <textarea
                rows={4}
                required
                value={campMessage}
                onChange={(e) => setCampMessage(e.target.value)}
                placeholder="Alert body delivered to subscriber devices and Telegram..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={campMarket}
                  onChange={(e) => setCampMarket(e.target.value as 'all' | MarketCategory)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs"
                >
                  <option value="all">All Markets</option>
                  <option value="forex">Forex</option>
                  <option value="commodities">Commodities</option>
                  <option value="crypto">Crypto</option>
                </select>
                <select
                  value={campAudience}
                  onChange={(e) => setCampAudience(e.target.value as 'all' | 'premium' | 'free')}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs"
                >
                  <option value="all">All Subscribers</option>
                  <option value="premium">Premium Only</option>
                  <option value="free">Free Tier</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={campUrgency}
                  onChange={(e) => setCampUrgency(e.target.value as 'standard' | 'urgent')}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs"
                >
                  <option value="standard">Standard Priority</option>
                  <option value="urgent">Urgent Alert</option>
                </select>
                <select
                  value={campSound}
                  onChange={(e) => setCampSound(e.target.value as SoundPreset)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs"
                >
                  <option value="chime">Chime Sound</option>
                  <option value="ping">Ping Sound</option>
                  <option value="pulse">Pulse Sound</option>
                  <option value="silent">Silent</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={campTelegram}
                  onChange={(e) => setCampTelegram(e.target.checked)}
                />
                Relay simultaneously to linked Telegram channel
              </label>
              <button
                type="submit"
                disabled={sendingCampaign}
                className="w-full py-2.5 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 disabled:opacity-50"
              >
                {sendingCampaign ? 'Dispatching...' : 'Send Push Alert'}
              </button>
            </form>

            <div className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Sent Broadcast Log
                </h3>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {campaigns.map((c) => (
                  <div key={c.id} className="px-5 py-3.5">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{c.title}</p>
                      <span className="text-[11px] font-mono text-slate-500">{timeAgo(c.createdAt)}</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{c.message}</p>
                    <p className="text-[11px] text-slate-500 mt-1 capitalize">
                      {c.market} · {c.audience} · {c.urgency} · {c.sentCount} recipients
                    </p>
                  </div>
                ))}
                {campaigns.length === 0 && (
                  <div className="p-8 text-center text-xs text-slate-500">No push campaigns sent yet.</div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ---------- RISK ANALYTICS ---------- */}
        {activeTab === 'analytics' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
                30-Day Win Rate Attribution by Pair (%)
              </h2>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={winRateChartData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" strokeOpacity={0.25} />
                    <XAxis dataKey="symbol" tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }} axisLine={false} tickLine={false} />
                    <YAxis domain={[50, 85]} tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }} axisLine={false} tickLine={false} width={38} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0F172A', borderColor: '#334155', borderRadius: 10, fontFamily: 'JetBrains Mono', fontSize: 12, color: '#F8FAFC' }}
                    />
                    <Bar dataKey="winRate" name="Win Rate %" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500">
                      <th className="py-2.5 px-5">Instrument</th>
                      <th className="py-2.5 px-3">Bias</th>
                      <th className="py-2.5 px-3 text-right">RSI (14)</th>
                      <th className="py-2.5 px-3">Volatility</th>
                      <th className="py-2.5 px-3 text-right">Order Flow</th>
                      <th className="py-2.5 px-5 text-right">30d Win Rate</th>
                    </tr>
                  </thead>
                  <tbody className="text-xs font-mono tabular-nums">
                    {markets.map((m) => (
                      <tr key={m.symbol} className="border-b border-slate-100 dark:border-slate-800/60 last:border-0">
                        <td className="py-2.5 px-5 font-semibold text-slate-900 dark:text-slate-100">
                          {m.symbol} <span className="font-sans font-normal text-slate-500">· {marketLabel(m.market)}</span>
                        </td>
                        <td className={m.action === 'BUY' ? 'py-2.5 px-3 text-emerald-500 font-semibold' : m.action === 'SELL' ? 'py-2.5 px-3 text-rose-500 font-semibold' : 'py-2.5 px-3 text-slate-500'}>
                          {m.action}
                        </td>
                        <td className="py-2.5 px-3 text-right">{m.rsi.toFixed(1)}</td>
                        <td className="py-2.5 px-3 font-sans text-slate-600 dark:text-slate-400">{m.volatilityLabel}</td>
                        <td className="py-2.5 px-3 text-right">
                          {m.orderFlowImbalance > 0 ? '+' : ''}{m.orderFlowImbalance}%
                        </td>
                        <td className="py-2.5 px-5 text-right text-slate-900 dark:text-slate-100">
                          {m.winRate30d.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
