import { ArrowDown, ArrowUp, CheckCircle2, Plus, RefreshCw, Square, Trash2, AlertTriangle } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { abortAllActiveRequests, isRequestAbortError } from '../lib/requestManager.ts';
import type { AppSettings, FailoverAccount } from '../types.ts';

interface SettingsPanelProps {
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
}

export function SettingsPanel({ settings, onSettingsUpdated }: SettingsPanelProps) {
  const [saving, setSaving] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [newNickname, setNewNickname] = useState('Flow Local Secondary');
  const [newProvider, setNewProvider] = useState<'flow_mcp' | 'gemini_env'>('flow_mcp');
  const [newFlowUrl, setNewFlowUrl] = useState('http://127.0.0.1:8788');
  const [newFlowHome, setNewFlowHome] = useState('~/.flow-mcp-2');
  const [newFlowToken, setNewFlowToken] = useState('');
  const [newEnvKeyName, setNewEnvKeyName] = useState('GEMINI_API_KEY_2');

  async function persistAccounts(nextAccounts: FailoverAccount[], toast?: string) {
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await api.saveSettings({ accounts: nextAccounts });
      onSettingsUpdated(res.settings);
      if (toast) setStatusMessage(toast);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save failover settings.');
    } finally {
      setSaving(false);
    }
  }

  function moveRow(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= settings.accounts.length) return;
    const copy = [...settings.accounts];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    void persistAccounts(copy, 'Priority order updated.');
  }

  function updateRowField(id: string, patch: Partial<FailoverAccount>) {
    const copy = settings.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a));
    onSettingsUpdated({ ...settings, accounts: copy });
  }

  async function handleAddRow(e: React.FormEvent) {
    e.preventDefault();
    if (!newNickname.trim()) return;
    const created: FailoverAccount = {
      id: `acc-${Date.now().toString(36)}`,
      nickname: newNickname.trim(),
      provider: newProvider,
      enabled: true,
      priority: settings.accounts.length + 1,
      ...(newProvider === 'flow_mcp'
        ? {
            flowUrl: newFlowUrl.trim() || 'http://127.0.0.1:8787',
            flowHome: newFlowHome.trim(),
            flowToken: newFlowToken.trim() || undefined,
          }
        : {
            envKeyName: newEnvKeyName.trim() || 'GEMINI_API_KEY',
          }),
    };
    await persistAccounts([...settings.accounts, created], `Added "${created.nickname}".`);
    setNewFlowToken('');
  }

  async function handleCheck(accountId: string) {
    setCheckingId(accountId);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await api.checkAccount(accountId);
      if (res.settings) onSettingsUpdated(res.settings);
      if (res.status.reachable) {
        setStatusMessage(
          res.status.creditsLeft !== null && res.status.creditsLeft !== undefined
            ? `Connected: ${res.status.plan ?? 'Flow'} · ${res.status.creditsLeft} credits available.`
            : `Connected: ${res.status.plan ?? 'Gemini API (Verified)'} — key is active.`,
        );
      } else {
        setErrorMessage(res.status.error || 'Account check failed.');
      }
    } catch (err) {
      if (isRequestAbortError(err)) {
        setStatusMessage('Stopped by user.');
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Connection test failed.');
      }
    } finally {
      setCheckingId(null);
    }
  }

  async function handleClearCooldown(accountId: string) {
    setErrorMessage(null);
    try {
      const res = await api.clearAccountCooldown(accountId);
      onSettingsUpdated(res.settings);
      setStatusMessage('Cooldown cleared.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not clear cooldown.');
    }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Failover Chain & Account Bridges</h1>
          <p className="text-sm text-slate-600 mt-1">
            Order your local <span className="font-mono text-xs">flow-mcp</span> Chrome bridges and server Gemini environment keys. Temporary rate limits trigger a 60s cooldown; credit exhaustion triggers a 15m cooldown.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          {settings.accounts.some(
            (a) => a.cooldownUntil && new Date(a.cooldownUntil).getTime() > Date.now(),
          ) && (
            <button
              type="button"
              onClick={async () => {
                setErrorMessage(null);
                try {
                  const res = await api.clearAllCooldowns();
                  onSettingsUpdated(res.settings);
                  setStatusMessage('All account cooldowns cleared.');
                } catch (err) {
                  setErrorMessage(err instanceof Error ? err.message : 'Could not clear cooldowns.');
                }
              }}
              className="px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-sm font-medium hover:bg-amber-100 whitespace-nowrap"
            >
              Clear All Cooldowns
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              setErrorMessage(null);
              try {
                const res = await api.getSettings();
                onSettingsUpdated(res.settings);
                setStatusMessage(
                  `Refreshed: ${res.settings.geminiKeysDetected.length} Gemini env key(s) detected.`,
                );
              } catch (err) {
                setErrorMessage(err instanceof Error ? err.message : 'Refresh failed.');
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-medium hover:bg-slate-100 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh Keys</span>
          </button>
          <button
            type="button"
            onClick={() => persistAccounts(settings.accounts, 'Failover chain saved.')}
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-red-700 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        {settings.accounts.map((acc, idx) => {
          const onCooldown = Boolean(acc.cooldownUntil && new Date(acc.cooldownUntil).getTime() > Date.now());
          const remainingSec = onCooldown
            ? Math.max(1, Math.ceil((new Date(acc.cooldownUntil!).getTime() - Date.now()) / 1000))
            : 0;

          return (
            <div key={acc.id} className="p-4 sm:p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-mono-tabular text-xs font-semibold text-slate-500 w-6">
                    #{idx + 1}
                  </span>
                  <input
                    type="text"
                    value={acc.nickname}
                    onChange={(e) => updateRowField(acc.id, { nickname: e.target.value })}
                    className="font-medium text-slate-900 text-sm border border-slate-200 rounded-md px-2.5 py-1.5 w-64 focus:border-slate-900 focus:outline-none"
                  />
                  <span className="text-xs text-slate-500">
                    {acc.provider === 'flow_mcp' ? 'Google Flow (flow-mcp)' : 'Gemini Server Env'}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none mr-2">
                    <input
                      type="checkbox"
                      checked={acc.enabled}
                      onChange={(e) =>
                        persistAccounts(
                          settings.accounts.map((a) =>
                            a.id === acc.id ? { ...a, enabled: e.target.checked } : a,
                          ),
                        )
                      }
                      className="rounded border-slate-300"
                    />
                    Enabled
                  </label>

                  <button
                    type="button"
                    onClick={() => moveRow(idx, -1)}
                    disabled={idx === 0}
                    className="p-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                    title="Move up"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveRow(idx, 1)}
                    disabled={idx === settings.accounts.length - 1}
                    className="p-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                    title="Move down"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCheck(acc.id)}
                    disabled={checkingId === acc.id}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checkingId === acc.id ? 'animate-spin' : ''}`} />
                    {checkingId === acc.id ? 'Testing...' : 'Test'}
                  </button>
                  {checkingId === acc.id && (
                    <button
                      type="button"
                      onClick={() => abortAllActiveRequests()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-amber-300 bg-amber-50 text-xs font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap"
                    >
                      <Square className="h-3 w-3 fill-amber-950" />
                      Stop
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      persistAccounts(
                        settings.accounts.filter((a) => a.id !== acc.id),
                        `Removed "${acc.nickname}".`,
                      )
                    }
                    className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:text-red-700 hover:bg-red-50"
                    title="Remove row"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {acc.provider === 'flow_mcp' ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pl-9">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Bridge URL</label>
                    <input
                      type="text"
                      value={acc.flowUrl || ''}
                      onChange={(e) => updateRowField(acc.id, { flowUrl: e.target.value })}
                      placeholder="http://127.0.0.1:8787"
                      className="w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-mono text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">FLOW_MCP_HOME (optional)</label>
                    <input
                      type="text"
                      value={acc.flowHome || ''}
                      onChange={(e) => updateRowField(acc.id, { flowHome: e.target.value })}
                      placeholder="~/.flow-mcp"
                      className="w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-mono text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Session Token (optional if local)</label>
                    <input
                      type="password"
                      value={acc.flowToken || ''}
                      onChange={(e) => updateRowField(acc.id, { flowToken: e.target.value })}
                      placeholder="Auto-read from ~/.flow-mcp/token"
                      className="w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-mono text-slate-800"
                    />
                  </div>
                </div>
              ) : (
                <div className="pl-9 text-xs text-slate-600 flex flex-wrap items-center gap-3">
                  <span>
                    Server env key: <span className="font-mono text-slate-900">{acc.envKeyName}</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {settings.geminiKeysDetected.includes(acc.envKeyName || 'GEMINI_API_KEY')
                      ? 'Detected on server'
                      : 'Not set in server environment'}
                  </span>
                </div>
              )}

              {(onCooldown || acc.lastCredits !== undefined || acc.lastError) && (
                <div className="pl-9 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-slate-600 flex flex-wrap items-center gap-2">
                    {acc.lastPlan && <span>Plan: {acc.lastPlan}</span>}
                    {typeof acc.lastCredits === 'number' && (
                      <span className="font-mono-tabular">· {acc.lastCredits} credits left</span>
                    )}
                    {onCooldown && (
                      <span className="text-amber-800 font-medium">
                        · Cooldown ({acc.cooldownReason === 'credits_exhausted' ? 'credits' : 'rate limit'}):{' '}
                        <span className="font-mono-tabular">{remainingSec}s</span> remaining
                      </span>
                    )}
                    {acc.lastError && <span className="text-red-700">· {acc.lastError}</span>}
                  </div>
                  {onCooldown && (
                    <button
                      type="button"
                      onClick={() => handleClearCooldown(acc.id)}
                      className="text-xs font-medium text-amber-800 hover:underline"
                    >
                      Clear Cooldown
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Add new failover row */}
      <form onSubmit={handleAddRow} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Add Fallback Account</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Provider</label>
            <select
              value={newProvider}
              onChange={(e) => setNewProvider(e.target.value as 'flow_mcp' | 'gemini_env')}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
            >
              <option value="flow_mcp">flow-mcp Bridge</option>
              <option value="gemini_env">Gemini Server Env Key</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Nickname</label>
            <input
              type="text"
              value={newNickname}
              onChange={(e) => setNewNickname(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-sm text-slate-900"
            />
          </div>
          {newProvider === 'flow_mcp' ? (
            <>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Bridge URL</label>
                <input
                  type="text"
                  value={newFlowUrl}
                  onChange={(e) => setNewFlowUrl(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-sm font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">FLOW_MCP_HOME / Token</label>
                <input
                  type="text"
                  value={newFlowHome}
                  onChange={(e) => setNewFlowHome(e.target.value)}
                  placeholder="~/.flow-mcp-2"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-sm font-mono text-slate-900"
                />
              </div>
            </>
          ) : (
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-500 mb-1">Server Env Variable Name</label>
              <input
                type="text"
                value={newEnvKeyName}
                onChange={(e) => setNewEnvKeyName(e.target.value)}
                placeholder="GEMINI_API_KEY_2 or donAIStudio"
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-sm font-mono text-slate-900"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Match the exact Secret name in AI Studio. Secrets starting with <span className="font-mono">AQ.</span> or <span className="font-mono">AIza</span> are also auto-detected via Refresh Keys.
              </p>
            </div>
          )}
        </div>
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100"
        >
          <Plus className="h-4 w-4" />
          Add Failover Row
        </button>
      </form>

      {/* Activity log */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Failover Activity Log</h2>
          <span className="text-xs text-slate-500 font-mono-tabular">
            {settings.activityLog.length} recent events
          </span>
        </div>
        {settings.activityLog.length === 0 ? (
          <p className="text-xs text-slate-500">No generation calls recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
            {settings.activityLog.map((ev) => (
              <div key={ev.id} className="py-2 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <span className="font-medium text-slate-900">{ev.accountName}</span>{' '}
                  <span className="text-slate-500">· {ev.action}</span>{' '}
                  <span className={ev.status === 'ok' ? 'text-slate-600' : 'text-amber-800'}>
                    — {ev.message}
                  </span>
                </div>
                <span className="font-mono-tabular text-slate-400 shrink-0">
                  {new Date(ev.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
