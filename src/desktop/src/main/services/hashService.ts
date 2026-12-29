import { createHash } from 'node:crypto';
import * as nodeFs from 'node:fs';

import {
  MAX_TEXT_FILE_BYTES,
  classifyFile,
  decodeTextFile,
  normalizeTextForCompare,
  type TextContentIgnoreOptions,
} from '@awapi/shared';

/**
 * Narrow filesystem surface the hasher needs. Matches both `node:fs` and
 * memfs so tests can inject an in-memory volume.
 */
export interface HashFs {
  createReadStream(path: string, options?: unknown): NodeJS.ReadableStream;
}

export interface NormalizedHashOptions {
  ignores: TextContentIgnoreOptions;
  /** File extension including leading `.` (e.g. `.txt`), used as tiebreaker for empty files. */
  extensionHint?: string;
  /**
   * When true, stop reading as soon as the file is classified as non-text
   * (binary/image) or exceeds `maxTextBytes`. Avoids reading large binary
   * files whose byte sizes already differ.
   */
  stopIfBinary?: boolean;
  /** Upper bound on text-file buffering before falling back to raw bytes. */
  maxTextBytes?: number;
}

export interface NormalizedHashResult {
  /** SHA-256 hex digest, or `undefined` when stopped early via `stopIfBinary`. */
  hash: string | undefined;
  /** True iff the file was classified as text and normalised before hashing. */
  isText: boolean;
}

/** Sample window aligned with `classifyFile`'s text sniff. */
const SNIFF_BYTES = 4096;

function destroyStream(stream: NodeJS.ReadableStream): void {
  const destroyable = stream as NodeJS.ReadableStream & { destroy?: () => void };
  destroyable.destroy?.();
}

/**
 * Streamed content hashing (SHA-256) used by thorough compare mode, plus
 * a streamed equality check for binary mode and a text-normalised hash
 * for text-ignore options. Raw hashing runs in constant memory regardless
 * of file size.
 */
export class HashService {
  constructor(private readonly fs: HashFs = nodeFs as unknown as HashFs) {}

  /** Stream the file and return its SHA-256 as a hex string. */
  hash(path: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const h = createHash('sha256');
      const s = this.fs.createReadStream(path);
      s.on('data', (chunk) => h.update(chunk as Buffer));
      s.on('end', () => resolve(h.digest('hex')));
      s.on('error', reject);
    });
  }

  /**
   * Hash a file with text-normalisation ignores applied when the file
   * looks like text (and fits within `maxTextBytes`). Binary / image files
   * (and oversized files) fall back to raw SHA-256 — or bail out early
   * when `stopIfBinary` is true.
   */
  hashNormalized(path: string, opts: NormalizedHashOptions): Promise<NormalizedHashResult> {
    const maxTextBytes = opts.maxTextBytes ?? MAX_TEXT_FILE_BYTES;
    return new Promise((resolve, reject) => {
      const s = this.fs.createReadStream(path);
      let decided = false;
      let isText = false;
      let settled = false;
      let totalBytes = 0;
      let chunks: Buffer[] = [];
      let rawHasher: ReturnType<typeof createHash> | null = null;

      const switchToRaw = (): void => {
        isText = false;
        if (opts.stopIfBinary) {
          settled = true;
          chunks = [];
          destroyStream(s);
          resolve({ hash: undefined, isText: false });
          return;
        }
        rawHasher = createHash('sha256');
        for (const c of chunks) rawHasher.update(c);
        chunks = [];
      };

      s.on('data', (rawChunk) => {
        if (settled) return;
        const buf = Buffer.isBuffer(rawChunk)
          ? rawChunk
          : Buffer.from(rawChunk as Uint8Array);

        if (rawHasher) {
          rawHasher.update(buf);
          return;
        }

        chunks.push(buf);
        totalBytes += buf.length;

        if (!decided && totalBytes >= SNIFF_BYTES) {
          decided = true;
          const sample = Buffer.concat(chunks, totalBytes).subarray(0, SNIFF_BYTES);
          if (classifyFile(sample, opts.extensionHint).kind === 'text') {
            isText = true;
          } else {
            switchToRaw();
            return;
          }
        }

        if (totalBytes > maxTextBytes) {
          decided = true;
          switchToRaw();
        }
      });

      s.on('end', () => {
        if (settled) return;
        settled = true;
        if (rawHasher) {
          resolve({ hash: rawHasher.digest('hex'), isText: false });
          return;
        }
        const all = Buffer.concat(chunks, totalBytes);
        chunks = [];
        if (!decided) {
          isText = classifyFile(all, opts.extensionHint).kind === 'text';
        }
        if (!isText) {
          if (opts.stopIfBinary) {
            resolve({ hash: undefined, isText: false });
            return;
          }
          resolve({ hash: createHash('sha256').update(all).digest('hex'), isText: false });
          return;
        }
        const decoded = decodeTextFile(all).text;
        const normalized = normalizeTextForCompare(decoded, opts.ignores);
        const digest = createHash('sha256').update(normalized, 'utf8').digest('hex');
        resolve({ hash: digest, isText: true });
      });

      s.on('error', (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      });
    });
  }

  /**
   * Stream both files and return `true` iff their byte contents match.
   * Implemented on top of `hash` so we never buffer whole files. A full
   * parallel byte-stream comparator is tracked for a later iteration
   * (see `todo/plan.md` Phase 4).
   */
  async bytesEqual(leftPath: string, rightPath: string): Promise<boolean> {
    const [lh, rh] = await Promise.all([this.hash(leftPath), this.hash(rightPath)]);
    return lh === rh;
  }
}
