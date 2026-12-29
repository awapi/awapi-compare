import { describe, expect, it } from 'vitest';

import type { TextContentIgnoreOptions } from './types.js';
import { normalizeTextForCompare } from './textNormalize.js';

const NONE: TextContentIgnoreOptions = {
  ignoreLineEndings: false,
  ignoreTrimWhitespace: false,
  ignoreAllWhitespace: false,
  ignoreBlankLines: false,
  ignoreCase: false,
};

function opts(overrides: Partial<TextContentIgnoreOptions>): TextContentIgnoreOptions {
  return { ...NONE, ...overrides };
}

describe('normalizeTextForCompare', () => {
  it('returns the original text unchanged when no ignore options are set', () => {
    const raw = '  Hello\r\n\r\nWorld \r';
    expect(normalizeTextForCompare(raw, NONE)).toBe(raw);
  });

  it('handles empty strings', () => {
    expect(normalizeTextForCompare('', opts({ ignoreLineEndings: true }))).toBe('');
  });

  it('normalises CRLF, LF, and CR line endings to LF when ignoreLineEndings is true', () => {
    const o = opts({ ignoreLineEndings: true });
    expect(normalizeTextForCompare('a\r\nb\r\n', o)).toBe('a\nb\n');
    expect(normalizeTextForCompare('a\rb\r', o)).toBe('a\nb\n');
    expect(normalizeTextForCompare('a\r\nb\rc\nd', o)).toBe('a\nb\nc\nd');
    // Does not invent a trailing newline where none existed.
    expect(normalizeTextForCompare('a\r\nb', o)).toBe('a\nb');
    expect(normalizeTextForCompare('a\r\nb\r\n', o)).not.toBe(normalizeTextForCompare('a\nb', o));
  });

  it('preserves line-ending differences when ignoreLineEndings is false', () => {
    const o = opts({ ignoreCase: true });
    expect(normalizeTextForCompare('Hello\r\nWorld', o)).toBe('hello\r\nworld');
    expect(normalizeTextForCompare('Hello\nWorld', o)).toBe('hello\nworld');
    expect(normalizeTextForCompare('Hello\rWorld', o)).toBe('hello\rworld');
  });

  it('ignores leading and trailing whitespace on each line', () => {
    const o = opts({ ignoreTrimWhitespace: true });
    expect(normalizeTextForCompare('  a  \n\tb\t\n', o)).toBe('a\nb\n');
    // Internal whitespace is kept.
    expect(normalizeTextForCompare('a   b\n', o)).toBe('a   b\n');
  });

  it('ignores all whitespace within lines while keeping line boundaries', () => {
    const o = opts({ ignoreAllWhitespace: true });
    expect(normalizeTextForCompare('  a   b\tc \n d e \n', o)).toBe('abc\nde\n');
  });

  it('ignores blank lines (empty or whitespace-only)', () => {
    const o = opts({ ignoreBlankLines: true });
    expect(normalizeTextForCompare('a\n\n   \n\tb\n\n', o)).toBe('a\n\tb\n');
    expect(normalizeTextForCompare('\n  \r\n\t\r', o)).toBe('');
  });

  it('folds letter case when ignoreCase is true', () => {
    const o = opts({ ignoreCase: true });
    expect(normalizeTextForCompare('Foo\nBAR', o)).toBe('foo\nbar');
  });

  it('combines all ignore options together', () => {
    const o = opts({
      ignoreLineEndings: true,
      ignoreTrimWhitespace: true,
      ignoreAllWhitespace: true,
      ignoreBlankLines: true,
      ignoreCase: true,
    });
    const left = '  Hello   World \r\n\r\n  Foo\tBar \r\n';
    const right = 'helloworld\nfoobar\n';
    expect(normalizeTextForCompare(left, o)).toBe(normalizeTextForCompare(right, o));
  });
});
