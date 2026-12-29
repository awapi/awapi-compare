import { describe, expect, it } from 'vitest';
import { DEFAULT_DIFF_OPTIONS, mergeDiffOptions } from '@awapi/shared';
import {
  DIFF_OPTIONS_DEFAULTS_STORAGE_KEY,
  createDiffOptionsDefaultsStore,
  loadDefaultDiffOptions,
} from './diffOptionsDefaultsStore.js';

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    raw: map,
  };
}

describe('diffOptionsDefaultsStore', () => {
  it('starts from factory DEFAULT_DIFF_OPTIONS when storage is empty or absent', () => {
    expect(loadDefaultDiffOptions(null)).toEqual(DEFAULT_DIFF_OPTIONS);
    expect(loadDefaultDiffOptions(memoryStorage())).toEqual(DEFAULT_DIFF_OPTIONS);
  });

  it('merges partial or legacy stored JSON onto factory defaults', () => {
    const storage = memoryStorage({
      [DIFF_OPTIONS_DEFAULTS_STORAGE_KEY]: JSON.stringify({
        content: { mode: 'checksum', ignoreLineEndings: true },
      }),
    });
    const loaded = loadDefaultDiffOptions(storage);
    expect(loaded.content.mode).toBe('checksum');
    expect(loaded.content.ignoreLineEndings).toBe(true);
    expect(loaded.content.ignoreBlankLines).toBe(false);
    expect(loaded.attributes.size).toBe(true);
  });

  it('falls back to factory defaults on corrupt or non-object JSON', () => {
    expect(
      loadDefaultDiffOptions(memoryStorage({ [DIFF_OPTIONS_DEFAULTS_STORAGE_KEY]: '{bad' })),
    ).toEqual(DEFAULT_DIFF_OPTIONS);
    expect(
      loadDefaultDiffOptions(memoryStorage({ [DIFF_OPTIONS_DEFAULTS_STORAGE_KEY]: 'null' })),
    ).toEqual(DEFAULT_DIFF_OPTIONS);
  });

  it('persists updates and resets cleanly', () => {
    const storage = memoryStorage();
    const store = createDiffOptionsDefaultsStore({ storage });

    const next = mergeDiffOptions({
      content: { mode: 'checksum', ignoreLineEndings: true, ignoreCase: true },
    });
    store.getState().setDefaults(next);
    expect(store.getState().defaults).toEqual(next);
    expect(loadDefaultDiffOptions(storage)).toEqual(next);

    store.getState().reset();
    expect(store.getState().defaults).toEqual(DEFAULT_DIFF_OPTIONS);
    expect(loadDefaultDiffOptions(storage)).toEqual(DEFAULT_DIFF_OPTIONS);
  });

  it('survives storage write failures without throwing', () => {
    const store = createDiffOptionsDefaultsStore({
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota exceeded');
        },
      },
    });
    const next = mergeDiffOptions({ attributes: { size: false } });
    expect(() => store.getState().setDefaults(next)).not.toThrow();
    expect(store.getState().defaults.attributes.size).toBe(false);
  });
});
