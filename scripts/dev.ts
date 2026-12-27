#!/usr/bin/env tsx
/**
 * Runs the desktop app in dev mode. Invoked by `just dev`; written in Node
 * (not bash) so it behaves the same from PowerShell, Git Bash and zsh.
 *
 * Reads AWAPI_LEFT / AWAPI_RIGHT / AWAPI_MODE (set by the justfile).
 * Relative folders are resolved against the repo root, and an empty value
 * means "start with no preloaded session".
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();

// The desktop app imports @awapi/shared via its published `exports`
// (`dist/index.js`). Vite resolves that before it starts watching, so a
// missing dist (fresh clone, `just clean`) fails dev with
// "Failed to resolve entry for package @awapi/shared". Build it on demand.
const pnpm = (...args: string[]): number =>
  // `shell` is needed to run pnpm.cmd on Windows; the args are constants.
  spawnSync('pnpm', args, { stdio: 'inherit', shell: true, env }).status ?? 1;

const abspath = (p: string | undefined): string => (p ? resolve(root, p) : '');

// Electron hosts (VS Code, Claude Code) export ELECTRON_RUN_AS_NODE=1 to
// their child processes. It makes electron.exe behave as plain Node, so
// `require('electron').app` is undefined and the main process crashes.
const { ELECTRON_RUN_AS_NODE: _runAsNode, ...clean } = process.env;
const env: NodeJS.ProcessEnv = {
  ...clean,
  AWAPI_LEFT: abspath(process.env['AWAPI_LEFT']),
  AWAPI_RIGHT: abspath(process.env['AWAPI_RIGHT']),
  AWAPI_MODE: process.env['AWAPI_MODE'] ?? 'quick',
};

if (!existsSync(resolve(root, 'src/shared/dist/index.js'))) {
  console.error('==> First-run setup: building workspace libraries (@awapi/shared)...');
  const status = pnpm('--filter', '@awapi/shared', 'build');
  if (status !== 0) process.exit(status);
}

process.exit(pnpm('--filter', '@awapi/desktop', 'dev'));
