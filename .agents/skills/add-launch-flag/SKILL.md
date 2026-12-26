---
name: add-launch-flag
description: Add or change a command-line flag or AWAPI_* environment variable for launching the AwapiCompare desktop app or CLI. Use when touching cliArgs.ts, src/cli/src/args.ts or InitialCompareSession.
---

# Add a launch flag

There are two separate parsers. Decide which one the request means:

- **Desktop**: `src/desktop/src/main/cliArgs.ts`. Ignores unknown flags, because
  Electron injects its own.
- **CLI**: `src/cli/src/args.ts`. Rejects unknown flags.

## Desktop flag

1. Update `parseDesktopArgs`. Support both `--flag value` and `--flag=value`,
   use `requireValue`, and resolve relative paths against `cwd`. Keep the
   parser free of `electron` imports.
2. If it has an environment variable, name it `AWAPI_*`. Flags win over
   variables.
3. If the renderer needs the value, extend `InitialCompareSession` in
   `src/shared/src/ipc.ts`; do not add a parallel channel. `App.tsx` reads it
   once on mount.
4. Do not reuse Chromium switch names. `--type` is already a known problem:
   `--type=merge` crashes the Electron binary when passed directly.

## Tests

Cover both spellings, the environment variable, precedence, a missing value,
an invalid value and relative paths in `cliArgs.test.ts` (or `args.test.ts`).
Parsers are expected to stay at 100% coverage. Coverage reporting skips the
desktop one, so check its branches yourself.

## Docs

- `docs/user-guide.md`, "Command line / launch flags": flag and variable tables.
- `docs/architecture.md`, "Launch arguments": only if the internal flow changes.
- The usage comment at the top of `cliArgs.ts`.

Finish with the `quality-check` skill.
