import { posix } from 'node:path';

/**
 * Finder Quick Actions: Automator workflows in `~/Library/Services`. macOS
 * picks them up without code signing. Everything here is `electron`-free.
 */

/** Filesystem surface, matching `node:fs/promises`. */
export interface QuickActionFs {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  writeFile(path: string, data: string): Promise<void>;
  readFile(path: string, encoding: 'utf8'): Promise<string>;
  rm(path: string, options: { recursive: true; force: true }): Promise<void>;
}

interface QuickAction {
  name: string;
  /** Shell script body; the selected paths are `"$@"`. */
  script: (open: string) => string;
}

const QUICK_ACTIONS: readonly QuickAction[] = [
  {
    name: 'AwapiCompare - Select Left Side',
    script: (open) => `${open} --set-left "$1"`,
  },
  {
    name: 'AwapiCompare - Compare',
    script: (open) =>
      [
        'if [ "$#" -ge 2 ]; then',
        `  ${open} --left "$1" --right "$2"`,
        'else',
        `  ${open} --compare-pending "$1"`,
        'fi',
      ].join('\n'),
  },
];

/** `/X/App.app/Contents/MacOS/App` → `/X/App.app`. Throws when it cannot be used. */
export function appBundleFromExe(exePath: string): string {
  const match = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(exePath);
  if (!match?.[1]) throw new Error('Finder integration needs the installed app.');
  if (exePath.includes('/AppTranslocation/') || exePath.startsWith('/Volumes/')) {
    throw new Error('Move AwapiCompare to the Applications folder first, then try again.');
  }
  return match[1];
}

function xml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function plist(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${body}
</plist>
`;
}

export function buildInfoPlist(name: string): string {
  return plist(`<dict>
  <key>NSServices</key>
  <array>
    <dict>
      <key>NSBackgroundColorName</key><string>background</string>
      <key>NSIconName</key><string>NSActionTemplate</string>
      <key>NSMenuItem</key>
      <dict><key>default</key><string>${xml(name)}</string></dict>
      <key>NSMessage</key><string>runWorkflowAsService</string>
      <key>NSRequiredContext</key>
      <dict><key>NSApplicationIdentifier</key><string>com.apple.finder</string></dict>
      <key>NSSendFileTypes</key>
      <array><string>public.item</string></array>
    </dict>
  </array>
</dict>`);
}

export function buildWorkflow(script: string): string {
  return plist(`<dict>
  <key>AMApplicationBuild</key><string>523</string>
  <key>AMApplicationVersion</key><string>2.10</string>
  <key>AMDocumentVersion</key><string>2</string>
  <key>actions</key>
  <array>
    <dict>
      <key>action</key>
      <dict>
        <key>AMAccepts</key>
        <dict>
          <key>Container</key><string>List</string>
          <key>Optional</key><true/>
          <key>Types</key><array><string>com.apple.cocoa.string</string></array>
        </dict>
        <key>AMActionVersion</key><string>2.0.3</string>
        <key>AMApplication</key><array><string>Automator</string></array>
        <key>AMParameterProperties</key>
        <dict>
          <key>COMMAND_STRING</key><dict/>
          <key>CheckedForUserDefaultShell</key><dict/>
          <key>inputMethod</key><dict/>
          <key>shell</key><dict/>
          <key>source</key><dict/>
        </dict>
        <key>AMProvides</key>
        <dict>
          <key>Container</key><string>List</string>
          <key>Types</key><array><string>com.apple.cocoa.string</string></array>
        </dict>
        <key>ActionBundlePath</key><string>/System/Library/Automator/Run Shell Script.action</string>
        <key>ActionName</key><string>Run Shell Script</string>
        <key>ActionParameters</key>
        <dict>
          <key>COMMAND_STRING</key><string>${xml(script)}</string>
          <key>CheckedForUserDefaultShell</key><true/>
          <key>inputMethod</key><integer>1</integer>
          <key>shell</key><string>/bin/sh</string>
          <key>source</key><string></string>
        </dict>
        <key>BundleIdentifier</key><string>com.apple.RunShellScript</string>
        <key>CFBundleVersion</key><string>2.0.3</string>
        <key>CanShowSelectedItemsWhenRun</key><false/>
        <key>CanShowWhenRun</key><true/>
        <key>Class Name</key><string>RunShellScriptAction</string>
        <key>InputUUID</key><string>0E4A9A2C-52A5-4C5F-9F2B-6E1B7C2D0A01</string>
        <key>OutputUUID</key><string>0E4A9A2C-52A5-4C5F-9F2B-6E1B7C2D0A02</string>
        <key>UUID</key><string>0E4A9A2C-52A5-4C5F-9F2B-6E1B7C2D0A03</string>
      </dict>
    </dict>
  </array>
  <key>connectors</key><dict/>
  <key>workflowMetaData</key>
  <dict>
    <key>applicationBundleID</key><string>com.apple.finder</string>
    <key>applicationPath</key><string>/System/Library/CoreServices/Finder.app</string>
    <key>inputTypeIdentifier</key><string>com.apple.Automator.fileSystemObject</string>
    <key>outputTypeIdentifier</key><string>com.apple.Automator.nothing</string>
    <key>presentationMode</key><integer>15</integer>
    <key>processesInput</key><false/>
    <key>serviceApplicationBundleID</key><string>com.apple.finder</string>
    <key>serviceApplicationPath</key><string>/System/Library/CoreServices/Finder.app</string>
    <key>serviceInputTypeIdentifier</key><string>com.apple.Automator.fileSystemObject</string>
    <key>serviceOutputTypeIdentifier</key><string>com.apple.Automator.nothing</string>
    <key>serviceProcessesInput</key><false/>
    <key>systemImageName</key><string>NSActionTemplate</string>
    <key>useAutomaticInputType</key><false/>
    <key>workflowTypeIdentifier</key><string>com.apple.Automator.servicesMenu</string>
  </dict>
</dict>`);
}

/** The files to write, keyed by path relative to `~/Library/Services`. */
export function buildQuickActionFiles(appBundle: string): Map<string, string> {
  // `open` returns at once, so Finder does not wait for the window to close;
  // `-n` is needed for the arguments to arrive when the app is already open.
  const open = `/usr/bin/open -n -a ${shellQuote(appBundle)} --args`;
  const files = new Map<string, string>();
  for (const { name, script } of QUICK_ACTIONS) {
    files.set(`${name}.workflow/Contents/Info.plist`, buildInfoPlist(name));
    files.set(`${name}.workflow/Contents/document.wflow`, buildWorkflow(script(open)));
  }
  return files;
}

export async function installQuickActions(
  fs: QuickActionFs,
  servicesDir: string,
  exePath: string,
): Promise<void> {
  for (const [rel, contents] of buildQuickActionFiles(appBundleFromExe(exePath))) {
    const path = posix.join(servicesDir, rel);
    await fs.mkdir(posix.dirname(path), { recursive: true });
    await fs.writeFile(path, contents);
  }
}

export async function removeQuickActions(fs: QuickActionFs, servicesDir: string): Promise<void> {
  for (const { name } of QUICK_ACTIONS) {
    await fs.rm(posix.join(servicesDir, `${name}.workflow`), { recursive: true, force: true });
  }
}

/** True when the installed Quick Actions exist and open this copy of the app. */
export async function quickActionsInstalled(
  fs: QuickActionFs,
  servicesDir: string,
  exePath: string,
): Promise<boolean> {
  try {
    for (const [rel, contents] of buildQuickActionFiles(appBundleFromExe(exePath))) {
      if ((await fs.readFile(posix.join(servicesDir, rel), 'utf8')) !== contents) return false;
    }
    return true;
  } catch {
    return false;
  }
}
