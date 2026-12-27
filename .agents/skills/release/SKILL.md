---
name: release
description: Cut, publish or troubleshoot an AwapiCompare release, including choosing and bumping the version number. Use when asked to release, ship a version, bump the version, tag, or publish a draft release.
---

# Release AwapiCompare

`just release X.Y.Z` bumps every `src/*` package, commits, **pushes the current
branch**, then pushes tag `vX.Y.Z`. The tag starts `.github/workflows/release.yml`,
which builds all installers into a *draft* GitHub Release. Publishing the draft
is what makes installed apps offer the update.

## What the user means

"Release", "ship it" and "bump the version" all mean **a new GitHub release**.

- Do not build or install anything locally for it. GitHub Actions builds the
  installers. If other testing is unfinished, mention it in one line; it does
  not hold up the release unless you know of a serious bug.
- The request itself approves the bump, commit, push and tag. Choose the
  version, tell the user which one and why in a sentence, and continue. Ask
  only if a preflight check fails.
- Publishing the draft is separate and always needs its own yes (step 4).
- Never bump versions by hand first. The recipe does the bump, and
  `npm version` fails when the version is unchanged.

## 1. Preflight

Stop and report if any check fails. When CI is green for exactly this commit,
the last line (local lint, typecheck, test, build) can be skipped.

```bash
git fetch --tags origin
git ls-remote --tags origin             # the tags on GitHub are the ones that count
git status -sb                          # on main, clean, not behind origin/main
git describe --tags --abbrev=0          # last local tag (verify against ls-remote above)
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

## 3. Release

Use the version the user gave, or the one you chose in step 2. Pushing the tag
is public and cannot be undone, so check the number before you run this:

```bash
just release X.Y.Z
gh run list --workflow=Release --limit 5    # find the run for vX.Y.Z
gh run watch <run-id> --exit-status
```

Prefer this over `just release X.Y.Z publish`, which skips reviewing the draft.

Without the GitHub CLI (`gh`), releasing still works. Follow the build at
<https://github.com/awapi/awapi-compare/actions>, or read
`https://api.github.com/repos/awapi/awapi-compare/actions/runs`. Drafts are only
visible to signed-in maintainers, so give the user the
[releases page](https://github.com/awapi/awapi-compare/releases) to publish from.

## 4. Review and publish

```bash
gh release view vX.Y.Z --json isDraft,assets --jq '.isDraft, .assets[].name'
```

Expect x64 and arm64 files for each OS, plus the update metadata:

- macOS: `.dmg`, `.zip`, `latest-mac.yml`
- Windows: `-setup.exe`, `latest.yml` (there is no MSI)
- Linux: `.AppImage`, `.deb`, and `latest-linux*.yml`

Offer to draft release notes from the commit list. Get an explicit yes before
publishing, because it reaches every user:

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
