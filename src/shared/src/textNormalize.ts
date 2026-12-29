import { hasTextContentIgnores } from './diffOptions.js';
import type { TextContentIgnoreOptions } from './types.js';

/**
 * Normalise a decoded text string according to the active content-compare
 * ignore options so two text files that differ only in ignored aspects
 * (CRLF vs. LF vs. CR, whitespace, blank lines, letter case) produce the
 * same string (and therefore the same hash).
 *
 * Pure and dependency-free.
 */
export function normalizeTextForCompare(
  text: string,
  options: TextContentIgnoreOptions,
): string {
  if (!hasTextContentIgnores(options)) return text;

  const parts: string[] = [];
  let i = 0;
  const len = text.length;

  while (i < len) {
    let lineEnd = i;
    while (lineEnd < len) {
      const c = text.charCodeAt(lineEnd);
      if (c === 0x0a || c === 0x0d) break;
      lineEnd += 1;
    }

    let line = text.slice(i, lineEnd);
    let eol = '';
    if (lineEnd < len) {
      if (text.charCodeAt(lineEnd) === 0x0d) {
        if (lineEnd + 1 < len && text.charCodeAt(lineEnd + 1) === 0x0a) {
          eol = '\r\n';
          i = lineEnd + 2;
        } else {
          eol = '\r';
          i = lineEnd + 1;
        }
      } else {
        eol = '\n';
        i = lineEnd + 1;
      }
    } else {
      i = lineEnd;
    }

    if (options.ignoreBlankLines && line.trim() === '') {
      continue;
    }

    if (options.ignoreAllWhitespace) {
      line = line.replace(/\s+/g, '');
    } else if (options.ignoreTrimWhitespace) {
      line = line.trim();
    }

    if (options.ignoreCase) {
      line = line.toLowerCase();
    }

    if (options.ignoreLineEndings && eol !== '') {
      eol = '\n';
    }

    parts.push(line, eol);
  }

  return parts.join('');
}
