import { describe, expect, it, vi } from 'vitest';

import { UpdaterService, canInstallUpdates, isNewer, type AutoUpdaterLike } from './updaterService.js';

function release(tag: string, ok = true): typeof globalThis.fetch {
  return vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 403,
    json: () => Promise.resolve({ tag_name: tag, html_url: 'https://example.test/r' }),
  });
}

function setup(fetch: typeof globalThis.fetch, canInstall = true) {
  const autoUpdater: AutoUpdaterLike = {
    autoDownload: true,
    autoInstallOnAppQuit: false,
    checkForUpdates: vi.fn().mockResolvedValue(undefined),
    downloadUpdate: vi.fn().mockResolvedValue(undefined),
    quitAndInstall: vi.fn(),
  };
  const beforeInstall = vi.fn();
  const service = new UpdaterService({
    currentVersion: '0.2.6',
    fetch,
    canInstall,
    loadAutoUpdater: () => Promise.resolve(autoUpdater),
    beforeInstall,
  });
  return { service, autoUpdater, beforeInstall };
}

describe('UpdaterService.check', () => {
  it('reports a newer release', async () => {
    await expect(setup(release('v0.10.0')).service.check()).resolves.toEqual({
      available: true,
      version: '0.10.0',
      url: 'https://example.test/r',
      canInstall: true,
    });
  });

  it('reports nothing for the same or an older release', async () => {
    await expect(setup(release('v0.2.6')).service.check()).resolves.toEqual({ available: false });
  });

  it('says when the check failed instead of claiming to be up to date', async () => {
    await expect(setup(release('', false)).service.check()).resolves.toMatchObject({
      available: false,
      error: expect.stringContaining('403'),
    });
    const offline = vi.fn().mockRejectedValue(new Error('offline'));
    await expect(setup(offline).service.check()).resolves.toEqual({ available: false, error: 'offline' });
  });
});

describe('UpdaterService.download / install', () => {
  it('downloads first and installs on request', async () => {
    const { service, autoUpdater, beforeInstall } = setup(release('v1.0.0'));
    expect(() => service.install()).toThrow(/No update/);
    await service.download();
    expect(autoUpdater).toMatchObject({ autoDownload: false, autoInstallOnAppQuit: true });
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    service.install();
    expect(beforeInstall).toHaveBeenCalledBefore(vi.mocked(autoUpdater.quitAndInstall));
  });

  it('refuses to install after a failed download or where it is unsupported', async () => {
    const { service, autoUpdater } = setup(release('v1.0.0'));
    vi.mocked(autoUpdater.downloadUpdate).mockRejectedValue(new Error('disk full'));
    await expect(service.download()).rejects.toThrow('disk full');
    expect(() => service.install()).toThrow(/No update/);
    await expect(setup(release('v1.0.0'), false).service.download()).rejects.toThrow(/cannot update/);
  });
});

describe('helpers', () => {
  it('canInstallUpdates is limited to Windows and AppImage builds', () => {
    const on = (platform: NodeJS.Platform, appImagePath?: string, isPackaged = true) =>
      canInstallUpdates({ platform, isPackaged, appImagePath });
    expect(on('win32')).toBe(true);
    expect(on('linux', '/x.AppImage')).toBe(true);
    expect(on('linux')).toBe(false);
    expect(on('darwin')).toBe(false);
    expect(on('win32', undefined, false)).toBe(false);
  });

  it('isNewer compares numerically', () => {
    expect(isNewer('v1.0.0', '0.9.9')).toBe(true);
    expect(isNewer('0.2.10', '0.2.9')).toBe(true);
    expect(isNewer('0.1.9', '0.2.0')).toBe(false);
    expect(isNewer('', '0.2.0')).toBe(false);
  });
});
