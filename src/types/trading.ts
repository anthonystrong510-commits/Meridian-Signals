export type MarketCategory = 'forex' | 'commodities' | 'crypto';
export type SignalAction = 'BUY' | 'SELL' | 'NEUTRAL';
export type Timeframe = '15m' | '1H' | '4H' | '1D';
export type SubscriptionPlan = 'free' | 'pro' | 'institutional';
export type BillingCycle = 'monthly' | 'quarterly' | 'annual';
export type PaymentGateway = 'stripe' | 'paypal' | 'crypto';
export type SoundPreset = 'chime' | 'ping' | 'pulse' | 'silent';

export interface CandlePoint {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TimeframeBias {
  timeframe: Timeframe;
  action: SignalAction;
  rsi: number;
  macdSignal: 'Bullish' | 'Bearish' | 'Flat';
  emaTrend: 'Above EMA50' | 'Below EMA50' | 'Crossing';
  strength: number;
}

export interface MarketInstrument {
  symbol: string;
  displayName: string;
  market: MarketCategory;
  price: number;
  previousClose: number;
  changePct: number;
  high24h: number;
  low24h: number;
  spread: number;
  pipSize: number;
  contractSize: number;
  decimals: number;
  action: SignalAction;
  confidence: number;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskReward: number;
  rsi: number;
  macd: number;
  macdSignal: number;
  ema20: number;
  ema50: number;
  ema200: number;
  atr: number;
  pivot: number;
  support1: number;
  resistance1: number;
  winRate30d: number;
  orderFlowImbalance: number;
  volatilityLabel: 'Low' | 'Moderate' | 'Elevated' | 'High';
  rationale: string;
  dataSource: 'live' | 'stream';
  updatedAt: string;
  candles: CandlePoint[];
  multiTimeframe: TimeframeBias[];
}

export interface SignalRecord {
  id: string;
  symbol: string;
  displayName: string;
  market: MarketCategory;
  action: SignalAction;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskReward: number;
  confidence: number;
  timeframe: Timeframe;
  rationale: string;
  status: 'active' | 'hit_tp' | 'stopped' | 'closed';
  pipsResult: number;
  source: 'auto' | 'admin';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  telegramChatId: string;
  plan: SubscriptionPlan;
  notificationsEnabled: boolean;
  soundPreset: SoundPreset;
  createdAt?: string;
  updatedAt?: string;
}

export interface BotConfig {
  botToken: string;
  defaultChatId: string;
  vipChatId: string;
  webhookUrl: string;
  messageTemplate: string;
  botUsername: string;
  autoBroadcast: boolean;
  botConnected: boolean;
  updatedBy?: string;
  updatedAt?: string;
}

export interface AlertRule {
  id: string;
  userId: string;
  symbol: string;
  market: MarketCategory;
  condition: 'any_signal' | 'high_confidence' | 'rsi_extreme' | 'price_cross';
  threshold: number;
  channel: 'push' | 'telegram' | 'both';
  sound: SoundPreset;
  enabled: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface PushCampaign {
  id: string;
  title: string;
  message: string;
  market: 'all' | MarketCategory;
  audience: 'all' | 'premium' | 'free';
  urgency: 'standard' | 'urgent';
  sound: SoundPreset;
  sentCount: number;
  createdBy: string;
  createdAt?: string;
}

export interface PaymentRecord {
  id: string;
  userId: string;
  userEmail: string;
  plan: 'pro' | 'institutional';
  billingCycle: BillingCycle;
  amountUsd: number;
  gateway: PaymentGateway;
  status: 'pending' | 'completed' | 'failed' | 'refunded';
  referenceId: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ToastNotification {
  id: string;
  title: string;
  body: string;
  market?: MarketCategory;
  action?: SignalAction;
  urgency?: 'standard' | 'urgent';
  timestamp: string;
}
