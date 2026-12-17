import type { FailoverAccount, LiveFailoverStatus } from '../src/types.ts';
import { getActiveAbortSignal, isAbortError, throwIfAborted } from './abortContext.ts';
import { appendActivityLog, loadSettings, saveSettings } from './storage.ts';

export const SHORT_COOLDOWN_MS = 60_000;
export const LONG_COOLDOWN_MS = 15 * 60_000;

let liveFailoverState: LiveFailoverStatus = {
  active: false,
  action: '',
  attempts: [],
};

export function getLiveFailoverStatus(): LiveFailoverStatus {
  return {
    ...liveFailoverState,
    attempts: [...liveFailoverState.attempts],
  };
}

export function updateLiveFailoverModel(model: string, note?: string): void {
  if (!liveFailoverState.active) return;
  liveFailoverState.currentModel = model;
  if (note && liveFailoverState.attempts.length > 0) {
    const last = liveFailoverState.attempts[liveFailoverState.attempts.length - 1];
    liveFailoverState.attempts[liveFailoverState.attempts.length - 1] = {
      ...last,
      model,
      message: note,
    };
  }
}

export function summarizeProviderError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (lower.includes('missing flow-mcp token')) {
    return 'Local flow-mcp token not found';
  }
  if (lower.includes('econnrefused') || lower.includes('fetch failed') || lower.includes('bridge not reachable')) {
    return 'Local flow-mcp bridge is not running';
  }
  if (lower.includes('requests per day') || lower.includes('free tier')) {
    return 'Daily Free Tier quota reached (429)';
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return 'Rate/quota limit hit (429)';
  }
  if (lower.includes('paid') || lower.includes('billing') || lower.includes('plan')) {
    return 'Requires paid API key or local Flow';
  }
  if (lower.includes('503') || lower.includes('high demand') || lower.includes('overload')) {
    return 'Model busy / high demand (503)';
  }
  if (lower.includes('timeout') || lower.includes('abort')) {
    return 'Request timed out waiting for model';
  }
  if (lower.includes('401') || lower.includes('403') || lower.includes('api_key_invalid') || lower.includes('permission')) {
    return 'Invalid or unauthorized API key';
  }
  if (lower.includes('credit')) {
    return 'Insufficient Flow credits';
  }
  return raw.slice(0, 140);
}

export class AllAccountsExhaustedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AllAccountsExhaustedError';
  }
}

export function classifyProviderError(err: unknown): 'rate_limit' | 'credits_exhausted' | 'fatal' {
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  if (
    msg.includes('credit') ||
    msg.includes('quota') ||
    msg.includes('insufficient') ||
    msg.includes('billing') ||
    msg.includes('out of credits') ||
    msg.includes('not enough credits') ||
    msg.includes('exceeded your current quota')
  ) {
    return 'credits_exhausted';
  }
  if (
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('overload') ||
    msg.includes('busy') ||
    msg.includes('temporarily') ||
    msg.includes('timeout') ||
    msg.includes('abort') ||
    msg.includes('503') ||
    msg.includes('502')
  ) {
    return 'rate_limit';
  }
  return 'fatal';
}

export function isAccountOnCooldown(account: FailoverAccount, nowMs = Date.now()): boolean {
  if (!account.cooldownUntil) return false;
  return new Date(account.cooldownUntil).getTime() > nowMs;
}

export async function markAccountCooldown(
  accountId: string,
  reason: 'rate_limit' | 'credits_exhausted' | 'error',
  errorMessage: string,
): Promise<void> {
  const settings = await loadSettings();
  const durationMs = reason === 'credits_exhausted' ? LONG_COOLDOWN_MS : SHORT_COOLDOWN_MS;
  const until = new Date(Date.now() + durationMs).toISOString();
  settings.accounts = settings.accounts.map((acc) =>
    acc.id === accountId
      ? {
          ...acc,
          cooldownUntil: until,
          cooldownReason: reason,
          lastError: errorMessage.slice(0, 300),
          lastCheckedAt: new Date().toISOString(),
        }
      : acc,
  );
  await saveSettings(settings);
}

export async function clearAccountCooldown(accountId: string): Promise<void> {
  const settings = await loadSettings();
  settings.accounts = settings.accounts.map((acc) =>
    acc.id === accountId
      ? {
          ...acc,
          cooldownUntil: undefined,
          cooldownReason: undefined,
          lastError: undefined,
        }
      : acc,
  );
  await saveSettings(settings);
}

export async function clearAllCooldowns(): Promise<void> {
  const settings = await loadSettings();
  settings.accounts = settings.accounts.map((acc) => ({
    ...acc,
    cooldownUntil: undefined,
    cooldownReason: undefined,
    lastError: undefined,
  }));
  await saveSettings(settings);
}

export async function runWithFailover<T>(options: {
  allowedProviders: Array<'flow_mcp' | 'gemini_env'>;
  action: string;
  model?: string;
  sceneIndex?: number;
  fn: (account: FailoverAccount) => Promise<T>;
}): Promise<{ result: T; account: FailoverAccount }> {
  const settings = await loadSettings();
  const nowMs = Date.now();

  // Clear expired cooldowns first so higher-priority rows retry once cooldown expires
  let changed = false;
  for (const acc of settings.accounts) {
    if (acc.cooldownUntil && new Date(acc.cooldownUntil).getTime() <= nowMs) {
      acc.cooldownUntil = undefined;
      acc.cooldownReason = undefined;
      changed = true;
    }
  }
  if (changed) {
    await saveSettings(settings);
  }

  const candidates = settings.accounts
    .filter((a) => a.enabled && options.allowedProviders.includes(a.provider))
    .sort((a, b) => a.priority - b.priority);

  const readyCandidates = candidates.filter((a) => {
    if (!isAccountOnCooldown(a, nowMs)) return true;
    // A quota/high-demand cooldown on gemini-4-hydrogen does not block gemini-3.5-flash-lite
    if (
      options.model === 'gemini-3.5-flash-lite' &&
      a.lastError &&
      a.lastError.includes('gemini-4-hydrogen')
    ) {
      return true;
    }
    return false;
  });

  liveFailoverState = {
    active: true,
    action: options.action,
    startedAt: new Date().toISOString(),
    currentModel: options.model,
    candidateTotal: readyCandidates.length,
    attempts: [],
  };

  if (readyCandidates.length === 0) {
    const msg =
      candidates.length === 0
        ? `No enabled accounts configured for ${options.allowedProviders.join(' or ')}. Add or enable an account in Settings.`
        : `All ${candidates.length} configured accounts are currently on cooldown. Clear a cooldown or wait before resuming.`;
    liveFailoverState = {
      ...liveFailoverState,
      active: false,
      finalMessage: msg,
    };
    await appendActivityLog({
      accountId: 'none',
      accountName: 'Failover Chain',
      provider: options.allowedProviders[0],
      action: options.action,
      sceneIndex: options.sceneIndex,
      status: 'paused',
      message: msg,
    });
    throw new AllAccountsExhaustedError(msg);
  }

  const signal = getActiveAbortSignal();
  throwIfAborted(signal);

  const errors: string[] = [];
  for (let i = 0; i < readyCandidates.length; i++) {
    if (signal?.aborted) {
      liveFailoverState = {
        ...liveFailoverState,
        active: false,
        finalMessage: 'Stopped by user.',
      };
      throwIfAborted(signal);
    }
    const account = readyCandidates[i];
    liveFailoverState = {
      ...liveFailoverState,
      currentAccount: account.nickname,
      currentModel: options.model,
      candidateIndex: i + 1,
      attempts: [
        ...liveFailoverState.attempts,
        {
          accountName: account.nickname,
          provider: account.provider,
          model: options.model,
          status: 'trying',
          message: `Trying ${account.nickname}${options.model ? ` (${options.model})` : ''}...`,
          timestamp: new Date().toISOString(),
        },
      ],
    };

    try {
      const result = await options.fn(account);
      throwIfAborted(signal);
      const completedModel = liveFailoverState.currentModel || options.model;
      liveFailoverState = {
        ...liveFailoverState,
        active: false,
        finalMessage:
          i > 0
            ? `Completed via ${account.nickname} after ${i} failover ${i === 1 ? 'attempt' : 'attempts'}.`
            : `Completed via ${account.nickname}.`,
        attempts: liveFailoverState.attempts.map((a, idx) =>
          idx === liveFailoverState.attempts.length - 1
            ? {
                ...a,
                model: completedModel,
                status: 'succeeded',
                message: `Completed via ${account.nickname}${completedModel ? ` (${completedModel})` : ''}.`,
              }
            : a,
        ),
      };

      await appendActivityLog({
        accountId: account.id,
        accountName: account.nickname,
        provider: account.provider,
        action: options.action,
        sceneIndex: options.sceneIndex,
        status: 'ok',
        message: `Completed ${options.action}${options.sceneIndex ? ` (Scene ${options.sceneIndex})` : ''}`,
      });
      return { result, account };
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) {
        liveFailoverState = {
          ...liveFailoverState,
          active: false,
          finalMessage: 'Stopped by user.',
          attempts: liveFailoverState.attempts.map((a, idx) =>
            idx === liveFailoverState.attempts.length - 1
              ? { ...a, status: 'failed', message: 'Stopped by user.' }
              : a,
          ),
        };
        const abortErr = new Error('Stopped by user');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const message = err instanceof Error ? err.message : String(err);
      const shortSummary = summarizeProviderError(err);
      errors.push(`${account.nickname}: ${shortSummary}`);
      const kind = classifyProviderError(err);
      const cooldownReason =
        kind === 'credits_exhausted'
          ? 'credits_exhausted'
          : kind === 'rate_limit'
            ? 'rate_limit'
            : 'error';
      const hasNext = i < readyCandidates.length - 1;
      const nextName = hasNext ? readyCandidates[i + 1].nickname : null;

      liveFailoverState = {
        ...liveFailoverState,
        attempts: liveFailoverState.attempts.map((a, idx) =>
          idx === liveFailoverState.attempts.length - 1
            ? {
                ...a,
                status: 'failed',
                message: `${shortSummary} — ${
                  cooldownReason === 'credits_exhausted' ? '15m cooldown' : '60s cooldown'
                }${nextName ? `. Switching to ${nextName}...` : '.'}`,
              }
            : a,
        ),
      };

      await markAccountCooldown(account.id, cooldownReason, message);
      await appendActivityLog({
        accountId: account.id,
        accountName: account.nickname,
        provider: account.provider,
        action: options.action,
        sceneIndex: options.sceneIndex,
        status: 'cooldown',
        message: `${cooldownReason === 'credits_exhausted' ? '15m' : '60s'} cooldown: ${message.slice(0, 140)}`,
      });
    }
  }

  const pauseMsg = `All ${readyCandidates.length} accounts failed for ${options.action}: ${errors.join(' | ')}`;
  liveFailoverState = {
    ...liveFailoverState,
    active: false,
    finalMessage: pauseMsg,
  };
  await appendActivityLog({
    accountId: 'none',
    accountName: 'Failover Chain',
    provider: options.allowedProviders[0],
    action: options.action,
    sceneIndex: options.sceneIndex,
    status: 'paused',
    message: pauseMsg,
  });
  throw new AllAccountsExhaustedError(pauseMsg);
}

