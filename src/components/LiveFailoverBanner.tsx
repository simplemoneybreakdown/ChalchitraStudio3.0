import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Square, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { abortAllActiveRequests } from '../lib/requestManager.ts';
import type { LiveFailoverStatus } from '../types.ts';

interface LiveFailoverBannerProps {
  active: boolean;
  label?: string;
  hasError?: boolean;
  onRetry?: () => void;
  onStop?: () => void;
}

export function LiveFailoverBanner({
  active,
  label,
  hasError,
  onRetry,
  onStop,
}: LiveFailoverBannerProps) {
  const [live, setLive] = useState<LiveFailoverStatus | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    if (active) {
      setDismissed(false);
      setElapsedSec(0);
    }
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const startMs = Date.now();
    const tick = setInterval(() => {
      setElapsedSec(Math.max(1, Math.floor((Date.now() - startMs) / 1000)));
    }, 1000);
    return () => clearInterval(tick);
  }, [active]);

  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const res = await api.getLiveFailover();
        if (!cancelled) setLive(res.live);
      } catch {
        // Ignore transient poll errors
      }
    }

    if (active) {
      void poll();
      const timer = setInterval(() => void poll(), 1200);
      return () => {
        cancelled = true;
        clearInterval(timer);
      };
    }

    // Final sync right after an operation ends
    void poll();
    return () => {
      cancelled = true;
    };
  }, [active]);

  const wasStopped = Boolean(live?.finalMessage?.toLowerCase().includes('stopped by user'));
  const hadFailoverOrError = Boolean(
    hasError || wasStopped || live?.attempts.some((a) => a.status === 'failed'),
  );
  const showCompletedWithFailover = !active && !dismissed && Boolean(live) && hadFailoverOrError;

  if (!active && !showCompletedWithFailover) {
    return null;
  }

  const allOnCooldown =
    !wasStopped && Boolean(live?.finalMessage?.toLowerCase().includes('cooldown'));

  async function handleClearCooldowns() {
    setClearing(true);
    try {
      await api.clearAllCooldowns();
      if (onRetry) {
        onRetry();
      } else {
        setDismissed(true);
      }
    } finally {
      setClearing(false);
    }
  }

  return (
    <div
      className={`rounded-xl border p-3.5 text-xs space-y-2.5 ${
        active
          ? 'border-slate-300 bg-slate-50 text-slate-800'
          : wasStopped && !hasError
            ? 'border-slate-300 bg-slate-50 text-slate-700'
            : hasError
              ? 'border-amber-300 bg-amber-50 text-amber-950'
              : 'border-emerald-200 bg-emerald-50 text-emerald-950'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium min-w-0">
          {active ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-900 shrink-0" />
          ) : wasStopped && !hasError ? (
            <Square className="h-3 w-3 fill-slate-600 text-slate-600 shrink-0" />
          ) : hasError ? (
            <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
          )}
          <span className="truncate">
            {active
              ? live?.active && live.currentAccount
                ? `Trying ${live.currentAccount}${
                    live.candidateIndex && live.candidateTotal
                      ? ` (Key ${live.candidateIndex} of ${live.candidateTotal})`
                      : ''
                  }${live.currentModel ? ` · ${live.currentModel}` : ''}`
                : label || 'Starting request...'
              : live?.finalMessage || 'Operation finished'}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {active && (
            <>
              <span className="font-mono-tabular text-slate-500">{elapsedSec}s elapsed</span>
              <button
                type="button"
                onClick={() => {
                  if (onStop) {
                    onStop();
                  } else {
                    abortAllActiveRequests();
                  }
                }}
                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-950 hover:bg-amber-100"
              >
                <Square className="h-2.5 w-2.5 fill-amber-950" />
                <span>Stop</span>
              </button>
            </>
          )}
          {!active && allOnCooldown && (
            <button
              type="button"
              onClick={handleClearCooldowns}
              disabled={clearing}
              className="inline-flex items-center gap-1 rounded-md border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${clearing ? 'animate-spin' : ''}`} />
              <span>{onRetry ? 'Clear Cooldowns & Retry' : 'Clear Cooldowns'}</span>
            </button>
          )}
          {!active && (
            <button
              type="button"
              onClick={() => setDismissed(true)}
              className="p-0.5 rounded text-slate-500 hover:text-slate-900"
              aria-label="Dismiss failover log"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {live && live.attempts.length > 0 && (
        <div className="divide-y divide-slate-200/70 border-t border-slate-200/70 pt-1.5">
          {live.attempts.map((att, idx) => (
            <div key={`${att.accountName}-${idx}`} className="py-1.5 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                {att.status === 'trying' ? (
                  <Loader2 className="h-3 w-3 animate-spin text-slate-600 mt-0.5 shrink-0" />
                ) : att.status === 'succeeded' ? (
                  <CheckCircle2 className="h-3 w-3 text-emerald-700 mt-0.5 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3 w-3 text-amber-700 mt-0.5 shrink-0" />
                )}
                <div className="min-w-0">
                  <span className="font-medium">{att.accountName}</span>{' '}
                  <span className="text-slate-600">— {att.message}</span>
                </div>
              </div>
              {att.model && (
                <span className="font-mono text-[11px] text-slate-500 shrink-0">{att.model}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
