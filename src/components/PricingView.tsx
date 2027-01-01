import { useEffect, useState } from 'react';
import { Check, CreditCard, ShieldCheck, Wallet } from 'lucide-react';
import { BillingCycle, PaymentGateway, PaymentRecord, UserProfile } from '../types/trading';
import { formatUsd, timeAgo } from '../lib/formatters';
import { getAuthHeader } from '../lib/firebase';
import { extractApiError, safeReadJson } from '../lib/http';
import { createPaymentIntentRecord } from '../lib/db';

interface PricingViewProps {
  userProfile: UserProfile | null;
  payments: PaymentRecord[];
  onRequireSignIn: () => void;
  onRefreshPayments: () => void;
  onNotify: (title: string, body: string) => void;
}

const PRICING: Record<'pro' | 'institutional', Record<BillingCycle, number>> = {
  pro: { monthly: 49, quarterly: 129, annual: 449 },
  institutional: { monthly: 149, quarterly: 399, annual: 1390 },
};

export function PricingView({
  userProfile,
  payments,
  onRequireSignIn,
  onRefreshPayments,
  onNotify,
}: PricingViewProps) {
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [selectedPlan, setSelectedPlan] = useState<'pro' | 'institutional' | null>(null);
  const [gateway, setGateway] = useState<PaymentGateway>('stripe');
  const [processing, setProcessing] = useState(false);
  const [checkoutResult, setCheckoutResult] = useState<{
    referenceId: string;
    amountUsd: number;
    instructions?: string;
    checkoutUrl?: string;
  } | null>(null);
  const [gatewayConfig, setGatewayConfig] = useState<{
    stripe: boolean;
    paypal: boolean;
    crypto: boolean;
  }>({ stripe: false, paypal: false, crypto: true });

  useEffect(() => {
    fetch('/api/payments/config')
      .then(async (r) => {
        if (!r.ok) return;
        const { data } = await safeReadJson<{
          gateways?: { stripe: boolean; paypal: boolean; crypto: boolean };
        }>(r);
        if (data?.gateways) setGatewayConfig(data.gateways);
      })
      .catch(() => {});
  }, []);

  const handleCheckout = async () => {
    if (!selectedPlan) return;
    if (!userProfile) {
      onRequireSignIn();
      return;
    }
    setProcessing(true);
    setCheckoutResult(null);
    try {
      const headers = await getAuthHeader();
      const res = await fetch('/api/payments/create-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ plan: selectedPlan, billingCycle, gateway }),
      });
      const { data, rawText } = await safeReadJson<{
        ok?: boolean;
        mode?: string;
        referenceId?: string;
        amountUsd?: number;
        instructions?: string;
        checkoutUrl?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data?.referenceId) {
        onNotify(
          'Checkout error',
          extractApiError(res, data, rawText, 'Could not initialize payment session.')
        );
        return;
      }

      await createPaymentIntentRecord(
        userProfile.uid,
        userProfile.email,
        selectedPlan,
        billingCycle,
        data.amountUsd || PRICING[selectedPlan][billingCycle],
        gateway,
        data.referenceId
      );
      onRefreshPayments();

      if (data.checkoutUrl) {
        setCheckoutResult({
          referenceId: data.referenceId,
          amountUsd: data.amountUsd || PRICING[selectedPlan][billingCycle],
          checkoutUrl: data.checkoutUrl,
        });
        onNotify('Checkout ready', 'Stripe payment session created. Continue to complete payment.');
      } else {
        setCheckoutResult({
          referenceId: data.referenceId,
          amountUsd: data.amountUsd || PRICING[selectedPlan][billingCycle],
          instructions: data.instructions,
        });
        onNotify('Order registered', `Reference ${data.referenceId} saved for verification.`);
      }
    } catch {
      onNotify('Network error', 'Failed to reach payment checkout service.');
    } finally {
      setProcessing(false);
    }
  };

  const cycleLabel = (c: BillingCycle) =>
    c === 'monthly' ? '/mo' : c === 'quarterly' ? '/qtr' : '/yr';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-slate-100">
            Premium Analytics & Subscriptions
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Unlock multi-timeframe confluence matrices, TP2/TP3 scaling targets, order flow analytics, and unlimited custom push alerts.
          </p>
        </div>

        {/* Billing Cadence Switch */}
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/90 shrink-0">
          {(['monthly', 'quarterly', 'annual'] as const).map((c) => (
            <button
              key={c}
              onClick={() => setBillingCycle(c)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                billingCycle === c
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {c === 'annual' ? 'Annual (-24%)' : c}
            </button>
          ))}
        </div>
      </div>

      {/* Tier Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Free */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 flex flex-col">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">For getting started</p>
          <h3 className="mt-1 font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
            Free Access
          </h3>
          <p className="mt-4 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            $0 <span className="font-sans text-xs font-normal text-slate-500">/forever</span>
          </p>
          <ul className="mt-6 space-y-2.5 text-sm text-slate-600 dark:text-slate-300 flex-1">
            {[
              '18 live Forex, Commodities & Crypto buttons',
              'Real-time BUY / SELL / NEUTRAL bias',
              'Entry price, Stop Loss & TP1 target',
              'Up to 3 custom push alert rules',
              'Position size & lot calculator',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2">
                <Check className="w-4 h-4 text-emerald-500 mt-0.5 shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500">
            {userProfile?.plan === 'free' || !userProfile ? 'Current default tier' : 'Included in your plan'}
          </div>
        </div>

        {/* Pro Trader */}
        <div className="rounded-xl border-2 border-sky-500 bg-white dark:bg-[#111827] p-6 flex flex-col">
          <p className="text-xs font-medium text-sky-600 dark:text-sky-400">For active traders</p>
          <h3 className="mt-1 font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
            Pro Trader
          </h3>
          <p className="mt-4 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {formatUsd(PRICING.pro[billingCycle])}{' '}
            <span className="font-sans text-xs font-normal text-slate-500">
              {cycleLabel(billingCycle)}
            </span>
          </p>
          <ul className="mt-6 space-y-2.5 text-sm text-slate-600 dark:text-slate-300 flex-1">
            {[
              'Full TP1, TP2 & TP3 scaling targets',
              'Multi-timeframe matrix (15m / 1H / 4H / 1D)',
              '30-day pair win-rate attribution',
              'Order flow imbalance & volatility tiering',
              'Unlimited Telegram + Browser push rules',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2">
                <Check className="w-4 h-4 text-sky-500 mt-0.5 shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <button
            onClick={() => {
              setSelectedPlan('pro');
              setCheckoutResult(null);
            }}
            className="mt-6 w-full py-2.5 px-4 rounded-lg bg-sky-500 text-slate-950 text-sm font-semibold hover:bg-sky-400 transition-colors"
          >
            {userProfile?.plan === 'pro' ? 'Renew Pro Trader' : 'Select Pro Trader'}
          </button>
        </div>

        {/* Institutional */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 flex flex-col">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">For desks & signal groups</p>
          <h3 className="mt-1 font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
            Institutional
          </h3>
          <p className="mt-4 font-mono text-3xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {formatUsd(PRICING.institutional[billingCycle])}{' '}
            <span className="font-sans text-xs font-normal text-slate-500">
              {cycleLabel(billingCycle)}
            </span>
          </p>
          <ul className="mt-6 space-y-2.5 text-sm text-slate-600 dark:text-slate-300 flex-1">
            {[
              'Everything inside Pro Trader',
              'VIP Telegram channel priority alerts',
              'Custom group forwarding permissions',
              'Dedicated risk exposure reporting',
              'Priority support & onboarding review',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2">
                <Check className="w-4 h-4 text-emerald-500 mt-0.5 shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <button
            onClick={() => {
              setSelectedPlan('institutional');
              setCheckoutResult(null);
            }}
            className="mt-6 w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            {userProfile?.plan === 'institutional' ? 'Renew Institutional' : 'Select Institutional'}
          </button>
        </div>
      </div>

      {/* Integrated Payment Gateway Checkout Panel */}
      {selectedPlan && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                Complete {selectedPlan === 'pro' ? 'Pro Trader' : 'Institutional'} Checkout
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Billing cadence: <span className="capitalize">{billingCycle}</span> · Total due:{' '}
                <strong className="font-mono text-slate-900 dark:text-slate-100">
                  {formatUsd(PRICING[selectedPlan][billingCycle])} USD
                </strong>
              </p>
            </div>
            <button
              onClick={() => setSelectedPlan(null)}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              {
                id: 'stripe' as PaymentGateway,
                label: 'Stripe Checkout',
                sub: gatewayConfig.stripe ? 'Live card checkout ready' : 'Cards & Apple Pay (pending key)',
                icon: CreditCard,
              },
              {
                id: 'paypal' as PaymentGateway,
                label: 'PayPal Express',
                sub: gatewayConfig.paypal ? 'Live PayPal ready' : 'PayPal balance / card (pending key)',
                icon: ShieldCheck,
              },
              {
                id: 'crypto' as PaymentGateway,
                label: 'Crypto Pay (USDT)',
                sub: 'TRC-20 manual settlement',
                icon: Wallet,
              },
            ].map((gw) => {
              const Icon = gw.icon;
              const active = gateway === gw.id;
              return (
                <button
                  key={gw.id}
                  onClick={() => setGateway(gw.id)}
                  className={`text-left rounded-xl border p-4 transition-colors ${
                    active
                      ? 'border-sky-500 bg-sky-50/50 dark:bg-sky-500/10'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <Icon className="w-4 h-4 text-sky-500" />
                    {gw.label}
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{gw.sub}</p>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={handleCheckout}
              disabled={processing}
              className="px-5 py-2.5 rounded-lg bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950 text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {processing
                ? 'Creating checkout...'
                : `Proceed with ${gateway === 'stripe' ? 'Stripe' : gateway === 'paypal' ? 'PayPal' : 'USDT Crypto'}`}
            </button>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pricing is verified server-side. No raw card numbers are handled on this page.
            </p>
          </div>

          {checkoutResult && (
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/8 p-4 space-y-2 text-sm">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                Order Reference: <span className="font-mono">{checkoutResult.referenceId}</span> ·{' '}
                <span className="font-mono">{formatUsd(checkoutResult.amountUsd)}</span>
              </p>
              {checkoutResult.checkoutUrl ? (
                <a
                  href={checkoutResult.checkoutUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold hover:bg-sky-400"
                >
                  Open Secure Stripe Checkout
                </a>
              ) : (
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {checkoutResult.instructions}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* User Billing History */}
      {userProfile && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Your Payment Receipts
            </h3>
          </div>
          {payments.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No subscription transactions yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-5">Reference</th>
                    <th className="py-2.5 px-3">Plan</th>
                    <th className="py-2.5 px-3">Gateway</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-5 text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="text-xs font-mono tabular-nums">
                  {payments.map((p) => (
                    <tr
                      key={p.id}
                      className="border-b border-slate-100 dark:border-slate-800/60 last:border-0"
                    >
                      <td className="py-2.5 px-5 text-slate-900 dark:text-slate-100">
                        {p.referenceId}
                      </td>
                      <td className="py-2.5 px-3 font-sans capitalize text-slate-700 dark:text-slate-300">
                        {p.plan} · {p.billingCycle}
                      </td>
                      <td className="py-2.5 px-3 font-sans capitalize text-slate-600 dark:text-slate-400">
                        {p.gateway}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-900 dark:text-slate-100">
                        {formatUsd(p.amountUsd)}
                      </td>
                      <td
                        className={`py-2.5 px-3 font-sans capitalize font-medium ${
                          p.status === 'completed'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : p.status === 'failed' || p.status === 'refunded'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {p.status}
                      </td>
                      <td className="py-2.5 px-5 text-right text-slate-500">
                        {timeAgo(p.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
