import { useState } from 'react';
import { Bell, BellRing, Plus, Trash2, Volume2 } from 'lucide-react';
import {
  AlertRule,
  MarketInstrument,
  PushCampaign,
  SoundPreset,
  UserProfile,
} from '../types/trading';
import {
  createAlertRule,
  deleteAlertRule,
  toggleAlertRule,
  updateUserPreferences,
} from '../lib/db';
import {
  getBrowserPushPermission,
  playAlertSound,
  requestBrowserPushPermission,
} from '../lib/notifications';
import { marketLabel, timeAgo } from '../lib/formatters';

interface AlertsViewProps {
  markets: MarketInstrument[];
  alertRules: AlertRule[];
  campaigns: PushCampaign[];
  userProfile: UserProfile | null;
  defaultPair?: MarketInstrument | null;
  onRequireSignIn: () => void;
  onRefreshAlerts: () => void;
  onRefreshProfile: () => void;
  onNotify: (title: string, body: string) => void;
}

export function AlertsView({
  markets,
  alertRules,
  campaigns,
  userProfile,
  defaultPair,
  onRequireSignIn,
  onRefreshAlerts,
  onRefreshProfile,
  onNotify,
}: AlertsViewProps) {
  const [symbol, setSymbol] = useState(defaultPair?.symbol || markets[0]?.symbol || 'EUR/USD');
  const [condition, setCondition] = useState<AlertRule['condition']>('high_confidence');
  const [threshold, setThreshold] = useState(80);
  const [channel, setChannel] = useState<AlertRule['channel']>('both');
  const [sound, setSound] = useState<SoundPreset>(userProfile?.soundPreset || 'chime');
  const [saving, setSaving] = useState(false);
  const [pushStatus, setPushStatus] = useState<string>(() => getBrowserPushPermission());

  const handleEnableBrowserPush = async () => {
    const res = await requestBrowserPushPermission();
    setPushStatus(res);
    if (res === 'granted') {
      playAlertSound(sound);
      onNotify('Push alerts enabled', 'You will receive real-time signal notifications in this browser.');
    } else if (res === 'denied') {
      onNotify('Browser alerts blocked', 'Allow notifications in your browser site settings to receive OS alerts.');
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile) {
      onRequireSignIn();
      return;
    }
    const inst = markets.find((m) => m.symbol === symbol);
    if (!inst) return;
    setSaving(true);
    try {
      await createAlertRule(userProfile.uid, {
        symbol: inst.symbol,
        market: inst.market,
        condition,
        threshold: Number(threshold),
        channel,
        sound,
        enabled: true,
      });
      await updateUserPreferences(userProfile.uid, { soundPreset: sound });
      playAlertSound(sound);
      onRefreshAlerts();
      onRefreshProfile();
      onNotify('Alert rule saved', `${inst.symbol} alert active via ${channel}.`);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (rule: AlertRule) => {
    await toggleAlertRule(rule.id, !rule.enabled);
    onRefreshAlerts();
  };

  const handleDelete = async (id: string) => {
    await deleteAlertRule(id);
    onRefreshAlerts();
  };

  const conditionLabel = (c: AlertRule['condition'], t: number) => {
    if (c === 'any_signal') return 'Any BUY/SELL flip';
    if (c === 'high_confidence') return `Confidence >= ${t}%`;
    if (c === 'rsi_extreme') return `RSI <= ${t} or >= ${100 - t}`;
    return `Price crosses ${t}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
            Custom Push Notifications
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Configure custom signal triggers, audio alert chimes, and browser push delivery across Forex, Commodities, and Crypto.
          </p>
        </div>
        <button
          onClick={handleEnableBrowserPush}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0"
        >
          <BellRing className="w-3.5 h-3.5" />
          {pushStatus === 'granted' ? 'Browser Push Active' : 'Enable Browser Push'}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Rule Builder */}
        <form
          onSubmit={handleCreateRule}
          className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <Plus className="w-4 h-4 text-sky-500" />
            Create Signal Alert Rule
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Market Instrument
            </label>
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            >
              {markets.map((m) => (
                <option key={m.symbol} value={m.symbol}>
                  {m.symbol} — {marketLabel(m.market)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Trigger Condition
              </label>
              <select
                value={condition}
                onChange={(e) => {
                  const next = e.target.value as AlertRule['condition'];
                  setCondition(next);
                  if (next === 'high_confidence') setThreshold(80);
                  if (next === 'rsi_extreme') setThreshold(30);
                  if (next === 'price_cross') {
                    const inst = markets.find((m) => m.symbol === symbol);
                    if (inst) setThreshold(inst.price);
                  }
                }}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                <option value="high_confidence">High Confidence %</option>
                <option value="any_signal">Any BUY / SELL Shift</option>
                <option value="rsi_extreme">RSI Oversold/Overbought</option>
                <option value="price_cross">Price Cross Target</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Threshold Value
              </label>
              <input
                type="number"
                step="any"
                disabled={condition === 'any_signal'}
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500 disabled:opacity-50"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Delivery Channel
              </label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as AlertRule['channel'])}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                <option value="both">Push + Telegram</option>
                <option value="push">In-App & Browser Push</option>
                <option value="telegram">Telegram Only</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Alert Chime
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  value={sound}
                  onChange={(e) => setSound(e.target.value as SoundPreset)}
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  <option value="chime">Chime</option>
                  <option value="ping">Ping</option>
                  <option value="pulse">Pulse</option>
                  <option value="silent">Silent</option>
                </select>
                <button
                  type="button"
                  onClick={() => playAlertSound(sound)}
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  aria-label="Preview sound chime"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 px-4 rounded-lg bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950 text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            {userProfile ? (saving ? 'Saving Rule...' : 'Save Custom Alert') : 'Sign In to Save Alert'}
          </button>
        </form>

        {/* Active Rules + Broadcast Feed */}
        <div className="lg:col-span-7 space-y-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Your Active Alert Rules
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {alertRules.length} rules
              </span>
            </div>
            {!userProfile ? (
              <div className="p-8 text-center">
                <Bell className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                <p className="text-sm text-slate-600 dark:text-slate-400 mb-3">
                  Sign in with Google to save custom push notification triggers across sessions.
                </p>
                <button
                  onClick={onRequireSignIn}
                  className="px-4 py-2 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400"
                >
                  Sign In
                </button>
              </div>
            ) : alertRules.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No alert rules configured yet. Use the form on the left to add your first trigger.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {alertRules.map((rule) => (
                  <div key={rule.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {rule.symbol}{' '}
                        <span className="font-sans font-normal text-xs text-slate-500">
                          · {marketLabel(rule.market)} · {conditionLabel(rule.condition, rule.threshold)}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                        {rule.channel} · {rule.sound} chime
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleToggle(rule)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          rule.enabled
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        {rule.enabled ? 'Active' : 'Paused'}
                      </button>
                      <button
                        onClick={() => handleDelete(rule.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                        aria-label="Delete alert rule"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Desk Push Broadcasts
              </h3>
            </div>
            {campaigns.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No broadcast campaigns sent yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {campaigns.slice(0, 6).map((c) => (
                  <div key={c.id} className="px-5 py-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {c.title}
                      </p>
                      <span className="text-[11px] font-mono text-slate-500 shrink-0">
                        {timeAgo(c.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{c.message}</p>
                    <p className="text-[11px] text-slate-500 mt-1.5 capitalize">
                      {c.market} · {c.audience} subscribers · {c.urgency}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
