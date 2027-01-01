import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import firebaseConfig from '../../firebase-applet-config.json';
import { marketEngine } from './marketEngine.ts';
import type { MarketCategory, PaymentGateway, BillingCycle } from '../types/trading.ts';

function resolveFirebaseWebApiKey(): string {
  return (
    process.env.FIREBASE_WEB_API_KEY ||
    process.env.VITE_FIREBASE_API_KEY ||
    firebaseConfig.apiKey ||
    ''
  );
}

const ADMIN_EMAIL = 'muokltd@gmail.com';

interface RuntimeTelegramConfig {
  botToken: string;
  defaultChatId: string;
  vipChatId: string;
  webhookUrl: string;
  webhookSecret: string;
  botUsername: string;
  botConnected: boolean;
}

const telegramConfig: RuntimeTelegramConfig = {
  botToken: process.env.TELEGRAM_BOT_TOKEN || '',
  defaultChatId: process.env.TELEGRAM_DEFAULT_CHAT_ID || '',
  vipChatId: process.env.TELEGRAM_VIP_CHAT_ID || '',
  webhookUrl: '',
  webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || '',
  botUsername: '',
  botConnected: Boolean(process.env.TELEGRAM_BOT_TOKEN),
};

function maskToken(token: string): string {
  if (!token) return '';
  if (token.length <= 10) return '••••••••';
  return `${token.slice(0, 6)}••••••${token.slice(-4)}`;
}

const PLAN_PRICING: Record<'pro' | 'institutional', Record<BillingCycle, number>> = {
  pro: { monthly: 49, quarterly: 129, annual: 449 },
  institutional: { monthly: 149, quarterly: 399, annual: 1390 },
};

interface VerifiedUser {
  uid: string;
  email: string;
  email_verified: boolean;
}

interface AuthedRequest extends Request {
  user?: VerifiedUser;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedUser | null> {
  const apiKey = resolveFirebaseWebApiKey();
  if (!apiKey) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: controller.signal,
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const u = json.users?.[0];
    if (!u?.localId || !u?.email) return null;
    return {
      uid: u.localId,
      email: u.email,
      email_verified: Boolean(u.emailVerified),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function asyncRoute(
  handler: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req as AuthedRequest, res, next)).catch(next);
  };
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Authentication token missing.' });
      return;
    }
    const decoded = await verifyFirebaseIdToken(token);
    if (!decoded) {
      res.status(401).json({ error: 'Invalid or expired sign-in token.' });
      return;
    }
    req.user = decoded;
    next();
  } catch (err) {
    next(err);
  }
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  Promise.resolve(
    requireAuth(req, res, () => {
      if (!req.user || req.user.email_verified !== true || req.user.email !== ADMIN_EMAIL) {
        res.status(403).json({ error: 'Administrator privileges required.' });
        return;
      }
      next();
    })
  ).catch(next);
}

const TELEGRAM_TOKEN_PATTERN = /^[0-9]{5,16}:[A-Za-z0-9_-]{20,100}$/;

async function callTelegramApi(
  token: string,
  method: string,
  body?: Record<string, unknown>,
  timeoutMs = 4500
): Promise<{ ok: boolean; result?: unknown; description?: string }> {
  const cleanToken = token.trim();
  if (!TELEGRAM_TOKEN_PATTERN.test(cleanToken)) {
    return { ok: false, description: 'Invalid Telegram Bot Token format. Expected format: 123456789:ABC...' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Keep ':' unencoded inside Telegram bot tokens; Telegram rejects %3A with 404/401
    const res = await fetch(`https://api.telegram.org/bot${cleanToken}/${method}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    if (!text) {
      return { ok: res.ok, description: res.ok ? undefined : `Telegram HTTP ${res.status}` };
    }
    try {
      const json = JSON.parse(text) as { ok: boolean; result?: unknown; description?: string };
      return json;
    } catch {
      return { ok: false, description: `Telegram returned non-JSON response (HTTP ${res.status}).` };
    }
  } catch (err) {
    return { ok: false, description: err instanceof Error ? err.message : 'Telegram network error' };
  } finally {
    clearTimeout(timeout);
  }
}

type InlineButton = { text: string; callback_data: string };

function actionTag(action: string): string {
  if (action === 'BUY') return 'BUY';
  if (action === 'SELL') return 'SELL';
  return 'HOLD';
}

function pairButton(symbol: string, action: string): InlineButton {
  return {
    text: `${symbol} · ${actionTag(action)}`,
    callback_data: `sig:${symbol}`,
  };
}

function chunkButtons(items: InlineButton[], size = 2): InlineButton[][] {
  const rows: InlineButton[][] = [];
  for (let i = 0; i < items.length; i += size) {
    rows.push(items.slice(i, i + size));
  }
  return rows;
}

function buildAllPairsKeyboard(): { inline_keyboard: InlineButton[][] } {
  const all = marketEngine.getAllMarkets();
  const rows = chunkButtons(
    all.map((m) => pairButton(m.symbol, m.action)),
    2
  );
  rows.push([
    { text: 'Forex', callback_data: 'menu:forex' },
    { text: 'Commodities', callback_data: 'menu:commodities' },
    { text: 'Crypto', callback_data: 'menu:crypto' },
  ]);
  rows.push([
    { text: 'Live Summary', callback_data: 'menu:summary' },
    { text: 'Main Menu', callback_data: 'menu:home' },
  ]);
  return { inline_keyboard: rows };
}

function buildCategoryKeyboard(category: MarketCategory): { inline_keyboard: InlineButton[][] } {
  const pairs = marketEngine.getAllMarkets(category);
  const rows = chunkButtons(
    pairs.map((m) => pairButton(m.symbol, m.action)),
    2
  );
  const others: InlineButton[] = [];
  if (category !== 'forex') others.push({ text: 'Forex', callback_data: 'menu:forex' });
  if (category !== 'commodities') others.push({ text: 'Commodities', callback_data: 'menu:commodities' });
  if (category !== 'crypto') others.push({ text: 'Crypto', callback_data: 'menu:crypto' });
  rows.push(others);
  rows.push([
    { text: 'All 18 Pairs', callback_data: 'menu:all' },
    { text: 'Live Summary', callback_data: 'menu:summary' },
  ]);
  return { inline_keyboard: rows };
}

function buildHomeKeyboard(): { inline_keyboard: InlineButton[][] } {
  const all = marketEngine.getAllMarkets();
  const fxCount = all.filter((m) => m.market === 'forex').length;
  const cmCount = all.filter((m) => m.market === 'commodities').length;
  const crCount = all.filter((m) => m.market === 'crypto').length;

  return {
    inline_keyboard: [
      [
        { text: `Forex (${fxCount})`, callback_data: 'menu:forex' },
        { text: `Commodities (${cmCount})`, callback_data: 'menu:commodities' },
      ],
      [
        { text: `Crypto (${crCount})`, callback_data: 'menu:crypto' },
        { text: `All ${all.length} Pairs`, callback_data: 'menu:all' },
      ],
      [
        { text: 'Live Summary', callback_data: 'menu:summary' },
        { text: 'Refresh Menu', callback_data: 'menu:home' },
      ],
    ],
  };
}

function buildSignalKeyboard(symbol: string, market: MarketCategory): { inline_keyboard: InlineButton[][] } {
  const marketLabel = market === 'forex' ? 'Forex' : market === 'commodities' ? 'Commodities' : 'Crypto';
  return {
    inline_keyboard: [
      [
        { text: `Refresh ${symbol}`, callback_data: `sig:${symbol}` },
        { text: `${marketLabel} Pairs`, callback_data: `menu:${market}` },
      ],
      [
        { text: 'Forex', callback_data: 'menu:forex' },
        { text: 'Commodities', callback_data: 'menu:commodities' },
        { text: 'Crypto', callback_data: 'menu:crypto' },
      ],
      [
        { text: 'All 18 Pairs', callback_data: 'menu:all' },
        { text: 'Main Menu', callback_data: 'menu:home' },
      ],
    ],
  };
}

function buildHomeText(): string {
  const all = marketEngine.getAllMarkets();
  const buy = all.filter((m) => m.action === 'BUY').length;
  const sell = all.filter((m) => m.action === 'SELL').length;
  const hold = all.length - buy - sell;
  return [
    'MERIDIAN SIGNAL DESK',
    `Live Bias: ${buy} BUY | ${sell} SELL | ${hold} HOLD`,
    '',
    'Choose a market category or tap All 18 Pairs to receive real-time Entry, Stop Loss, and Take Profit levels:',
  ].join('\n');
}

function buildCategoryText(category: MarketCategory): string {
  const label = category === 'forex' ? 'FOREX' : category === 'commodities' ? 'COMMODITIES' : 'CRYPTO';
  const pairs = marketEngine.getAllMarkets(category);
  const buy = pairs.filter((m) => m.action === 'BUY').length;
  const sell = pairs.filter((m) => m.action === 'SELL').length;
  return [
    `MERIDIAN — ${label} MARKETS (${pairs.length} Pairs)`,
    `Active Bias: ${buy} BUY | ${sell} SELL`,
    '',
    'Tap any pair button below for a real-time BUY / SELL setup:',
  ].join('\n');
}

function buildSummaryText(): string {
  const groups: Array<{ key: MarketCategory; label: string }> = [
    { key: 'forex', label: 'FOREX' },
    { key: 'commodities', label: 'COMMODITIES' },
    { key: 'crypto', label: 'CRYPTO' },
  ];
  const lines: string[] = ['MERIDIAN — LIVE MARKET SUMMARY', ''];
  for (const g of groups) {
    lines.push(g.label);
    const pairs = marketEngine.getAllMarkets(g.key);
    for (const p of pairs) {
      lines.push(`${p.symbol}: ${p.price.toFixed(p.decimals)} | ${p.action} (${p.confidence}%)`);
    }
    lines.push('');
  }
  lines.push('Tap any button below to open full levels:');
  return lines.join('\n');
}

function buildSignalText(symbol: string): { text: string; market: MarketCategory } | null {
  const inst = marketEngine.getInstrument(symbol);
  if (!inst) return null;
  const text = [
    `MERIDIAN SIGNAL — ${inst.symbol} (${inst.market.toUpperCase()})`,
    `Direction: ${inst.action} | Confidence: ${inst.confidence}%`,
    `Price: ${inst.price.toFixed(inst.decimals)}`,
    '',
    `Entry Zone: ${inst.entryPrice.toFixed(inst.decimals)}`,
    `Stop Loss: ${inst.stopLoss.toFixed(inst.decimals)}`,
    `TP 1: ${inst.tp1.toFixed(inst.decimals)}`,
    `TP 2: ${inst.tp2.toFixed(inst.decimals)}`,
    `TP 3: ${inst.tp3.toFixed(inst.decimals)}`,
    `Risk/Reward: 1:${inst.riskReward.toFixed(2)}`,
    '',
    `RSI(14): ${inst.rsi.toFixed(1)} | ATR: ${inst.atr.toFixed(inst.decimals)}`,
    `Analysis: ${inst.rationale}`,
  ].join('\n');
  return { text, market: inst.market };
}

async function editOrSendTelegramMessage(
  token: string,
  chatId: string | number,
  messageId: number | undefined,
  text: string,
  replyMarkup: { inline_keyboard: InlineButton[][] }
) {
  if (messageId) {
    const edited = await callTelegramApi(token, 'editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text,
      reply_markup: replyMarkup,
    });
    if (edited.ok) return edited;
  }
  return callTelegramApi(token, 'sendMessage', {
    chat_id: chatId,
    text,
    reply_markup: replyMarkup,
  });
}

const TELEGRAM_SECRET_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

function normalizeTelegramWebhookSecret(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (TELEGRAM_SECRET_PATTERN.test(trimmed)) return trimmed;
  // Deterministically derive a Telegram-safe secret ([A-Za-z0-9_-], 43 chars) when env value contains disallowed characters
  return crypto.createHash('sha256').update(trimmed).digest('base64url');
}

function verifyWebhookSecret(provided: string | undefined, expected: string): boolean {
  if (!expected) return true;
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const TelegramConfigSchema = z.object({
  botToken: z.string().max(200).optional(),
  defaultChatId: z.string().max(64).optional(),
  vipChatId: z.string().max(64).optional(),
  webhookUrl: z.string().max(300).optional(),
});

const TelegramBroadcastSchema = z.object({
  text: z.string().min(1).max(4000),
  target: z.enum(['default', 'vip', 'both', 'custom']).default('default'),
  chatId: z.string().max(64).optional(),
  includeMarketButtons: z.boolean().default(true),
  symbol: z.string().max(24).optional(),
  botToken: z.string().max(200).optional(),
  defaultChatId: z.string().max(64).optional(),
  vipChatId: z.string().max(64).optional(),
});

const SendUserSignalSchema = z.object({
  chatId: z.string().min(2).max(64),
  symbol: z.string().min(2).max(24),
});

const CreateCheckoutSchema = z.object({
  plan: z.enum(['pro', 'institutional']),
  billingCycle: z.enum(['monthly', 'quarterly', 'annual']),
  gateway: z.enum(['stripe', 'paypal', 'crypto']),
});

function resolveAdminToken(bodyToken?: unknown): string {
  if (typeof bodyToken === 'string' && bodyToken.trim().length > 0) {
    return bodyToken.trim();
  }
  return process.env.TELEGRAM_BOT_TOKEN || telegramConfig.botToken;
}

function resolveChatTargets(
  target: 'default' | 'vip' | 'both' | 'custom',
  bodyDefault?: unknown,
  bodyVip?: unknown,
  customChat?: string
): string[] {
  const def =
    (typeof bodyDefault === 'string' && bodyDefault.trim()) ||
    process.env.TELEGRAM_DEFAULT_CHAT_ID ||
    telegramConfig.defaultChatId;
  const vip =
    (typeof bodyVip === 'string' && bodyVip.trim()) ||
    process.env.TELEGRAM_VIP_CHAT_ID ||
    telegramConfig.vipChatId;
  const targets: string[] = [];
  if (target === 'custom' && customChat?.trim()) targets.push(customChat.trim());
  if ((target === 'default' || target === 'both') && def) targets.push(def);
  if ((target === 'vip' || target === 'both') && vip && !targets.includes(vip)) targets.push(vip);
  return targets;
}

export function createApiApp() {
  const app = express();
  const jsonParser = express.json({ limit: '512kb' });
  app.use((req, res, next) => {
    // On Vercel serverless runtimes, req.body may already be parsed before hitting Express
    if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  // Start background ticking on long-running Node servers; serverless runs live ticks on demand
  if (!process.env.VERCEL) {
    marketEngine.start();
  }

  // ---- Health ----
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      runtime: process.env.VERCEL ? 'vercel-serverless' : 'node',
      timestamp: new Date().toISOString(),
    });
  });

  // ---- Real-Time Market Endpoints ----
  app.get('/api/markets', (req, res) => {
    const market = req.query.market;
    const validMarket =
      market === 'forex' || market === 'commodities' || market === 'crypto'
        ? (market as MarketCategory)
        : undefined;
    if (process.env.VERCEL) {
      marketEngine.stepLocalTick();
    }
    res.json({ markets: marketEngine.getAllMarkets(validMarket) });
  });

  app.get('/api/markets/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    res.write(`data: ${JSON.stringify({ markets: marketEngine.getAllMarkets() })}\n\n`);

    // On Vercel serverless, send one snapshot cleanly so the client polls without hitting gateway timeouts
    if (process.env.VERCEL) {
      res.end();
      return;
    }

    const unsubscribe = marketEngine.subscribe((markets) => {
      try {
        res.write(`data: ${JSON.stringify({ markets })}\n\n`);
      } catch {
        unsubscribe();
      }
    });

    req.on('close', () => {
      unsubscribe();
      res.end();
    });
  });

  app.get('/api/markets/:symbol/signal', (req, res) => {
    const item = marketEngine.getInstrument(req.params.symbol);
    if (!item) {
      res.status(404).json({ error: 'Market instrument not found.' });
      return;
    }
    res.json({ instrument: item });
  });

  // ---- Telegram Bot Proxy (Admin Secured) ----
  app.get('/api/telegram/status', requireAdmin, (_req, res) => {
    const activeToken = process.env.TELEGRAM_BOT_TOKEN || telegramConfig.botToken;
    res.json({
      configured: Boolean(activeToken),
      tokenPreview: maskToken(activeToken),
      defaultChatId: process.env.TELEGRAM_DEFAULT_CHAT_ID || telegramConfig.defaultChatId,
      vipChatId: process.env.TELEGRAM_VIP_CHAT_ID || telegramConfig.vipChatId,
      webhookUrl: telegramConfig.webhookUrl,
      botUsername: telegramConfig.botUsername,
      botConnected: Boolean(activeToken && telegramConfig.botConnected),
      envManaged: Boolean(process.env.TELEGRAM_BOT_TOKEN),
      serverless: Boolean(process.env.VERCEL),
    });
  });

  app.post('/api/telegram/config', requireAdmin, asyncRoute(async (req, res) => {
    const parsed = TelegramConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Telegram configuration payload.' });
      return;
    }
    const { botToken, defaultChatId, vipChatId, webhookUrl } = parsed.data;
    if (botToken !== undefined && botToken.trim() !== '') {
      telegramConfig.botToken = botToken.trim();
    }
    if (defaultChatId !== undefined) telegramConfig.defaultChatId = defaultChatId.trim();
    if (vipChatId !== undefined) telegramConfig.vipChatId = vipChatId.trim();
    if (webhookUrl !== undefined) telegramConfig.webhookUrl = webhookUrl.trim();

    const activeToken = resolveAdminToken(botToken);
    let botUsername = telegramConfig.botUsername;
    let botConnected = Boolean(activeToken);

    if (activeToken) {
      const info = await callTelegramApi(activeToken, 'getMe');
      if (info.ok && info.result && typeof info.result === 'object') {
        const resultObj = info.result as { username?: string };
        botUsername = resultObj.username || '';
        botConnected = true;
      } else {
        botConnected = false;
      }
    }

    telegramConfig.botUsername = botUsername;
    telegramConfig.botConnected = botConnected;

    res.json({
      ok: true,
      configured: Boolean(activeToken),
      tokenPreview: maskToken(activeToken),
      botUsername,
      botConnected,
      envManaged: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    });
  }));

  app.post('/api/telegram/test', requireAdmin, asyncRoute(async (req, res) => {
    const candidateToken = resolveAdminToken(req.body?.botToken);
    const targetChatId =
      typeof req.body?.chatId === 'string' && req.body.chatId.trim().length > 0
        ? req.body.chatId.trim()
        : process.env.TELEGRAM_DEFAULT_CHAT_ID || telegramConfig.defaultChatId;

    if (!candidateToken) {
      res.status(400).json({ error: 'Enter a Telegram Bot Token before testing.' });
      return;
    }

    const me = await callTelegramApi(candidateToken, 'getMe');
    if (!me.ok) {
      res.status(400).json({ error: me.description || 'Unable to verify bot token with Telegram.' });
      return;
    }

    const resultObj = (me.result || {}) as { username?: string; first_name?: string };
    telegramConfig.botToken = candidateToken;
    telegramConfig.botUsername = resultObj.username || '';
    telegramConfig.botConnected = true;

    let messageSent = false;
    let sendError = '';
    if (targetChatId) {
      const sendRes = await callTelegramApi(candidateToken, 'sendMessage', {
        chat_id: targetChatId,
        text: `Meridian Signal Desk connected.\nBot: @${resultObj.username || 'bot'}\nAll 18 pairs active across Forex, Commodities, and Crypto. Tap any button below:`,
        reply_markup: buildAllPairsKeyboard(),
      });
      messageSent = sendRes.ok;
      if (!sendRes.ok) {
        sendError = sendRes.description || 'Could not deliver test message to chat ID.';
      }
    }

    res.json({
      ok: true,
      botUsername: resultObj.username || '',
      firstName: resultObj.first_name || '',
      messageSent,
      sendError: sendError || undefined,
    });
  }));

  app.post('/api/telegram/broadcast', requireAdmin, asyncRoute(async (req, res) => {
    const parsed = TelegramBroadcastSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid broadcast payload.' });
      return;
    }
    const { text, target, chatId, includeMarketButtons, symbol, botToken, defaultChatId, vipChatId } =
      parsed.data;
    const activeToken = resolveAdminToken(botToken);
    const targets = resolveChatTargets(target, defaultChatId, vipChatId, chatId);

    if (!activeToken) {
      res.json({
        ok: true,
        delivered: false,
        mode: 'queued',
        message: 'Signal logged locally. Add a Telegram Bot Token in Bot Configuration to dispatch live messages.',
      });
      return;
    }
    if (targets.length === 0) {
      res.status(400).json({ error: 'No target Chat ID configured.' });
      return;
    }

    const replyMarkup = includeMarketButtons
      ? symbol
        ? buildSignalKeyboard(symbol, marketEngine.getInstrument(symbol)?.market || 'forex')
        : buildAllPairsKeyboard()
      : undefined;

    const results: Array<{ chatId: string; ok: boolean; error?: string }> = [];
    for (const id of targets) {
      const apiRes = await callTelegramApi(activeToken, 'sendMessage', {
        chat_id: id,
        text,
        reply_markup: replyMarkup,
      });
      results.push({ chatId: id, ok: apiRes.ok, error: apiRes.description });
    }

    const deliveredCount = results.filter((r) => r.ok).length;
    res.json({
      ok: deliveredCount > 0,
      delivered: deliveredCount > 0,
      deliveredCount,
      results,
      mode: 'live',
    });
  }));

  app.post('/api/telegram/set-webhook', requireAdmin, asyncRoute(async (req, res) => {
    const url = typeof req.body?.webhookUrl === 'string' ? req.body.webhookUrl.trim() : '';
    if (!url || !url.startsWith('https://')) {
      res.status(400).json({ error: 'Webhook URL must use HTTPS.' });
      return;
    }
    const activeToken = resolveAdminToken(req.body?.botToken);
    if (!activeToken) {
      res.status(400).json({ error: 'Save a Telegram Bot Token first.' });
      return;
    }
    if (!TELEGRAM_TOKEN_PATTERN.test(activeToken.trim())) {
      res.status(400).json({ error: 'Invalid Telegram Bot Token format. Expected format: 123456789:ABC...' });
      return;
    }

    // Store in memory for non-serverless runtimes
    telegramConfig.botToken = activeToken.trim();
    const secretToUse = normalizeTelegramWebhookSecret(
      process.env.TELEGRAM_WEBHOOK_SECRET || telegramConfig.webhookSecret
    );
    const webhookBody: Record<string, unknown> = {
      url,
      allowed_updates: ['message', 'callback_query'],
    };
    if (secretToUse) {
      webhookBody.secret_token = secretToUse;
    }

    const apiRes = await callTelegramApi(activeToken, 'setWebhook', webhookBody, 4500);
    if (!apiRes.ok) {
      res.status(400).json({ error: apiRes.description || 'Failed to register webhook with Telegram.' });
      return;
    }
    telegramConfig.webhookUrl = url;

    const targets = resolveChatTargets('both', req.body?.defaultChatId, req.body?.vipChatId);

    // Run commands registration + initial 18-button menu push in parallel to stay within serverless timeouts
    const commandsTask = callTelegramApi(
      activeToken,
      'setMyCommands',
      {
        commands: [
          { command: 'start', description: 'Open main signal menu' },
          { command: 'all', description: 'Show all 18 market buttons' },
          { command: 'forex', description: 'Show all Forex pairs' },
          { command: 'commodities', description: 'Show all Commodities pairs' },
          { command: 'crypto', description: 'Show all Crypto pairs' },
          { command: 'summary', description: 'Live BUY/SELL summary' },
        ],
      },
      3500
    );

    const allPairsKeyboard = buildAllPairsKeyboard();
    const menuTasks = targets.map((chatId) =>
      callTelegramApi(
        activeToken,
        'sendMessage',
        {
          chat_id: chatId,
          text: 'MERIDIAN SIGNAL DESK — All 18 Market Buttons Ready\n\nTap any pair below to receive live BUY / SELL signals, Entry, Stop Loss, and Take Profit targets:',
          reply_markup: allPairsKeyboard,
        },
        3500
      )
    );

    const [cmdResult, ...menuResults] = await Promise.allSettled([commandsTask, ...menuTasks]);
    const commandsRegistered = cmdResult.status === 'fulfilled' && cmdResult.value.ok;
    const menuDeliveredCount = menuResults.filter(
      (r) => r.status === 'fulfilled' && r.value.ok
    ).length;

    res.json({
      ok: true,
      webhookUrl: url,
      menuDeliveredCount,
      commandsRegistered,
      envManaged: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    });
  }));

  app.post('/api/telegram/send-menu', requireAdmin, asyncRoute(async (req, res) => {
    const activeToken = resolveAdminToken(req.body?.botToken);
    if (!activeToken) {
      res.status(400).json({ error: 'Save a Telegram Bot Token first.' });
      return;
    }
    const mode = req.body?.mode === 'home' ? 'home' : 'all';
    const target =
      req.body?.target === 'vip' ? 'vip' : req.body?.target === 'both' ? 'both' : 'default';
    const targets = resolveChatTargets(target, req.body?.defaultChatId, req.body?.vipChatId);
    if (targets.length === 0) {
      res.status(400).json({ error: 'Configure a Default or VIP Chat ID first.' });
      return;
    }

    const text =
      mode === 'home'
        ? buildHomeText()
        : 'MERIDIAN SIGNAL DESK — All 18 Market Buttons\n\nTap any Forex, Commodities, or Crypto pair for real-time BUY / SELL signals:';
    const replyMarkup = mode === 'home' ? buildHomeKeyboard() : buildAllPairsKeyboard();

    const sendResults = await Promise.allSettled(
      targets.map((chatId) =>
        callTelegramApi(
          activeToken,
          'sendMessage',
          {
            chat_id: chatId,
            text,
            reply_markup: replyMarkup,
          },
          4000
        )
      )
    );
    const deliveredCount = sendResults.filter((r) => r.status === 'fulfilled' && r.value.ok).length;

    res.json({ ok: deliveredCount > 0, deliveredCount });
  }));

  // Public Telegram Bot API webhook endpoint
  app.post('/api/telegram/webhook', asyncRoute(async (req, res) => {
    const expectedSecret = normalizeTelegramWebhookSecret(
      process.env.TELEGRAM_WEBHOOK_SECRET || telegramConfig.webhookSecret
    );
    const providedSecret = req.headers['x-telegram-bot-api-secret-token'];
    const headerStr = Array.isArray(providedSecret) ? providedSecret[0] : providedSecret;
    if (!verifyWebhookSecret(headerStr, expectedSecret)) {
      res.status(401).json({ ok: false });
      return;
    }

    const isServerless = Boolean(process.env.VERCEL);
    if (!isServerless) {
      res.status(200).json({ ok: true });
    }

    const token = process.env.TELEGRAM_BOT_TOKEN || telegramConfig.botToken;
    if (!token) {
      if (isServerless) res.status(200).json({ ok: true });
      return;
    }

    const update = req.body as {
      message?: { chat?: { id?: number | string }; text?: string };
      callback_query?: {
        id?: string;
        data?: string;
        message?: { message_id?: number; chat?: { id?: number | string } };
      };
    };

    try {
      if (update.callback_query?.id && update.callback_query.message?.chat?.id !== undefined) {
        const cb = update.callback_query;
        const chatId = cb.message!.chat!.id!;
        const msgId = cb.message!.message_id;
        const data = typeof cb.data === 'string' ? cb.data : '';

        await callTelegramApi(token, 'answerCallbackQuery', {
          callback_query_id: cb.id,
        });

        if (data === 'menu:home' || data === 'menu:markets') {
          await editOrSendTelegramMessage(token, chatId, msgId, buildHomeText(), buildHomeKeyboard());
        } else if (data === 'menu:all') {
          await editOrSendTelegramMessage(
            token,
            chatId,
            msgId,
            'MERIDIAN — ALL 18 MARKET BUTTONS\n\nTap any pair below for live BUY / SELL signal levels:',
            buildAllPairsKeyboard()
          );
        } else if (data === 'menu:forex' || data === 'menu:commodities' || data === 'menu:crypto') {
          const cat = data.slice('menu:'.length) as MarketCategory;
          await editOrSendTelegramMessage(token, chatId, msgId, buildCategoryText(cat), buildCategoryKeyboard(cat));
        } else if (data === 'menu:summary') {
          await editOrSendTelegramMessage(token, chatId, msgId, buildSummaryText(), buildAllPairsKeyboard());
        } else if (data.startsWith('sig:')) {
          const symbol = data.slice('sig:'.length);
          const payload = buildSignalText(symbol);
          if (payload) {
            await editOrSendTelegramMessage(
              token,
              chatId,
              msgId,
              payload.text,
              buildSignalKeyboard(symbol.toUpperCase(), payload.market)
            );
          } else {
            await editOrSendTelegramMessage(token, chatId, msgId, buildHomeText(), buildAllPairsKeyboard());
          }
        }
        return;
      }

      if (update.message?.chat?.id !== undefined && typeof update.message.text === 'string') {
        const chatId = update.message.chat.id;
        const rawCmd = update.message.text.trim().split(/\s+/)[0].toLowerCase();
        const cmd = rawCmd.split('@')[0];

        if (cmd === '/forex') {
          await callTelegramApi(token, 'sendMessage', {
            chat_id: chatId,
            text: buildCategoryText('forex'),
            reply_markup: buildCategoryKeyboard('forex'),
          });
        } else if (cmd === '/commodities') {
          await callTelegramApi(token, 'sendMessage', {
            chat_id: chatId,
            text: buildCategoryText('commodities'),
            reply_markup: buildCategoryKeyboard('commodities'),
          });
        } else if (cmd === '/crypto') {
          await callTelegramApi(token, 'sendMessage', {
            chat_id: chatId,
            text: buildCategoryText('crypto'),
            reply_markup: buildCategoryKeyboard('crypto'),
          });
        } else if (cmd === '/summary') {
          await callTelegramApi(token, 'sendMessage', {
            chat_id: chatId,
            text: buildSummaryText(),
            reply_markup: buildAllPairsKeyboard(),
          });
        } else if (cmd === '/markets' || cmd === '/menu') {
          await callTelegramApi(token, 'sendMessage', {
            chat_id: chatId,
            text: buildHomeText(),
            reply_markup: buildHomeKeyboard(),
          });
        } else {
          await callTelegramApi(token, 'sendMessage', {
            chat_id: chatId,
            text: 'MERIDIAN SIGNAL DESK — All 18 Market Buttons\n\nTap any Forex, Commodities, or Crypto pair for live BUY / SELL signals:',
            reply_markup: buildAllPairsKeyboard(),
          });
        }
      }
    } catch {
      // Keep webhook resilient
    } finally {
      if (isServerless && !res.headersSent) {
        res.status(200).json({ ok: true });
      }
    }
  }));

  // Subscriber endpoint: send live pair signal directly to user's own chat ID
  app.post('/api/telegram/send-user', requireAuth, asyncRoute(async (req, res) => {
    const parsed = SendUserSignalSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid Telegram Chat ID and market pair are required.' });
      return;
    }
    const inst = marketEngine.getInstrument(parsed.data.symbol);
    if (!inst) {
      res.status(404).json({ error: 'Market pair not found.' });
      return;
    }

    const activeToken = process.env.TELEGRAM_BOT_TOKEN || telegramConfig.botToken;
    if (!activeToken) {
      res.json({
        ok: true,
        delivered: false,
        mode: 'unconfigured',
        message: 'Admin bot token is not connected yet. Copy the formatted signal below for manual use.',
      });
      return;
    }

    const msg = [
      `MERIDIAN SIGNAL — ${inst.symbol} (${inst.market.toUpperCase()})`,
      `Signal: ${inst.action} | Confidence: ${inst.confidence}%`,
      `Entry: ${inst.entryPrice.toFixed(inst.decimals)}`,
      `Stop Loss: ${inst.stopLoss.toFixed(inst.decimals)}`,
      `TP 1: ${inst.tp1.toFixed(inst.decimals)} | TP 2: ${inst.tp2.toFixed(inst.decimals)}`,
      `Risk/Reward: 1:${inst.riskReward.toFixed(2)}`,
      ``,
      inst.rationale,
    ].join('\n');

    const apiRes = await callTelegramApi(activeToken, 'sendMessage', {
      chat_id: parsed.data.chatId.trim(),
      text: msg,
      reply_markup: buildSignalKeyboard(inst.symbol, inst.market),
    });

    if (!apiRes.ok) {
      res.status(400).json({ error: apiRes.description || 'Telegram could not deliver to that Chat ID.' });
      return;
    }
    res.json({ ok: true, delivered: true, mode: 'live' });
  }));

  // ---- Payment Gateways (Premium Subscriptions) ----
  app.get('/api/payments/config', (_req, res) => {
    res.json({
      gateways: {
        stripe: Boolean(process.env.STRIPE_SECRET_KEY),
        paypal: Boolean(process.env.PAYPAL_CLIENT_ID),
        crypto: true,
      },
      cryptoWalletLabel: process.env.CRYPTO_PAY_WALLET_TRC20
        ? process.env.CRYPTO_PAY_WALLET_TRC20
        : 'Configure CRYPTO_PAY_WALLET_TRC20 in server environment',
      pricing: PLAN_PRICING,
    });
  });

  app.post('/api/payments/create-session', requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
    const parsed = CreateCheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid subscription checkout parameters.' });
      return;
    }

    const { plan, billingCycle, gateway } = parsed.data as {
      plan: 'pro' | 'institutional';
      billingCycle: BillingCycle;
      gateway: PaymentGateway;
    };
    const amountUsd = PLAN_PRICING[plan][billingCycle];
    const referenceId = `MSD-${gateway.toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    if (gateway === 'stripe' && process.env.STRIPE_SECRET_KEY) {
      try {
        const origin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
        const form = new URLSearchParams();
        form.set('mode', 'payment');
        form.set('success_url', `${origin}/?checkout=success&ref=${referenceId}`);
        form.set('cancel_url', `${origin}/?checkout=cancelled`);
        form.set('customer_email', req.user?.email || '');
        form.set('client_reference_id', referenceId);
        form.set('line_items[0][quantity]', '1');
        form.set('line_items[0][price_data][currency]', 'usd');
        form.set('line_items[0][price_data][unit_amount]', String(amountUsd * 100));
        form.set(
          'line_items[0][price_data][product_data][name]',
          `Meridian ${plan === 'pro' ? 'Pro Trader' : 'Institutional'} (${billingCycle})`
        );

        const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        });
        const session = (await stripeRes.json()) as { url?: string; id?: string };
        if (stripeRes.ok && session.url) {
          res.json({
            ok: true,
            mode: 'live_redirect',
            gateway,
            referenceId: session.id || referenceId,
            amountUsd,
            checkoutUrl: session.url,
          });
          return;
        }
      } catch {
        // Fall through to pending instructions
      }
    }

    res.json({
      ok: true,
      mode: 'pending_verification',
      gateway,
      referenceId,
      amountUsd,
      instructions:
        gateway === 'crypto'
          ? process.env.CRYPTO_PAY_WALLET_TRC20
            ? `Send exactly $${amountUsd} USDT (TRC-20) to ${process.env.CRYPTO_PAY_WALLET_TRC20} with memo ${referenceId}.`
            : `Order ${referenceId} created for $${amountUsd} USDT (TRC-20). Admin will verify once CRYPTO_PAY_WALLET_TRC20 is set.`
          : gateway === 'paypal'
            ? `Order ${referenceId} registered for $${amountUsd} USD via PayPal Express. Pending admin confirmation until PAYPAL_CLIENT_ID is configured.`
            : `Order ${referenceId} registered for $${amountUsd} USD via Stripe. Pending admin confirmation until STRIPE_SECRET_KEY is configured.`,
    });
  }));

  // Return structured JSON for unmatched API routes instead of HTML
  app.use('/api', (req: Request, res: Response) => {
    res.status(404).json({
      error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Always return structured JSON on unexpected API errors (never plain text/HTML)
  app.use('/api', (err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API Error:', err?.message || err);
    if (!res.headersSent) {
      res.status(500).json({ error: err?.message || 'Internal server error.' });
    }
  });

  return app;
}
