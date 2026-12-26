---
name: quality-check
description: Run and interpret this repo's lint, typecheck, test and build gates. Use before committing, opening a PR or calling a code change done, and when CI fails.
---

# Quality check

Run from the repo root:

```bash
just lint
just typecheck
just test       # Vitest with coverage
just build      # CI also builds on Linux, macOS and Windows
```

While iterating, run one file: `pnpm exec vitest run path/to/file.test.ts`.
Finish with the full set. If `just` is missing, use the matching `pnpm` scripts
(`pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`).

## What the gates do not catch

- **Coverage ignores `src/desktop/**`** (see `vitest.config.ts`). A passing
  threshold says nothing about desktop code, so check that new desktop modules
  have a colocated `*.test.ts(x)`.
- **There are no end-to-end specs yet**, so `just test-e2e` has nothing to run.
  Check UI changes with `just dev`, which opens the `samples/` folders. If you
  cannot see the app, say the UI was not checked.
- **Monaco is stubbed in tests.** Editor behaviour needs a check in the app.
- **`src/shellex` (Rust) is only compiled in CI**, on Windows; it has no tests.
  Say so when changing it.

## Fixing failures

- Fix the cause. Do not lower thresholds, skip tests, add `eslint-disable` or
  loosen types to get a pass.
- `Failed to resolve entry for package "@awapi/shared"`: run
  `pnpm --filter @awapi/shared build`.
- Stale type errors after moving files: run `pnpm exec tsc -b --force`.

Report which gates ran and their results, including anything skipped.
