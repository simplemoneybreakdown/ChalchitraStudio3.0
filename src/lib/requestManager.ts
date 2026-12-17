import { useSyncExternalStore } from 'react';

export interface ActiveRequestInfo {
  id: number;
  label: string;
  controller: AbortController;
}

let nextRequestId = 1;
let activeRequests: ActiveRequestInfo[] = [];
const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

export function startTrackedRequest(
  label: string,
  externalSignal?: AbortSignal,
): { controller: AbortController; cleanup: () => void } {
  const controller = new AbortController();
  const id = nextRequestId++;
  const entry: ActiveRequestInfo = { id, label, controller };

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  activeRequests = [...activeRequests, entry];
  emitChange();

  const cleanup = () => {
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
    const prevLen = activeRequests.length;
    activeRequests = activeRequests.filter((r) => r.id !== id);
    if (activeRequests.length !== prevLen) {
      emitChange();
    }
  };

  return { controller, cleanup };
}

export function abortAllActiveRequests(): number {
  const current = [...activeRequests];
  for (const req of current) {
    req.controller.abort();
  }
  activeRequests = [];
  if (current.length > 0) {
    emitChange();
  }
  return current.length;
}

export function useActiveRequests(): ActiveRequestInfo[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => activeRequests,
    () => activeRequests,
  );
}

export function isRequestAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  const msg = String(e.message || '').toLowerCase();
  return (
    e.name === 'AbortError' ||
    msg === 'stopped by user.' ||
    msg === 'stopped by user' ||
    msg.includes('user aborted')
  );
}
