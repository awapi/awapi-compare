import { promises as fsPromises } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, Menu, app, ipcMain } from 'electron';

import { IpcChannel } from '@awapi/shared';

import { parseDesktopArgs } from './cliArgs.js';
import { resolveLaunchSession, userArgs } from './launchSession.js';
import { mergeExitCode, type FileStamp } from './mergeExit.js';
import {
  attachProgressBridge,
  createServices,
  installApplicationMenu,
  registerIpcHandlers,
  type Services,
} from './services/index.js';
import { ShellIntegrationService } from './services/shellIntegrationService.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

/**
 * Tracks per-window "the renderer has confirmed it's safe to close
 * any unsaved changes". Set by the `app.closeWindow` IPC; consulted
 * by the `close` handler so the second close (after the user clicked
 * Save / Don't Save) goes through unimpeded.
 */
const closeApprovedWindows = new WeakSet<BrowserWindow>();

// Resolves to <repo>/resources/icon-512x512.png both in dev (electron-vite
// serves the main process from src/desktop/out/main) and in packaged builds
// where electron-builder copies resources/ next to the app bundle.
// On macOS and Windows, electron-builder uses icon.icns / icon.ico for
// the OS-level app icon; this PNG is the in-process window/taskbar icon
// used during development and on Linux.
// 512×512 is used instead of the 1024×1024 source because the Linux window
// manager (and XDG hicolor theme) only recognise standard sizes up to 512;
// passing a 1024×1024 PNG causes the taskbar/launcher icon to go missing.
const APP_ICON_PATH = join(__dirname, '../../../../resources/icon-512x512.png');

/** Set when the app was launched with `--type merge`; drives the exit code. */
let mergeLaunch: { outputPath: string; before: FileStamp | null } | null = null;

async function statStamp(path: string): Promise<FileStamp | null> {
  try {
    const st = await fsPromises.stat(path);
    return { mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    return null;
  }
}

function createMainWindow(services: Services): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    title: 'AwapiCompare',
    icon: APP_ICON_PATH,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  const detachProgress = attachProgressBridge(win, services);
  win.on('closed', detachProgress);

  // Intercept the first close attempt so the renderer can prompt the
  // user about any unsaved changes. The renderer either calls back
  // via `app.closeWindow` (which sets the approval flag and we let
  // the second close go through) or simply does nothing (cancel).
  win.on('close', (event) => {
    if (closeApprovedWindows.has(win)) return;
    if (win.webContents.isDestroyed()) return;
    event.preventDefault();
    win.webContents.send(IpcChannel.AppRequestClose);
  });

  win.once('ready-to-show', () => win.show());

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return win;
}

void app.whenReady().then(async () => {
  const userDataPath = app.getPath('userData');
  const shellIntegration = new ShellIntegrationService(userDataPath);

  let args = null;
  try {
    args = parseDesktopArgs(userArgs(process.argv, app.isPackaged));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[awapi] CLI argument error: ${msg}`);
  }

  // --register-shell / --unregister-shell: manage Explorer / Finder menu entries.
  if (args?.kind === 'registerShell') {
    try {
      await shellIntegration.register(app.getPath('exe'));
      // eslint-disable-next-line no-console
      console.log('[awapi] Shell integration registered');
    } catch (err) {
      console.error('[awapi] Shell integration registration failed:', err);
    }
    app.quit();
    return;
  }
  if (args?.kind === 'unregisterShell') {
    await shellIntegration.unregister();
    // eslint-disable-next-line no-console
    console.log('[awapi] Shell integration unregistered');
    app.quit();
    return;
  }

  // --set-left <path>: store the picked path as the pending left side and
  // exit immediately so Explorer doesn't wait on a visible window.
  const pendingPickFile = join(userDataPath, 'shell-pick.json');
  if (args?.kind === 'setLeft') {
    // No window follows, so don't bounce in the macOS Dock.
    app.dock?.hide();
    try {
      await fsPromises.writeFile(
        pendingPickFile,
        JSON.stringify({ path: args.path, ts: Date.now() }),
        'utf8',
      );
      // eslint-disable-next-line no-console
      console.log(`[awapi] Pending pick stored: ${args.path}`);
    } catch (err) {
      console.error('[awapi] Failed to store pending pick:', err);
    }
    app.quit();
    return;
  }

  const initialCompare = await resolveLaunchSession(args, {
    isFile: (path) => fsPromises.stat(path).then((st) => st.isFile(), () => false),
    readPendingLeft: async () => {
      try {
        const pick = JSON.parse(await fsPromises.readFile(pendingPickFile, 'utf8')) as {
          path?: unknown;
        };
        return typeof pick.path === 'string' ? pick.path : null;
      } catch {
        return null;
      }
    },
    clearPendingLeft: () => fsPromises.unlink(pendingPickFile).catch(() => undefined),
  });
  if (initialCompare?.type === 'merge') {
    mergeLaunch = {
      outputPath: initialCompare.outputPath,
      before: await statStamp(initialCompare.outputPath),
    };
  }

  // Auto-register Windows Explorer context menu entries on first launch.
  // Idempotent: skipped when entries are already present, or when the user
  // removed them in Preferences.
  if (process.platform === 'win32') {
    Promise.all([shellIntegration.isRegistered(), shellIntegration.isOptedOut()]).then(([already, optedOut]) => {
      if (!already && !optedOut) {
        shellIntegration.register(app.getPath('exe')).catch((err: unknown) => {
          console.warn('[awapi] Auto shell-integration registration failed:', err);
        });
      }
    }).catch(() => undefined);
  }

  const rulesFile = join(userDataPath, 'rules.json');
  const sessionsDir = join(userDataPath, 'sessions');
  const recentsFile = join(userDataPath, 'recents.json');
  const services = createServices({
    rules: {
      filePath: rulesFile,
      dirPath: dirname(rulesFile),
      fs: fsPromises,
    },
    session: {
      dirPath: sessionsDir,
      fs: fsPromises,
    },
    recents: {
      filePath: recentsFile,
      dirPath: userDataPath,
      fs: fsPromises,
    },
    dialog: {
      getTargetWindow: () =>
        BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null,
    },
    initialCompare,
    shellIntegration,
    beforeUpdateInstall: () => {
      // The renderer already asked about unsaved changes.
      for (const win of BrowserWindow.getAllWindows()) closeApprovedWindows.add(win);
    },
  });
  // Register IPC handlers BEFORE any potentially-failing async work so a
  // bad rules.json on disk can never leave handlers un-registered (which
  // would surface to the renderer as "No handler registered for ...").
  registerIpcHandlers(ipcMain, services);

  // Renderer signals "user has resolved unsaved-changes prompts; go
  // ahead and close the window". We mark the sender's window as
  // approved so the next `close` handler doesn't re-prompt.
  ipcMain.on(IpcChannel.AppCloseWindow, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    closeApprovedWindows.add(win);
    win.close();
  });
  // eslint-disable-next-line no-console
  console.log('[awapi] IPC handlers registered');
  // Best-effort: warm the rules cache. Failures here are non-fatal.
  try {
    await services.rules.get();
  } catch (err) {
    console.warn('[awapi] rules.get() failed on startup:', err);
  }
  installApplicationMenu(
    {
      Menu,
      getTargetWindow: () =>
        BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null,
    },
    {
      platform: process.platform,
      appName: app.getName(),
      isDev: process.env['ELECTRON_RENDERER_URL'] !== undefined,
    },
  );
  createMainWindow(services);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow(services);
  });
});

app.on('window-all-closed', () => {
  if (mergeLaunch) {
    // Launched as a merge tool: report whether the result was saved so
    // `git mergetool` (trustExitCode) can tell success from "abandoned".
    const launch = mergeLaunch;
    void statStamp(launch.outputPath).then((after) => {
      app.exit(mergeExitCode(launch.before, after));
    });
    return;
  }
  if (process.platform !== 'darwin') app.quit();
});
