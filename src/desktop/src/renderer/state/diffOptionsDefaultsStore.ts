import { create } from 'zustand';
import {
  DEFAULT_DIFF_OPTIONS,
  cloneDiffOptions,
  mergeDiffOptions,
  type DiffOptions,
} from '@awapi/shared';

/**
 * Persisted default {@link DiffOptions} applied to every newly opened
 * compare tab. Existing open tabs and already-saved sessions keep their
 * own options.
 */
export interface DiffOptionsDefaultsState {
  defaults: DiffOptions;
  setDefaults(next: DiffOptions): void;
  reset(): void;
}

export interface CreateDiffOptionsDefaultsStoreOptions {
  /** Storage backend (defaults to `window.localStorage` when present). */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

const STORAGE_KEY = 'awapi.defaultDiffOptions';

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (typeof globalThis.localStorage === 'undefined') return null;
  return globalThis.localStorage;
}

export function loadDefaultDiffOptions(
  storage: Pick<Storage, 'getItem'> | null,
): DiffOptions {
  if (!storage) return cloneDiffOptions(DEFAULT_DIFF_OPTIONS);
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return cloneDiffOptions(DEFAULT_DIFF_OPTIONS);
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      return cloneDiffOptions(DEFAULT_DIFF_OPTIONS);
    }
    return mergeDiffOptions(parsed as Parameters<typeof mergeDiffOptions>[0]);
  } catch {
    return cloneDiffOptions(DEFAULT_DIFF_OPTIONS);
  }
}

export function createDiffOptionsDefaultsStore(
  opts: CreateDiffOptionsDefaultsStoreOptions = {},
) {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const persist = (next: DiffOptions): void => {
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Quota / privacy-mode failures must not break the UI.
    }
  };

  return create<DiffOptionsDefaultsState>((set) => ({
    defaults: loadDefaultDiffOptions(storage),
    setDefaults: (next) => {
      const normalized = mergeDiffOptions(next);
      persist(normalized);
      set({ defaults: normalized });
    },
    reset: () => {
      const fresh = cloneDiffOptions(DEFAULT_DIFF_OPTIONS);
      persist(fresh);
      set({ defaults: fresh });
    },
  }));
}

export type DiffOptionsDefaultsStore = ReturnType<typeof createDiffOptionsDefaultsStore>;
export const DIFF_OPTIONS_DEFAULTS_STORAGE_KEY = STORAGE_KEY;
