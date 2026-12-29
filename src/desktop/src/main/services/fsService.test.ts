import { normalize } from 'node:path';

import { Volume } from 'memfs';
import { describe, expect, it, vi } from 'vitest';

import {
  mergeDiffOptions,
  planFolderSync,
  type ComparedPair,
  type FsScanRequest,
  type Rule,
} from '@awapi/shared';

import { FS_ERROR_EXTERNAL_MODIFICATION, FS_ERROR_FILE_TOO_LARGE, FsCodedError, FsService, SCAN_PROGRESS_INTERVAL_MS, type FsIo } from './fsService.js';
import { HashService } from './hashService.js';

function makeFs(tree: Record<string, string | null>): unknown {
  const files: Record<string, string> = {};
  for (const [p, v] of Object.entries(tree)) {
    if (v !== null) files[p] = v;
  }
  const vol = Volume.fromJSON(files, '/');
  for (const [p, v] of Object.entries(tree)) {
    if (v === null) vol.mkdirSync(p, { recursive: true });
  }
  return vol;
}

function svc(fs: unknown, trash?: (path: string) => Promise<void>): FsService {
  return new FsService({
    trash,
    scannerOptions: { fs: fs as never },
    hash: new HashService(fs as never),
    io: ioOf(fs),
  });
}

// memfs's `fs.promises` doesn't expose `open`, so we shim it on top of
// the synchronous API. Only the `read` and `close` methods used by
// {@link FsService.readChunk} need to work.
function ioOf(fs: unknown): FsIo {
  const realFs = fs as {
    promises: {
      readFile(p: string): Promise<Uint8Array | Buffer>;
      writeFile(p: string, data: Uint8Array | string, opts?: { encoding?: BufferEncoding | null }): Promise<void>;
      stat(p: string): Promise<{
        size: number;
        mtimeMs: number;
        isFile(): boolean;
        isDirectory(): boolean;
        isSymbolicLink(): boolean;
      }>;
    };
    openSync(p: string, flags: string): number;
    readSync(fd: number, buf: Uint8Array, off: number, len: number, pos: number | null): number;
    closeSync(fd: number): void;
  };
  return {
    readFile: (p) => realFs.promises.readFile(p),
    writeFile: (p, d, o) => realFs.promises.writeFile(p, d, o),
    stat: (p) => realFs.promises.stat(p),
    lstat: (p) =>
      (realFs as unknown as { promises: { lstat(p: string): Promise<{ size: number; mtimeMs: number; isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }> } }).promises.lstat(p),
    readdir: (p) =>
      (realFs as unknown as { promises: { readdir(p: string): Promise<string[]> } }).promises.readdir(p),
    mkdir: (p, opts) =>
      (realFs as unknown as { promises: { mkdir(p: string, opts?: { recursive?: boolean }): Promise<unknown> } }).promises
        .mkdir(p, opts)
        .then(() => undefined),
    copyFile: (from, to) =>
      (realFs as unknown as { promises: { copyFile(from: string, to: string): Promise<void> } }).promises.copyFile(from, to),
    utimes: (p, atime, mtime) =>
      (realFs as unknown as { promises: { utimes(p: string, a: number, m: number): Promise<void> } }).promises.utimes(p, atime, mtime),
    rm: (p, opts) =>
      (realFs as unknown as { promises: { rm(p: string, opts?: { recursive?: boolean; force?: boolean }): Promise<void> } }).promises.rm(p, opts),
    rename: (from, to) =>
      (realFs as unknown as { promises: { rename(from: string, to: string): Promise<void> } }).promises.rename(from, to),
    open: (p, flags) =>
      Promise.resolve({
        async read(buf: Uint8Array, off: number, len: number, pos: number | null) {
          const fd = realFs.openSync(p, flags);
          try {
            const bytesRead = realFs.readSync(fd, buf, off, len, pos);
            return { bytesRead, buffer: buf };
          } finally {
            realFs.closeSync(fd);
          }
        },
        async close() {
          /* fd is closed inside read() — no-op here. */
        },
      }),
  };
}

function req(
  partial: Partial<FsScanRequest> & Pick<FsScanRequest, 'leftRoot' | 'rightRoot'>,
): FsScanRequest {
  return { mode: 'quick', rules: [], ...partial } as FsScanRequest;
}

describe('FsService.scan', () => {
  it('classifies pairs across both sides in quick mode', async () => {
    const fs = makeFs({
      '/left/a.txt': 'hello',
      '/left/only-left.txt': 'x',
      '/right/a.txt': 'hello',
      '/right/only-right.txt': 'y',
    });
    const r = await svc(fs).scan(req({ leftRoot: '/left', rightRoot: '/right' }));
    const byPath = new Map(r.pairs.map((p) => [p.relPath, p]));

    expect(byPath.get('a.txt')?.status).toBe('identical');
    expect(byPath.get('only-left.txt')?.status).toBe('left-only');
    expect(byPath.get('only-right.txt')?.status).toBe('right-only');
    expect(typeof r.durationMs).toBe('number');
  });

  it('uses SHA-256 in thorough mode and reports hashes on identical files', async () => {
    const fs = makeFs({ '/l/a.txt': 'same', '/r/a.txt': 'same' });
    // Disable the attribute-skip optimisation so the engine actually
    // reaches the hash branch and reports the digests.
    const r = await svc(fs).scan(
      req({
        leftRoot: '/l',
        rightRoot: '/r',
        mode: 'thorough',
        diffOptions: mergeDiffOptions({
          content: { mode: 'checksum', skipWhenAttributesMatch: false },
        }),
      }),
    );
    const p = r.pairs.find((x) => x.relPath === 'a.txt');
    expect(p?.status).toBe('identical');
    expect(p?.leftHash).toBeDefined();
    expect(p?.leftHash).toBe(p?.rightHash);
  });

  it('skips content read in thorough mode when attributes already match (default)', async () => {
    const fs = makeFs({ '/l/a.txt': 'same', '/r/a.txt': 'same' });
    const r = await svc(fs).scan(req({ leftRoot: '/l', rightRoot: '/r', mode: 'thorough' }));
    const p = r.pairs.find((x) => x.relPath === 'a.txt');
    expect(p?.status).toBe('identical');
    // No hashes because the engine short-circuited.
    expect(p?.leftHash).toBeUndefined();
    expect(p?.rightHash).toBeUndefined();
  });

  it('short-circuits on size mismatch without hashing in thorough mode', async () => {
    const fs = makeFs({ '/l/a.txt': 'short', '/r/a.txt': 'way longer' });
    const r = await svc(fs).scan(req({ leftRoot: '/l', rightRoot: '/r', mode: 'thorough' }));
    const p = r.pairs.find((x) => x.relPath === 'a.txt');
    expect(p?.status).toBe('different');
    expect(p?.leftHash).toBeUndefined();
  });

  it('applies exclude rules during scan', async () => {
    const rules: Rule[] = [{ id: '1', kind: 'exclude', pattern: '**/*.log', enabled: true }];
    const fs = makeFs({ '/l/keep.txt': 'a', '/l/drop.log': 'x', '/r/keep.txt': 'a' });
    const r = await svc(fs).scan(req({ leftRoot: '/l', rightRoot: '/r', rules }));
    const paths = r.pairs.map((p) => p.relPath);
    expect(paths).toContain('keep.txt');
    expect(paths).not.toContain('drop.log');
  });

  it('rate-limits scan-progress events and finishes with the full count', async () => {
    const fs = makeFs({ '/l/a': 'x', '/l/b': 'y', '/l/c': 'z', '/r/a': 'x' });
    const s = new FsService({ scannerOptions: { fs: fs as never }, now: () => 0 });
    const seen: number[] = [];
    s.onScanProgress((p) => seen.push(p.scanned));
    await s.scan(req({ leftRoot: '/l', rightRoot: '/r' }));
    expect(seen).toEqual([1, 4]);
  });

  it('emits again once the progress interval has passed', async () => {
    const fs = makeFs({ '/l/a': 'x', '/l/b': 'y', '/r/a': 'x' });
    let t = 0;
    const s = new FsService({
      scannerOptions: { fs: fs as never },
      now: () => (t += SCAN_PROGRESS_INTERVAL_MS),
    });
    const seen: number[] = [];
    s.onScanProgress((p) => seen.push(p.scanned));
    await s.scan(req({ leftRoot: '/l', rightRoot: '/r' }));
    expect(seen).toEqual([1, 2, 3]);
  });

  it('does not read contents with the default options', async () => {
    const fs = makeFs({ '/l/a': 'x', '/r/a': 'y' });
    const vol = fs as InstanceType<typeof Volume>;
    vol.utimesSync('/l/a', 1000, 1000);
    vol.utimesSync('/r/a', 2000, 2000);
    const hash = { hash: vi.fn() } as unknown as HashService;
    const s = new FsService({ scannerOptions: { fs: fs as never }, hash });
    const r = await s.scan(
      req({ leftRoot: '/l', rightRoot: '/r', diffOptions: mergeDiffOptions() }),
    );
    expect(r.pairs[0]?.status).toBe('newer-right');
    expect(hash.hash).not.toHaveBeenCalled();
  });

  it('stops a cancelled scan and reports cancelled with no pairs', async () => {
    const fs = makeFs({ '/l/a': 'x', '/l/b': 'y', '/r/a': 'x' });
    const s = svc(fs);
    s.onScanProgress(() => {
      void s.cancelScan('scan-1');
    });
    const r = await s.scan(req({ leftRoot: '/l', rightRoot: '/r', scanId: 'scan-1' }));
    expect(r.cancelled).toBe(true);
    expect(r.pairs).toEqual([]);
  });

  it('ignores cancelScan for unknown ids and after completion', async () => {
    const fs = makeFs({ '/l/a': 'x', '/r/a': 'x' });
    const s = svc(fs);
    await expect(s.cancelScan('nope')).resolves.toBeUndefined();
    const r = await s.scan(req({ leftRoot: '/l', rightRoot: '/r', scanId: 'done' }));
    expect(r.cancelled).toBeUndefined();
    await s.cancelScan('done');
    const again = await s.scan(req({ leftRoot: '/l', rightRoot: '/r', scanId: 'done' }));
    expect(again.cancelled).toBeUndefined();
    expect(again.pairs).toHaveLength(1);
  });

  it('captures per-side scan errors as error pairs', async () => {
    const fs = makeFs({ '/l/a': 'x' });
    const r = await svc(fs).scan(req({ leftRoot: '/l', rightRoot: '/missing' }));
    expect(r.pairs.some((p) => p.status === 'error')).toBe(true);
  });

  it('lists left-only entries when the right root is empty (single-side listing)', async () => {
    const fs = makeFs({
      '/l/a.txt': 'hello',
      '/l/sub/b.txt': 'world',
    });
    const r = await svc(fs).scan(req({ leftRoot: '/l', rightRoot: '' }));
    const byPath = new Map(r.pairs.map((p) => [p.relPath, p]));
    expect(byPath.get('a.txt')?.status).toBe('left-only');
    expect(byPath.get('sub')?.status).toBe('left-only');
    expect(byPath.get('sub/b.txt')?.status).toBe('left-only');
    // Nothing was scanned on the right side, so no error pairs.
    expect(r.pairs.every((p) => p.status !== 'error')).toBe(true);
  });

  it('lists right-only entries when the left root is empty (single-side listing)', async () => {
    const fs = makeFs({ '/r/a.txt': 'hello' });
    const r = await svc(fs).scan(req({ leftRoot: '   ', rightRoot: '/r' }));
    const p = r.pairs.find((x) => x.relPath === 'a.txt');
    expect(p?.status).toBe('right-only');
    expect(p?.left).toBeUndefined();
    expect(p?.right).toBeDefined();
  });
});

describe('FsService.scan — DiffOptions pairing', () => {
  it('case-insensitive pairing matches Foo.txt on the left with foo.txt on the right', async () => {
    const fs = makeFs({ '/l/Foo.txt': 'hello', '/r/foo.txt': 'hello' });
    const r = await svc(fs).scan(
      req({
        leftRoot: '/l',
        rightRoot: '/r',
        diffOptions: mergeDiffOptions({ pairing: { caseSensitive: false } }),
      }),
    );
    const paired = r.pairs.find((p) => p.left && p.right);
    expect(paired).toBeDefined();
    expect(paired?.status).toBe('identical');
  });

  it('case-sensitive pairing (default) reports the same files as left/right-only', async () => {
    const fs = makeFs({ '/l/Foo.txt': 'hello', '/r/foo.txt': 'hello' });
    const r = await svc(fs).scan(req({ leftRoot: '/l', rightRoot: '/r' }));
    const statuses = r.pairs.map((p) => p.status).sort();
    expect(statuses).toEqual(['left-only', 'right-only']);
  });

  it('ignoreExtension pairing matches foo.ts on the left with foo.js on the right', async () => {
    const fs = makeFs({ '/l/foo.ts': 'x', '/r/foo.js': 'x' });
    const r = await svc(fs).scan(
      req({
        leftRoot: '/l',
        rightRoot: '/r',
        diffOptions: mergeDiffOptions({ pairing: { ignoreExtension: true } }),
      }),
    );
    const paired = r.pairs.find((p) => p.left && p.right);
    expect(paired?.left?.name).toBe('foo.ts');
    expect(paired?.right?.name).toBe('foo.js');
  });
});

describe('FsService.scan — text content ignores', () => {
  it('treats CRLF and LF text files as identical when ignoreLineEndings is enabled', async () => {
    const fs = makeFs({
      '/l/a.txt': 'line1\r\nline2\r\n',
      '/r/a.txt': 'line1\nline2\n',
    });
    const r = await svc(fs).scan(
      req({
        leftRoot: '/l',
        rightRoot: '/r',
        mode: 'thorough',
        diffOptions: mergeDiffOptions({
          content: { mode: 'checksum', ignoreLineEndings: true },
        }),
      }),
    );
    const p = r.pairs.find((x) => x.relPath === 'a.txt');
    expect(p?.status).toBe('identical');
    expect(p?.leftHash).toBeDefined();
    expect(p?.leftHash).toBe(p?.rightHash);
  });

  it('still reports CRLF vs LF as different when ignoreLineEndings is off', async () => {
    const fs = makeFs({
      '/l/a.txt': 'line1\r\nline2\r\n',
      '/r/a.txt': 'line1\nline2\n',
    });
    const r = await svc(fs).scan(
      req({
        leftRoot: '/l',
        rightRoot: '/r',
        mode: 'thorough',
        diffOptions: mergeDiffOptions({
          content: { mode: 'checksum', ignoreLineEndings: false },
        }),
      }),
    );
    expect(r.pairs.find((x) => x.relPath === 'a.txt')?.status).toBe('different');
  });

  it('ignores whitespace, blank lines, and case on text files when configured', async () => {
    const fs = makeFs({
      '/l/code.ts': '  Const  x = 1 \r\n\r\n  return x;\r\n',
      '/r/code.ts': 'const x = 1\nreturn x;\n',
    });
    const r = await svc(fs).scan(
      req({
        leftRoot: '/l',
        rightRoot: '/r',
        mode: 'thorough',
        diffOptions: mergeDiffOptions({
          content: {
            mode: 'rules',
            ignoreLineEndings: true,
            ignoreAllWhitespace: true,
            ignoreBlankLines: true,
            ignoreCase: true,
          },
        }),
      }),
    );
    expect(r.pairs.find((x) => x.relPath === 'code.ts')?.status).toBe('identical');
  });

  it('keeps binary files compared by raw bytes even when text ignores are enabled', async () => {
    const vol = new Volume();
    vol.mkdirSync('/l', { recursive: true });
    vol.mkdirSync('/r', { recursive: true });
    // Two binary files with different sizes and CRLF vs LF bytes inside.
    vol.writeFileSync('/l/data.bin', Buffer.from([0x00, 0x01, 0x0d, 0x0a]));
    vol.writeFileSync('/r/data.bin', Buffer.from([0x00, 0x01, 0x0a]));

    const r = await svc(vol).scan(
      req({
        leftRoot: '/l',
        rightRoot: '/r',
        mode: 'thorough',
        diffOptions: mergeDiffOptions({
          content: { mode: 'checksum', ignoreLineEndings: true },
        }),
      }),
    );
    const p = r.pairs.find((x) => x.relPath === 'data.bin');
    expect(p?.status).toBe('different');
    expect(p?.leftHash).toBeUndefined();
    expect(p?.rightHash).toBeUndefined();
  });

  it('reports text vs binary of equal size as different when text ignores are enabled', async () => {
    const vol = new Volume();
    vol.mkdirSync('/l', { recursive: true });
    vol.mkdirSync('/r', { recursive: true });
    vol.writeFileSync('/l/mix.dat', 'abcd');
    vol.writeFileSync('/r/mix.dat', Buffer.from([0x00, 0x00, 0x00, 0x00]));

    const r = await svc(vol).scan(
      req({
        leftRoot: '/l',
        rightRoot: '/r',
        mode: 'thorough',
        diffOptions: mergeDiffOptions({
          content: {
            mode: 'checksum',
            ignoreLineEndings: true,
            skipWhenAttributesMatch: false,
          },
        }),
      }),
    );
    expect(r.pairs.find((x) => x.relPath === 'mix.dat')?.status).toBe('different');
  });
});

describe('FsService.read', () => {
  it('returns the file contents plus size and mtime', async () => {
    const fs = makeFs({ '/x.txt': 'hello' });
    const r = await svc(fs).read({ path: '/x.txt' });
    expect(new TextDecoder().decode(r.data)).toBe('hello');
    expect(r.size).toBe(5);
    expect(typeof r.mtimeMs).toBe('number');
  });

  it('rejects with E_FILE_TOO_LARGE when the file exceeds maxBytes', async () => {
    const fs = makeFs({ '/big.bin': 'x'.repeat(2048) });
    await expect(svc(fs).read({ path: '/big.bin', maxBytes: 1024 })).rejects.toMatchObject({
      code: FS_ERROR_FILE_TOO_LARGE,
    });
  });

  it('rejects with E_NOT_FILE on directories', async () => {
    const fs = makeFs({ '/dir': null });
    await expect(svc(fs).read({ path: '/dir' })).rejects.toBeInstanceOf(FsCodedError);
  });
});

describe('FsService.stat', () => {
  it('reports type=file with size and mtime', async () => {
    const fs = makeFs({ '/y.txt': 'abc' });
    const r = await svc(fs).stat({ path: '/y.txt' });
    expect(r.type).toBe('file');
    expect(r.size).toBe(3);
    expect(typeof r.mtimeMs).toBe('number');
  });

  it('reports type=dir for directories', async () => {
    const fs = makeFs({ '/d': null });
    const r = await svc(fs).stat({ path: '/d' });
    expect(r.type).toBe('dir');
  });
});

describe('FsService.write', () => {
  it('writes utf8 text to disk', async () => {
    const fs = makeFs({});
    await svc(fs).write({ path: '/z.txt', contents: 'héllo' });
    const r = await svc(fs).read({ path: '/z.txt' });
    expect(new TextDecoder().decode(r.data)).toBe('héllo');
  });

  it('writes raw bytes when contents is a Uint8Array', async () => {
    const fs = makeFs({});
    await svc(fs).write({
      path: '/bin.dat',
      contents: Uint8Array.from([0xde, 0xad, 0xbe, 0xef]),
    });
    const r = await svc(fs).read({ path: '/bin.dat' });
    expect(Array.from(r.data)).toEqual([0xde, 0xad, 0xbe, 0xef]);
  });

  it('rejects with E_EXTERNAL_MODIFICATION when expectedMtimeMs disagrees', async () => {
    const fs = makeFs({ '/m.txt': 'first' });
    const before = await svc(fs).stat({ path: '/m.txt' });
    // Tamper: change mtime via the underlying volume.
    (fs as { utimesSync(p: string, atime: number, mtime: number): void }).utimesSync(
      '/m.txt',
      Date.now() / 1000,
      (before.mtimeMs + 5000) / 1000,
    );
    await expect(
      svc(fs).write({
        path: '/m.txt',
        contents: 'second',
        expectedMtimeMs: before.mtimeMs,
      }),
    ).rejects.toMatchObject({ code: FS_ERROR_EXTERNAL_MODIFICATION });
  });

  it('writes successfully when expectedMtimeMs matches the current mtime', async () => {
    const fs = makeFs({ '/m.txt': 'first' });
    const before = await svc(fs).stat({ path: '/m.txt' });
    await expect(
      svc(fs).write({
        path: '/m.txt',
        contents: 'second',
        expectedMtimeMs: before.mtimeMs,
      }),
    ).resolves.toBeUndefined();
    const after = await svc(fs).read({ path: '/m.txt' });
    expect(new TextDecoder().decode(after.data)).toBe('second');
  });
});

describe('FsService.readChunk', () => {
  it('reads a window of bytes from the requested offset', async () => {
    const fs = makeFs({ '/buf.bin': 'abcdefghij' });
    const r = await svc(fs).readChunk({ path: '/buf.bin', offset: 3, length: 4 });
    expect(new TextDecoder().decode(r)).toBe('defg');
  });

  it('returns a short buffer when reading past EOF', async () => {
    const fs = makeFs({ '/buf.bin': 'abcde' });
    const r = await svc(fs).readChunk({ path: '/buf.bin', offset: 3, length: 16 });
    expect(new TextDecoder().decode(r)).toBe('de');
  });

  it('rejects on negative or non-integer offset/length', async () => {
    const fs = makeFs({ '/buf.bin': 'abc' });
    await expect(svc(fs).readChunk({ path: '/buf.bin', offset: -1, length: 1 })).rejects.toThrow();
    await expect(svc(fs).readChunk({ path: '/buf.bin', offset: 0, length: 0 })).rejects.toThrow();
    await expect(svc(fs).readChunk({ path: '/buf.bin', offset: 0.5, length: 1 })).rejects.toThrow();
  });
});

describe('FsService deferred methods', () => {
  it('dispatches scan-progress events to all listeners until unsubscribed', () => {
    const s = new FsService();
    const a = vi.fn();
    const b = vi.fn();
    const unsubA = s.onScanProgress(a);
    s.onScanProgress(b);

    s.emitScanProgress({ scanned: 1 });
    s.emitScanProgress({ scanned: 2, total: 10, currentPath: '/x' });

    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(2);

    unsubA();
    s.emitScanProgress({ scanned: 3 });
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(3);
  });
});

describe('FsService.copy', () => {
  it('copies a single file when the destination does not exist', async () => {
    const fs = makeFs({ '/src/a.txt': 'hello' });
    const r = await svc(fs).copy({ from: '/src/a.txt', to: '/dst/a.txt' });
    expect(r).toEqual({ copied: 1, skipped: 0, errors: [] });
    const read = await svc(fs).read({ path: '/dst/a.txt' });
    expect(new TextDecoder().decode(read.data)).toBe('hello');
  });

  it('skips an existing destination file when overwrite is false', async () => {
    const fs = makeFs({ '/src/a.txt': 'new', '/dst/a.txt': 'old' });
    const r = await svc(fs).copy({ from: '/src/a.txt', to: '/dst/a.txt' });
    expect(r).toEqual({ copied: 0, skipped: 1, errors: [] });
    const read = await svc(fs).read({ path: '/dst/a.txt' });
    expect(new TextDecoder().decode(read.data)).toBe('old');
  });

  it('overwrites an existing destination file when overwrite is true', async () => {
    const fs = makeFs({ '/src/a.txt': 'new', '/dst/a.txt': 'old' });
    const r = await svc(fs).copy({ from: '/src/a.txt', to: '/dst/a.txt', overwrite: true });
    expect(r).toEqual({ copied: 1, skipped: 0, errors: [] });
    const read = await svc(fs).read({ path: '/dst/a.txt' });
    expect(new TextDecoder().decode(read.data)).toBe('new');
  });

  it('recursively copies a directory tree', async () => {
    const fs = makeFs({
      '/src/a.txt': 'a',
      '/src/sub/b.txt': 'b',
      '/src/sub/deep/c.txt': 'c',
    });
    const r = await svc(fs).copy({ from: '/src', to: '/dst' });
    expect(r.copied).toBe(3);
    expect(r.errors).toEqual([]);
    expect(new TextDecoder().decode((await svc(fs).read({ path: '/dst/sub/deep/c.txt' })).data)).toBe('c');
  });

  it('counts as copied without writing when dryRun is true', async () => {
    const fs = makeFs({ '/src/a.txt': 'a' });
    const r = await svc(fs).copy({ from: '/src/a.txt', to: '/dst/a.txt', dryRun: true });
    expect(r.copied).toBe(1);
    await expect(svc(fs).stat({ path: '/dst/a.txt' })).rejects.toBeDefined();
  });

  it('records an error entry when the source does not exist', async () => {
    const fs = makeFs({});
    const r = await svc(fs).copy({ from: '/missing.txt', to: '/dst.txt' });
    expect(r.copied).toBe(0);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]?.path).toBe('/missing.txt');
  });
});

describe('FsService.rm', () => {
  it('deletes a single file', async () => {
    const fs = makeFs({ '/a.txt': 'hi' });
    const r = await svc(fs).rm({ paths: ['/a.txt'], permanent: true });
    expect(r).toEqual({ deleted: 1, errors: [] });
    await expect(svc(fs).stat({ path: '/a.txt' })).rejects.toBeDefined();
  });

  it('removes a directory recursively', async () => {
    const fs = makeFs({ '/d/x.txt': 'x', '/d/sub/y.txt': 'y' });
    const r = await svc(fs).rm({ paths: ['/d'], permanent: true });
    expect(r.deleted).toBe(1);
    expect(r.errors).toEqual([]);
    await expect(svc(fs).stat({ path: '/d' })).rejects.toBeDefined();
  });

  it('records errors for missing paths and continues with the rest', async () => {
    const fs = makeFs({ '/keep.txt': 'k' });
    const r = await svc(fs).rm({ paths: ['/missing.txt', '/keep.txt'], permanent: true });
    expect(r.deleted).toBe(1);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]?.path).toBe('/missing.txt');
  });

  it('de-duplicates repeated paths and ignores blanks', async () => {
    const fs = makeFs({ '/a.txt': 'a' });
    const r = await svc(fs).rm({ paths: ['/a.txt', '/a.txt', ''], permanent: true });
    expect(r.deleted).toBe(1);
    expect(r.errors).toEqual([]);
  });
});

describe('FsService.rename', () => {
  it('renames a file in place', async () => {
    const fs = makeFs({ '/a.txt': 'hi' });
    await svc(fs).rename({ from: '/a.txt', to: '/b.txt' });
    const after = await svc(fs).read({ path: '/b.txt' });
    expect(new TextDecoder().decode(after.data)).toBe('hi');
  });

  it('rejects when the destination already exists', async () => {
    const fs = makeFs({ '/a.txt': 'a', '/b.txt': 'b' });
    await expect(
      svc(fs).rename({ from: '/a.txt', to: '/b.txt' }),
    ).rejects.toBeInstanceOf(FsCodedError);
  });

  it('is a no-op when from === to', async () => {
    const fs = makeFs({ '/a.txt': 'a' });
    await expect(
      svc(fs).rename({ from: '/a.txt', to: '/a.txt' }),
    ).resolves.toBeUndefined();
  });
});

type LinkVolume = { symlinkSync(target: string, path: string): void };
type PromisesVolume = {
  promises: { readdir(path: string, opts: unknown): Promise<unknown>; lstat(path: string): Promise<unknown> };
};

/** Make one folder or entry unreadable, as a permission error would. */
function denyRead(fs: unknown, denied: string): void {
  const { promises } = fs as PromisesVolume;
  for (const fn of ['readdir', 'lstat'] as const) {
    const original = promises[fn].bind(promises) as (path: string, opts?: unknown) => Promise<unknown>;
    promises[fn] = (path: string, opts?: unknown) =>
      path === denied && (fn === 'readdir' || denied.endsWith('.txt'))
        ? Promise.reject(new Error('EACCES'))
        : original(path, opts);
  }
}

const mirror = (pairs: ComparedPair[]): string[] =>
  planFolderSync(pairs, 'mirror-left-to-right').items.map((i) => `${i.op}:${i.relPath}`);

describe('FsService.scan — unreadable sides', () => {
  it('never offers to delete entries whose counterpart could not be read', async () => {
    const fs = makeFs({ '/l/docs/a.txt': 'a', '/r/docs/a.txt': 'a', '/r/docs/b.txt': 'b', '/r/z.txt': 'z' });
    denyRead(fs, '/l/docs');
    const r = await svc(fs).scan(req({ leftRoot: '/l', rightRoot: '/r' }));
    const status = Object.fromEntries(r.pairs.map((p) => [p.relPath, p.status]));
    expect(status).toEqual({
      docs: 'error',
      'docs/a.txt': 'error',
      'docs/b.txt': 'error',
      'z.txt': 'right-only',
    });
    expect(mirror(r.pairs)).toEqual(['delete-right:z.txt']);
  });

  it('plans nothing when a whole root is unreadable', async () => {
    const fs = makeFs({ '/r/a.txt': 'a', '/r/b/c.txt': 'c' });
    const r = await svc(fs).scan(req({ leftRoot: '/gone', rightRoot: '/r' }));
    expect(r.pairs.every((p) => p.status === 'error')).toBe(true);
    expect(mirror(r.pairs)).toEqual([]);
  });

  it('reports one row for a single unreadable entry', async () => {
    const fs = makeFs({ '/l/a.txt': 'a', '/r/a.txt': 'a' });
    denyRead(fs, '/l/a.txt');
    const r = await svc(fs).scan(req({ leftRoot: '/l', rightRoot: '/r' }));
    expect(r.pairs).toHaveLength(1);
    expect(r.pairs[0]).toMatchObject({ relPath: 'a.txt', status: 'error', error: 'left: EACCES' });
  });
});

describe('FsService.scan — rules', () => {
  it('compares a file the rules hide on only one side instead of calling it missing', async () => {
    const fs = makeFs({ '/l/a.txt': 'xxxxxxxxxx', '/r/a.txt': 'x' });
    const rules: Rule[] = [{ id: '1', kind: 'exclude', pattern: '**', size: { gt: 5 }, enabled: true }];
    const r = await svc(fs).scan(req({ leftRoot: '/l', rightRoot: '/r', rules }));
    expect(r.pairs).toHaveLength(1);
    expect(r.pairs[0]?.left).toBeDefined();
    expect(r.pairs[0]?.right).toBeDefined();
  });

  it('does not read the contents of an excluded folder', async () => {
    const fs = makeFs({ '/l/node_modules/p/i.js': 'x', '/l/a.txt': 'a' });
    denyRead(fs, '/l/node_modules');
    const rules: Rule[] = [
      { id: '1', kind: 'exclude', pattern: 'node_modules', target: 'name', scope: 'folder', enabled: true },
    ];
    const r = await svc(fs).scan(req({ leftRoot: '/l', rightRoot: '', rules }));
    expect(r.pairs.map((p) => p.relPath)).toEqual(['a.txt']);
  });
});

describe('FsService.copy — safety', () => {
  it('keeps the modified time of the source', async () => {
    const fs = makeFs({ '/l/a.txt': 'a', '/r': null });
    (fs as { utimesSync(p: string, a: number, m: number): void }).utimesSync('/l/a.txt', 1e9, 1e9);
    await svc(fs).copy({ from: '/l/a.txt', to: '/r/a.txt' });
    expect((await svc(fs).stat({ path: '/r/a.txt' })).mtimeMs).toBe(1e12);
    const r = await svc(fs).scan(req({ leftRoot: '/l', rightRoot: '/r' }));
    expect(r.pairs[0]?.status).toBe('identical');
  });

  it('still succeeds when the modified time cannot be set', async () => {
    const fs = makeFs({ '/a.txt': 'a' });
    const io = { ...ioOf(fs), utimes: () => Promise.reject(new Error('EPERM')) };
    const r = await new FsService({ io }).copy({ from: '/a.txt', to: '/b.txt' });
    expect(r).toEqual({ copied: 1, skipped: 0, errors: [] });
  });

  it('refuses to write through a symbolic link', async () => {
    const fs = makeFs({ '/l/f': 'NEW', '/l/d/f': 'NEW', '/outside/f': 'ORIGINAL', '/r': null });
    (fs as LinkVolume).symlinkSync('/outside/f', '/r/f');
    (fs as LinkVolume).symlinkSync('/outside', '/r/d');
    const service = svc(fs);
    for (const [from, to] of [
      ['/l/f', '/r/f'],
      ['/l/d', '/r/d'],
      ['/l/d/f', '/r/d/f'],
    ] as const) {
      const r = await service.copy({ from, to, toRoot: '/r', overwrite: true });
      expect(r.copied).toBe(0);
      expect(r.errors[0]?.message).toMatch(/symbolic link/);
    }
    const outside = await service.read({ path: '/outside/f' });
    expect(new TextDecoder().decode(outside.data)).toBe('ORIGINAL');
  });

  it('refuses when the destination root is gone or does not contain the target', async () => {
    const fs = makeFs({ '/l/a.txt': 'a', '/r': null });
    const gone = await svc(fs).copy({ from: '/l/a.txt', to: '/gone/a.txt', toRoot: '/gone' });
    expect(gone.errors[0]?.message).toMatch(/not available/);
    await expect(svc(fs).stat({ path: '/gone' })).rejects.toBeDefined();
    const outside = await svc(fs).copy({ from: '/l/a.txt', to: '/r/../x.txt', toRoot: '/r' });
    expect(outside.errors[0]?.message).toMatch(/outside/);
  });
});

describe('FsService.rm — Trash', () => {
  it('moves entries to the Trash by default', async () => {
    const fs = makeFs({ '/a.txt': 'a' });
    const trash = vi.fn().mockResolvedValue(undefined);
    const r = await svc(fs, trash).rm({ paths: ['/a.txt', '/missing.txt'] });
    expect(trash.mock.calls).toEqual([[normalize('/a.txt')]]);
    expect(r.deleted).toBe(1);
    expect(r.errors.map((e) => e.path)).toEqual(['/missing.txt']);
  });

  it('never deletes permanently when the Trash fails or is unavailable', async () => {
    const fs = makeFs({ '/a.txt': 'a' });
    const failing = await svc(fs, () => Promise.reject(new Error('no trash'))).rm({ paths: ['/a.txt'] });
    expect(failing.errors[0]?.message).toMatch(/no trash.*Preferences/);
    const missing = await svc(fs).rm({ paths: ['/a.txt'] });
    expect(missing.errors).toHaveLength(1);
    expect((await svc(fs).stat({ path: '/a.txt' })).type).toBe('file');
  });
});
