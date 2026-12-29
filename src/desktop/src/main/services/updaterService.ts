import type { UpdaterCheckResult } from '@awapi/shared';

const GITHUB_API_LATEST =
  'https://api.github.com/repos/awapi/awapi-compare/releases/latest';

/** The part of `electron-updater`'s `autoUpdater` used here. */
export interface AutoUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(): void;
}

export interface UpdaterServiceDeps {
  currentVersion: string;
  fetch: typeof globalThis.fetch;
  /** See {@link canInstallUpdates}. */
  canInstall: boolean;
  loadAutoUpdater(): Promise<AutoUpdaterLike>;
  /** Called right before the app quits to install. */
  beforeInstall?(): void;
}

/**
 * Whether this build can replace itself. macOS refuses updates for apps
 * without a Developer ID certificate, and `.deb` installs belong to the
 * system's package manager, so those only get a download link.
 */
export function canInstallUpdates(env: {
  platform: NodeJS.Platform;
  isPackaged: boolean;
  appImagePath: string | undefined;
}): boolean {
  if (!env.isPackaged) return false;
  return env.platform === 'win32' || (env.platform === 'linux' && !!env.appImagePath);
}

function parseVersion(v: string): [number, number, number] {
  const parts = v.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function isNewer(remote: string, local: string): boolean {
  const [rMaj, rMin, rPat] = parseVersion(remote);
  const [lMaj, lMin, lPat] = parseVersion(local);
  if (rMaj !== lMaj) return rMaj > lMaj;
  if (rMin !== lMin) return rMin > lMin;
  return rPat > lPat;
}

export class UpdaterService {
  private autoUpdater: AutoUpdaterLike | null = null;
  private downloaded = false;

  constructor(private readonly deps: UpdaterServiceDeps) {}

  /** Never rejects; a failed check is reported through `error`. */
  async check(): Promise<UpdaterCheckResult> {
    try {
      const res = await this.deps.fetch(GITHUB_API_LATEST, {
        headers: { 'User-Agent': `awapi-compare/${this.deps.currentVersion}` },
        cache: 'no-store',
      });
      if (!res.ok) return { available: false, error: `GitHub answered with ${res.status}` };
      const data = (await res.json()) as { tag_name?: string; html_url?: string };
      const version = (data.tag_name ?? '').replace(/^v/, '');
      if (!isNewer(version, this.deps.currentVersion)) return { available: false };
      return {
        available: true,
        version,
        url: data.html_url,
        canInstall: this.deps.canInstall,
      };
    } catch (err) {
      return { available: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Download the update. It is installed by {@link install} or on the next quit. */
  async download(): Promise<void> {
    if (!this.deps.canInstall) throw new Error('This installation cannot update itself.');
    this.autoUpdater ??= await this.deps.loadAutoUpdater();
    this.autoUpdater.autoDownload = false;
    this.autoUpdater.autoInstallOnAppQuit = true;
    await this.autoUpdater.checkForUpdates();
    await this.autoUpdater.downloadUpdate();
    this.downloaded = true;
  }

  /** Quit and install. The renderer asks about unsaved changes first. */
  install(): void {
    if (!this.autoUpdater || !this.downloaded) throw new Error('No update has been downloaded.');
    this.deps.beforeInstall?.();
    this.autoUpdater.quitAndInstall();
  }
}
