import { describe, expect, it, vi } from 'vitest';

import { IpcChannel } from '@awapi/shared';

import { createServices, registerIpcHandlers, type Services } from './index.js';
import { UpdaterService } from './updaterService.js';

interface Handler {
  (event: unknown, ...args: unknown[]): unknown;
}

function fakeIpcMain() {
  const handlers = new Map<string, Handler>();
  const onListeners = new Map<string, Handler>();
  return {
    handle: vi.fn((channel: string, handler: Handler) => {
      if (handlers.has(channel)) throw new Error(`double-registered: ${channel}`);
      handlers.set(channel, handler);
    }),
    on: vi.fn((channel: string, handler: Handler) => {
      onListeners.set(channel, handler);
    }),
    invoke: async (channel: string, ...args: unknown[]): Promise<unknown> => {
      const h = handlers.get(channel);
      if (!h) throw new Error(`no handler for ${channel}`);
      return h({}, ...args);
    },
    channels: (): string[] => [...handlers.keys()],
  };
}

function fakeServices(): Services {
  return createServices({
    updater: new UpdaterService({
      currentVersion: '1.0.0',
      fetch: () => Promise.resolve(Response.json({ tag_name: 'v1.0.0' })),
      canInstall: false,
      loadAutoUpdater: () => Promise.reject(new Error('unused')),
    }),
  });
}

describe('registerIpcHandlers', () => {
  it('wires every renderer-invoked IPC channel exactly once', () => {
    const mockIpc = fakeIpcMain();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    registerIpcHandlers(mockIpc as any, fakeServices());

    const expected = Object.values(IpcChannel).filter(
      (c) =>
        // Push-only / non-invoke channels (handled separately).
        c !== IpcChannel.FsScanProgress &&
        c !== IpcChannel.AppMenuAction &&
        c !== IpcChannel.AppRequestClose &&
        c !== IpcChannel.AppCloseWindow &&
        // Fire-and-forget send channels (use ipcMain.on, not handle).
        c !== IpcChannel.AppRevealInFolder &&
        c !== IpcChannel.AppSetNativeTheme,
    );
    expect(mockIpc.channels().sort()).toEqual([...expected].sort());
  });

  it('translates NotImplementedError into an E_NOT_IMPLEMENTED IPC error', async () => {
    const mockIpc = fakeIpcMain();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    registerIpcHandlers(mockIpc as any, fakeServices());

    await expect(
      mockIpc.invoke(IpcChannel.SftpConnect, {}),
    ).rejects.toMatchObject({ code: 'E_NOT_IMPLEMENTED' });
  });

  it('returns skeleton values for handlers that are already functional', async () => {
    const mockIpc = fakeIpcMain();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    registerIpcHandlers(mockIpc as any, fakeServices());

    await expect(mockIpc.invoke(IpcChannel.UpdaterCheck)).resolves.toEqual({ available: false });
    await expect(mockIpc.invoke(IpcChannel.RulesGet)).resolves.toEqual([]);
    await expect(mockIpc.invoke(IpcChannel.SessionList)).resolves.toEqual([]);
  });
});
