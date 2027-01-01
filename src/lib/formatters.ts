import { MarketCategory, MarketInstrument, SignalRecord } from '../types/trading';

export function formatPrice(price: number, decimals = 2): string {
  if (!Number.isFinite(price)) return '—';
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatSignedPct(pct: number): string {
  if (!Number.isFinite(pct)) return '0.00%';
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

export function formatUsd(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function marketLabel(market: MarketCategory): string {
  if (market === 'forex') return 'Forex';
  if (market === 'commodities') return 'Commodities';
  return 'Crypto';
}

export function formatTelegramSignalMessage(
  item: MarketInstrument | SignalRecord,
  decimals = 4,
  customTemplate?: string
): string {
  const isInstrument = 'price' in item;
  const action = item.action;
  const arrow = action === 'BUY' ? 'LONG / BUY' : action === 'SELL' ? 'SHORT / SELL' : 'NEUTRAL / WAIT';
  const symbol = item.symbol;
  const entry = formatPrice(item.entryPrice, decimals);
  const sl = formatPrice(item.stopLoss, decimals);
  const tp1 = formatPrice(item.tp1, decimals);
  const tp2 = formatPrice(item.tp2, decimals);
  const tp3 = formatPrice(item.tp3, decimals);
  const confidence = `${Math.round(item.confidence)}%`;
  const rr = `1:${item.riskReward.toFixed(2)}`;
  const market = marketLabel(item.market);
  const rationale = item.rationale;
  const tf = isInstrument ? '1H / 4H' : item.timeframe;

  if (customTemplate && customTemplate.trim().length > 0) {
    return customTemplate
      .replaceAll('{{ACTION}}', arrow)
      .replaceAll('{{SYMBOL}}', symbol)
      .replaceAll('{{MARKET}}', market)
      .replaceAll('{{ENTRY}}', entry)
      .replaceAll('{{SL}}', sl)
      .replaceAll('{{TP1}}', tp1)
      .replaceAll('{{TP2}}', tp2)
      .replaceAll('{{TP3}}', tp3)
      .replaceAll('{{RR}}', rr)
      .replaceAll('{{CONFIDENCE}}', confidence)
      .replaceAll('{{TIMEFRAME}}', tf)
      .replaceAll('{{RATIONALE}}', rationale);
  }

  return [
    `MERIDIAN SIGNAL — ${symbol} (${market})`,
    `Direction: ${arrow}`,
    `Timeframe: ${tf} | Confidence: ${confidence}`,
    ``,
    `Entry Zone: ${entry}`,
    `Stop Loss: ${sl}`,
    `TP 1: ${tp1}`,
    `TP 2: ${tp2}`,
    `TP 3: ${tp3}`,
    `Risk/Reward: ${rr}`,
    ``,
    `Analysis: ${rationale}`,
  ].join('\n');
}

export const DEFAULT_SIGNAL_TEMPLATE = [
  'MERIDIAN SIGNAL — {{SYMBOL}} ({{MARKET}})',
  'Direction: {{ACTION}}',
  'Timeframe: {{TIMEFRAME}} | Confidence: {{CONFIDENCE}}',
  '',
  'Entry Zone: {{ENTRY}}',
  'Stop Loss: {{SL}}',
  'TP 1: {{TP1}}',
  'TP 2: {{TP2}}',
  'TP 3: {{TP3}}',
  'Risk/Reward: {{RR}}',
  '',
  'Analysis: {{RATIONALE}}',
].join('\n');

export function timeAgo(iso?: string): string {
  if (!iso) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}
