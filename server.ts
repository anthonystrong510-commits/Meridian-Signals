import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { z } from 'zod';
import { marketEngine } from './src/server/marketEngine.ts';
import type { MarketCategory, PaymentGateway, BillingCycle } from './src/types/trading.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Read Firebase project ID for verifying Firebase ID tokens (requires NO IAM)
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
let firebaseProjectId = '';
if (fs.existsSync(firebaseConfigPath)) {
  const raw = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as { projectId?: string };
  if (raw.projectId && raw.projectId !== 'remixed-project-id') {
    firebaseProjectId = raw.projectId;
  }
}

const adminApp =
  getApps().length > 0
    ? getApp()
    : firebaseProjectId
      ? initializeApp({ projectId: firebaseProjectId })
      : null;

const ADMIN_EMAIL = 'muokltd@gmail.com';

// Server-side Telegram runtime configuration (populated via env vars or admin panel)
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
  vipChatId: '',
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

// Authoritative server-side pricing table (USD)
const PLAN_PRICING: Record<'pro' | 'institutional', Record<BillingCycle, number>> = {
  pro: {
    monthly: 49,
    quarterly: 129,
    annual: 449,
  },
  institutional: {
    monthly: 149,
    quarterly: 399,
    annual: 1390,
  },
};

interface AuthedRequest extends Request {
  user?: DecodedIdToken;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token || !adminApp) {
    res.status(401).json({ error: 'Authentication service unavailable.' });
    return;
  }
  try {
    const decoded = await getAdminAuth(adminApp).verifyIdToken(token);
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired sign-in token.' });
  }
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  void requireAuth(req, res, () => {
    if (!req.user || req.user.email_verified !== true || req.user.email !== ADMIN_EMAIL) {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    next();
  });
}

async function callTelegramApi(
  token: string,
  method: string,
  body?: Record<string, unknown>
): Promise<{ ok: boolean; result?: unknown; description?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/${method}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const json = (await res.json()) as { ok: boolean; result?: unknown; description?: string };
    return json;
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
  const marketLabel = inst.market.toUpperCase();
  const text = [
    `MERIDIAN SIGNAL — ${inst.symbol} (${marketLabel})`,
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  marketEngine.start();

  // ---- Health ----
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  // ---- Real-Time Market Endpoints ----
  app.get('/api/markets', (req, res) => {
    const market = req.query.market;
    const validMarket =
      market === 'forex' || market === 'commodities' || market === 'crypto'
        ? (market as MarketCategory)
        : undefined;
    res.json({ markets: marketEngine.getAllMarkets(validMarket) });
  });

  app.get('/api/markets/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    // Send initial payload immediately
    res.write(`data: ${JSON.stringify({ markets: marketEngine.getAllMarkets() })}\n\n`);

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
    res.json({
      configured: Boolean(telegramConfig.botToken),
      tokenPreview: maskToken(telegramConfig.botToken),
      defaultChatId: telegramConfig.defaultChatId,
      vipChatId: telegramConfig.vipChatId,
      webhookUrl: telegramConfig.webhookUrl,
      botUsername: telegramConfig.botUsername,
      botConnected: telegramConfig.botConnected,
      envManaged: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    });
  });

  app.post('/api/telegram/config', requireAdmin, async (req, res) => {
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

    let botUsername = telegramConfig.botUsername;
    let botConnected = Boolean(telegramConfig.botToken);

    if (telegramConfig.botToken) {
      const info = await callTelegramApi(telegramConfig.botToken, 'getMe');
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
      configured: Boolean(telegramConfig.botToken),
      tokenPreview: maskToken(telegramConfig.botToken),
      botUsername,
      botConnected,
    });
  });

  app.post('/api/telegram/test', requireAdmin, async (req, res) => {
    const candidateToken =
      typeof req.body?.botToken === 'string' && req.body.botToken.trim().length > 0
        ? req.body.botToken.trim()
        : telegramConfig.botToken;
    const targetChatId =
      typeof req.body?.chatId === 'string' && req.body.chatId.trim().length > 0
        ? req.body.chatId.trim()
        : telegramConfig.defaultChatId;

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
  });

  app.post('/api/telegram/broadcast', requireAdmin, async (req, res) => {
    const parsed = TelegramBroadcastSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid broadcast payload.' });
      return;
    }
    const { text, target, chatId, includeMarketButtons, symbol } = parsed.data;
    const targets: string[] = [];
    if (target === 'custom' && chatId) targets.push(chatId.trim());
    if (target === 'default' && telegramConfig.defaultChatId) targets.push(telegramConfig.defaultChatId);
    if (target === 'vip' && telegramConfig.vipChatId) targets.push(telegramConfig.vipChatId);
    if (target === 'both') {
      if (telegramConfig.defaultChatId) targets.push(telegramConfig.defaultChatId);
      if (telegramConfig.vipChatId && telegramConfig.vipChatId !== telegramConfig.defaultChatId) {
        targets.push(telegramConfig.vipChatId);
      }
    }

    if (!telegramConfig.botToken) {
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
        ? buildSignalKeyboard(
            symbol,
            marketEngine.getInstrument(symbol)?.market || 'forex'
          )
        : buildAllPairsKeyboard()
      : undefined;

    const results: Array<{ chatId: string; ok: boolean; error?: string }> = [];
    for (const id of targets) {
      const apiRes = await callTelegramApi(telegramConfig.botToken, 'sendMessage', {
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
  });

  app.post('/api/telegram/set-webhook', requireAdmin, async (req, res) => {
    const url = typeof req.body?.webhookUrl === 'string' ? req.body.webhookUrl.trim() : '';
    if (!url || !url.startsWith('https://')) {
      res.status(400).json({ error: 'Webhook URL must use HTTPS.' });
      return;
    }
    if (!telegramConfig.botToken) {
      res.status(400).json({ error: 'Save a Telegram Bot Token first.' });
      return;
    }

    if (!telegramConfig.webhookSecret) {
      telegramConfig.webhookSecret = crypto.randomBytes(24).toString('hex');
    }

    const apiRes = await callTelegramApi(telegramConfig.botToken, 'setWebhook', {
      url,
      secret_token: telegramConfig.webhookSecret,
      allowed_updates: ['message', 'callback_query'],
    });
    if (!apiRes.ok) {
      res.status(400).json({ error: apiRes.description || 'Failed to register webhook.' });
      return;
    }
    telegramConfig.webhookUrl = url;

    // Register native Telegram slash-command menu button for instant navigation
    await callTelegramApi(telegramConfig.botToken, 'setMyCommands', {
      commands: [
        { command: 'start', description: 'Open main signal menu' },
        { command: 'all', description: 'Show all 18 market buttons' },
        { command: 'forex', description: 'Show all Forex pairs' },
        { command: 'commodities', description: 'Show all Commodities pairs' },
        { command: 'crypto', description: 'Show all Crypto pairs' },
        { command: 'summary', description: 'Live BUY/SELL summary' },
      ],
    });

    // Push the complete interactive button menu to configured chats immediately
    const targets: string[] = [];
    if (telegramConfig.defaultChatId) targets.push(telegramConfig.defaultChatId);
    if (telegramConfig.vipChatId && telegramConfig.vipChatId !== telegramConfig.defaultChatId) {
      targets.push(telegramConfig.vipChatId);
    }
    let menuDeliveredCount = 0;
    for (const chatId of targets) {
      const sent = await callTelegramApi(telegramConfig.botToken, 'sendMessage', {
        chat_id: chatId,
        text: 'MERIDIAN SIGNAL DESK — All 18 Market Buttons Ready\n\nTap any pair below to receive live BUY / SELL signals, Entry, Stop Loss, and Take Profit targets:',
        reply_markup: buildAllPairsKeyboard(),
      });
      if (sent.ok) menuDeliveredCount += 1;
    }

    res.json({ ok: true, webhookUrl: url, menuDeliveredCount, commandsRegistered: true });
  });

  app.post('/api/telegram/send-menu', requireAdmin, async (req, res) => {
    if (!telegramConfig.botToken) {
      res.status(400).json({ error: 'Save a Telegram Bot Token first.' });
      return;
    }
    const mode = req.body?.mode === 'home' ? 'home' : 'all';
    const target = req.body?.target === 'vip' ? 'vip' : req.body?.target === 'both' ? 'both' : 'default';
    const targets: string[] = [];
    if ((target === 'default' || target === 'both') && telegramConfig.defaultChatId) {
      targets.push(telegramConfig.defaultChatId);
    }
    if ((target === 'vip' || target === 'both') && telegramConfig.vipChatId && !targets.includes(telegramConfig.vipChatId)) {
      targets.push(telegramConfig.vipChatId);
    }
    if (targets.length === 0) {
      res.status(400).json({ error: 'Configure a Default or VIP Chat ID first.' });
      return;
    }

    const text =
      mode === 'home'
        ? buildHomeText()
        : 'MERIDIAN SIGNAL DESK — All 18 Market Buttons\n\nTap any Forex, Commodities, or Crypto pair for real-time BUY / SELL signals:';
    const replyMarkup = mode === 'home' ? buildHomeKeyboard() : buildAllPairsKeyboard();

    let deliveredCount = 0;
    for (const chatId of targets) {
      const sent = await callTelegramApi(telegramConfig.botToken, 'sendMessage', {
        chat_id: chatId,
        text,
        reply_markup: replyMarkup,
      });
      if (sent.ok) deliveredCount += 1;
    }

    res.json({ ok: deliveredCount > 0, deliveredCount });
  });

  // Public Telegram Bot API webhook endpoint (receives slash commands & inline button presses)
  app.post('/api/telegram/webhook', async (req, res) => {
    const providedSecret = req.headers['x-telegram-bot-api-secret-token'];
    const headerStr = Array.isArray(providedSecret) ? providedSecret[0] : providedSecret;
    if (!verifyWebhookSecret(headerStr, telegramConfig.webhookSecret)) {
      res.status(401).json({ ok: false });
      return;
    }

    // Respond 200 promptly so Telegram does not retry on slow edits
    res.status(200).json({ ok: true });

    const token = telegramConfig.botToken;
    if (!token) return;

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
          // /start, /all, or any text displays all 18 market buttons immediately
          await callTelegramApi(token, 'sendMessage', {
            chat_id: chatId,
            text: 'MERIDIAN SIGNAL DESK — All 18 Market Buttons\n\nTap any Forex, Commodities, or Crypto pair for live BUY / SELL signals:',
            reply_markup: buildAllPairsKeyboard(),
          });
        }
      }
    } catch {
      // Keep webhook resilient without crashing request loop
    }
  });

  // Subscriber endpoint: send live pair signal directly to user's own chat ID
  app.post('/api/telegram/send-user', requireAuth, async (req, res) => {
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

    if (!telegramConfig.botToken) {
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

    const apiRes = await callTelegramApi(telegramConfig.botToken, 'sendMessage', {
      chat_id: parsed.data.chatId.trim(),
      text: msg,
      reply_markup: buildSignalKeyboard(inst.symbol, inst.market),
    });

    if (!apiRes.ok) {
      res.status(400).json({ error: apiRes.description || 'Telegram could not deliver to that Chat ID.' });
      return;
    }
    res.json({ ok: true, delivered: true, mode: 'live' });
  });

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

  app.post('/api/payments/create-session', requireAuth, async (req: AuthedRequest, res) => {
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

    // Real Stripe Checkout session when STRIPE_SECRET_KEY is configured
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
        const session = (await stripeRes.json()) as { url?: string; id?: string; error?: { message?: string } };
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
        // Fall through to structured pending checkout instructions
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
  });

  // ---- Static / Vite Middleware ----
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian Signal Desk listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
