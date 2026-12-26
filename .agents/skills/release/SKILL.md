---
name: release
description: Cut, publish or troubleshoot an AwapiCompare release, including choosing and bumping the version number. Use when asked to release, ship a version, bump the version, tag, or publish a draft release.
---

# Release AwapiCompare

`just release X.Y.Z` bumps every `src/*` package, commits, **pushes the current
branch**, then pushes tag `vX.Y.Z`. The tag starts `.github/workflows/release.yml`,
which builds all installers into a *draft* GitHub Release. Publishing the draft
is what makes installed apps offer the update.

**Never bump versions by hand first.** The recipe does the bump, and
`npm version` fails when the version is unchanged. If asked only to "bump the
version", explain this and offer a release.

## 1. Preflight

Stop and report if any check fails.

```bash
git fetch --tags origin
git status -sb                          # on main, clean, not behind origin/main
git describe --tags --abbrev=0          # last release
git log --oneline "$(git describe --tags --abbrev=0)"..HEAD
gh auth status
gh run list --workflow=CI --branch main --limit 1
just lint && just typecheck && just test && just build
```

- The tree must be clean: the recipe runs `git add -A` and would commit
  anything lying around.
- If there are no commits since the last tag, there is nothing to release.
- CI must be green for the current `origin/main` commit. Unpushed commits have
  not been through CI, so point them out.

## 2. Choose the version

Read the current version from `src/desktop/package.json`. The root
`package.json` stays at `0.0.0`. While the project is on `0.x`:

- **patch** (`0.2.6` → `0.2.7`): fixes, docs, chores, small improvements.
- **minor** (`0.2.6` → `0.3.0`): notable features or breaking changes.

Commit prefixes are not used consistently, so read the changes themselves.

## 3. Confirm, then release

Show the user the proposed version, the commits it includes and any warnings.
Get an explicit yes for that version, because pushing the tag is public. Then:

```bash
just release X.Y.Z
gh run list --workflow=Release --limit 5    # find the run for vX.Y.Z
gh run watch <run-id> --exit-status
```

Prefer this over `just release X.Y.Z publish`, which skips reviewing the draft.

## 4. Review and publish

```bash
gh release view vX.Y.Z --json isDraft,assets --jq '.isDraft, .assets[].name'
```

Expect x64 and arm64 files for each OS, plus the update metadata:

- macOS: `.dmg`, `.zip`, `latest-mac.yml`
- Windows: `-setup.exe`, `latest.yml` (there is no MSI)
- Linux: `.AppImage`, `.deb`, and `latest-linux*.yml`

Offer to draft release notes from the commit list. Get a second explicit yes
before publishing, because it reaches every user:

```bash
just publish X.Y.Z
```

## If something fails

- **Before the tag was pushed:** see which steps finished (`git log -1`,
  `git tag -l vX.Y.Z`, `git status`) and continue from there. Do not rerun the
  recipe with the same version once the bump is committed.
- **Workflow failed on something transient:** `gh run rerun <run-id> --failed`.
- **Workflow failed because of the code:** fix it on `main` and release the
  next patch version.
- Never move, delete or force-push a tag, or delete a release, unless the user
  explicitly asks for it.
