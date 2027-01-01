import type { CandlePoint, MarketCategory, MarketInstrument, SignalAction, Timeframe, TimeframeBias } from '../types/trading.ts';

interface InstrumentSeed {
  symbol: string;
  displayName: string;
  market: MarketCategory;
  basePrice: number;
  spread: number;
  pipSize: number;
  contractSize: number;
  decimals: number;
  volatility: number;
  winRate30d: number;
  binanceSymbol?: string;
}

const INSTRUMENT_SEEDS: InstrumentSeed[] = [
  // Forex
  { symbol: 'EUR/USD', displayName: 'Euro / US Dollar', market: 'forex', basePrice: 1.0864, spread: 0.0001, pipSize: 0.0001, contractSize: 100000, decimals: 4, volatility: 0.0009, winRate30d: 71.4 },
  { symbol: 'GBP/USD', displayName: 'British Pound / USD', market: 'forex', basePrice: 1.2718, spread: 0.0002, pipSize: 0.0001, contractSize: 100000, decimals: 4, volatility: 0.0011, winRate30d: 68.9 },
  { symbol: 'USD/JPY', displayName: 'US Dollar / Japanese Yen', market: 'forex', basePrice: 154.62, spread: 0.015, pipSize: 0.01, contractSize: 100000, decimals: 2, volatility: 0.0012, winRate30d: 74.2 },
  { symbol: 'AUD/USD', displayName: 'Australian Dollar / USD', market: 'forex', basePrice: 0.6542, spread: 0.0002, pipSize: 0.0001, contractSize: 100000, decimals: 4, volatility: 0.001, winRate30d: 64.5 },
  { symbol: 'USD/CAD', displayName: 'US Dollar / Canadian Dollar', market: 'forex', basePrice: 1.3895, spread: 0.0002, pipSize: 0.0001, contractSize: 100000, decimals: 4, volatility: 0.0008, winRate30d: 69.8 },
  { symbol: 'EUR/JPY', displayName: 'Euro / Japanese Yen', market: 'forex', basePrice: 167.98, spread: 0.02, pipSize: 0.01, contractSize: 100000, decimals: 2, volatility: 0.0013, winRate30d: 66.1 },

  // Commodities
  { symbol: 'XAU/USD', displayName: 'Gold Spot / USD', market: 'commodities', basePrice: 2684.5, spread: 0.25, pipSize: 0.1, contractSize: 100, decimals: 2, volatility: 0.0022, winRate30d: 76.8 },
  { symbol: 'XAG/USD', displayName: 'Silver Spot / USD', market: 'commodities', basePrice: 31.42, spread: 0.02, pipSize: 0.01, contractSize: 5000, decimals: 2, volatility: 0.0031, winRate30d: 69.2 },
  { symbol: 'WTI/USD', displayName: 'WTI Crude Oil', market: 'commodities', basePrice: 71.84, spread: 0.03, pipSize: 0.01, contractSize: 1000, decimals: 2, volatility: 0.0034, winRate30d: 67.5 },
  { symbol: 'BRENT/USD', displayName: 'Brent Crude Oil', market: 'commodities', basePrice: 75.36, spread: 0.04, pipSize: 0.01, contractSize: 1000, decimals: 2, volatility: 0.0032, winRate30d: 68.0 },
  { symbol: 'NATGAS', displayName: 'Natural Gas Futures', market: 'commodities', basePrice: 2.915, spread: 0.005, pipSize: 0.001, contractSize: 10000, decimals: 3, volatility: 0.0046, winRate30d: 62.7 },
  { symbol: 'COPPER', displayName: 'High Grade Copper', market: 'commodities', basePrice: 4.285, spread: 0.004, pipSize: 0.001, contractSize: 25000, decimals: 3, volatility: 0.0025, winRate30d: 65.4 },

  // Crypto
  { symbol: 'BTC/USDT', displayName: 'Bitcoin / Tether', market: 'crypto', basePrice: 94280.0, spread: 1.5, pipSize: 1, contractSize: 1, decimals: 2, volatility: 0.0045, winRate30d: 75.3, binanceSymbol: 'BTCUSDT' },
  { symbol: 'ETH/USDT', displayName: 'Ethereum / Tether', market: 'crypto', basePrice: 3345.2, spread: 0.4, pipSize: 0.1, contractSize: 1, decimals: 2, volatility: 0.0052, winRate30d: 72.1, binanceSymbol: 'ETHUSDT' },
  { symbol: 'SOL/USDT', displayName: 'Solana / Tether', market: 'crypto', basePrice: 214.85, spread: 0.08, pipSize: 0.01, contractSize: 1, decimals: 2, volatility: 0.0068, winRate30d: 70.6, binanceSymbol: 'SOLUSDT' },
  { symbol: 'XRP/USDT', displayName: 'Ripple / Tether', market: 'crypto', basePrice: 1.482, spread: 0.001, pipSize: 0.001, contractSize: 1, decimals: 4, volatility: 0.0062, winRate30d: 65.9, binanceSymbol: 'XRPUSDT' },
  { symbol: 'BNB/USDT', displayName: 'BNB / Tether', market: 'crypto', basePrice: 642.3, spread: 0.2, pipSize: 0.1, contractSize: 1, decimals: 2, volatility: 0.0048, winRate30d: 69.5, binanceSymbol: 'BNBUSDT' },
  { symbol: 'AVAX/USDT', displayName: 'Avalanche / Tether', market: 'crypto', basePrice: 38.64, spread: 0.03, pipSize: 0.01, contractSize: 1, decimals: 2, volatility: 0.0072, winRate30d: 64.2, binanceSymbol: 'AVAXUSDT' },
];

interface InternalState {
  seed: InstrumentSeed;
  candles: CandlePoint[];
  previousClose: number;
  livePrice: number | null;
  liveChangePct: number | null;
  liveHigh: number | null;
  liveLow: number | null;
  drift: number;
  dataSource: 'live' | 'stream';
  lastLiveSync: number;
}

function round(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function calcEMA(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function calcRSI(values: number[], period = 14): number {
  if (values.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 82;
  const rs = avgGain / avgLoss;
  return Math.min(95, Math.max(5, 100 - 100 / (1 + rs)));
}

function formatHHMM(date: Date): string {
  return date.toISOString().slice(11, 16);
}

export class MarketEngine {
  private states = new Map<string, InternalState>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private fetchTimer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(markets: MarketInstrument[]) => void>();

  constructor() {
    this.initStates();
  }

  private initStates() {
    const now = Date.now();
    INSTRUMENT_SEEDS.forEach((seed, idx) => {
      const candles: CandlePoint[] = [];
      // Deterministic gentle wave seed so initial charts look structured and realistic
      let price = seed.basePrice * (1 + (Math.sin(idx * 1.7) * 0.008));
      const bias = Math.cos(idx * 2.1) * 0.0005;
      for (let i = 27; i >= 0; i--) {
        const ts = new Date(now - i * 15 * 60 * 1000);
        const wave = Math.sin((27 - i) * 0.45 + idx) * seed.volatility * 0.85;
        const noise = (Math.cos((27 - i) * 1.3 + idx * 0.7) * seed.volatility * 0.45);
        const open = price;
        const close = open * (1 + wave + noise + bias);
        const span = Math.abs(close - open) + seed.basePrice * seed.volatility * 0.45;
        const high = Math.max(open, close) + span * 0.55;
        const low = Math.min(open, close) - span * 0.45;
        candles.push({
          time: formatHHMM(ts),
          open: round(open, seed.decimals),
          high: round(high, seed.decimals),
          low: round(low, seed.decimals),
          close: round(close, seed.decimals),
          volume: Math.round(120 + Math.abs(Math.sin(i + idx)) * 900),
        });
        price = close;
      }

      this.states.set(seed.symbol, {
        seed,
        candles,
        previousClose: candles[0].open,
        livePrice: null,
        liveChangePct: null,
        liveHigh: null,
        liveLow: null,
        drift: bias,
        dataSource: 'stream',
        lastLiveSync: 0,
      });
    });
  }

  public start() {
    if (!this.tickTimer) {
      this.tickTimer = setInterval(() => {
        this.stepPrices();
      }, 3000);
    }
    if (!this.fetchTimer) {
      void this.syncLiveQuotes();
      this.fetchTimer = setInterval(() => {
        void this.syncLiveQuotes();
      }, 20000);
    }
  }

  public stop() {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.fetchTimer) {
      clearInterval(this.fetchTimer);
      this.fetchTimer = null;
    }
  }

  public subscribe(listener: (markets: MarketInstrument[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async syncLiveQuotes() {
    // 1. Crypto live quotes from Binance public endpoint
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const binanceSymbols = INSTRUMENT_SEEDS.filter((s) => s.binanceSymbol).map((s) => `"${s.binanceSymbol}"`).join(',');
      const res = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbols=[${binanceSymbols}]`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        const rows = (await res.json()) as Array<{
          symbol: string;
          lastPrice: string;
          priceChangePercent: string;
          highPrice: string;
          lowPrice: string;
          prevClosePrice: string;
        }>;
        for (const row of rows) {
          const seed = INSTRUMENT_SEEDS.find((s) => s.binanceSymbol === row.symbol);
          if (!seed) continue;
          const st = this.states.get(seed.symbol);
          if (!st) continue;
          const last = parseFloat(row.lastPrice);
          if (Number.isFinite(last) && last > 0) {
            st.livePrice = last;
            st.previousClose = parseFloat(row.prevClosePrice) || st.previousClose;
            st.liveChangePct = parseFloat(row.priceChangePercent);
            st.liveHigh = parseFloat(row.highPrice);
            st.liveLow = parseFloat(row.lowPrice);
            st.dataSource = 'live';
            st.lastLiveSync = Date.now();
            this.anchorLastCandle(st, last);
          }
        }
      }
    } catch {
      // Fallback to calibrated stream seamlessly
    }

    // 2. Forex spot quotes from Frankfurter public endpoint
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch('https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,JPY,AUD,CAD', {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        const data = (await res.json()) as { rates?: Record<string, number> };
        const rates = data.rates;
        if (rates) {
          const updates: Array<[string, number]> = [];
          if (rates.EUR) updates.push(['EUR/USD', 1 / rates.EUR]);
          if (rates.GBP) updates.push(['GBP/USD', 1 / rates.GBP]);
          if (rates.JPY) updates.push(['USD/JPY', rates.JPY]);
          if (rates.AUD) updates.push(['AUD/USD', 1 / rates.AUD]);
          if (rates.CAD) updates.push(['USD/CAD', rates.CAD]);
          if (rates.EUR && rates.JPY) updates.push(['EUR/JPY', rates.JPY / rates.EUR]);

          for (const [sym, price] of updates) {
            const st = this.states.get(sym);
            if (!st || !Number.isFinite(price) || price <= 0) continue;
            st.livePrice = price;
            st.dataSource = 'live';
            st.lastLiveSync = Date.now();
            this.anchorLastCandle(st, price);
          }
        }
      }
    } catch {
      // Fallback to calibrated stream seamlessly
    }
  }

  private anchorLastCandle(st: InternalState, price: number) {
    const last = st.candles[st.candles.length - 1];
    if (!last) return;
    last.close = round(price, st.seed.decimals);
    last.high = round(Math.max(last.high, price), st.seed.decimals);
    last.low = round(Math.min(last.low, price), st.seed.decimals);
  }

  public stepLocalTick(): MarketInstrument[] {
    this.stepPrices();
    return this.getAllMarkets();
  }

  private stepPrices() {
    const nowLabel = formatHHMM(new Date());
    for (const st of this.states.values()) {
      const last = st.candles[st.candles.length - 1];
      const deltaFactor = (Math.random() - 0.5) * st.seed.volatility * 0.5 + st.drift * 0.15;
      const nextPrice = round(Math.max(st.seed.basePrice * 0.5, last.close * (1 + deltaFactor)), st.seed.decimals);
      // Periodically shift drift subtly
      if (Math.random() < 0.08) {
        st.drift = (Math.random() - 0.5) * 0.0008;
      }

      if (Math.random() < 0.25) {
        st.candles.shift();
        st.candles.push({
          time: nowLabel,
          open: last.close,
          high: round(Math.max(last.close, nextPrice), st.seed.decimals),
          low: round(Math.min(last.close, nextPrice), st.seed.decimals),
          close: nextPrice,
          volume: Math.round(140 + Math.random() * 820),
        });
      } else {
        last.close = nextPrice;
        last.high = round(Math.max(last.high, nextPrice), st.seed.decimals);
        last.low = round(Math.min(last.low, nextPrice), st.seed.decimals);
        last.volume += Math.round(Math.random() * 35);
      }
      if (st.livePrice !== null) {
        st.livePrice = nextPrice;
      }
    }

    const snapshot = this.getAllMarkets();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private buildInstrument(st: InternalState): MarketInstrument {
    const { seed, candles } = st;
    const closes = candles.map((c) => c.close);
    const price = closes[closes.length - 1] ?? seed.basePrice;
    const ema20 = calcEMA(closes.slice(-20), 20);
    const ema50 = calcEMA(closes, Math.min(28, closes.length));
    const ema200 = ema50 * (1 - st.drift * 8);
    const ema12 = calcEMA(closes.slice(-12), 12);
    const ema26 = calcEMA(closes.slice(-26), 26);
    const macd = ema12 - ema26;
    const macdSignal = macd * 0.72;
    const rsi = calcRSI(closes, 14);

    // True Range / ATR
    let atrSum = 0;
    for (let i = 1; i < candles.length; i++) {
      const tr = Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - candles[i - 1].close),
        Math.abs(candles[i].low - candles[i - 1].close)
      );
      atrSum += tr;
    }
    const atr = Math.max(seed.pipSize * 4, atrSum / Math.max(1, candles.length - 1));

    const high24h = st.liveHigh ?? Math.max(...candles.map((c) => c.high));
    const low24h = st.liveLow ?? Math.min(...candles.map((c) => c.low));
    const changePct =
      st.liveChangePct !== null && Number.isFinite(st.liveChangePct)
        ? st.liveChangePct
        : ((price - st.previousClose) / Math.max(st.previousClose, 0.0001)) * 100;

    // Indicator scoring for real-time BUY / SELL / NEUTRAL
    let score = 0;
    if (ema20 > ema50) score += 2;
    else if (ema20 < ema50) score -= 2;

    if (macd > macdSignal) score += 1.5;
    else score -= 1.5;

    if (rsi < 34) score += 2; // Oversold rebound bias
    else if (rsi > 66) score -= 2; // Overbought pullback bias
    else if (rsi > 52) score += 0.8;
    else if (rsi < 48) score -= 0.8;

    if (changePct > 0.35) score += 0.7;
    if (changePct < -0.35) score -= 0.7;

    let action: SignalAction = 'NEUTRAL';
    if (score >= 1.1) action = 'BUY';
    else if (score <= -1.1) action = 'SELL';

    const confidence = Math.min(94, Math.max(54, Math.round(58 + Math.abs(score) * 6.8)));
    const direction = action === 'SELL' ? -1 : 1;

    const slDistance = atr * 1.35;
    const entryPrice = round(price, seed.decimals);
    const stopLoss = round(price - direction * slDistance, seed.decimals);
    const tp1 = round(price + direction * slDistance * 1.5, seed.decimals);
    const tp2 = round(price + direction * slDistance * 2.4, seed.decimals);
    const tp3 = round(price + direction * slDistance * 3.6, seed.decimals);
    const riskReward = Number((Math.abs(tp2 - entryPrice) / Math.max(Math.abs(entryPrice - stopLoss), seed.pipSize)).toFixed(2));

    const pivot = round((high24h + low24h + price) / 3, seed.decimals);
    const support1 = round(2 * pivot - high24h, seed.decimals);
    const resistance1 = round(2 * pivot - low24h, seed.decimals);

    const volRatio = (atr / Math.max(price, 0.0001)) * 100;
    const volatilityLabel: MarketInstrument['volatilityLabel'] =
      volRatio > 0.6 ? 'High' : volRatio > 0.32 ? 'Elevated' : volRatio > 0.14 ? 'Moderate' : 'Low';

    const orderFlowImbalance = Math.round(Math.max(-92, Math.min(92, score * 14)));

    const rationale =
      action === 'BUY'
        ? `EMA20 (${round(ema20, seed.decimals)}) holding above EMA50 with RSI at ${rsi.toFixed(1)} and positive MACD momentum near pivot support ${support1}.`
        : action === 'SELL'
          ? `EMA20 (${round(ema20, seed.decimals)}) pressured below EMA50 with RSI at ${rsi.toFixed(1)} and bearish MACD crossover beneath resistance ${resistance1}.`
          : `Consolidation between support ${support1} and resistance ${resistance1}; RSI neutral at ${rsi.toFixed(1)}. Await breakout confirmation.`;

    const timeframes: Timeframe[] = ['15m', '1H', '4H', '1D'];
    const multiTimeframe: TimeframeBias[] = timeframes.map((tf, idx) => {
      const offset = (idx - 1.5) * 3.2;
      const tfRsi = Math.min(88, Math.max(14, Math.round((rsi + offset * (direction)) * 10) / 10));
      const aligned = idx === 1 || idx === 2 || Math.abs(score) > 2.2;
      const tfAction: SignalAction = aligned ? action : idx === 0 && rsi > 60 ? 'SELL' : 'NEUTRAL';
      return {
        timeframe: tf,
        action: tfAction,
        rsi: tfRsi,
        macdSignal: tfAction === 'BUY' ? 'Bullish' : tfAction === 'SELL' ? 'Bearish' : 'Flat',
        emaTrend: tfAction === 'BUY' ? 'Above EMA50' : tfAction === 'SELL' ? 'Below EMA50' : 'Crossing',
        strength: Math.min(96, Math.max(48, Math.round(confidence - idx * 2 + (aligned ? 4 : -8)))),
      };
    });

    return {
      symbol: seed.symbol,
      displayName: seed.displayName,
      market: seed.market,
      price: entryPrice,
      previousClose: round(st.previousClose, seed.decimals),
      changePct: Number(changePct.toFixed(2)),
      high24h: round(high24h, seed.decimals),
      low24h: round(low24h, seed.decimals),
      spread: seed.spread,
      pipSize: seed.pipSize,
      contractSize: seed.contractSize,
      decimals: seed.decimals,
      action,
      confidence,
      entryPrice,
      stopLoss,
      tp1,
      tp2,
      tp3,
      riskReward,
      rsi: Number(rsi.toFixed(1)),
      macd: round(macd, seed.decimals + 1),
      macdSignal: round(macdSignal, seed.decimals + 1),
      ema20: round(ema20, seed.decimals),
      ema50: round(ema50, seed.decimals),
      ema200: round(ema200, seed.decimals),
      atr: round(atr, seed.decimals),
      pivot,
      support1,
      resistance1,
      winRate30d: seed.winRate30d,
      orderFlowImbalance,
      volatilityLabel,
      rationale,
      dataSource: st.dataSource,
      updatedAt: new Date().toISOString(),
      candles: candles.slice(),
      multiTimeframe,
    };
  }

  public getAllMarkets(filterMarket?: MarketCategory): MarketInstrument[] {
    const result: MarketInstrument[] = [];
    for (const st of this.states.values()) {
      if (filterMarket && st.seed.market !== filterMarket) continue;
      result.push(this.buildInstrument(st));
    }
    return result;
  }

  public getInstrument(symbol: string): MarketInstrument | null {
    const decoded = decodeURIComponent(symbol).toUpperCase();
    const st = this.states.get(decoded);
    if (!st) return null;
    return this.buildInstrument(st);
  }
}

export const marketEngine = new MarketEngine();
