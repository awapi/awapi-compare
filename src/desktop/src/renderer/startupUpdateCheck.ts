import type { AwapiApi, UpdaterCheckResult } from '@awapi/shared';

const LAST_CHECK_KEY = 'awapi.lastUpdateCheck';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export interface StartupUpdateCheckDeps {
  enabled: boolean;
  api: {
    app: Pick<AwapiApi['app'], 'getInfo' | 'getInitialCompare'>;
    updater: Pick<AwapiApi['updater'], 'check'>;
  };
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  now: number;
}

/**
 * Quietly look for an update at startup, at most once a day. Resolves to the
 * result only when there is something to show. Skipped in development and when
 * launched as a merge tool, where a dialog would interrupt.
 */
export async function startupUpdateCheck(
  deps: StartupUpdateCheckDeps,
): Promise<UpdaterCheckResult | null> {
  const { enabled, api, storage, now } = deps;
  if (!enabled) return null;
  const last = Number(storage.getItem(LAST_CHECK_KEY) ?? 0);
  if (now >= last && now - last < ONE_DAY_MS) return null;
  const [info, initial] = await Promise.all([api.app.getInfo(), api.app.getInitialCompare()]);
  if (!info.isPackaged || initial?.type === 'merge') return null;
  const result = await api.updater.check();
  if (result.error !== undefined) return null;
  storage.setItem(LAST_CHECK_KEY, String(now));
  return result.available ? result : null;
}
