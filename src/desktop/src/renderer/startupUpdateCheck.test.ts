import { describe, expect, it, vi } from 'vitest';
import type { InitialCompareSession, UpdaterCheckResult } from '@awapi/shared';

import { startupUpdateCheck } from './startupUpdateCheck.js';

const FOUND: UpdaterCheckResult = { available: true, version: '1.0.0' };

function setup(
  opts: { result?: UpdaterCheckResult; packaged?: boolean; initial?: InitialCompareSession } = {},
) {
  const check = vi.fn().mockResolvedValue(opts.result ?? FOUND);
  const run = (enabled = true) =>
    startupUpdateCheck({
      enabled,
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
  it('checks on every launch without a 24-hour cooldown', async () => {
    const { run, check } = setup();
    await expect(run()).resolves.toEqual(FOUND);
    await expect(run()).resolves.toEqual(FOUND);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('stays quiet when up to date or when the check fails', async () => {
    await expect(setup({ result: { available: false } }).run()).resolves.toBeNull();
    const failing = setup({ result: { available: false, error: 'offline' } });
    await expect(failing.run()).resolves.toBeNull();
    await expect(failing.run()).resolves.toBeNull();
    expect(failing.check).toHaveBeenCalledTimes(2);
  });

  it('is skipped when disabled, in development and for merges', async () => {
    const merge = { type: 'merge', leftPath: 'l', rightPath: 'r', outputPath: 'o' } as const;
    for (const [s, enabled] of [
      [setup(), false],
      [setup({ packaged: false }), true],
      [setup({ initial: merge }), true],
    ] as const) {
      await expect(s.run(enabled)).resolves.toBeNull();
      expect(s.check).not.toHaveBeenCalled();
    }
  });
});
