import { AsyncLocalStorage } from 'node:async_hooks';

type RequestContextStore = {
  requestId: string;
};

const storage = new AsyncLocalStorage<RequestContextStore>();

/**
 * One process-wide store so any layer, including the audit writer,
 * can read the current request id without a parameter on every call.
 */
export const requestContext = {
  run<T>(store: RequestContextStore, fn: () => T): T {
    return storage.run(store, fn);
  },

  getRequestId(): string | null {
    return storage.getStore()?.requestId ?? null;
  },
};
