import {
  FS_ERROR_DESTINATION_EXISTS,
  FS_ERROR_EXTERNAL_MODIFICATION,
  FS_ERROR_FILE_TOO_LARGE,
  MAX_TEXT_FILE_BYTES,
  diffOptionsFromMode,
  mergeDiffOptions,
  mtimeDeltaWithinTolerance,
  usesTextContentIgnores,
  type ComparedPair,
  type DiffOptions,
  type FsCopyRequest,
  type FsCopyResult,
  type FsEntry,
  type FsReadChunkRequest,
  type FsReadRequest,
  type FsReadResult,
  type FsRenameRequest,
  type FsRmRequest,
  type FsRmResult,
  type FsScanRequest,
  type FsScanResult,
  type FsStatRequest,
  type FsStatResult,
  type FsWriteRequest,
  type ScanProgress,
} from '@awapi/shared';

import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';

import { classifyPair, type PairHashes } from './diffService.js';
import {
  HashService,
  type NormalizedHashOptions,
  type NormalizedHashResult,
} from './hashService.js';
import { pairEntries, pairingKey } from './pairing.js';
import { compileRules, evaluate, excludesWholeFolder } from './ruleMatcher.js';
import type { ScannerOptions } from './scanner.js';
import { scan as scanTree } from './scanner.js';

/** Shortest gap between two progress events of one scan. */
export const SCAN_PROGRESS_INTERVAL_MS = 100;

export type ScanProgressListener = (progress: ScanProgress) => void;

/**
 * Narrow filesystem surface used by `read` / `stat` / `write` /
 * `readChunk`. Matches both `node:fs/promises` and memfs's
 * `fs.promises` so tests can inject an in-memory volume.
 */
export interface FsIo {
  readFile(path: string): Promise<Buffer | Uint8Array>;
  writeFile(
    path: string,
    data: Uint8Array | string,
    options?: { encoding?: BufferEncoding | null },
  ): Promise<void>;
  stat(path: string): Promise<{
    size: number;
    mtimeMs: number;
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }>;
  open(path: string, flags: string): Promise<{
    read(
      buffer: Uint8Array,
      offset: number,
      length: number,
      position: number | null,
    ): Promise<{ bytesRead: number; buffer: Uint8Array }>;
    close(): Promise<void>;
  }>;
  /** Used by `fs.copy`. */
  readdir(path: string): Promise<string[]>;
  /** Used by `fs.copy` to recreate directory structure. */
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  /** Used by `fs.copy`. */
  copyFile(from: string, to: string): Promise<void>;
  /** Used by `fs.copy` so symlinks aren't silently followed. */
  lstat(path: string): Promise<{
    size: number;
    mtimeMs: number;
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }>;
  /** Used by `fs.copy` to keep the source's modified time (seconds). */
  utimes(path: string, atime: number, mtime: number): Promise<void>;
  /** Used by `fs.rm`. */
  rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
  /** Used by `fs.rename`. */
  rename(from: string, to: string): Promise<void>;
}

/**
 * Sentinel error codes surfaced through IPC so the renderer can
 * distinguish recoverable cases (large file / external modification)
 * from generic failures. Re-exported from `@awapi/shared` to keep the
 * symbol importable from main-side modules.
  FS_ERROR_DESTINATION_EXISTS,
 */
export {
  FS_ERROR_FILE_TOO_LARGE,
  FS_ERROR_EXTERNAL_MODIFICATION,
} from '@awapi/shared';

export class FsCodedError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'FsCodedError';
  }
}

export interface FsServiceDeps {
  /** Scanner options (injectable fs). Defaults to `node:fs`. */
  scannerOptions?: ScannerOptions;
  /** Hash service instance used in thorough/binary mode. */
  hash?: HashService;
  /**
   * I/O surface for read/stat/write/readChunk. Defaults to
   * `node:fs.promises`.
   */
  io?: FsIo;
  /** Moves an entry to the Trash / Recycle Bin (`shell.trashItem`). */
  trash?: (path: string) => Promise<void>;
  /** Monotonic clock in ms, used to rate-limit scan progress. Defaults to `performance.now`. */
  now?: () => number;
}

/**
 * Filesystem operations and folder scanning. `scan` and `readChunk`
 * dispatch progress events to registered listeners. Copy/write land in
 * subsequent phases.
 */
export class FsService {
  private readonly progressListeners = new Set<ScanProgressListener>();
  private readonly activeScans = new Map<string, AbortController>();

  constructor(private readonly deps: FsServiceDeps = {}) {}

  /** Abort the in-flight scan registered under `scanId`. Unknown ids are ignored. */
  cancelScan(scanId: string): Promise<void> {
    this.activeScans.get(scanId)?.abort();
    return Promise.resolve();
  }

  async scan(req: FsScanRequest): Promise<FsScanResult> {
    const controller = new AbortController();
    if (req.scanId !== undefined) this.activeScans.set(req.scanId, controller);
    try {
      return await this.runScan(req, controller.signal);
    } finally {
      // Only drop our own registration; a newer scan may reuse the id.
      if (req.scanId !== undefined && this.activeScans.get(req.scanId) === controller) {
        this.activeScans.delete(req.scanId);
      }
    }
  }

  private async runScan(req: FsScanRequest, signal: AbortSignal): Promise<FsScanResult> {
    const started = Date.now();
    const cancelledResult = (): FsScanResult => ({
      pairs: [],
      durationMs: Date.now() - started,
      cancelled: true,
    });
    const compiledRules = compileRules(req.rules);
    const diffOptions: DiffOptions = req.diffOptions
      ? mergeDiffOptions(req.diffOptions)
      : diffOptionsFromMode(req.mode);
    const options: ScannerOptions = {
      ...this.deps.scannerOptions,
      followSymlinks: req.followSymlinks === true,
      signal,
    };

    const leftSide = newSide();
    const rightSide = newSide();

    // One event per entry would flood the renderer on large folders.
    const now = this.deps.now ?? (() => performance.now());
    let scanned = 0;
    let reported = 0;
    let lastEmit = -Infinity;
    const emitProgress = (currentPath?: string): void => {
      scanned += 1;
      const t = now();
      if (t - lastEmit < SCAN_PROGRESS_INTERVAL_MS) return;
      lastEmit = t;
      reported = scanned;
      this.emitScanProgress({ scanned, currentPath });
    };

    // A side with an empty/whitespace-only root is treated as "not yet
    // selected" — we skip scanning it entirely so the renderer can list
    // a single side's contents while the user is still picking the
    // other folder. The pair classifier already handles
    // left-only / right-only naturally.
    const leftRootProvided = req.leftRoot.trim().length > 0;
    const rightRootProvided = req.rightRoot.trim().length > 0;

    await Promise.all([
      leftRootProvided
        ? collectSide(req.leftRoot, options, compiledRules, leftSide, emitProgress)
        : undefined,
      rightRootProvided
        ? collectSide(req.rightRoot, options, compiledRules, rightSide, emitProgress)
        : undefined,
    ]);

    if (signal.aborted) return cancelledResult();
    if (reported < scanned) this.emitScanProgress({ scanned });

    const leftErrors = new ScanErrors('left', leftSide.errors, diffOptions.pairing);
    const rightErrors = new ScanErrors('right', rightSide.errors, diffOptions.pairing);
    const pairs: ComparedPair[] = [];

    for (const { left, right } of pairEntries(
      leftSide.entries,
      rightSide.entries,
      diffOptions.pairing,
    )) {
      if (signal.aborted) return cancelledResult();
      // An entry hidden by the rules on one side only (e.g. by a size rule)
      // still exists there, so it must not be reported as missing.
      const leftHidden = !left || leftSide.excluded.has(left);
      const rightHidden = !right || rightSide.excluded.has(right);
      if (leftHidden && rightHidden) continue;

      // "Missing" is only trustworthy when the other side could be read.
      const error =
        (left && leftErrors.take(left.relPath)) ??
        (right && rightErrors.take(right.relPath)) ??
        (!right && left ? rightErrors.covering(left.relPath) : undefined) ??
        (!left && right ? leftErrors.covering(right.relPath) : undefined);
      if (error !== undefined) {
        const pair: ComparedPair = {
          relPath: left?.relPath ?? right?.relPath ?? '',
          status: 'error',
          error,
        };
        if (left) pair.left = left;
        if (right) pair.right = right;
        pairs.push(pair);
        continue;
      }
      pairs.push(await this.classifyAndHash(left, right, req, diffOptions));
    }

    for (const e of [...leftErrors.remaining(), ...rightErrors.remaining()]) {
      pairs.push({ relPath: e.relPath, status: 'error', error: e.message });
    }

    return { pairs, durationMs: Date.now() - started };
  }

  private async classifyAndHash(
    left: FsEntry | undefined,
    right: FsEntry | undefined,
    req: FsScanRequest,
    diffOptions: DiffOptions,
  ): Promise<ComparedPair> {
    // Pair `relPath` is the left's when present, otherwise the right's
    // — matches v0 behaviour and gives the renderer a stable display key.
    const relPath = left?.relPath ?? right?.relPath ?? '';
    let hashes: PairHashes | undefined;

    const wantsContent = diffOptions.content.mode !== 'off';
    const bothFiles =
      !!left && !!right && left.type === 'file' && right.type === 'file';
    const sizeEqual =
      bothFiles && (!diffOptions.attributes.size || left.size === right.size);
    const mtimeEqual =
      bothFiles &&
      mtimeDeltaWithinTolerance(
        left.mtimeMs,
        right.mtimeMs,
        diffOptions.attributes.mtime,
      );
    // Skip the hash optimisation when attributes already match and the
    // user opted in to short-circuiting (default).
    const attributesAlreadyMatch =
      bothFiles &&
      sizeEqual &&
      mtimeEqual &&
      diffOptions.content.skipWhenAttributesMatch;
    const textIgnores = usesTextContentIgnores(diffOptions.content);
    const mayMatchAcrossSizes =
      textIgnores && diffOptions.content.overrideAttributesResult;

    if (
      bothFiles &&
      wantsContent &&
      !attributesAlreadyMatch &&
      (sizeEqual || mayMatchAcrossSizes)
    ) {
      const hash = this.deps.hash ?? new HashService();
      const leftAbs = joinAbs(req.leftRoot, left.relPath);
      const rightAbs = joinAbs(req.rightRoot, right.relPath);
      if (textIgnores) {
        const stopIfBinary = !sizeEqual;
        const [l, r] = await Promise.all([
          safeNormalizedHash(hash, leftAbs, {
            ignores: diffOptions.content,
            extensionHint: nodePath.extname(left.name),
            stopIfBinary,
          }),
          safeNormalizedHash(hash, rightAbs, {
            ignores: diffOptions.content,
            extensionHint: nodePath.extname(right.name),
            stopIfBinary,
          }),
        ]);
        if (l.error || r.error) {
          return {
            relPath,
            left,
            right,
            status: 'error',
            error: l.error ?? r.error,
          };
        }
        const lv = l.value!;
        const rv = r.value!;
        if (
          lv.isText &&
          rv.isText &&
          lv.hash !== undefined &&
          rv.hash !== undefined
        ) {
          hashes = { left: lv.hash, right: rv.hash };
        } else if (
          !lv.isText &&
          !rv.isText &&
          sizeEqual &&
          lv.hash !== undefined &&
          rv.hash !== undefined
        ) {
          hashes = { left: lv.hash, right: rv.hash };
        } else {
          hashes = { unequal: true };
        }
      } else {
        const [l, r] = await Promise.all([
          safeHash(hash, leftAbs),
          safeHash(hash, rightAbs),
        ]);
        if (l.error || r.error) {
          return {
            relPath,
            left,
            right,
            status: 'error',
            error: l.error ?? r.error,
          };
        }
        hashes = { left: l.value, right: r.value };
      }
    }

    const status = classifyPair(left, right, req.mode, hashes, { diffOptions });

    const pair: ComparedPair = { relPath, status };
    if (left) pair.left = left;
    if (right) pair.right = right;
    if (hashes?.left !== undefined) pair.leftHash = hashes.left;
    if (hashes?.right !== undefined) pair.rightHash = hashes.right;
    return pair;
  }

  readChunk(req: FsReadChunkRequest): Promise<Uint8Array> {
    return this.readChunkImpl(req);
  }

  copy(req: FsCopyRequest): Promise<FsCopyResult> {
    return this.copyImpl(req);
  }

  rm(req: FsRmRequest): Promise<FsRmResult> {
    return this.rmImpl(req);
  }

  rename(req: FsRenameRequest): Promise<void> {
    return this.renameImpl(req);
  }

  write(req: FsWriteRequest): Promise<void> {
    return this.writeImpl(req);
  }

  read(req: FsReadRequest): Promise<FsReadResult> {
    return this.readImpl(req);
  }

  stat(req: FsStatRequest): Promise<FsStatResult> {
    return this.statImpl(req);
  }

  private get io(): FsIo {
    return this.deps.io ?? (nodeFs.promises as unknown as FsIo);
  }

  private async readImpl(req: FsReadRequest): Promise<FsReadResult> {
    const cap = req.maxBytes ?? MAX_TEXT_FILE_BYTES;
    const stat = await this.io.stat(req.path);
    if (!stat.isFile()) {
      throw new FsCodedError(`fs.read: ${req.path} is not a file`, 'E_NOT_FILE');
    }
    if (stat.size > cap) {
      throw new FsCodedError(
        `fs.read: ${req.path} exceeds the ${cap}-byte cap`,
        FS_ERROR_FILE_TOO_LARGE,
        { size: stat.size, maxBytes: cap },
      );
    }
    const data = await this.io.readFile(req.path);
    const view = data instanceof Uint8Array ? data : new Uint8Array(data);
    // Return a fresh Uint8Array so we don't accidentally surface a
    // pooled Buffer back through IPC structured-clone.
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    return { data: copy, size: stat.size, mtimeMs: stat.mtimeMs };
  }

  private async statImpl(req: FsStatRequest): Promise<FsStatResult> {
    const stat = await this.io.stat(req.path);
    const type: FsStatResult['type'] = stat.isFile()
      ? 'file'
      : stat.isDirectory()
        ? 'dir'
        : stat.isSymbolicLink()
          ? 'symlink'
          : 'other';
    return { size: stat.size, mtimeMs: stat.mtimeMs, type };
  }

  private async writeImpl(req: FsWriteRequest): Promise<void> {
    if (req.expectedMtimeMs !== undefined) {
      // External-modification guard. Tolerate ±1ms because some
      // filesystems (FAT, older HFS) round mtimes.
      let actual: { mtimeMs: number } | null = null;
      try {
        actual = await this.io.stat(req.path);
      } catch {
        // File missing is a different kind of conflict, but for now
        // we treat it the same way — the renderer should re-check.
        actual = null;
      }
      if (actual && Math.abs(actual.mtimeMs - req.expectedMtimeMs) > 1) {
        throw new FsCodedError(
          `fs.write: ${req.path} was modified externally`,
          FS_ERROR_EXTERNAL_MODIFICATION,
          { expectedMtimeMs: req.expectedMtimeMs, actualMtimeMs: actual.mtimeMs },
        );
      }
    }
    const encoding = req.encoding ?? (typeof req.contents === 'string' ? 'utf8' : 'binary');
    if (encoding === 'utf8') {
      const text = typeof req.contents === 'string'
        ? req.contents
        : Buffer.from(req.contents).toString('utf8');
      await this.io.writeFile(req.path, text, { encoding: 'utf8' });
    } else {
      const bytes = typeof req.contents === 'string'
        ? new TextEncoder().encode(req.contents)
        : req.contents;
      await this.io.writeFile(req.path, bytes);
    }
  }

  private async copyImpl(req: FsCopyRequest): Promise<FsCopyResult> {
    const result: FsCopyResult = { copied: 0, skipped: 0, errors: [] };
    const overwrite = req.overwrite === true;
    const dryRun = req.dryRun === true;
    if (req.toRoot !== undefined) {
      const problem = await this.checkDestination(req.toRoot, req.to);
      if (problem) {
        result.errors.push({ path: req.to, message: problem });
        return result;
      }
    }
    await this.copyRecursive(req.from, req.to, overwrite, dryRun, result);
    return result;
  }

  /**
   * Explain why `to` must not be written, or return `null` when it is fine:
   * the root has to exist (an unplugged drive must not be recreated as a plain
   * folder) and no folder between it and `to` may be a symbolic link.
   */
  private async checkDestination(root: string, to: string): Promise<string | null> {
    const rel = nodePath.relative(root, to);
    if (rel === '..' || rel.startsWith(`..${nodePath.sep}`) || nodePath.isAbsolute(rel)) {
      return `Destination is outside ${root}`;
    }
    const rootIsDir = await this.io.stat(root).then((s) => s.isDirectory(), () => false);
    if (!rootIsDir) return `Destination folder is not available: ${root}`;
    let current = root;
    for (const part of rel.split(nodePath.sep).slice(0, -1)) {
      current = nodePath.join(current, part);
      if (await this.isSymlink(current)) return symlinkMessage(current);
    }
    return null;
  }

  private isSymlink(path: string): Promise<boolean> {
    return this.io.lstat(path).then((s) => s.isSymbolicLink(), () => false);
  }

  private async copyRecursive(
    from: string,
    to: string,
    overwrite: boolean,
    dryRun: boolean,
    result: FsCopyResult,
  ): Promise<void> {
    let stat: Awaited<ReturnType<FsIo['lstat']>>;
    try {
      stat = await this.io.lstat(from);
    } catch (err) {
      result.errors.push({ path: from, message: errMessage(err) });
      return;
    }
    if (stat.isSymbolicLink()) {
      // Conservative: never follow symlinks during copy. Skip and let
      // the caller surface the count if needed.
      result.skipped += 1;
      return;
    }
    // Writing to a link would change whatever it points at, possibly outside
    // the compared folders.
    if ((stat.isDirectory() || stat.isFile()) && (await this.isSymlink(to))) {
      result.errors.push({ path: to, message: symlinkMessage(to) });
      return;
    }
    if (stat.isDirectory()) {
      if (!dryRun) {
        try {
          await this.io.mkdir(to, { recursive: true });
        } catch (err) {
          result.errors.push({ path: to, message: errMessage(err) });
          return;
        }
      }
      let entries: string[];
      try {
        entries = await this.io.readdir(from);
      } catch (err) {
        result.errors.push({ path: from, message: errMessage(err) });
        return;
      }
      for (const name of entries) {
        await this.copyRecursive(
          nodePath.join(from, name),
          nodePath.join(to, name),
          overwrite,
          dryRun,
          result,
        );
      }
      return;
    }
    if (!stat.isFile()) {
      // Sockets / FIFOs / etc — skip silently.
      result.skipped += 1;
      return;
    }
    // File case.
    let exists = false;
    try {
      await this.io.stat(to);
      exists = true;
    } catch {
      exists = false;
    }
    if (exists && !overwrite) {
      result.skipped += 1;
      return;
    }
    if (dryRun) {
      result.copied += 1;
      return;
    }
    try {
      await this.io.mkdir(nodePath.dirname(to), { recursive: true });
    } catch {
      // Tolerate — copyFile will report a clearer error if needed.
    }
    try {
      await this.io.copyFile(from, to);
      result.copied += 1;
    } catch (err) {
      result.errors.push({ path: from, message: errMessage(err) });
      return;
    }
    // Without this the copy would look newer than its source. Some network
    // drives refuse it; the contents are copied either way.
    const seconds = stat.mtimeMs / 1000;
    await this.io.utimes(to, seconds, seconds).catch(() => undefined);
  }

  private async rmImpl(req: FsRmRequest): Promise<FsRmResult> {
    const result: FsRmResult = { deleted: 0, errors: [] };
    const seen = new Set<string>();
    for (const path of req.paths) {
      if (!path || seen.has(path)) continue;
      seen.add(path);
      try {
        if (req.permanent === true) {
          await this.io.rm(path, { recursive: true, force: false });
        } else {
          await this.io.lstat(path);
          await this.moveToTrash(path);
        }
        result.deleted += 1;
      } catch (err) {
        result.errors.push({ path, message: errMessage(err) });
      }
    }
    return result;
  }

  private async moveToTrash(path: string): Promise<void> {
    if (!this.deps.trash) throw new Error('The Trash is not available');
    try {
      // Windows only accepts native separators here.
      await this.deps.trash(nodePath.normalize(path));
    } catch (err) {
      throw new Error(
        `Could not move to the Trash: ${errMessage(err)}. ` +
          'Network drives may not have one; you can switch to permanent deletion in Preferences.',
      );
    }
  }

  private async renameImpl(req: FsRenameRequest): Promise<void> {
    if (req.from === req.to) return;
    // Reject when the destination already exists so renames cannot
    // silently clobber a sibling.
    let destExists = false;
    try {
      await this.io.lstat(req.to);
      destExists = true;
    } catch {
      destExists = false;
    }
    if (destExists) {
      throw new FsCodedError(
        `fs.rename: destination already exists: ${req.to}`,
        FS_ERROR_DESTINATION_EXISTS,
        { to: req.to },
      );
    }
    await this.io.rename(req.from, req.to);
  }

  private async readChunkImpl(req: FsReadChunkRequest): Promise<Uint8Array> {
    if (!Number.isInteger(req.offset) || req.offset < 0) {
      throw new Error(`fs.readChunk: offset must be a non-negative integer`);
    }
    if (!Number.isInteger(req.length) || req.length <= 0) {
      throw new Error(`fs.readChunk: length must be a positive integer`);
    }
    const handle = await this.io.open(req.path, 'r');
    try {
      const buf = new Uint8Array(req.length);
      const { bytesRead } = await handle.read(buf, 0, req.length, req.offset);
      return bytesRead === buf.length ? buf : buf.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  onScanProgress(listener: ScanProgressListener): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  /** Emit a progress event to all subscribers. */
  emitScanProgress(progress: ScanProgress): void {
    for (const l of this.progressListeners) l(progress);
  }
}

interface ScannedSide {
  /** Every entry found, including the ones hidden by rules. */
  entries: FsEntry[];
  excluded: Set<FsEntry>;
  errors: Array<{ relPath: string; message: string }>;
}

function newSide(): ScannedSide {
  return { entries: [], excluded: new Set(), errors: [] };
}

async function collectSide(
  root: string,
  options: ScannerOptions,
  compiledRules: ReturnType<typeof compileRules>,
  into: ScannedSide,
  onProgress: (currentPath?: string) => void,
): Promise<void> {
  const skipContents = (dir: FsEntry): boolean => excludesWholeFolder(compiledRules, dir);
  for await (const item of scanTree(root, { ...options, skipContents })) {
    if (item.kind === 'error') {
      into.errors.push({ relPath: item.relPath, message: item.message });
      continue;
    }
    into.entries.push(item.entry);
    if (evaluate(compiledRules, item.entry) === 'excluded') into.excluded.add(item.entry);
    else onProgress(item.entry.relPath);
  }
}

/** Paths that could not be read on one side of a scan. */
class ScanErrors {
  private readonly byKey = new Map<string, { relPath: string; message: string; taken: boolean }>();

  constructor(
    side: 'left' | 'right',
    errors: ScannedSide['errors'],
    private readonly pairing: DiffOptions['pairing'],
  ) {
    for (const e of errors) {
      this.byKey.set(this.key(e.relPath), {
        relPath: e.relPath,
        message: `${side}: ${e.message}`,
        taken: false,
      });
    }
  }

  private key(relPath: string): string {
    return pairingKey(relPath, { ...this.pairing, ignoreExtension: false });
  }

  /** The error for exactly this path; it is then not reported separately. */
  take(relPath: string): string | undefined {
    if (this.byKey.size === 0) return undefined;
    const e = this.byKey.get(this.key(relPath));
    if (e) e.taken = true;
    return e?.message;
  }

  /** The error for this path or any folder containing it (including the root). */
  covering(relPath: string): string | undefined {
    if (this.byKey.size === 0) return undefined;
    const own = this.take(relPath);
    if (own !== undefined) return own;
    const key = this.key(relPath);
    for (let i = key.lastIndexOf('/'); i > 0; i = key.lastIndexOf('/', i - 1)) {
      const e = this.byKey.get(key.slice(0, i));
      if (e) return e.message;
    }
    return this.byKey.get('')?.message;
  }

  remaining(): Array<{ relPath: string; message: string }> {
    return [...this.byKey.values()].filter((e) => !e.taken);
  }
}

async function safeHash(
  hash: HashService,
  path: string,
): Promise<{ value?: string; error?: string }> {
  try {
    return { value: await hash.hash(path) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

async function safeNormalizedHash(
  hash: HashService,
  path: string,
  opts: NormalizedHashOptions,
): Promise<{ value?: NormalizedHashResult; error?: string }> {
  try {
    return { value: await hash.hashNormalized(path, opts) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

function joinAbs(root: string, rel: string): string {
  if (root.endsWith('/') || root.endsWith('\\')) return root + rel;
  return `${root}/${rel}`;
}

function symlinkMessage(path: string): string {
  return `Not copied: ${path} is a symbolic link`;
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
