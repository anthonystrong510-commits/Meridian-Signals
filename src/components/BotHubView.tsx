import { useMemo, useState } from 'react';
import {
  BellPlus,
  Calculator,
  Check,
  Copy,
  Lock,
  Minus,
  Search,
  Send,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  MarketCategory,
  MarketInstrument,
  SignalRecord,
  SubscriptionPlan,
  UserProfile,
} from '../types/trading';
import {
  formatPrice,
  formatSignedPct,
  formatTelegramSignalMessage,
  marketLabel,
  timeAgo,
} from '../lib/formatters';
import { PriceChart } from './PriceChart';
import { getAuthHeader } from '../lib/firebase';
import { extractApiError, fetchWithRetry, safeReadJson } from '../lib/http';
import { updateUserPreferences } from '../lib/db';
import deskHeroVisual from '../assets/images/desk_hero_visual_1798821075798.jpg';

interface BotHubViewProps {
  markets: MarketInstrument[];
  signals: SignalRecord[];
  userProfile: UserProfile | null;
  isAdmin: boolean;
  onRequireSignIn: () => void;
  onOpenRisk: (symbol: string) => void;
  onOpenAlertForPair: (instrument: MarketInstrument) => void;
  onOpenPricing: () => void;
  onNotify: (title: string, body: string, action?: 'BUY' | 'SELL' | 'NEUTRAL', market?: MarketCategory) => void;
  onRefreshProfile: () => void;
}

export function BotHubView({
  markets,
  signals,
  userProfile,
  isAdmin,
  onRequireSignIn,
  onOpenRisk,
  onOpenAlertForPair,
  onOpenPricing,
  onNotify,
  onRefreshProfile,
}: BotHubViewProps) {
  const [marketFilter, setMarketFilter] = useState<'all' | MarketCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('EUR/USD');
  const [copied, setCopied] = useState(false);
  const [sendingTelegram, setSendingTelegram] = useState(false);
  const [chatIdDraft, setChatIdDraft] = useState(userProfile?.telegramChatId || '');
  const [savingChatId, setSavingChatId] = useState(false);
  const [showChatLinkInput, setShowChatLinkInput] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const effectivePlan: SubscriptionPlan = isAdmin ? 'institutional' : userProfile?.plan || 'free';
  const isPremium = effectivePlan === 'pro' || effectivePlan === 'institutional';

  const filteredMarkets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return markets.filter((m) => {
      if (marketFilter !== 'all' && m.market !== marketFilter) return false;
      if (!q) return true;
      return m.symbol.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q);
    });
  }, [markets, marketFilter, searchQuery]);

  const selected = useMemo(() => {
    return markets.find((m) => m.symbol === selectedSymbol) || filteredMarkets[0] || markets[0];
  }, [markets, selectedSymbol, filteredMarkets]);

  const handleSelectPair = (inst: MarketInstrument) => {
    setSelectedSymbol(inst.symbol);
    onNotify(
      `${inst.symbol} — ${inst.action} Signal`,
      `Entry ${formatPrice(inst.entryPrice, inst.decimals)} · Confidence ${inst.confidence}% · R:R 1:${inst.riskReward.toFixed(2)}`,
      inst.action,
      inst.market
    );
  };

  const handleCopySignal = async () => {
    if (!selected) return;
    const text = formatTelegramSignalMessage(selected, selected.decimals);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Copy unavailable', 'Select and copy the formatted text manually.');
    }
  };

  const handleSendToMyTelegram = async () => {
    if (!selected) return;
    if (!userProfile) {
      onRequireSignIn();
      return;
    }
    const targetChatId = (userProfile.telegramChatId || chatIdDraft).trim();
    if (!targetChatId) {
      setShowChatLinkInput(true);
      onNotify('Link Telegram Chat ID', 'Enter your personal Telegram Chat ID to receive button signals.');
      return;
    }
    setSendingTelegram(true);
    try {
      const headers = await getAuthHeader();
      const res = await fetchWithRetry('/api/telegram/send-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ chatId: targetChatId, symbol: selected.symbol }),
      });
      const { data, rawText } = await safeReadJson<{ ok?: boolean; delivered?: boolean; message?: string; error?: string }>(res);
      if (!res.ok) {
        onNotify('Delivery failed', extractApiError(res, data, rawText, 'Unable to send Telegram signal.'));
      } else if (data?.delivered) {
        onNotify('Sent to Telegram', `${selected.symbol} ${selected.action} signal delivered to chat ${targetChatId}.`, selected.action, selected.market);
      } else {
        onNotify('Bot not connected yet', data?.message || 'Use Copy Signal until the admin links a Bot Token.');
      }
    } catch {
      onNotify('Network error', 'Could not reach the Telegram dispatch endpoint.');
    } finally {
      setSendingTelegram(false);
    }
  };

  const handleSaveChatId = async () => {
    if (!userProfile) {
      onRequireSignIn();
      return;
    }
    setSavingChatId(true);
    try {
      await updateUserPreferences(userProfile.uid, { telegramChatId: chatIdDraft.trim() });
      onRefreshProfile();
      setShowChatLinkInput(false);
      onNotify('Telegram linked', `Signals will route to chat ID ${chatIdDraft.trim() || 'cleared'}.`);
    } finally {
      setSavingChatId(false);
    }
  };

  const counts = useMemo(() => {
    return {
      all: markets.length,
      buy: markets.filter((m) => m.action === 'BUY').length,
      sell: markets.filter((m) => m.action === 'SELL').length,
    };
  }, [markets]);

  return (
    <div className="space-y-6">
      {/* Compact Hero Banner for Bot Hub */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-900">
        {!heroImgFailed ? (
          <img
            src={deskHeroVisual}
            alt="Quantitative trading desk overlooking city skyline"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover opacity-35"
          />
        ) : (
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(14,165,233,0.22),_transparent_60%),linear-gradient(135deg,#0B1120_0%,#111827_100%)]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B1120]/95 via-[#0B1120]/82 to-[#0B1120]/40" />
        <div className="relative p-6 md:p-8 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-2xl">
            <p className="text-xs font-medium text-sky-300/90 mb-2">
              Telegram Signal Terminal · Forex · Commodities · Crypto
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight [text-wrap:balance]">
              Tap any market button to pull a live Buy or Sell setup
            </h1>
            <p className="mt-2 text-sm text-slate-300 max-w-xl leading-relaxed">
              Every pair evaluates EMA alignment, RSI momentum, MACD crossover, and ATR volatility targets in real time — ready to copy or forward directly to Telegram.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-white shrink-0">
            <div>
              <p className="text-xs text-slate-400">Active Pairs</p>
              <p className="font-mono text-2xl font-semibold tabular-nums">{counts.all}</p>
            </div>
            <div className="h-8 w-px bg-slate-700/70" />
            <div>
              <p className="text-xs text-emerald-400">Buy Bias</p>
              <p className="font-mono text-2xl font-semibold tabular-nums text-emerald-400">{counts.buy}</p>
            </div>
            <div className="h-8 w-px bg-slate-700/70" />
            <div>
              <p className="text-xs text-rose-400">Sell Bias</p>
              <p className="font-mono text-2xl font-semibold tabular-nums text-rose-400">{counts.sell}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Main Split: Telegram Button Keyboard + Selected Pair Signal Detail */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Interactive Telegram Bot Keyboard Buttons */}
        <section className="xl:col-span-5 space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Market Buttons
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Click a pair to load its real-time signal
                </p>
              </div>
              <div className="relative w-full sm:w-44">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter pair..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            </div>

            {/* Market Category Segmented Filter */}
            <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900">
              {(['all', 'forex', 'commodities', 'crypto'] as const).map((cat) => (
                <button
                  key={cat}
                  onClick={() => setMarketFilter(cat)}
                  className={`py-2 px-2 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    marketFilter === cat
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {cat === 'all' ? 'All' : marketLabel(cat)}
                </button>
              ))}
            </div>

            {/* Telegram Inline Keyboard Pair Grid */}
            <div className="grid grid-cols-2 gap-2.5">
              {filteredMarkets.map((inst) => {
                const active = selected?.symbol === inst.symbol;
                const isBuy = inst.action === 'BUY';
                const isSell = inst.action === 'SELL';
                return (
                  <button
                    key={inst.symbol}
                    onClick={() => handleSelectPair(inst)}
                    className={`group text-left rounded-xl border p-3 transition-all min-h-[78px] ${
                      active
                        ? 'border-sky-500 bg-sky-50/60 dark:bg-sky-500/10'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {inst.symbol}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-mono font-semibold ${
                          isBuy
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isSell
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {isBuy ? (
                          <TrendingUp className="w-3 h-3" />
                        ) : isSell ? (
                          <TrendingDown className="w-3 h-3" />
                        ) : (
                          <Minus className="w-3 h-3" />
                        )}
                        {inst.action}
                      </span>
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-1">
                      <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        {formatPrice(inst.price, inst.decimals)}
                      </span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          inst.changePct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatSignedPct(inst.changePct)}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {marketLabel(inst.market)} · {inst.confidence}% conf
                    </p>
                  </button>
                );
              })}
            </div>

            {filteredMarkets.length === 0 && (
              <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                No pairs match &ldquo;{searchQuery}&rdquo;.
              </div>
            )}
          </div>

          {/* Personal Telegram Chat ID Linker (Subscriber-safe, never exposes Bot Token) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Your Telegram Delivery
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {userProfile?.telegramChatId
                    ? `Linked to Chat ID ${userProfile.telegramChatId}`
                    : 'Connect your Telegram Chat ID to receive button signals directly'}
                </p>
              </div>
              <button
                onClick={() => (userProfile ? setShowChatLinkInput((v) => !v) : onRequireSignIn())}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                {userProfile ? (showChatLinkInput ? 'Close' : 'Edit ID') : 'Sign In'}
              </button>
            </div>
            {showChatLinkInput && userProfile && (
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={chatIdDraft}
                  onChange={(e) => setChatIdDraft(e.target.value)}
                  placeholder="e.g. 5829104432"
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
                <button
                  onClick={handleSaveChatId}
                  disabled={savingChatId}
                  className="px-3.5 py-2 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {savingChatId ? 'Saving...' : 'Save'}
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right: Active Pair Signal Inspector */}
        {selected && (
          <section className="xl:col-span-7 space-y-5">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-5">
              {/* Header */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {marketLabel(selected.market)} · {selected.displayName} ·{' '}
                    {selected.dataSource === 'live' ? 'Live exchange quote' : 'Streaming feed'}
                  </p>
                  <div className="mt-1 flex flex-wrap items-baseline gap-3">
                    <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
                      {selected.symbol}
                    </h2>
                    <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatPrice(selected.price, selected.decimals)}
                    </span>
                    <span
                      className={`font-mono text-sm font-medium tabular-nums ${
                        selected.changePct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatSignedPct(selected.changePct)}
                    </span>
                  </div>
                </div>

                {/* Clear Non-Hue-Only Direction Callout */}
                <div
                  className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold whitespace-nowrap shrink-0 ${
                    selected.action === 'BUY'
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                      : selected.action === 'SELL'
                        ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {selected.action === 'BUY' ? (
                    <TrendingUp className="w-4 h-4" />
                  ) : selected.action === 'SELL' ? (
                    <TrendingDown className="w-4 h-4" />
                  ) : (
                    <Minus className="w-4 h-4" />
                  )}
                  <span>
                    {selected.action} · {selected.confidence}% Confidence
                  </span>
                </div>
              </div>

              {/* Price Chart */}
              <PriceChart instrument={selected} showTargets height={255} />

              {/* Signal Targets Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 p-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Entry Price</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatPrice(selected.entryPrice, selected.decimals)}
                  </p>
                </div>
                <div className="rounded-lg bg-rose-50/70 dark:bg-rose-500/10 border border-rose-200/60 dark:border-rose-500/20 p-3">
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">Stop Loss</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-rose-700 dark:text-rose-300">
                    {formatPrice(selected.stopLoss, selected.decimals)}
                  </p>
                </div>
                <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200/60 dark:border-emerald-500/20 p-3">
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400">Take Profit 1</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {formatPrice(selected.tp1, selected.decimals)}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 p-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Take Profit 2</p>
                  {isPremium ? (
                    <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {formatPrice(selected.tp2, selected.decimals)}
                    </p>
                  ) : (
                    <button
                      onClick={onOpenPricing}
                      className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      <Lock className="w-3 h-3" /> Pro Tier
                    </button>
                  )}
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 p-3">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Take Profit 3</p>
                  {isPremium ? (
                    <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-sky-600 dark:text-sky-400">
                      {formatPrice(selected.tp3, selected.decimals)}
                    </p>
                  ) : (
                    <button
                      onClick={onOpenPricing}
                      className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      <Lock className="w-3 h-3" /> Pro Tier
                    </button>
                  )}
                </div>
              </div>

              {/* Rationale */}
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {selected.rationale}
              </p>

              {/* Action Toolbar */}
              <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  onClick={handleSendToMyTelegram}
                  disabled={sendingTelegram}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sendingTelegram ? 'Sending...' : 'Send to Telegram'}
                </button>
                <button
                  onClick={handleCopySignal}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy Signal'}
                </button>
                <button
                  onClick={() => onOpenAlertForPair(selected)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <BellPlus className="w-3.5 h-3.5" />
                  Set Alert
                </button>
                <button
                  onClick={() => onOpenRisk(selected.symbol)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Calculator className="w-3.5 h-3.5" />
                  Size Position
                </button>
              </div>
            </div>

            {/* Technical Indicators + Premium Multi-Timeframe Analytics */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Technical Indicators & Multi-Timeframe Matrix
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  R:R 1:{selected.riskReward.toFixed(2)} · Spread {selected.spread}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">RSI (14)</p>
                  <p className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selected.rsi.toFixed(1)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {selected.rsi > 65 ? 'Overbought' : selected.rsi < 35 ? 'Oversold' : 'Balanced'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">EMA 20 / 50</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatPrice(selected.ema20, selected.decimals)}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                    EMA50: {formatPrice(selected.ema50, selected.decimals)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">ATR Volatility</p>
                  <p className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatPrice(selected.atr, selected.decimals)}
                  </p>
                  <p className="text-[11px] text-slate-500">{selected.volatilityLabel}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Pivot S1 / R1</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatPrice(selected.support1, selected.decimals)}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-slate-500">
                    R1: {formatPrice(selected.resistance1, selected.decimals)}
                  </p>
                </div>
              </div>

              {isPremium ? (
                <div className="space-y-3">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          <th className="py-2 pr-3">Timeframe</th>
                          <th className="py-2 px-3">Bias</th>
                          <th className="py-2 px-3">MACD</th>
                          <th className="py-2 px-3">EMA Trend</th>
                          <th className="py-2 px-3 text-right">RSI</th>
                          <th className="py-2 pl-3 text-right">Strength</th>
                        </tr>
                      </thead>
                      <tbody className="text-xs font-mono tabular-nums">
                        {selected.multiTimeframe.map((tf) => (
                          <tr
                            key={tf.timeframe}
                            className="border-b border-slate-100 dark:border-slate-800/60 last:border-0"
                          >
                            <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-slate-100">
                              {tf.timeframe}
                            </td>
                            <td
                              className={`py-2.5 px-3 font-semibold ${
                                tf.action === 'BUY'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : tf.action === 'SELL'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500'
                              }`}
                            >
                              {tf.action}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                              {tf.macdSignal}
                            </td>
                            <td className="py-2.5 px-3 font-sans text-slate-600 dark:text-slate-300">
                              {tf.emaTrend}
                            </td>
                            <td className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-300">
                              {tf.rsi.toFixed(1)}
                            </td>
                            <td className="py-2.5 pl-3 text-right text-slate-900 dark:text-slate-100">
                              {tf.strength}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      30d Historical Win Rate: <strong className="font-mono text-slate-900 dark:text-slate-100">{selected.winRate30d.toFixed(1)}%</strong>
                    </span>
                    <span>
                      Order Flow Imbalance: <strong className="font-mono text-slate-900 dark:text-slate-100">{selected.orderFlowImbalance > 0 ? '+' : ''}{selected.orderFlowImbalance}%</strong>
                    </span>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <Lock className="w-4 h-4 text-sky-500 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Unlock Advanced Multi-Timeframe Analytics
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        Upgrade to Pro or Institutional for 15m/1H/4H/1D confluence, TP2/TP3 scaling targets, order flow imbalance, and win-rate attribution.
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={onOpenPricing}
                    className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950 text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                  >
                    View Plans
                  </button>
                </div>
              )}
            </div>
          </section>
        )}
      </div>

      {/* Recent Official Admin Broadcasted Signals */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Recent Dispatched Signals
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Verified signals published to Telegram channels
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {signals.length} recorded
          </span>
        </div>
        {signals.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No manual desk broadcasts published yet. Use the live market buttons above for real-time setups.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-5">Pair</th>
                  <th className="py-2.5 px-3">Direction</th>
                  <th className="py-2.5 px-3 text-right">Entry</th>
                  <th className="py-2.5 px-3 text-right">Stop Loss</th>
                  <th className="py-2.5 px-3 text-right">TP 1</th>
                  <th className="py-2.5 px-3">Timeframe</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-5 text-right">Published</th>
                </tr>
              </thead>
              <tbody className="text-xs font-mono tabular-nums">
                {signals.slice(0, 8).map((s) => (
                  <tr
                    key={s.id}
                    className="border-b border-slate-100 dark:border-slate-800/60 last:border-0 hover:bg-slate-50/70 dark:hover:bg-slate-900/50 transition-colors"
                  >
                    <td className="py-2.5 px-5 font-semibold text-slate-900 dark:text-slate-100">
                      {s.symbol}{' '}
                      <span className="font-sans font-normal text-slate-500">
                        · {marketLabel(s.market)}
                      </span>
                    </td>
                    <td
                      className={`py-2.5 px-3 font-semibold ${
                        s.action === 'BUY'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : s.action === 'SELL'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {s.action}
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-300">
                      {s.entryPrice}
                    </td>
                    <td className="py-2.5 px-3 text-right text-rose-600 dark:text-rose-400">
                      {s.stopLoss}
                    </td>
                    <td className="py-2.5 px-3 text-right text-emerald-600 dark:text-emerald-400">
                      {s.tp1}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">{s.timeframe}</td>
                    <td className="py-2.5 px-3 font-sans capitalize text-slate-700 dark:text-slate-300">
                      {s.status.replace('_', ' ')}
                    </td>
                    <td className="py-2.5 px-5 text-right text-slate-500">{timeAgo(s.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
