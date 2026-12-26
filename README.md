# AwapiCompare

[![CI](https://github.com/awapi/awapi-compare/actions/workflows/ci.yml/badge.svg)](https://github.com/awapi/awapi-compare/actions/workflows/ci.yml)

A cross-platform (Windows, macOS, Linux) file and folder comparison tool by
**Awapi**.

> **Status:** early scaffolding. Progress is tracked in
> [`todo/plan.md`](todo/plan.md).

## Features (v1 scope)

- Recursive folder compare with color-coded diff tree
- Text, binary/hex, and image file compare
- Copy left ↔ right with context menu and hotkeys
- Include/exclude rules with wildcards (`*`, `**`, `?`, negation)
- Inline text editing and save
- Session save/load
- Finder and Explorer right-click menus
- CLI / launch flags: `awapi-compare --left <a> --right <b> [--mode quick|thorough|binary]`
  (see [`docs/user-guide.md`](docs/user-guide.md#command-line--launch-flags))
- Update checks, with in-app install on Windows and AppImage
- Free and open source (Apache 2.0)

## Installation

### macOS

1. Download the latest `.dmg` from the [Releases](https://github.com/awapi/awapi-compare/releases) page.
2. Open the `.dmg` and drag **AwapiCompare** into your `/Applications` folder.
3. Because the app is **not notarized by Apple**, macOS blocks the first launch. Open it once, dismiss the message, then go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. (On macOS 14 and earlier you can also right-click the app → **Open**.)
   If that doesn't work, run this once in Terminal:
   ```bash
   xattr -cr "/Applications/AwapiCompare.app"
   ```
4. Launch AwapiCompare normally from Launchpad or Spotlight.
5. Optional: **Preferences → Finder** adds AwapiCompare to Finder's right-click menu.

### Windows

1. Download the latest `.exe` installer from the [Releases](https://github.com/awapi/awapi-compare/releases) page.
2. Run the installer. If SmartScreen warns about an unknown publisher, click **More info → Run anyway**.
3. AwapiCompare is added to Explorer's right-click menu; you can remove it in **Preferences → Explorer**.

### Linux

1. Download the latest `.AppImage` or `.deb` from the [Releases](https://github.com/awapi/awapi-compare/releases) page.
2. **AppImage:** make it executable and run it:
   ```bash
   chmod +x AwapiCompare-*.AppImage && ./AwapiCompare-*.AppImage
   ```
   **deb:** install with `sudo dpkg -i AwapiCompare-*.deb`

## Stack

- Electron + React + TypeScript, bundled with `electron-vite`
- pnpm workspaces (`src/*`)
- `just` for dev/build/test/package/release
- Vitest (unit + coverage) and Playwright (E2E)

## Getting started

```bash
just install
just dev
```

See:

- [`docs/`](docs/) — end-user + developer documentation
- [`docs/contributing.md`](docs/contributing.md) — contributor workflow
- [`AGENTS.md`](AGENTS.md) —
  rules for automated agents

## License

Licensed under the [Apache License 2.0](LICENSE). Free to use, modify, and
distribute.
