import { describe, expect, it, vi } from 'vitest';

import { resolveLaunchSession, userArgs } from './launchSession.js';

function deps(pending: string | null = null) {
  return {
    isFile: (path: string) => Promise.resolve(path.endsWith('.txt')),
    readPendingLeft: () => Promise.resolve(pending),
    clearPendingLeft: vi.fn(() => Promise.resolve()),
  };
}

const folders = (leftRoot: string, rightRoot: string) =>
  ({ kind: 'compare', session: { type: 'folder', leftRoot, rightRoot, mode: 'thorough' } }) as const;

describe('resolveLaunchSession', () => {
  it('opens two files as a file compare and keeps folder options', async () => {
    await expect(resolveLaunchSession(folders('/a.txt', '/b.txt'), deps())).resolves.toEqual({
      type: 'file',
      leftPath: '/a.txt',
      rightPath: '/b.txt',
    });
    await expect(resolveLaunchSession(folders('/a', '/b'), deps())).resolves.toEqual(
      folders('/a', '/b').session,
    );
  });

  it('opens a single file or folder on the left', async () => {
    await expect(resolveLaunchSession({ kind: 'openLeft', path: '/a.txt' }, deps())).resolves.toEqual({
      type: 'file',
      leftPath: '/a.txt',
    });
    await expect(resolveLaunchSession({ kind: 'openLeft', path: '/a' }, deps())).resolves.toEqual({
      type: 'folder',
      leftRoot: '/a',
      mode: 'quick',
    });
  });

  it('compares with the pending left side and clears it', async () => {
    const d = deps('/a.txt');
    await expect(resolveLaunchSession({ kind: 'comparePending', path: '/b.txt' }, d)).resolves.toEqual({
      type: 'file',
      leftPath: '/a.txt',
      rightPath: '/b.txt',
    });
    expect(d.clearPendingLeft).toHaveBeenCalledOnce();
    await expect(
      resolveLaunchSession({ kind: 'comparePending', path: '/b' }, deps('/a.txt')),
    ).resolves.toMatchObject({ type: 'folder' });
  });

  it('uses the path as the left side when nothing was selected before', async () => {
    await expect(
      resolveLaunchSession({ kind: 'comparePending', path: '/b.txt' }, deps()),
    ).resolves.toEqual({ type: 'file', leftPath: '/b.txt' });
  });

  it('passes other sessions through and opens empty without arguments', async () => {
    const merge = { type: 'merge', leftPath: 'l', rightPath: 'r', outputPath: 'o' } as const;
    await expect(resolveLaunchSession({ kind: 'compare', session: merge }, deps())).resolves.toBe(merge);
    await expect(resolveLaunchSession(null, deps())).resolves.toBeNull();
  });
});

describe('userArgs', () => {
  it('drops the app path only in development', () => {
    expect(userArgs(['electron', '--inspect', '.', '--left', 'a'], false)).toEqual([
      '--inspect',
      '--left',
      'a',
    ]);
    expect(userArgs(['electron', '--inspect'], false)).toEqual(['--inspect']);
    expect(userArgs(['AwapiCompare.exe', 'a', 'b'], true)).toEqual(['a', 'b']);
  });
});
