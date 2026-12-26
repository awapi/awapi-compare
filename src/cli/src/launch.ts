import { posix, resolve, win32 } from 'node:path';

import type { ParsedCli } from './args.js';

export interface LaunchEnv {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  home: string;
  exists(path: string): boolean;
}

/** Where the desktop app may be, most specific first. `AWAPI_APP` overrides. */
export function appCandidates({ platform, env, home }: Omit<LaunchEnv, 'exists'>): string[] {
  const override = env['AWAPI_APP'];
  if (override) return [override];
  if (platform === 'darwin') {
    const inBundle = 'AwapiCompare.app/Contents/MacOS/AwapiCompare';
    return ['/Applications', posix.join(home, 'Applications')].map((d) => posix.join(d, inBundle));
  }
  if (platform === 'win32') {
    const local = env['LOCALAPPDATA'] ?? win32.join(home, 'AppData', 'Local');
    return [
      win32.join(local, 'Programs', 'AwapiCompare', 'AwapiCompare.exe'),
      win32.join(local, 'Programs', '@awapidesktop', 'AwapiCompare.exe'),
    ];
  }
  const onPath = (env['PATH'] ?? '').split(':').filter(Boolean);
  return ['/opt/AwapiCompare', ...onPath].map((d) => posix.join(d, 'awapicompare'));
}

export function findApp(env: LaunchEnv): string {
  const found = appCandidates(env).find((p) => env.exists(p));
  if (!found) {
    throw new Error('AwapiCompare was not found. Set AWAPI_APP to its full path.');
  }
  return found;
}

/** Launch flags for the desktop app, with paths made absolute against `cwd`. */
export function appArgs(cli: ParsedCli, cwd: string): string[] {
  const args = ['--left', resolve(cwd, cli.left), '--right', resolve(cwd, cli.right)];
  if (cli.mode !== undefined) args.push('--mode', cli.mode);
  if (cli.base !== undefined) args.push('--base', resolve(cwd, cli.base));
  if (cli.output !== undefined) args.push('--output', resolve(cwd, cli.output));
  return args;
}
