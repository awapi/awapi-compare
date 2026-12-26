#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';

import { parseCliArgs } from './args.js';
import { appArgs, findApp } from './launch.js';

const USAGE = `Usage: awapi-compare <left> <right> [--mode quick|thorough|binary]
       awapi-compare --left <left> --right <right> [--base <base>] --output <merged>
`;

/**
 * Start the desktop app and wait for it, passing its exit code on, so the
 * command works as a `git difftool` / `git mergetool`.
 */
function main(argv: readonly string[]): void {
  try {
    const cli = parseCliArgs(argv);
    const app = findApp({
      platform: process.platform,
      env: process.env,
      home: homedir(),
      exists: existsSync,
    });
    const env = { ...process.env };
    // Set inside some editors' terminals; it would start the app as plain Node.
    delete env['ELECTRON_RUN_AS_NODE'];
    const child = spawn(app, appArgs(cli, process.cwd()), { stdio: 'inherit', env });
    child.on('error', (err) => fail(err.message));
    child.on('exit', (code) => process.exit(code ?? 1));
  } catch (err) {
    fail(`${err instanceof Error ? err.message : String(err)}\n${USAGE.trimEnd()}`);
  }
}

function fail(message: string): void {
  process.stderr.write(`awapi-compare: ${message}\n`);
  process.exit(2);
}

main(process.argv.slice(2));
