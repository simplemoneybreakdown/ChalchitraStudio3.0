import { AsyncLocalStorage } from 'node:async_hooks';
import type { Request, Response } from 'express';

const requestSignalStorage = new AsyncLocalStorage<AbortSignal>();

export function getActiveAbortSignal(): AbortSignal | undefined {
  return requestSignalStorage.getStore();
}

export function throwIfAborted(signal = getActiveAbortSignal()): void {
  if (signal?.aborted) {
    const err = new Error('Stopped by user');
    err.name = 'AbortError';
    throw err;
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return (
    e.name === 'AbortError' ||
    String(e.message || '')
      .toLowerCase()
      .includes('stopped by user')
  );
}

export function runWithAbortSignal<T>(
  signal: AbortSignal,
  fn: () => Promise<T>,
): Promise<T> {
  return requestSignalStorage.run(signal, fn);
}

export function runWithRequestAbort<T>(
  _req: Request,
  res: Response,
  fn: () => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableFinished) {
      controller.abort();
    }
  };
  res.on('close', onClose);
  return requestSignalStorage.run(controller.signal, fn).finally(() => {
    res.off('close', onClose);
  });
}

export function combineSignals(
  ...signals: Array<AbortSignal | undefined>
): AbortSignal | undefined {
  const active = signals.filter((s): s is AbortSignal => Boolean(s));
  if (active.length === 0) return undefined;
  if (active.length === 1) return active[0];
  return AbortSignal.any(active);
}
