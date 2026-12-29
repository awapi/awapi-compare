import type { AwapiApi, UpdaterCheckResult } from '@awapi/shared';

export interface StartupUpdateCheckDeps {
  enabled: boolean;
  api: {
    app: Pick<AwapiApi['app'], 'getInfo' | 'getInitialCompare'>;
    updater: Pick<AwapiApi['updater'], 'check'>;
  };
}

/**
 * Quietly look for an update asynchronously at startup. Resolves to the
 * result only when a newer version is available. Skipped when disabled,
 * in development builds, and when launched as a merge tool (where a dialog
 * would interrupt).
 */
export async function startupUpdateCheck(
  deps: StartupUpdateCheckDeps,
): Promise<UpdaterCheckResult | null> {
  const { enabled, api } = deps;
  if (!enabled) return null;
  const [info, initial] = await Promise.all([api.app.getInfo(), api.app.getInitialCompare()]);
  if (!info.isPackaged || initial?.type === 'merge') return null;
  const result = await api.updater.check();
  if (result.error !== undefined) return null;
  return result.available ? result : null;
}
