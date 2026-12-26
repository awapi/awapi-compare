import { Volume } from 'memfs';
import { describe, expect, it } from 'vitest';

import {
  appBundleFromExe,
  buildQuickActionFiles,
  installQuickActions,
  quickActionsInstalled,
  removeQuickActions,
  type QuickActionFs,
} from './macQuickActions.js';

const EXE = '/Applications/AwapiCompare.app/Contents/MacOS/AwapiCompare';
const DIR = '/home/Library/Services';

describe('appBundleFromExe', () => {
  it('returns the bundle', () => {
    expect(appBundleFromExe(EXE)).toBe('/Applications/AwapiCompare.app');
  });

  it('rejects locations that will not last', () => {
    expect(() => appBundleFromExe('/usr/bin/electron')).toThrow(/installed app/);
    expect(() => appBundleFromExe(`/Volumes/AwapiCompare${EXE}`)).toThrow(/Applications folder/);
    expect(() => appBundleFromExe(`/private/var/x/AppTranslocation/1${EXE}`)).toThrow(/Applications/);
  });
});

describe('quick actions', () => {
  it('escapes the app path for the shell and for XML', () => {
    const files = [...buildQuickActionFiles("/A & B/Omer's.app").values()].join('');
    expect(files).toContain(`'/A &amp; B/Omer'\\''s.app'`);
  });

  it('installs, detects and removes only its own workflows', async () => {
    const vol = Volume.fromJSON({ [`${DIR}/Other.workflow/x`]: 'keep' });
    const fs = vol.promises as unknown as QuickActionFs;
    await expect(quickActionsInstalled(fs, DIR, EXE)).resolves.toBe(false);
    await installQuickActions(fs, DIR, EXE);
    await expect(quickActionsInstalled(fs, DIR, EXE)).resolves.toBe(true);
    // Another copy of the app must be able to take over.
    await expect(quickActionsInstalled(fs, DIR, EXE.replace('/Applications', '/Users/x'))).resolves.toBe(false);
    await expect(quickActionsInstalled(fs, DIR, '/usr/bin/electron')).resolves.toBe(false);
    await removeQuickActions(fs, DIR);
    expect(vol.readdirSync(DIR)).toEqual(['Other.workflow']);
  });
});
