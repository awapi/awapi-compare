import type { InitialCompareSession } from '@awapi/shared';

import type { DesktopArgs } from './cliArgs.js';

export interface LaunchSessionDeps {
  /** Resolves to false for folders and for paths that do not exist. */
  isFile(path: string): Promise<boolean>;
  /** Path stored by an earlier `--set-left`, if any. */
  readPendingLeft(): Promise<string | null>;
  clearPendingLeft(): Promise<void>;
}

/**
 * Turn parsed launch arguments into the session the window opens with. The
 * file manager only passes paths, so files and folders are told apart here.
 */
export async function resolveLaunchSession(
  args: DesktopArgs,
  deps: LaunchSessionDeps,
): Promise<InitialCompareSession | null> {
  switch (args?.kind) {
    case 'openLeft':
      return openLeft(args.path, deps);
    case 'comparePending': {
      const left = await deps.readPendingLeft();
      if (left === null) return openLeft(args.path, deps);
      await deps.clearPendingLeft();
      return comparePaths(left, args.path, deps);
    }
    case 'compare': {
      const { session } = args;
      if (session.type !== 'folder' || session.rightRoot === undefined) return session;
      const asFiles = await comparePaths(session.leftRoot, session.rightRoot, deps);
      return asFiles.type === 'file' ? asFiles : session;
    }
    default:
      return null;
  }
}

async function openLeft(path: string, deps: LaunchSessionDeps): Promise<InitialCompareSession> {
  return (await deps.isFile(path))
    ? { type: 'file', leftPath: path }
    : { type: 'folder', leftRoot: path, mode: 'quick' };
}

async function comparePaths(
  left: string,
  right: string,
  deps: LaunchSessionDeps,
): Promise<InitialCompareSession> {
  const [leftIsFile, rightIsFile] = await Promise.all([deps.isFile(left), deps.isFile(right)]);
  return leftIsFile && rightIsFile
    ? { type: 'file', leftPath: left, rightPath: right }
    : { type: 'folder', leftRoot: left, rightRoot: right, mode: 'quick' };
}

/**
 * User arguments from `process.argv`. In development Electron is started with
 * the app's own path as its first non-flag argument, which is not a user path.
 */
export function userArgs(argv: readonly string[], isPackaged: boolean): string[] {
  const args = argv.slice(1);
  if (isPackaged) return args;
  const appPath = args.findIndex((a) => !a.startsWith('-'));
  return appPath < 0 ? args : args.filter((_, i) => i !== appPath);
}
