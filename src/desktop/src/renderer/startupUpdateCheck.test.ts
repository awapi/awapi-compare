import { describe, expect, it, vi } from 'vitest';
import type { InitialCompareSession, UpdaterCheckResult } from '@awapi/shared';

import { startupUpdateCheck } from './startupUpdateCheck.js';

const DAY = 24 * 60 * 60 * 1000;
const FOUND: UpdaterCheckResult = { available: true, version: '1.0.0' };

function setup(opts: { result?: UpdaterCheckResult; packaged?: boolean; initial?: InitialCompareSession } = {}) {
  const data = new Map<string, string>();
  const check = vi.fn().mockResolvedValue(opts.result ?? FOUND);
  const run = (now: number, enabled = true) =>
    startupUpdateCheck({
      enabled,
      now,
      storage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) },
      api: {
        app: {
          getInfo: vi.fn().mockResolvedValue({ isPackaged: opts.packaged ?? true }),
          getInitialCompare: vi.fn().mockResolvedValue(opts.initial ?? null),
        },
        updater: { check },
      },
    });
  return { run, check };
}

describe('startupUpdateCheck', () => {
  it('checks at most once a day', async () => {
    const { run, check } = setup();
    await expect(run(DAY * 10)).resolves.toEqual(FOUND);
    await expect(run(DAY * 10 + 1000)).resolves.toBeNull();
    await expect(run(DAY * 11)).resolves.toEqual(FOUND);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('stays quiet when up to date, and retries next time after a failure', async () => {
    await expect(setup({ result: { available: false } }).run(DAY * 10)).resolves.toBeNull();
    const failing = setup({ result: { available: false, error: 'offline' } });
    await expect(failing.run(DAY * 10)).resolves.toBeNull();
    await failing.run(DAY * 10 + 1000);
    expect(failing.check).toHaveBeenCalledTimes(2);
  });

  it('is skipped when disabled, in development and for merges', async () => {
    const merge = { type: 'merge', leftPath: 'l', rightPath: 'r', outputPath: 'o' } as const;
    for (const [s, enabled] of [
      [setup(), false],
      [setup({ packaged: false }), true],
      [setup({ initial: merge }), true],
    ] as const) {
      await expect(s.run(DAY * 10, enabled)).resolves.toBeNull();
      expect(s.check).not.toHaveBeenCalled();
    }
  });
});
