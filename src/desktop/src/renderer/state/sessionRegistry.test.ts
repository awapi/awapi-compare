import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_DIFF_OPTIONS, mergeDiffOptions } from '@awapi/shared';
import {
  _resetSessionRegistry,
  disposeSessionStore,
  getSessionStore,
  setDefaultDiffOptionsProvider,
} from './sessionRegistry.js';

afterEach(() => {
  setDefaultDiffOptionsProvider(null);
  _resetSessionRegistry();
});

describe('sessionRegistry', () => {
  it('seeds new compare tabs from the registered default DiffOptions provider', () => {
    const customDefaults = mergeDiffOptions({
      content: { mode: 'checksum', ignoreLineEndings: true },
    });
    setDefaultDiffOptionsProvider(() => customDefaults);

    const store = getSessionStore('tab-1');
    expect(store.getState().diffOptions).toEqual(customDefaults);
    expect(store.getState().mode).toBe('thorough');

    // Mutating defaults later does not overwrite already-open tabs, only new ones.
    const nextDefaults = mergeDiffOptions({ attributes: { size: false } });
    setDefaultDiffOptionsProvider(() => nextDefaults);
    expect(getSessionStore('tab-1').getState().diffOptions).toEqual(customDefaults);
    expect(getSessionStore('tab-2').getState().diffOptions).toEqual(nextDefaults);

    disposeSessionStore('tab-1');
    expect(getSessionStore('tab-1').getState().diffOptions).toEqual(nextDefaults);
  });

  it('uses factory defaults when no provider is registered', () => {
    setDefaultDiffOptionsProvider(null);
    expect(getSessionStore('tab-factory').getState().diffOptions).toEqual(DEFAULT_DIFF_OPTIONS);
  });
});
