import { BellRing, TrendingDown, TrendingUp, X } from 'lucide-react';
import { ToastNotification } from '../types/trading';

interface ToastHostProps {
  toasts: ToastNotification[];
  onDismiss: (id: string) => void;
}

export function ToastHost({ toasts, onDismiss }: ToastHostProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed top-4 right-4 z-50 flex flex-col gap-2.5 w-[340px] max-w-[calc(100vw-2rem)] pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((t) => {
        const isBuy = t.action === 'BUY';
        const isSell = t.action === 'SELL';
        return (
          <div
            key={t.id}
            className="pointer-events-auto animate-toast-in rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md p-3.5 shadow-lg shadow-slate-900/10 dark:shadow-black/40"
          >
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                  isBuy
                    ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                    : isSell
                      ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                      : t.urgency === 'urgent'
                        ? 'bg-amber-500/12 text-amber-600 dark:text-amber-400'
                        : 'bg-sky-500/12 text-sky-600 dark:text-sky-400'
                }`}
              >
                {isBuy ? (
                  <TrendingUp className="w-4 h-4" />
                ) : isSell ? (
                  <TrendingDown className="w-4 h-4" />
                ) : (
                  <BellRing className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {t.title}
                  </p>
                  <button
                    onClick={() => onDismiss(t.id)}
                    className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors shrink-0"
                    aria-label="Dismiss notification"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {t.body}
                </p>
                <p className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                  {t.market ? `${t.market.toUpperCase()} · ` : ''}
                  {t.timestamp}
                </p>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
