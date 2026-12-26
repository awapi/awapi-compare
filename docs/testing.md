# Testing

## Layers

- **Unit tests** — Vitest, colocated as `*.test.ts` next to the module
  under test. No `electron` imports allowed.
- **Integration tests** — Vitest, same location. Allowed to wire
  multiple modules together; use `memfs` for filesystem and
  injected fakes for HTTP.
- **End-to-end tests** — Playwright with the `electron` launcher,
  `tests/e2e/*.spec.ts`. Fixtures under `tests/fixtures/`. **None written yet.**

## Coverage thresholds

Enforced by [`vitest.config.ts`](../vitest.config.ts):

- Lines / statements / functions ≥ 80% overall.
- Branches ≥ 75%.

`src/desktop/**` is currently excluded from coverage measurement.

Expected in review, not enforced: **100% on pure-logic modules** (rules
engine, diff classifier, CLI arg parsers).

## Running

```bash
just test          # unit + integration with coverage
just test-watch    # vitest watch mode
just test-e2e      # Playwright (builds first)
just coverage      # open HTML report
```

## Mocking guidelines

- Filesystem: `memfs` via constructor injection. Services accept an
  `fs` parameter so tests pass a memfs instance.
- HTTP: inject a fake; no HTTP mocking library is installed.
- Electron APIs: wrap in an adapter interface; unit tests use a fake.
