import type { DiffOptions, FsEntry } from '@awapi/shared';

/**
 * Compute the *pairing key* for a relative path under the given match
 * policy. Two entries (one from each side) are paired iff they produce
 * the same pairing key.
 *
 * The transformations are applied in order so the output is stable and
 * deterministic:
 *
 * 1. Optional Unicode NFC normalisation — lets macOS-decomposed names
 *    pair with their NFC equivalents.
 * 2. Optional case folding — segments are lower-cased.
 * 3. Optional extension stripping — only the *file's own* extension
 *    (the trailing `.ext` of the basename) is removed; directory
 *    components keep their dots.
 *
 * Pure; no IO. Designed for hot-loop use during pairing — every cost is
 * proportional to the path length.
 */
export function pairingKey(relPath: string, options: DiffOptions['pairing']): string {
  let value = relPath;
  if (options.unicodeNormalize && typeof value.normalize === 'function') {
    value = value.normalize('NFC');
  }
  if (!options.caseSensitive) {
    value = value.toLowerCase();
  }
  if (options.ignoreExtension) {
    value = stripBasenameExtension(value);
  }
  return value;
}

function stripBasenameExtension(p: string): string {
  const slash = p.lastIndexOf('/');
  const base = slash >= 0 ? p.slice(slash + 1) : p;
  const dir = slash >= 0 ? p.slice(0, slash + 1) : '';
  // Skip dotfiles like `.env` (no extension to strip).
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return p;
  return dir + base.slice(0, dot);
}

export interface EntryPair {
  left?: FsEntry;
  right?: FsEntry;
}

/**
 * Pair the entries of two sides. Closest names win: identical paths first,
 * then paths equal after case / Unicode folding, then (files only, when
 * enabled) paths equal without their extension. Every entry appears in exactly
 * one pair, so entries that collapse to the same key on one side
 * (`a.txt` and `a.md` when extensions are ignored) are all kept.
 */
export function pairEntries(
  left: readonly FsEntry[],
  right: readonly FsEntry[],
  options: DiffOptions['pairing'],
): EntryPair[] {
  const folded = (e: FsEntry): string =>
    pairingKey(e.relPath, { ...options, ignoreExtension: false });
  const stages: Array<(e: FsEntry) => string | undefined> = [(e) => e.relPath, folded];
  if (options.ignoreExtension) {
    stages.push((e) => (e.type === 'dir' ? undefined : pairingKey(e.relPath, options)));
  }

  const pairs: EntryPair[] = [];
  let restLeft = left;
  let restRight = right;
  for (const keyOf of stages) {
    const byKey = new Map<string, FsEntry[]>();
    for (const r of restRight) {
      const key = keyOf(r);
      if (key === undefined) continue;
      const bucket = byKey.get(key);
      if (bucket) bucket.push(r);
      else byKey.set(key, [r]);
    }
    const matched = new Set<FsEntry>();
    const unmatchedLeft: FsEntry[] = [];
    for (const l of restLeft) {
      const key = keyOf(l);
      const r = key === undefined ? undefined : byKey.get(key)?.shift();
      if (r) {
        pairs.push({ left: l, right: r });
        matched.add(r);
      } else {
        unmatchedLeft.push(l);
      }
    }
    restLeft = unmatchedLeft;
    restRight = restRight.filter((r) => !matched.has(r));
  }
  for (const l of restLeft) pairs.push({ left: l });
  for (const r of restRight) pairs.push({ right: r });

  const sortKey = new Map(pairs.map((p) => [p, folded((p.left ?? p.right) as FsEntry)]));
  return pairs.sort((a, b) => {
    const ka = sortKey.get(a) as string;
    const kb = sortKey.get(b) as string;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}
