import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';

import { appArgs, appCandidates, findApp } from './launch.js';

describe('appCandidates', () => {
  it('knows the install locations of each platform', () => {
    expect(appCandidates({ platform: 'darwin', env: {}, home: '/Users/x' })).toEqual([
      '/Applications/AwapiCompare.app/Contents/MacOS/AwapiCompare',
      '/Users/x/Applications/AwapiCompare.app/Contents/MacOS/AwapiCompare',
    ]);
    expect(appCandidates({ platform: 'win32', env: { LOCALAPPDATA: 'D:\\L' }, home: '' })[0]).toBe(
      'D:\\L\\Programs\\AwapiCompare\\AwapiCompare.exe',
    );
    expect(appCandidates({ platform: 'win32', env: {}, home: 'C:\\U' })[0]).toContain(
      'C:\\U\\AppData\\Local\\Programs',
    );
    expect(appCandidates({ platform: 'linux', env: { PATH: '/bin:' }, home: '' })).toEqual([
      '/opt/AwapiCompare/awapicompare',
      '/bin/awapicompare',
    ]);
    expect(appCandidates({ platform: 'linux', env: {}, home: '' })).toHaveLength(1);
  });

  it('AWAPI_APP overrides them', () => {
    expect(appCandidates({ platform: 'linux', env: { AWAPI_APP: '/x' }, home: '' })).toEqual(['/x']);
  });
});

describe('findApp', () => {
  it('returns the first that exists or explains how to help', () => {
    const base = { platform: 'darwin', env: {}, home: '/Users/x' } as const;
    expect(findApp({ ...base, exists: (p) => p.startsWith('/Users') })).toContain('/Users/x');
    expect(() => findApp({ ...base, exists: () => false })).toThrow(/AWAPI_APP/);
  });
});

describe('appArgs', () => {
  it('makes paths absolute and passes only what was given', () => {
    expect(appArgs({ left: 'a', right: '/b' }, '/cwd')).toEqual([
      '--left',
      resolve('/cwd', 'a'),
      '--right',
      resolve('/cwd', '/b'),
    ]);
    expect(appArgs({ left: 'a', right: 'b', mode: 'binary', base: 'c', output: 'd' }, '/cwd')).toEqual(
      expect.arrayContaining(['--mode', 'binary', '--base', '--output', resolve('/cwd', 'd')]),
    );
  });
});
