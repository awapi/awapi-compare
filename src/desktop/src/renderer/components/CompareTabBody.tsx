import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { Toolbar } from './Toolbar.js';
import { StatusBar } from './StatusBar.js';
import { DiffTable } from './DiffTable.js';
import { ContextMenu } from './ContextMenu.js';
import { OverwriteConfirmDialog } from './OverwriteConfirmDialog.js';
import { DeleteConfirmDialog } from './DeleteConfirmDialog.js';
import { RenameDialog } from './RenameDialog.js';
import { FolderSyncDialog } from './FolderSyncDialog.js';
import { runFolderSync } from '../folderSyncRunner.js';
import { emptyDiffSummary, summarize } from '../diffSummary.js';
import { getSessionStore } from '../state/sessionRegistry.js';
import { useSessionPersistence } from '../state/useSessionPersistence.js';
import {
  useWorkspaceStore,
  useThemeStore,
  useRulesStore,
  usePreferencesStore,
  useRecentsStore,
} from '../state/stores.js';
import { buildRowMenuItems, isActionEnabled } from '../actions.js';
import type { RowAction } from '../actions.js';
import { useHotkeys } from '../useHotkeys.js';
import { filterPairs, type FolderOnlyFilter } from '../viewFilter.js';
import { joinPath, containingRoot } from '../paths.js';
import { parentDir } from '../pathUtils.js';
import { useDropPaths } from '../useDropPaths.js';
import type { DropSide } from '../useDropPaths.js';
import type { ComparedPair, FolderSyncPlan, MenuAction } from '@awapi/shared';

const MENU_TO_ROW: Partial<Record<MenuAction, RowAction>> = {
  'compare.copyLeftToRight': 'copyLeftToRight',
  'compare.copyRightToLeft': 'copyRightToLeft',
  'compare.markSame': 'markSame',
  'compare.exclude': 'exclude',
};

interface ContextMenuState {
  x: number;
  y: number;
  relPath: string;
  side: 'left' | 'right';
}

interface OverwriteQueueItem {
  direction: 'leftToRight' | 'rightToLeft';
  from: string;
  to: string;
  target: string;
  detail: string;
}

interface OverwritePromptState extends OverwriteQueueItem {
  /** Items waiting to be confirmed after this one. */
  remaining: OverwriteQueueItem[];
  /** Errors collected from copies already executed in this batch. */
  accumulatedErrors: string[];
  /** True once at least one copy in this batch has been executed. */
  anyExecuted: boolean;
}

interface DeletePromptState {
  pair: ComparedPair;
  primaryPath: string;
  otherPath?: string;
  otherSide?: 'left' | 'right';
  target: string;
  isDirectory: boolean;
}

interface RenamePromptState {
  pair: ComparedPair;
  originalName: string;
  primarySide: 'left' | 'right';
  otherSide?: 'left' | 'right';
}

export interface CompareTabBodyProps {
  tabId: string;
  /** Whether this tab is the currently active one. Inactive tabs stay
   *  mounted (so their state and inputs persist) but ignore menu/hotkey
   *  events to avoid acting on a hidden session. */
  isActive: boolean;
  /** Open the global rules editor scoped to this session. */
  onOpenRules(): void;
  /** Open the diff-options dialog scoped to this session. */
  onOpenDiffOptions(): void;
  /** Open the session history dialog. */
  onOpenSession?(): void;
}

function basename(p: string): string {
  const cleaned = p.replace(/[\\/]+$/u, '');
  const parts = cleaned.split(/[\\/]/u).filter(Boolean);
  return parts.length === 0 ? cleaned : (parts[parts.length - 1] ?? cleaned);
}

export function CompareTabBody({
  tabId,
  isActive,
  onOpenRules,
  onOpenDiffOptions,
  onOpenSession,
}: CompareTabBodyProps): JSX.Element {
  // Per-tab session store (lazy created/cached in the registry).
  const useSession = useMemo(() => getSessionStore(tabId), [tabId]);

  // Auto-save session config to disk on change.
  useSessionPersistence(tabId);

  const leftRoot = useSession((s) => s.leftRoot);
  const rightRoot = useSession((s) => s.rightRoot);
  const mode = useSession((s) => s.mode);
  const pairs = useSession((s) => s.pairs);
  const selected = useSession((s) => s.selectedPath);
  const scanning = useSession((s) => s.scanning);
  const progress = useSession((s) => s.progress);
  const error = useSession((s) => s.error);
  const sessionRules = useSession((s) => s.rules);
  const diffOptions = useSession((s) => s.diffOptions);
  const viewFilter = useSession((s) => s.viewFilter);
  const setLeftRoot = useSession((s) => s.setLeftRoot);
  const setRightRoot = useSession((s) => s.setRightRoot);
  const setMode = useSession((s) => s.setMode);
  const setPairs = useSession((s) => s.setPairs);
  const setScanning = useSession((s) => s.setScanning);
  const setProgress = useSession((s) => s.setProgress);
  const setSelectedPath = useSession((s) => s.setSelectedPath);
  const setError = useSession((s) => s.setError);
  const setViewFilter = useSession((s) => s.setViewFilter);
  const markSame = useSession((s) => s.markSame);
  const excludePath = useSession((s) => s.excludePath);

  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  const setTabTitle = useWorkspaceStore((s) => s.setTabTitle);

  const globalRules = useRulesStore((s) => s.rules);

  const confirmOverwriteOnCopy = usePreferencesStore((s) => s.confirmOverwriteOnCopy);
  const permanentDelete = !usePreferencesStore((s) => s.deleteToTrash);
  const setConfirmOverwriteOnCopy = usePreferencesStore(
    (s) => s.setConfirmOverwriteOnCopy,
  );

  // Recent folder paths (shared for both sides), surfaced in the
  // toolbar's path inputs as a native combobox.
  const recents = useRecentsStore((s) => s.recents);
  const addRecent = useRecentsStore((s) => s.add);
  const folderRecents = recents['folder'];

  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [overwritePrompt, setOverwritePrompt] =
    useState<OverwritePromptState | null>(null);
  const [deletePrompt, setDeletePrompt] = useState<DeletePromptState | null>(null);
  const [renamePrompt, setRenamePrompt] = useState<RenamePromptState | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<ReadonlySet<string>>(
    new Set<string>(),
  );

  // Selection captured when the "Selected only" filter was applied, so
  // clicking another row doesn't reshuffle the filtered view.
  const [filterSelection, setFilterSelection] = useState<ReadonlySet<string>>(
    new Set<string>(),
  );

  // Clear multi-selection when a new scan result arrives.
  useEffect(() => {
    setSelectedPaths(new Set<string>());
  }, [pairs]);

  // Keep tab title in sync with the chosen folder pair.
  useEffect(() => {
    const left = basename(leftRoot);
    const right = basename(rightRoot);
    if (left && right) {
      setTabTitle(tabId, `${left} ↔ ${right}`);
    }
  }, [tabId, leftRoot, rightRoot, setTabTitle]);

  // Per-tab progress subscription. Each compare tab listens to scan
  // progress and, since main currently only runs one scan at a time per
  // window, we filter by `scanning` so an unrelated tab doesn't pick up
  // progress meant for its sibling.
  useEffect(() => {
    if (!scanning) return;
    const off = window.awapi?.fs.onScanProgress((p) => setProgress(p));
    return () => off?.();
  }, [scanning, setProgress]);

  // Id of the in-flight scan (for cancellation) and whether the user
  // pressed Stop before it finished.
  const scanIdRef = useRef<string | null>(null);
  const stoppedRef = useRef(false);

  const stopScan = useCallback(() => {
    stoppedRef.current = true;
    const id = scanIdRef.current;
    if (id) void window.awapi?.fs.cancelScan(id);
  }, []);

  const runCompare = useCallback(async () => {
    if (!window.awapi) return;
    const left = leftRoot.trim();
    const right = rightRoot.trim();
    // Allow listing a single side while the other is still being
    // picked. We only require *at least one* root to be set.
    if (!left && !right) return;
    const scanId = `${tabId}:${Date.now()}`;
    scanIdRef.current = scanId;
    stoppedRef.current = false;
    setScanning(true);
    setError(null);
    setProgress(null);
    try {
      // Validate the roots that were provided. A blank side simply
      // means "not selected yet" and is skipped here (and in main).
      const sides: Array<{ side: 'Left' | 'Right'; path: string }> = [];
      if (left) sides.push({ side: 'Left', path: left });
      if (right) sides.push({ side: 'Right', path: right });
      for (const { side, path } of sides) {
        try {
          const st = await window.awapi.fs.stat({ path });
          if (st.type !== 'dir') {
            setPairs([]);
            setError(`${side} folder is not a directory: ${path}`);
            return;
          }
        } catch {
          setPairs([]);
          setError(`${side} folder does not exist: ${path}`);
          return;
        }
      }
      if (stoppedRef.current) return;
      const result = await window.awapi.fs.scan({
        scanId,
        leftRoot: left,
        rightRoot: right,
        mode,
        rules: [...globalRules, ...sessionRules],
        diffOptions,
      });
      // A stopped scan keeps the previous results and records no recents.
      if (result.cancelled || stoppedRef.current) return;
      setPairs(result.pairs);
      // Remember the folder pair only after a successful scan, so a
      // typo'd path that errored out above doesn't pollute the
      // dropdown. Only record sides that were actually scanned.
      if (left) addRecent('folder', left);
      if (right) addRecent('folder', right);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (scanIdRef.current === scanId) scanIdRef.current = null;
      setScanning(false);
    }
  }, [
    tabId,
    leftRoot,
    rightRoot,
    mode,
    globalRules,
    sessionRules,
    diffOptions,
    setScanning,
    setError,
    setProgress,
    setPairs,
    addRecent,
  ]);

  // Auto-compare when at least one folder path is set. With only one
  // side, the scan lists that side's contents (entries appear as
  // left-only / right-only). Once both sides are set, the next run
  // produces the full colored comparison.
  useEffect(() => {
    if (!leftRoot.trim() && !rightRoot.trim()) return;
    if (scanning) return;
    const handle = setTimeout(() => {
      void runCompare();
    }, 400);
    return () => clearTimeout(handle);
  }, [leftRoot, rightRoot, mode, globalRules, sessionRules, diffOptions]);

  const summary = useMemo(
    () => (pairs.length === 0 ? emptyDiffSummary() : summarize(pairs)),
    [pairs],
  );

  const errorEntries = useMemo(
    () =>
      pairs
        .filter((p) => p.status === 'error')
        .map((p) => ({ relPath: p.relPath, message: p.error ?? '' })),
    [pairs],
  );

  // Apply the All/Diffs/Same filter on top of the raw scan result. The
  // summary continues to reflect the unfiltered totals so the status
  // bar stays meaningful regardless of the active view.
  const visiblePairs = useMemo(
    () => filterPairs(pairs, viewFilter, filterSelection),
    [pairs, viewFilter, filterSelection],
  );

  const openFileDiffTab = useWorkspaceStore((s) => s.openFileDiffTab);
  const openCompareTab = useWorkspaceStore((s) => s.openCompareTab);
  const openSelected = useCallback(
    (relPath: string) => {
      const pair = pairs.find((p) => p.relPath === relPath);
      if (!pair) return;
      const looksLikeFile =
        (pair.left?.type ?? pair.right?.type ?? 'file') === 'file';
      if (!looksLikeFile) return;
      openFileDiffTab(relPath, undefined, tabId);
    },
    [pairs, openFileDiffTab, tabId],
  );

  const executeCopy = useCallback(
    async (from: string, to: string, overwrite: boolean): Promise<string[]> => {
      if (!window.awapi) return [];
      try {
        const toRoot = containingRoot(to, [leftRoot, rightRoot]);
        const result = await window.awapi.fs.copy({ from, to, toRoot, overwrite });
        return result.errors.map((e) => e.message);
      } catch (err) {
        return [err instanceof Error ? err.message : String(err)];
      }
    },
    [leftRoot, rightRoot],
  );

  const performCopy = useCallback(
    async (from: string, to: string, overwrite: boolean) => {
      const errors = await executeCopy(from, to, overwrite);
      if (errors.length > 0) {
        setError(
          `Copy completed with ${errors.length} error${errors.length === 1 ? '' : 's'}: ${errors[0] ?? 'unknown error'}`,
        );
      } else {
        setError(null);
      }
      await runCompare();
    },
    [executeCopy, runCompare, setError],
  );

  const requestMultiCopy = useCallback(
    async (
      direction: 'leftToRight' | 'rightToLeft',
      copies: Array<{ from: string; to: string; overwrite: boolean; target: string; detail: string }>,
    ) => {
      if (copies.length === 0) return;
      // Items that skip the dialog (no overwrite, or pref disabled).
      const needsConfirm = confirmOverwriteOnCopy
        ? copies.filter((c) => c.overwrite)
        : [];
      const noConfirm = confirmOverwriteOnCopy
        ? copies.filter((c) => !c.overwrite)
        : copies;
      // Execute the non-confirming items first.
      const batchErrors: string[] = [];
      for (const c of noConfirm) {
        const errs = await executeCopy(c.from, c.to, c.overwrite);
        batchErrors.push(...errs);
      }
      if (needsConfirm.length === 0) {
        if (batchErrors.length > 0) {
          setError(
            `Copy completed with ${batchErrors.length} error${batchErrors.length === 1 ? '' : 's'}: ${batchErrors[0] ?? 'unknown error'}`,
          );
        } else {
          setError(null);
        }
        await runCompare();
        return;
      }
      // Show the first overwrite dialog; the rest go into the queue.
      const first = needsConfirm[0];
      if (!first) return;
      const rest = needsConfirm.slice(1);
      setOverwritePrompt({
        direction,
        from: first.from,
        to: first.to,
        target: first.target,
        detail: first.detail,
        remaining: rest.map((c) => ({ direction, from: c.from, to: c.to, target: c.target, detail: c.detail })),
        accumulatedErrors: batchErrors,
        anyExecuted: noConfirm.length > 0,
      });
    },
    [confirmOverwriteOnCopy, executeCopy, runCompare, setError],
  );

  const requestCopy = useCallback(
    (
      direction: 'leftToRight' | 'rightToLeft',
      pair: ComparedPair,
    ) => {
      const sourceEntry = direction === 'leftToRight' ? pair.left : pair.right;
      if (!sourceEntry) return;
      const sourceRoot = direction === 'leftToRight' ? leftRoot : rightRoot;
      const destRoot = direction === 'leftToRight' ? rightRoot : leftRoot;
      if (!sourceRoot || !destRoot) {
        setError('Both folder roots must be set before copying.');
        return;
      }
      const from = joinPath(sourceRoot, sourceEntry.relPath);
      const to = joinPath(destRoot, sourceEntry.relPath);
      const destinationEntry =
        direction === 'leftToRight' ? pair.right : pair.left;
      const willOverwrite = !!destinationEntry;

      if (willOverwrite && confirmOverwriteOnCopy) {
        setOverwritePrompt({
          direction,
          from,
          to,
          target: sourceEntry.name || sourceEntry.relPath,
          detail: to,
          remaining: [],
          accumulatedErrors: [],
          anyExecuted: false,
        });
        return;
      }
      void performCopy(from, to, willOverwrite);
    },
    [leftRoot, rightRoot, confirmOverwriteOnCopy, performCopy, setError],
  );

  const requestDelete = useCallback(
    (pair: ComparedPair, side?: 'left' | 'right') => {
      // Resolve the primary side: clicked side if it has an entry,
      // otherwise fall back to whichever side has an entry.
      let primarySide: 'left' | 'right' | null = null;
      if (side) {
        primarySide = (side === 'left' ? !!pair.left : !!pair.right) ? side
          : pair.left ? 'left'
          : pair.right ? 'right'
          : null;
      } else {
        primarySide = pair.left ? 'left' : pair.right ? 'right' : null;
      }
      if (!primarySide) {
        setError('Nothing to delete: both sides are empty.');
        return;
      }
      const otherSide: 'left' | 'right' = primarySide === 'left' ? 'right' : 'left';
      const primaryEntry = primarySide === 'left' ? pair.left : pair.right;
      const otherEntry = otherSide === 'left' ? pair.left : pair.right;
      const primaryRoot = primarySide === 'left' ? leftRoot : rightRoot;
      const otherRoot = otherSide === 'left' ? leftRoot : rightRoot;
      if (!primaryEntry || !primaryRoot) {
        setError('Nothing to delete: both sides are empty.');
        return;
      }
      const primaryPath = joinPath(primaryRoot, primaryEntry.relPath);
      const otherPath =
        otherEntry && otherRoot ? joinPath(otherRoot, otherEntry.relPath) : undefined;
      const isDirectory = (primaryEntry.type ?? 'file') === 'dir';
      const target = primaryEntry.name ?? pair.relPath;
      setDeletePrompt({ pair, primaryPath, otherPath, otherSide: otherPath ? otherSide : undefined, target, isDirectory });
    },
    [leftRoot, rightRoot, setError],
  );

  const performDelete = useCallback(
    async (paths: string[]) => {
      if (!window.awapi) return;
      try {
        const result = await window.awapi.fs.rm({ paths, permanent: permanentDelete });
        if (result.errors.length > 0) {
          const first = result.errors[0];
          setError(
            `Delete completed with ${result.errors.length} error${result.errors.length === 1 ? '' : 's'}: ${first?.message ?? 'unknown error'}`,
          );
        } else {
          setError(null);
        }
        await runCompare();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [runCompare, setError, permanentDelete],
  );

  const runSync = useCallback(
    (plan: FolderSyncPlan, onProgress: (done: number, total: number) => void) => {
      if (!window.awapi) return Promise.reject(new Error('Filesystem API unavailable.'));
      return runFolderSync(plan, {
        leftRoot,
        rightRoot,
        fs: window.awapi.fs,
        permanentDelete,
        onProgress,
      });
    },
    [leftRoot, rightRoot, permanentDelete],
  );

  const requestRename = useCallback(
    (pair: ComparedPair, side?: 'left' | 'right') => {
      // Resolve primary side the same way as requestDelete.
      let primarySide: 'left' | 'right' | null = null;
      if (side) {
        primarySide = (side === 'left' ? !!pair.left : !!pair.right) ? side
          : pair.left ? 'left'
          : pair.right ? 'right'
          : null;
      } else {
        primarySide = pair.left ? 'left' : pair.right ? 'right' : null;
      }
      if (!primarySide) return;
      const refEntry = primarySide === 'left' ? pair.left : pair.right;
      if (!refEntry) return;
      const otherSide: 'left' | 'right' = primarySide === 'left' ? 'right' : 'left';
      const otherEntry = otherSide === 'left' ? pair.left : pair.right;
      const originalName = refEntry.name || basename(refEntry.relPath);
      setRenamePrompt({
        pair,
        originalName,
        primarySide,
        otherSide: otherEntry ? otherSide : undefined,
      });
    },
    [],
  );

  const performRename = useCallback(
    async (pair: ComparedPair, newName: string, sides: Array<'left' | 'right'>) => {
      if (!window.awapi) return;
      const renames: Array<{ from: string; to: string }> = [];
      for (const side of sides) {
        const entry = side === 'left' ? pair.left : pair.right;
        const root = side === 'left' ? leftRoot : rightRoot;
        if (!entry || !root) continue;
        const from = joinPath(root, entry.relPath);
        const parent = parentDir(from);
        if (parent) renames.push({ from, to: joinPath(parent, newName) });
      }
      if (renames.length === 0) {
        setError('Nothing to rename.');
        return;
      }
      const failures: string[] = [];
      for (const r of renames) {
        try {
          await window.awapi.fs.rename(r);
        } catch (err) {
          failures.push(err instanceof Error ? err.message : String(err));
        }
      }
      if (failures.length > 0) {
        setError(
          `Rename failed: ${failures[0]}${failures.length > 1 ? ` (+${failures.length - 1} more)` : ''}`,
        );
      } else {
        setError(null);
      }
      await runCompare();
    },
    [leftRoot, rightRoot, runCompare, setError],
  );

  const dispatchAction = useCallback(
    async (action: RowAction, relPath?: string, side?: 'left' | 'right') => {
      const targetPath = relPath ?? selected ?? null;
      const pair = targetPath ? pairs.find((p) => p.relPath === targetPath) : undefined;
      // Multi-selection copy bypasses the single-pair enabled check; each pair
      // is validated individually in the loop below.
      const isMultiCopy =
        selectedPaths.size > 1 &&
        (action === 'copyLeftToRight' || action === 'copyRightToLeft');
      if (!isMultiCopy && !isActionEnabled(action, { pair })) return;
      switch (action) {
        case 'compare':
          await runCompare();
          return;
        case 'open':
          if (targetPath) openSelected(targetPath);
          return;
        case 'markSame':
          if (targetPath) markSame(targetPath);
          return;
        case 'exclude':
          if (targetPath) excludePath(targetPath);
          return;
        case 'useAsLeftFolderOnly':
          if (pair?.left?.type === 'dir') {
            setLeftRoot(joinPath(leftRoot, pair.left.relPath));
          }
          return;
        case 'useAsRightFolderOnly':
          if (pair?.right?.type === 'dir') {
            setRightRoot(joinPath(rightRoot, pair.right.relPath));
          }
          return;
        case 'openSelectedFolders':
          if (pair) {
            const rel = pair.left?.relPath ?? pair.right?.relPath ?? pair.relPath;
            if (rel) {
              setLeftRoot(joinPath(leftRoot, rel));
              setRightRoot(joinPath(rightRoot, rel));
            }
          }
          return;
        case 'copyLeftToRight': {
          if (selectedPaths.size > 1) {
            const copies: Array<{ from: string; to: string; overwrite: boolean; target: string; detail: string }> = [];
            for (const p of selectedPaths) {
              const cp = pairs.find((pa) => pa.relPath === p);
              if (!cp || !isActionEnabled('copyLeftToRight', { pair: cp })) continue;
              if (!leftRoot || !rightRoot) continue;
              const srcEntry = cp.left;
              if (!srcEntry) continue;
              const from = joinPath(leftRoot, srcEntry.relPath);
              const to = joinPath(rightRoot, srcEntry.relPath);
              copies.push({ from, to, overwrite: !!cp.right, target: srcEntry.name || srcEntry.relPath, detail: to });
            }
            void requestMultiCopy('leftToRight', copies);
            return;
          }
          if (pair) requestCopy('leftToRight', pair);
          return;
        }
        case 'copyRightToLeft': {
          if (selectedPaths.size > 1) {
            const copies: Array<{ from: string; to: string; overwrite: boolean; target: string; detail: string }> = [];
            for (const p of selectedPaths) {
              const cp = pairs.find((pa) => pa.relPath === p);
              if (!cp || !isActionEnabled('copyRightToLeft', { pair: cp })) continue;
              if (!leftRoot || !rightRoot) continue;
              const srcEntry = cp.right;
              if (!srcEntry) continue;
              const from = joinPath(rightRoot, srcEntry.relPath);
              const to = joinPath(leftRoot, srcEntry.relPath);
              copies.push({ from, to, overwrite: !!cp.left, target: srcEntry.name || srcEntry.relPath, detail: to });
            }
            void requestMultiCopy('rightToLeft', copies);
            return;
          }
          if (pair) requestCopy('rightToLeft', pair);
          return;
        }
        case 'rename':
          if (pair) requestRename(pair, side);
          return;
        case 'delete':
          if (pair) requestDelete(pair, side);
          return;
        case 'revealInFolder': {
          if (!pair) return;
          const revealEntry =
            (side === 'left' ? pair.left : side === 'right' ? pair.right : null) ??
            pair.left ??
            pair.right;
          const revealRoot = revealEntry === pair.left ? leftRoot : rightRoot;
          if (revealEntry && revealRoot) {
            window.awapi?.app.revealInFolder(joinPath(revealRoot, revealEntry.relPath));
          }
          return;
        }
      }
    },
    [pairs, selected, selectedPaths, runCompare, openSelected, markSame, excludePath, setError, setLeftRoot, setRightRoot, leftRoot, rightRoot, requestMultiCopy, requestCopy, requestDelete, requestRename],
  );

  // Hotkeys + app-menu actions only fire on the active tab.
  useHotkeys({
    onAction: (action) => {
      if (!isActive) return;
      void dispatchAction(action);
    },
  });

  useEffect(() => {
    if (!isActive) return;
    const off = window.awapi?.app.onMenuAction((menuAction) => {
      if (menuAction === 'session.refresh') {
        void runCompare();
        return;
      }
      if (menuAction === 'view.toggleTheme') {
        toggleTheme();
        return;
      }
      const rowAction = MENU_TO_ROW[menuAction];
      if (rowAction) void dispatchAction(rowAction);
    });
    return () => off?.();
  }, [isActive, runCompare, toggleTheme, dispatchAction]);

  const handleFolderFilterChange = useCallback(
    (filter: FolderOnlyFilter) => {
      if (filter === 'selected') setFilterSelection(new Set(selectedPaths));
      setViewFilter(filter);
    },
    [selectedPaths, setViewFilter],
  );

  const handleSelectionChange = useCallback(
    (paths: ReadonlySet<string>, primary: string | null) => {
      setSelectedPaths(paths);
      setSelectedPath(primary);
    },
    [setSelectedPath],
  );

  const handleOverwriteConfirm = useCallback(
    (remember: boolean) => {
      const prompt = overwritePrompt;
      if (!prompt) return;
      if (remember) setConfirmOverwriteOnCopy(false);
      void (async () => {
        const errs = await executeCopy(prompt.from, prompt.to, true);
        const allErrors = [...prompt.accumulatedErrors, ...errs];
        if (remember || prompt.remaining.length === 0) {
          // "Don't ask again" checked, or last item: drain remaining silently.
          const finalErrors = [...allErrors];
          for (const item of prompt.remaining) {
            const e = await executeCopy(item.from, item.to, true);
            finalErrors.push(...e);
          }
          setOverwritePrompt(null);
          if (finalErrors.length > 0) {
            setError(
              `Copy completed with ${finalErrors.length} error${finalErrors.length === 1 ? '' : 's'}: ${finalErrors[0] ?? 'unknown error'}`,
            );
          } else {
            setError(null);
          }
          await runCompare();
        } else {
          // Advance to the next item in the queue.
          const next = prompt.remaining[0];
          const rest = prompt.remaining.slice(1);
          if (!next) {
            setOverwritePrompt(null);
            await runCompare();
            return;
          }
          setOverwritePrompt({ ...next, remaining: rest, accumulatedErrors: allErrors, anyExecuted: true });
        }
      })();
    },
    [overwritePrompt, executeCopy, setConfirmOverwriteOnCopy, runCompare, setError],
  );

  const handleOverwriteCancel = useCallback(() => {
    const prompt = overwritePrompt;
    if (!prompt) return;
    if (prompt.remaining.length === 0) {
      setOverwritePrompt(null);
      if (prompt.anyExecuted) {
        if (prompt.accumulatedErrors.length > 0) {
          setError(
            `Copy completed with ${prompt.accumulatedErrors.length} error${prompt.accumulatedErrors.length === 1 ? '' : 's'}: ${prompt.accumulatedErrors[0] ?? 'unknown error'}`,
          );
        } else {
          setError(null);
        }
        void runCompare();
      }
    } else {
      // Skip this item and show the next.
      const next = prompt.remaining[0];
      const rest = prompt.remaining.slice(1);
      if (!next) { setOverwritePrompt(null); return; }
      setOverwritePrompt({ ...next, remaining: rest, accumulatedErrors: prompt.accumulatedErrors, anyExecuted: prompt.anyExecuted });
    }
  }, [overwritePrompt, runCompare, setError]);

  const handleContextMenu = useCallback(
    (relPath: string, side: 'left' | 'right', x: number, y: number) => {
      setMenu({ relPath, side, x, y });
    },
    [],
  );

  const closeContextMenu = useCallback(() => setMenu(null), []);

  // Drag-and-drop:
  //   • Folder dropped → set that side's root and re-run the compare.
  //   • File dropped → open a new file-diff tab seeded with that path
  //     on the dropped side. If two files were dropped at once, both
  //     sides are seeded regardless of pointer position.
  //   • Mixed (folder + file) → folder wins; treated as a folder drop.
  const handleDropPaths = useCallback(
    async (side: DropSide, paths: string[]) => {
      if (!window.awapi?.fs?.stat || paths.length === 0) return;
      const stats = await Promise.all(
        paths.map(async (p) => {
          try {
            const s = await window.awapi.fs.stat({ path: p });
            return { path: p, type: s.type };
          } catch {
            return { path: p, type: 'other' as const };
          }
        }),
      );
      const folders = stats.filter((s) => s.type === 'dir');
      if (folders.length >= 2) {
        const left = folders[0]!;
        const right = folders[1]!;
        addRecent('folder', left.path);
        addRecent('folder', right.path);
        if (leftRoot.trim() || rightRoot.trim()) {
          const newTabId = openCompareTab();
          const s = getSessionStore(newTabId).getState();
          s.setLeftRoot(left.path);
          s.setRightRoot(right.path);
        } else {
          setLeftRoot(left.path);
          setRightRoot(right.path);
        }
        return;
      }
      if (folders.length === 1) {
        const folder = folders[0]!;
        if (side === 'left') setLeftRoot(folder.path);
        else setRightRoot(folder.path);
        addRecent('folder', folder.path);
        return;
      }
      const files = stats.filter((s) => s.type === 'file').map((s) => s.path);
      if (files.length === 0) return;
      let leftFile: string | undefined;
      let rightFile: string | undefined;
      if (files.length >= 2) {
        leftFile = files[0];
        rightFile = files[1];
      } else if (side === 'left') {
        leftFile = files[0];
      } else {
        rightFile = files[0];
      }
      if (leftFile) addRecent('file', leftFile);
      if (rightFile) addRecent('file', rightFile);
      const titleParts = [leftFile, rightFile].filter((p): p is string => Boolean(p));
      const title = titleParts
        .map((p) => p.split(/[\\/]/u).filter(Boolean).pop() ?? p)
        .join(' ↔ ');
      const relPath = `dropped:${leftFile ?? ''}|${rightFile ?? ''}`;
      openFileDiffTab(relPath, title || 'File diff', undefined, {
        left: leftFile,
        right: rightFile,
      });
    },
    [leftRoot, rightRoot, setLeftRoot, setRightRoot, addRecent, openFileDiffTab, openCompareTab],
  );
  const { dropProps, hoverSide } = useDropPaths({ onDrop: handleDropPaths });

  const menuItems = useMemo(() => {
    if (!menu) return [];
    const pair = pairs.find((p) => p.relPath === menu.relPath);
    return buildRowMenuItems({ pair });
  }, [menu, pairs]);

  return (
    <div
      className={`awapi-compare-body${hoverSide ? ` awapi-compare-body--drop-${hoverSide}` : ''}`}
      {...dropProps}
    >
      <Toolbar
        leftRoot={leftRoot}
        rightRoot={rightRoot}
        mode={mode}
        scanning={scanning}
        theme={theme}
        viewFilter={viewFilter}
        leftRecents={folderRecents}
        rightRecents={folderRecents}
        onViewFilterChange={setViewFilter}
        onStop={stopScan}
        onFolderFilterChange={handleFolderFilterChange}
        canFilterSelected={selectedPaths.size > 0}
        onLeftRootChange={setLeftRoot}
        onRightRootChange={setRightRoot}
        onModeChange={setMode}
        onRefresh={runCompare}
        onSubmitPaths={runCompare}
        onToggleTheme={toggleTheme}
        onOpenRules={onOpenRules}
        onOpenDiffOptions={onOpenDiffOptions}
        onOpenSync={() => setSyncOpen(true)}
        onOpenSession={onOpenSession}
        onPickLeftFolder={async () => {
          if (!window.awapi?.dialog) return;
          const picked = await window.awapi.dialog.pickFolder({
            defaultPath: leftRoot || undefined,
            title: 'Select left folder',
          });
          if (picked) {
            setLeftRoot(picked);
            addRecent('folder', picked);
          }
        }}
        onPickRightFolder={async () => {
          if (!window.awapi?.dialog) return;
          const picked = await window.awapi.dialog.pickFolder({
            defaultPath: rightRoot || undefined,
            title: 'Select right folder',
          });
          if (picked) {
            setRightRoot(picked);
            addRecent('folder', picked);
          }
        }}
        onGoUpLeft={() => {
          const parent = parentDir(leftRoot);
          if (parent !== null) setLeftRoot(parent);
        }}
        onGoUpRight={() => {
          const parent = parentDir(rightRoot);
          if (parent !== null) setRightRoot(parent);
        }}
      />
      <DiffTable
        pairs={visiblePairs}
        selectedPaths={selectedPaths}
        theme={theme}
        onSelectionChange={handleSelectionChange}
        onActivate={openSelected}
        onContextMenu={handleContextMenu}
      />
      <StatusBar
        summary={summary}
        progress={progress}
        scanning={scanning}
        theme={theme}
        errors={errorEntries}
      />
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems}
          onSelect={(action) => {
            const target = menu.relPath;
            const side = menu.side;
            closeContextMenu();
            void dispatchAction(action, target, side);
          }}
          onClose={closeContextMenu}
        />
      ) : null}
      {error ? (
        <div role="alert" className="awapi-compare-body__error">
          {error}
        </div>
      ) : null}
      {overwritePrompt ? (
        <OverwriteConfirmDialog
          direction={overwritePrompt.direction}
          target={overwritePrompt.target}
          detail={overwritePrompt.detail}
          onCancel={handleOverwriteCancel}
          onConfirm={handleOverwriteConfirm}
        />
      ) : null}
      {deletePrompt ? (
        <DeleteConfirmDialog
          target={deletePrompt.target}
          primaryPath={deletePrompt.primaryPath}
          otherPath={deletePrompt.otherPath}
          otherSide={deletePrompt.otherSide}
          isDirectory={deletePrompt.isDirectory}
          permanent={permanentDelete}
          onCancel={() => setDeletePrompt(null)}
          onConfirm={(applyToOther) => {
            const prompt = deletePrompt;
            setDeletePrompt(null);
            const paths = [prompt.primaryPath];
            if (applyToOther && prompt.otherPath) paths.push(prompt.otherPath);
            void performDelete(paths);
          }}
        />
      ) : null}
      {syncOpen ? (
        <FolderSyncDialog
          pairs={pairs}
          selectedPaths={selectedPaths}
          permanentDelete={permanentDelete}
          onRun={runSync}
          onClose={(didRun) => {
            setSyncOpen(false);
            if (didRun) void runCompare();
          }}
        />
      ) : null}
      {renamePrompt ? (
        <RenameDialog
          originalName={renamePrompt.originalName}
          otherSide={renamePrompt.otherSide}
          onCancel={() => setRenamePrompt(null)}
          onConfirm={(newName, applyToOther) => {
            const prompt = renamePrompt;
            setRenamePrompt(null);
            const sides: Array<'left' | 'right'> = [prompt.primarySide];
            if (applyToOther && prompt.otherSide) sides.push(prompt.otherSide);
            void performRename(prompt.pair, newName, sides);
          }}
        />
      ) : null}
    </div>
  );
}
