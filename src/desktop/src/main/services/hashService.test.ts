import { Volume } from 'memfs';
import { describe, expect, it } from 'vitest';

import { DEFAULT_DIFF_OPTIONS, type TextContentIgnoreOptions } from '@awapi/shared';

import type { HashFs } from './hashService.js';
import { HashService } from './hashService.js';

function makeFs(tree: Record<string, string | Buffer>): HashFs {
  const vol = new Volume();
  for (const [p, content] of Object.entries(tree)) {
    const dir = p.slice(0, p.lastIndexOf('/'));
    if (dir) vol.mkdirSync(dir, { recursive: true });
    vol.writeFileSync(p, content);
  }
  return vol as unknown as HashFs;
}

const ignores = (over: Partial<TextContentIgnoreOptions> = {}): TextContentIgnoreOptions => ({
  ignoreLineEndings: DEFAULT_DIFF_OPTIONS.content.ignoreLineEndings,
  ignoreTrimWhitespace: DEFAULT_DIFF_OPTIONS.content.ignoreTrimWhitespace,
  ignoreAllWhitespace: DEFAULT_DIFF_OPTIONS.content.ignoreAllWhitespace,
  ignoreBlankLines: DEFAULT_DIFF_OPTIONS.content.ignoreBlankLines,
  ignoreCase: DEFAULT_DIFF_OPTIONS.content.ignoreCase,
  ...over,
});

describe('HashService', () => {
  it('computes SHA-256 of a file (matches known vector for "abc")', async () => {
    const fs = makeFs({ '/f.txt': 'abc' });
    const svc = new HashService(fs);
    const digest = await svc.hash('/f.txt');
    // SHA-256("abc") = ba7816bf...b00361a3...
    expect(digest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('produces the same hash for identical contents', async () => {
    const fs = makeFs({ '/a': 'hello world', '/b': 'hello world' });
    const svc = new HashService(fs);
    expect(await svc.hash('/a')).toBe(await svc.hash('/b'));
  });

  it('produces different hashes for different contents', async () => {
    const fs = makeFs({ '/a': 'hello', '/b': 'world' });
    const svc = new HashService(fs);
    expect(await svc.hash('/a')).not.toBe(await svc.hash('/b'));
  });

  it('rejects when the file cannot be opened', async () => {
    const fs = makeFs({ '/a': 'x' });
    const svc = new HashService(fs);
    await expect(svc.hash('/missing')).rejects.toBeDefined();
  });

  it('bytesEqual returns true for identical files and false otherwise', async () => {
    const fs = makeFs({ '/a': 'same', '/b': 'same', '/c': 'diff' });
    const svc = new HashService(fs);
    expect(await svc.bytesEqual('/a', '/b')).toBe(true);
    expect(await svc.bytesEqual('/a', '/c')).toBe(false);
  });

  describe('hashNormalized', () => {
    it('hashes CRLF and LF text files identically when ignoreLineEndings is on', async () => {
      const fs = makeFs({ '/a.txt': 'hello\r\nworld\r\n', '/b.txt': 'hello\nworld\n' });
      const svc = new HashService(fs);
      const a = await svc.hashNormalized('/a.txt', {
        ignores: ignores({ ignoreLineEndings: true }),
        extensionHint: '.txt',
      });
      const b = await svc.hashNormalized('/b.txt', {
        ignores: ignores({ ignoreLineEndings: true }),
        extensionHint: '.txt',
      });
      expect(a.isText).toBe(true);
      expect(b.isText).toBe(true);
      expect(a.hash).toBe(b.hash);
    });

    it('falls back to raw hashing for binary files and respects stopIfBinary', async () => {
      const bin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
      const fs = makeFs({ '/img.png': bin });
      const svc = new HashService(fs);

      const full = await svc.hashNormalized('/img.png', {
        ignores: ignores({ ignoreLineEndings: true }),
        extensionHint: '.png',
      });
      expect(full.isText).toBe(false);
      expect(full.hash).toBe(await svc.hash('/img.png'));

      const stopped = await svc.hashNormalized('/img.png', {
        ignores: ignores({ ignoreLineEndings: true }),
        extensionHint: '.png',
        stopIfBinary: true,
      });
      expect(stopped).toEqual({ isText: false, hash: undefined });
    });

    it('falls back to raw hashing when a text file exceeds maxTextBytes', async () => {
      const big = 'hello\r\n'.repeat(100);
      const fs = makeFs({ '/big.txt': big });
      const svc = new HashService(fs);

      const res = await svc.hashNormalized('/big.txt', {
        ignores: ignores({ ignoreLineEndings: true }),
        extensionHint: '.txt',
        maxTextBytes: 50,
      });
      expect(res.isText).toBe(false);
      expect(res.hash).toBe(await svc.hash('/big.txt'));
    });

    it('rejects when the file cannot be opened', async () => {
      const fs = makeFs({ '/a.txt': 'x' });
      const svc = new HashService(fs);
      await expect(
        svc.hashNormalized('/missing.txt', { ignores: ignores({ ignoreLineEndings: true }) }),
      ).rejects.toBeDefined();
    });
  });
});
