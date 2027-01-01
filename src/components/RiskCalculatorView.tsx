import { useMemo, useState } from 'react';
import { Calculator, ShieldAlert, TrendingUp } from 'lucide-react';
import { MarketInstrument } from '../types/trading';
import { formatPrice, formatUsd } from '../lib/formatters';

interface RiskCalculatorViewProps {
  markets: MarketInstrument[];
  selectedSymbol?: string;
}

export function RiskCalculatorView({ markets, selectedSymbol }: RiskCalculatorViewProps) {
  const initialPair =
    markets.find((m) => m.symbol === selectedSymbol)?.symbol || markets[0]?.symbol || 'EUR/USD';
  const [symbol, setSymbol] = useState(initialPair);
  const [balance, setBalance] = useState(10000);
  const [riskPct, setRiskPct] = useState(1.5);
  const [leverage, setLeverage] = useState(30);
  const [customStopPips, setCustomStopPips] = useState<string>('');
  const [dailyLossLimitPct, setDailyLossLimitPct] = useState(4);

  const pair = markets.find((m) => m.symbol === symbol) || markets[0];

  const calc = useMemo(() => {
    if (!pair) {
      return {
        stopPips: 20,
        riskAmount: 150,
        units: 0,
        standardLots: 0,
        marginRequired: 0,
        tp1Profit: 0,
        tp2Profit: 0,
        tp3Profit: 0,
        dailyLossCap: 400,
        maxConsecutiveStops: 2,
      };
    }

    const defaultStopDist = Math.abs(pair.entryPrice - pair.stopLoss);
    const derivedPips = Math.max(1, defaultStopDist / Math.max(pair.pipSize, 0.00001));
    const stopPips =
      customStopPips !== '' && Number(customStopPips) > 0
        ? Number(customStopPips)
        : Number(derivedPips.toFixed(1));
    const stopDistance = stopPips * pair.pipSize;

    const riskAmount = Math.max(0, (balance * riskPct) / 100);
    const units = stopDistance > 0 ? riskAmount / stopDistance : 0;
    const standardLots = pair.market === 'forex' ? units / pair.contractSize : units;
    const notionalValue = units * pair.entryPrice;
    const marginRequired = leverage > 0 ? notionalValue / leverage : notionalValue;

    const rr1 = Math.abs(pair.tp1 - pair.entryPrice) / Math.max(defaultStopDist, pair.pipSize);
    const rr2 = Math.abs(pair.tp2 - pair.entryPrice) / Math.max(defaultStopDist, pair.pipSize);
    const rr3 = Math.abs(pair.tp3 - pair.entryPrice) / Math.max(defaultStopDist, pair.pipSize);

    const dailyLossCap = (balance * dailyLossLimitPct) / 100;
    const maxConsecutiveStops = riskAmount > 0 ? Math.floor(dailyLossCap / riskAmount) : 0;

    return {
      stopPips,
      riskAmount,
      units,
      standardLots,
      marginRequired,
      tp1Profit: riskAmount * rr1,
      tp2Profit: riskAmount * rr2,
      tp3Profit: riskAmount * rr3,
      dailyLossCap,
      maxConsecutiveStops,
    };
  }, [pair, balance, riskPct, leverage, customStopPips, dailyLossLimitPct]);

  const riskLevel =
    riskPct > 3 ? 'High risk' : riskPct > 1.5 ? 'Moderate risk' : 'Conservative';

  const marketExposure = useMemo(() => {
    const groups = { forex: 0, commodities: 0, crypto: 0 };
    markets.forEach((m) => {
      if (m.action !== 'NEUTRAL') groups[m.market] += 1;
    });
    const total = Math.max(1, groups.forex + groups.commodities + groups.crypto);
    return [
      { label: 'Forex Active Signals', count: groups.forex, pct: Math.round((groups.forex / total) * 100) },
      { label: 'Commodities Active Signals', count: groups.commodities, pct: Math.round((groups.commodities / total) * 100) },
      { label: 'Crypto Active Signals', count: groups.crypto, pct: Math.round((groups.crypto / total) * 100) },
    ];
  }, [markets]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
          Risk Management Suite
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Calculate exact position sizes, lot allocations, margin usage, and daily drawdown guardrails before executing any Telegram signal.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Controls */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
            <Calculator className="w-4 h-4 text-sky-500" />
            Position Sizing Inputs
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Market Instrument
            </label>
            <select
              value={symbol}
              onChange={(e) => {
                setSymbol(e.target.value);
                setCustomStopPips('');
              }}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            >
              {markets.map((m) => (
                <option key={m.symbol} value={m.symbol}>
                  {m.symbol} — {m.action} ({formatPrice(m.price, m.decimals)})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Account Balance (USD)
              </label>
              <input
                type="number"
                min={100}
                step={100}
                value={balance}
                onChange={(e) => setBalance(Math.max(0, Number(e.target.value)))}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Risk Per Trade (%)
              </label>
              <input
                type="number"
                min={0.1}
                max={10}
                step={0.1}
                value={riskPct}
                onChange={(e) => setRiskPct(Math.max(0.1, Math.min(20, Number(e.target.value))))}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Stop Distance (pips/pts)
              </label>
              <input
                type="number"
                min={0.5}
                step={0.5}
                placeholder={String(calc.stopPips)}
                value={customStopPips}
                onChange={(e) => setCustomStopPips(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Account Leverage (x)
              </label>
              <select
                value={leverage}
                onChange={(e) => setLeverage(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                <option value={1}>1:1 (Spot)</option>
                <option value={5}>1:5</option>
                <option value={10}>1:10</option>
                <option value={20}>1:20</option>
                <option value={30}>1:30</option>
                <option value={50}>1:50</option>
                <option value={100}>1:100</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-medium text-slate-600 dark:text-slate-400">
                Daily Drawdown Limit
              </span>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {dailyLossLimitPct}% ({formatUsd(calc.dailyLossCap)})
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={10}
              step={0.5}
              value={dailyLossLimitPct}
              onChange={(e) => setDailyLossLimitPct(Number(e.target.value))}
              className="w-full accent-sky-500"
            />
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400">Risk Profile</span>
            <span
              className={`font-semibold ${
                riskPct > 3
                  ? 'text-rose-600 dark:text-rose-400'
                  : riskPct > 1.5
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {riskLevel} · {calc.maxConsecutiveStops} stop-outs before daily halt
            </span>
          </div>
        </div>

        {/* Outputs */}
        <div className="lg:col-span-7 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Capital at Risk</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                {formatUsd(calc.riskAmount)}
              </p>
              <p className="mt-1 text-xs font-mono tabular-nums text-slate-500">
                {riskPct.toFixed(1)}% of equity
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {pair?.market === 'forex' ? 'Recommended Lot Size' : 'Recommended Units'}
              </p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {pair?.market === 'forex'
                  ? `${calc.standardLots.toFixed(2)} lots`
                  : calc.standardLots.toFixed(3)}
              </p>
              <p className="mt-1 text-xs font-mono tabular-nums text-slate-500">
                {calc.stopPips} pips stop distance
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Est. Margin Required</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {formatUsd(Math.min(balance * 10, calc.marginRequired))}
              </p>
              <p className="mt-1 text-xs font-mono tabular-nums text-slate-500">
                At 1:{leverage} leverage
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
              <TrendingUp className="w-4 h-4 text-emerald-500" />
              Target Reward Projection ({pair?.symbol})
            </div>
            <div className="space-y-3">
              {[
                { label: 'Stop Loss', price: pair?.stopLoss ?? 0, pnl: -calc.riskAmount, barColor: 'bg-rose-500', pct: 32 },
                { label: 'Take Profit 1', price: pair?.tp1 ?? 0, pnl: calc.tp1Profit, barColor: 'bg-emerald-500/80', pct: 52 },
                { label: 'Take Profit 2', price: pair?.tp2 ?? 0, pnl: calc.tp2Profit, barColor: 'bg-emerald-500', pct: 76 },
                { label: 'Take Profit 3', price: pair?.tp3 ?? 0, pnl: calc.tp3Profit, barColor: 'bg-sky-500', pct: 100 },
              ].map((row) => (
                <div key={row.label} className="grid grid-cols-12 items-center gap-3 text-xs">
                  <span className="col-span-3 font-medium text-slate-700 dark:text-slate-300">
                    {row.label}
                  </span>
                  <span className="col-span-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {formatPrice(row.price, pair?.decimals ?? 2)}
                  </span>
                  <div className="col-span-3 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className={`h-full rounded-full ${row.barColor}`} style={{ width: `${row.pct}%` }} />
                  </div>
                  <span
                    className={`col-span-3 text-right font-mono font-semibold tabular-nums ${
                      row.pnl < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {row.pnl >= 0 ? `+${formatUsd(row.pnl)}` : formatUsd(row.pnl)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
              <ShieldAlert className="w-4 h-4 text-amber-500" />
              Active Market Signal Concentration
            </div>
            <div className="space-y-3">
              {marketExposure.map((item) => (
                <div key={item.label}>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-600 dark:text-slate-400">{item.label}</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {item.count} pairs · {item.pct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full rounded-full bg-sky-500" style={{ width: `${item.pct}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
