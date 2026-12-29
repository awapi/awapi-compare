import { cloneDiffOptions, type DiffOptions } from '@awapi/shared';
import { createSessionStore, type SessionStore } from './sessionStore.js';

/**
 * Module-level registry that owns one Zustand session store **per
 * compare tab**. Tabs are independent compare sessions: each has its
 * own folders, mode, rules, scan state, and selection. The registry
 * survives tab show/hide cycles so component remounts don't lose state;
 * entries are released only when a tab is actually closed.
 */
const stores = new Map<string, SessionStore>();
let defaultDiffOptionsProvider: (() => DiffOptions) | null = null;

/**
 * Register a provider for the default {@link DiffOptions} seeded into
 * newly created compare-tab sessions. Wired once from `stores.ts` to
 * avoid circular imports.
 */
export function setDefaultDiffOptionsProvider(
  provider: (() => DiffOptions) | null,
): void {
  defaultDiffOptionsProvider = provider;
}

export function getSessionStore(tabId: string): SessionStore {
  let store = stores.get(tabId);
  if (!store) {
    const defaults = defaultDiffOptionsProvider?.();
    store = createSessionStore(
      defaults ? { initial: { diffOptions: cloneDiffOptions(defaults) } } : undefined,
    );
    stores.set(tabId, store);
  }
  return store;
}

export function disposeSessionStore(tabId: string): void {
  stores.delete(tabId);
}

/** Test helper. */
export function _resetSessionRegistry(): void {
  stores.clear();
}
