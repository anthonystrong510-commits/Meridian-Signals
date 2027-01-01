import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertRule,
  BillingCycle,
  BotConfig,
  MarketCategory,
  PaymentGateway,
  PaymentRecord,
  PushCampaign,
  SignalRecord,
  SoundPreset,
  SubscriptionPlan,
  UserProfile,
} from '../types/trading';
import { DEFAULT_SIGNAL_TEMPLATE } from './formatters';
import { db, handleFirestoreError, OperationType } from './firebase';

function tsToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string
): Promise<UserProfile> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: data.uid,
        email: data.email,
        displayName: data.displayName || displayName,
        telegramChatId: data.telegramChatId || '',
        plan: (data.plan as SubscriptionPlan) || 'free',
        notificationsEnabled: Boolean(data.notificationsEnabled),
        soundPreset: (data.soundPreset as SoundPreset) || 'chime',
        createdAt: tsToIso(data.createdAt),
        updatedAt: tsToIso(data.updatedAt),
      };
    }

    const cleanName = (displayName || email.split('@')[0] || 'Trader').slice(0, 80);
    await setDoc(ref, {
      uid,
      email: email.slice(0, 160),
      displayName: cleanName,
      telegramChatId: '',
      plan: 'free',
      notificationsEnabled: true,
      soundPreset: 'chime',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return {
      uid,
      email: email.slice(0, 160),
      displayName: cleanName,
      telegramChatId: '',
      plan: 'free',
      notificationsEnabled: true,
      soundPreset: 'chime',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: {
    displayName?: string;
    telegramChatId?: string;
    notificationsEnabled?: boolean;
    soundPreset?: SoundPreset;
  }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) payload.displayName = updates.displayName.slice(0, 80);
    if (updates.telegramChatId !== undefined) payload.telegramChatId = updates.telegramChatId.trim().slice(0, 64);
    if (updates.notificationsEnabled !== undefined) payload.notificationsEnabled = updates.notificationsEnabled;
    if (updates.soundPreset !== undefined) payload.soundPreset = updates.soundPreset;
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function adminUpdateUserPlan(uid: string, plan: SubscriptionPlan): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      plan,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listAllUsersAdmin(): Promise<UserProfile[]> {
  const path = 'users';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        uid: data.uid,
        email: data.email,
        displayName: data.displayName || '',
        telegramChatId: data.telegramChatId || '',
        plan: (data.plan as SubscriptionPlan) || 'free',
        notificationsEnabled: Boolean(data.notificationsEnabled),
        soundPreset: (data.soundPreset as SoundPreset) || 'chime',
        createdAt: tsToIso(data.createdAt),
        updatedAt: tsToIso(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function loadBotConfigAdmin(): Promise<BotConfig> {
  const path = 'bot_config/telegram';
  try {
    const snap = await getDoc(doc(db, 'bot_config', 'telegram'));
    if (!snap.exists()) {
      return {
        botToken: '',
        defaultChatId: '',
        vipChatId: '',
        webhookUrl: '',
        messageTemplate: DEFAULT_SIGNAL_TEMPLATE,
        botUsername: '',
        autoBroadcast: true,
        botConnected: false,
      };
    }
    const d = snap.data();
    return {
      botToken: d.botToken || '',
      defaultChatId: d.defaultChatId || '',
      vipChatId: d.vipChatId || '',
      webhookUrl: d.webhookUrl || '',
      messageTemplate: d.messageTemplate || DEFAULT_SIGNAL_TEMPLATE,
      botUsername: d.botUsername || '',
      autoBroadcast: Boolean(d.autoBroadcast),
      botConnected: Boolean(d.botConnected),
      updatedBy: d.updatedBy,
      updatedAt: tsToIso(d.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveBotConfigAdmin(uid: string, cfg: BotConfig): Promise<void> {
  const path = 'bot_config/telegram';
  try {
    await setDoc(doc(db, 'bot_config', 'telegram'), {
      botToken: cfg.botToken.trim().slice(0, 200),
      defaultChatId: cfg.defaultChatId.trim().slice(0, 64),
      vipChatId: cfg.vipChatId.trim().slice(0, 64),
      webhookUrl: cfg.webhookUrl.trim().slice(0, 300),
      messageTemplate: cfg.messageTemplate.slice(0, 1500),
      botUsername: cfg.botUsername.trim().slice(0, 100),
      autoBroadcast: Boolean(cfg.autoBroadcast),
      botConnected: Boolean(cfg.botConnected),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listSignals(market?: MarketCategory): Promise<SignalRecord[]> {
  const path = 'signals';
  try {
    const constraints = market
      ? [where('market', '==', market), limit(60)]
      : [where('market', 'in', ['forex', 'commodities', 'crypto']), limit(60)];
    const q = query(collection(db, path), ...constraints);
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          symbol: data.symbol,
          displayName: data.displayName,
          market: data.market,
          action: data.action,
          entryPrice: Number(data.entryPrice),
          stopLoss: Number(data.stopLoss),
          tp1: Number(data.tp1),
          tp2: Number(data.tp2),
          tp3: Number(data.tp3),
          riskReward: Number(data.riskReward),
          confidence: Number(data.confidence),
          timeframe: data.timeframe,
          rationale: data.rationale,
          status: data.status,
          pipsResult: Number(data.pipsResult || 0),
          source: data.source,
          createdBy: data.createdBy,
          createdAt: tsToIso(data.createdAt),
          updatedAt: tsToIso(data.updatedAt),
        } as SignalRecord;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSignalAdmin(
  uid: string,
  input: Omit<SignalRecord, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const path = 'signals';
  try {
    const docRef = await addDoc(collection(db, path), {
      symbol: input.symbol.toUpperCase().slice(0, 24),
      displayName: input.displayName.slice(0, 64),
      market: input.market,
      action: input.action,
      entryPrice: Number(input.entryPrice),
      stopLoss: Number(input.stopLoss),
      tp1: Number(input.tp1),
      tp2: Number(input.tp2),
      tp3: Number(input.tp3),
      riskReward: Math.min(100, Math.max(0, Number(input.riskReward))),
      confidence: Math.min(100, Math.max(0, Number(input.confidence))),
      timeframe: input.timeframe,
      rationale: input.rationale.slice(0, 600),
      status: input.status,
      pipsResult: Number(input.pipsResult || 0),
      source: input.source,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateSignalStatusAdmin(
  id: string,
  status: SignalRecord['status'],
  pipsResult: number
): Promise<void> {
  const path = `signals/${id}`;
  try {
    await updateDoc(doc(db, 'signals', id), {
      status,
      pipsResult: Number(pipsResult),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteSignalAdmin(id: string): Promise<void> {
  const path = `signals/${id}`;
  try {
    await deleteDoc(doc(db, 'signals', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function listAlertRules(uid: string, isAdmin = false): Promise<AlertRule[]> {
  const path = 'alert_rules';
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('userId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        userId: data.userId,
        symbol: data.symbol,
        market: data.market,
        condition: data.condition,
        threshold: Number(data.threshold || 0),
        channel: data.channel,
        sound: data.sound,
        enabled: Boolean(data.enabled),
        createdAt: tsToIso(data.createdAt),
        updatedAt: tsToIso(data.updatedAt),
      } as AlertRule;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createAlertRule(
  uid: string,
  input: Omit<AlertRule, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const path = 'alert_rules';
  try {
    const ref = await addDoc(collection(db, path), {
      userId: uid,
      symbol: input.symbol.toUpperCase().slice(0, 24),
      market: input.market,
      condition: input.condition,
      threshold: Number(input.threshold || 0),
      channel: input.channel,
      sound: input.sound,
      enabled: Boolean(input.enabled),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function toggleAlertRule(id: string, enabled: boolean): Promise<void> {
  const path = `alert_rules/${id}`;
  try {
    await updateDoc(doc(db, 'alert_rules', id), {
      enabled,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteAlertRule(id: string): Promise<void> {
  const path = `alert_rules/${id}`;
  try {
    await deleteDoc(doc(db, 'alert_rules', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function listPushCampaigns(): Promise<PushCampaign[]> {
  const path = 'push_campaigns';
  try {
    const q = query(
      collection(db, path),
      where('audience', 'in', ['all', 'premium', 'free']),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: data.title,
        message: data.message,
        market: data.market,
        audience: data.audience,
        urgency: data.urgency,
        sound: data.sound,
        sentCount: Number(data.sentCount || 0),
        createdBy: data.createdBy,
        createdAt: tsToIso(data.createdAt),
      } as PushCampaign;
    });
  } catch (err) {
    // Fallback without orderBy if composite index isn't created yet
    try {
      const fallbackQ = query(
        collection(db, path),
        where('audience', 'in', ['all', 'premium', 'free']),
        limit(30)
      );
      const snap = await getDocs(fallbackQ);
      return snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: data.title,
            message: data.message,
            market: data.market,
            audience: data.audience,
            urgency: data.urgency,
            sound: data.sound,
            sentCount: Number(data.sentCount || 0),
            createdBy: data.createdBy,
            createdAt: tsToIso(data.createdAt),
          } as PushCampaign;
        })
        .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    } catch (innerErr) {
      handleFirestoreError(innerErr, OperationType.LIST, path);
    }
  }
}

export async function createPushCampaignAdmin(
  uid: string,
  input: Omit<PushCampaign, 'id' | 'createdBy' | 'createdAt'>
): Promise<string> {
  const path = 'push_campaigns';
  try {
    const ref = await addDoc(collection(db, path), {
      title: input.title.slice(0, 120),
      message: input.message.slice(0, 500),
      market: input.market,
      audience: input.audience,
      urgency: input.urgency,
      sound: input.sound,
      sentCount: Math.max(0, Number(input.sentCount || 0)),
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listPayments(uid: string, isAdmin = false): Promise<PaymentRecord[]> {
  const path = 'payments';
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('userId', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: data.userId,
          userEmail: data.userEmail,
          plan: data.plan,
          billingCycle: data.billingCycle,
          amountUsd: Number(data.amountUsd),
          gateway: data.gateway,
          status: data.status,
          referenceId: data.referenceId,
          createdAt: tsToIso(data.createdAt),
          updatedAt: tsToIso(data.updatedAt),
        } as PaymentRecord;
      })
      .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createPaymentIntentRecord(
  userId: string,
  userEmail: string,
  plan: 'pro' | 'institutional',
  billingCycle: BillingCycle,
  amountUsd: number,
  gateway: PaymentGateway,
  referenceId: string
): Promise<string> {
  const path = 'payments';
  try {
    const ref = await addDoc(collection(db, path), {
      userId,
      userEmail: userEmail.slice(0, 160),
      plan,
      billingCycle,
      amountUsd: Number(amountUsd),
      gateway,
      status: 'pending',
      referenceId: referenceId.slice(0, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function adminUpdatePaymentStatus(
  id: string,
  status: PaymentRecord['status']
): Promise<void> {
  const path = `payments/${id}`;
  try {
    await updateDoc(doc(db, 'payments', id), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
