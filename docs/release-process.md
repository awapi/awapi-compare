# Release Process

## Cutting a release

1. Ensure `main` is green (CI passes).
2. Make sure the working tree is clean — the recipe runs `git add -A`.
3. Run `just release X.Y.Z`. This bumps versions, commits, tags, and
   pushes — CI picks up the tag, builds installers on all three OSes and
   uploads them to a **draft** GitHub Release. Don't bump versions by hand.
4. Review the draft, then run `just publish X.Y.Z` (needs the GitHub CLI), or
   open it on the Releases page and click **Publish release**. Installed apps only see
   published releases.

AI agents follow the [`release` skill](../.agents/skills/release/SKILL.md),
which adds preflight checks and failure handling.

## Packaging targets

The `electron-builder.yml` config produces the following installer set
per platform. All targets ship both x64 and arm64 binaries.

| OS      | Targets                                  | Notes                                                |
| ------- | ---------------------------------------- | ---------------------------------------------------- |
| macOS   | `.dmg` + `.zip`                          | Signed ad hoc. Updates are downloaded by hand.       |
| Windows | `.exe` (NSIS)                            | MSI is disabled; see `electron-builder.yml`.         |
| Linux   | `.AppImage` + `.deb`                     | `.AppImage` is consumed by `electron-updater`.       |

Local packaging of the **current OS** is done with `just package`.
Cross-platform packaging (e.g. building Windows installers from a Mac)
is done **only in CI** via `just package-all` — it requires Wine,
`fakeroot`, and other host-specific toolchains that we don't install on
developer machines.

## Auto-update (`electron-updater`)

- Feed: GitHub Releases on `awapi/awapi-compare` (public). The release
  workflow uploads `latest.yml`, `latest-mac.yml` and `latest-linux.yml`.
- The app checks at startup (at most once a day) and from **Help → Check for
  Updates…**.
- Windows and AppImage builds download and install in the app. macOS and
  `.deb` builds open the release page: macOS refuses self-updates without a
  Developer ID certificate.
- Both Windows architectures must be packaged in **one** `electron-builder`
  run. `latest.yml` is written once per run, so separate runs leave only the
  last architecture in it.

## Code signing

There are no paid certificates.

- **macOS:** signed ad hoc (`identity: "-"`), which gives the app a valid
  signature but no Apple approval. Users confirm the first launch under
  **System Settings → Privacy & Security → Open Anyway**, or run
  `xattr -dr com.apple.quarantine /Applications/AwapiCompare.app`.
- **Windows:** unsigned. SmartScreen shows "Windows protected your PC";
  users click **More info → Run anyway**.
- **Linux:** no warning for `.AppImage` (after `chmod +x`); `.deb`
  installs normally via `apt`/`dpkg`.

When certificates are provisioned:

- macOS: Apple Developer ID + notarization. Set `CSC_LINK`,
  `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_TEAM_ID`.
- Windows: EV or OV certificate. Set `WIN_CSC_LINK`,
  `WIN_CSC_KEY_PASSWORD`.

Flip `forceCodeSigning` to `true` in `electron-builder.yml` once wired.

## Local packaging quickstart

```bash
# macOS host: produce .dmg + .zip for x64 and arm64
just package mac

# Linux host: produce .AppImage + .deb for x64 and arm64
just package linux

# Windows host: produce .exe (NSIS); needs Rust and the Windows SDK
just package-win          # x64
just package-win arm64
```

Artifacts land in `release/`. The auto-update metadata files
(`latest-mac.yml`, `latest.yml`, `latest-linux.yml`) are generated
alongside the installers and must be uploaded to the GitHub Release.

