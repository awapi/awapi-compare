import type { CompareMode } from '@awapi/shared';

export interface ParsedCli {
  left: string;
  right: string;
  mode?: CompareMode;
  /** Three-way merge only. */
  base?: string;
  /** Selects a three-way merge that saves here. */
  output?: string;
}

const MODES: ReadonlySet<string> = new Set<CompareMode>(['quick', 'thorough', 'binary']);
const FLAGS: Readonly<Record<string, 'left' | 'right' | 'mode' | 'base' | 'output'>> = {
  '--left': 'left',
  '--right': 'right',
  '--mode': 'mode',
  '-m': 'mode',
  '--base': 'base',
  '--output': 'output',
};

/**
 * Pure argument parser, free of side effects so it can be unit-tested.
 * Accepts already-tokenized arguments (no `node script.js` prefix). Every
 * option takes a value, as `--flag value` or `--flag=value`.
 */
export function parseCliArgs(argv: readonly string[]): ParsedCli {
  const values: Partial<Record<'left' | 'right' | 'mode' | 'base' | 'output', string>> = {};
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (!arg.startsWith('-')) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const flag = eq < 0 ? arg : arg.slice(0, eq);
    const name = FLAGS[flag];
    if (!name) throw new Error(`Unknown option: ${flag}`);
    const value = eq < 0 ? argv[++i] : arg.slice(eq + 1);
    if (!value) throw new Error(`${flag} requires a value`);
    values[name] = value;
  }

  const left = values.left ?? positional.shift();
  const right = values.right ?? positional.shift();
  if (!left || !right || positional.length > 0) {
    throw new Error('Expected exactly two paths: <left> <right>');
  }
  if (values.mode !== undefined && !MODES.has(values.mode)) {
    throw new Error(`--mode must be one of: ${[...MODES].join(', ')}`);
  }
  if (values.base !== undefined && values.output === undefined) {
    throw new Error('--base requires --output');
  }

  const parsed: ParsedCli = { left, right };
  if (values.mode !== undefined) parsed.mode = values.mode as CompareMode;
  if (values.base !== undefined) parsed.base = values.base;
  if (values.output !== undefined) parsed.output = values.output;
  return parsed;
}
