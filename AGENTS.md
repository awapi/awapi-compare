# Agent Instructions — AwapiCompare

These instructions apply to **every** AI agent interaction in this
repository. Read them before proposing or executing changes.

## Project

**AwapiCompare** by **Awapi** — a cross-platform (Windows, macOS, Linux)
file and folder comparison tool. Free and open source (Apache 2.0).
Installs updates itself on Windows and AppImage; other builds link to the
release page.

## Stack

- Electron + React + TypeScript, bundled with `electron-vite`
- pnpm workspaces (`src/*`)
- `just` task runner
- Vitest (unit + coverage) and Playwright (E2E)

## Commands

| Task                     | Command                                        |
| ------------------------ | ---------------------------------------------- |
| Install dependencies     | `just install`                                 |
| Run the app with samples | `just dev`                                     |
| Lint / typecheck / test  | `just lint`, `just typecheck`, `just test`     |
| Run one test file        | `pnpm exec vitest run path/to/file.test.ts`    |
| Build all workspaces     | `just build`                                   |

`just --list` shows the rest.

## Skills

Step-by-step workflows live in `.agents/skills/<name>/SKILL.md`. If your tool
does not load them automatically, open the file before starting that task.

- [`quality-check`](.agents/skills/quality-check/SKILL.md) — before calling a
  code change done.
- [`add-ipc-channel`](.agents/skills/add-ipc-channel/SKILL.md) — any new
  main ↔ renderer capability.
- [`add-launch-flag`](.agents/skills/add-launch-flag/SKILL.md) — CLI flags and
  `AWAPI_*` variables.
- [`release`](.agents/skills/release/SKILL.md) — versioning and releases.

### Releases and version bumps

"Release", "ship", "cut a version" and "bump the version" all mean the same
thing here: **a new release on GitHub**, never a local build or install.

- Open `.agents/skills/release/SKILL.md` and follow it, even if your tool did
  not load it.
- `just release X.Y.Z` bumps the version, commits, tags and pushes; GitHub
  Actions builds the installers. Never bump versions by hand.
- The request is the approval to do that. Pick the version, say which one, and
  go. Do not add local installer tests or other work the user did not ask for.
- Publishing the finished draft still needs the user's yes.

### Adding or changing a skill (all tools)

`.agents/skills/` is the only place for real skill files. `.claude/skills/`
contains symlinks to them, so an edit made through either path reaches every
tool. On Windows without symlink support they are checked out as small text
files and are not loaded, so open the files in `.agents/skills/` yourself.

1. Create or edit `.agents/skills/<name>/SKILL.md`. Do this even if your tool
   defaults to `.claude/skills/` or `.github/skills/`.
2. After adding, renaming or deleting a skill, run `just sync-skills` and
   update the list above.
3. Never replace a symlink in `.claude/skills/` with a copy.

## Plan

Outstanding work is tracked in [`todo/plan.md`](todo/plan.md).

- When the user asks for something specific, do that. Pick the next unchecked
  item only when asked to continue the plan.
- If your change completes a plan item, tick its checkbox in the same PR.
- Put scope changes to the plan in their own `plan: ...` PR.

## Repository layout (MUST be respected)

- **All source code** lives under `src/`. Never create source files at
  the repo root or under `apps/` / `packages/`.
- **All documentation** lives under `docs/`. Only the following markdown
  files may appear at the repo root: `README.md`, `AGENTS.md`,
  `THIRD_PARTY_NOTICES.md`, plus `LICENSE` and anything under
  `.github/`, `.agents/`, `.claude/` and `todo/`.
- **Unit tests** colocate with source as `*.test.ts` / `*.test.tsx`.
- **End-to-end tests** belong in `tests/e2e/` with fixtures in `tests/fixtures/`.
- **Workspaces**: `src/desktop` (Electron app), `src/shared` (types + IPC),
  `src/cli` (CLI entry). `src/shellex` is the Rust Windows Explorer
  extension and is not a pnpm workspace.

## Code style

- TypeScript strict mode; `noUncheckedIndexedAccess` is on.
- No `any` without written justification.
- ESM only (`"type": "module"` throughout).
- Prefer named exports over default exports.
- React function components with hooks. Zustand for renderer state. No
  class components.
- File names: `camelCase.ts` for modules, `PascalCase.tsx` for React
  components.

## Security rules (non-negotiable)

- `BrowserWindow` must use `contextIsolation: true`, `sandbox: true`,
  `nodeIntegration: false`.
- **The renderer never imports Node APIs.** All filesystem, OS, network,
  and credential operations live in the main process.
- All main ↔ renderer communication goes through the typed IPC surface
  defined in `src/shared/src/ipc.ts` and exposed via `contextBridge` in
  `src/desktop/src/preload/index.ts`.
- The Content Security Policy in `index.html` must remain restrictive
  (no `unsafe-eval`; no remote script sources).

## Testing expectations

- **Every new module requires unit tests.** PRs without tests will be
  rejected.
- Vitest enforces ≥80% lines overall but **does not measure
  `src/desktop/`**, so check desktop coverage yourself.
- Aim for **100% on pure-logic modules** (rules engine, diff classifier,
  CLI arg parsers).
- Pure logic must be testable **without importing `electron`**.
- Services that touch the filesystem or HTTP must accept their
  dependencies via constructor/factory injection so tests can use
  `memfs` or fakes.
- There are no Playwright E2E specs yet. Check UI changes with `just dev`.

## Commits & PRs

- Commit, push, tag or publish only when the user asks. Asking for a release
  or a version bump covers the commit, push and tag it needs.
- Create a branch only when the user asks for one. Work on the current
  branch, even if it is `main`.
- **Conventional Commits** (`feat:`, `fix:`, `chore:`, `docs:`,
  `test:`, `refactor:`, `plan:`).
- Every PR must pass `just lint`, `just typecheck`, `just test` before
  review.
- Do not bypass Git hooks (`--no-verify` is forbidden).

## Dependencies

- **No GPL, AGPL, or SSPL-licensed dependencies.** The project is
  licensed under Apache 2.0. Run `just notices` before adding a new
  dependency and verify its license is MIT / BSD / Apache-2.0 / ISC or
  similarly permissive.
- Prefer small, well-maintained packages over large frameworks.

## Files agents must NOT edit without explicit user request

- `LICENSE`
- `electron-builder.yml` (the `publish:` block in particular)
- `.github/workflows/release.yml`
- Anything under `todo/` except ticking a checkbox that corresponds to
  a completed task in the same PR.

## When in doubt

Ask. Never guess about security boundaries or the IPC
contract — they are the product's foundation.
