import { describe, expect, it } from 'vitest';
import { parseCliArgs } from './args.js';

describe('parseCliArgs', () => {
  it('parses two positional paths', () => {
    expect(parseCliArgs(['./a', './b'])).toEqual({ left: './a', right: './b' });
  });

  it('accepts --mode in every spelling', () => {
    expect(parseCliArgs(['--mode', 'thorough', 'a', 'b']).mode).toBe('thorough');
    expect(parseCliArgs(['a', 'b', '--mode=binary']).mode).toBe('binary');
    expect(parseCliArgs(['a', 'b', '-m', 'quick']).mode).toBe('quick');
  });

  it('parses a three-way merge as git passes it', () => {
    expect(
      parseCliArgs(['--base', 'b', '--left', 'l', '--right=r', '--output', 'm']),
    ).toEqual({ base: 'b', left: 'l', right: 'r', output: 'm' });
  });

  it('rejects unknown options, bad modes and missing values', () => {
    expect(() => parseCliArgs(['a', 'b', '--nope'])).toThrow(/Unknown option/);
    expect(() => parseCliArgs(['a', 'b', '--mode=fuzzy'])).toThrow(/--mode must be/);
    expect(() => parseCliArgs(['a', 'b', '--mode'])).toThrow(/requires a value/);
    expect(() => parseCliArgs(['a', 'b', '--base', 'c'])).toThrow(/requires --output/);
  });

  it('requires exactly two paths', () => {
    for (const argv of [[], ['a'], ['a', 'b', 'c'], ['--right', 'b']]) {
      expect(() => parseCliArgs(argv)).toThrow(/two paths/);
    }
  });
});
