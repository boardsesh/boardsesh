// Helpers for the cheap source scans that guard where sheet and screen actions
// go (no-bottom-footers.test.ts, sheet-actions-in-top-bar.test.ts). Text in,
// text out: nothing here renders or imports the files it reads.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const MOBILE_ROOT = join(__dirname, '../../..');

function listSourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') {
        continue;
      }
      files.push(...listSourceFiles(fullPath));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

function toRelative(filePath: string): string {
  return relative(MOBILE_ROOT, filePath).split(sep).join('/');
}

/** Every non-test source file under `src/` and `app/`, keyed by its path from the mobile root. */
export function readMobileSources(): Map<string, string> {
  const files = [...listSourceFiles(join(MOBILE_ROOT, 'src')), ...listSourceFiles(join(MOBILE_ROOT, 'app'))];
  return new Map(files.map((filePath) => [toRelative(filePath), readFileSync(filePath, 'utf8')]));
}

/**
 * Drops comments, so prose that mentions a footer or a button is not a hit.
 * Known gap: a `//` inside a string is read as a comment start (a URL after a
 * colon is handled; other strings are not).
 */
export function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\w])\/\/.*$/gm, '$1');
}

/**
 * The opening tag of every `<Name` in the source for the given component
 * names, up to the `>` that closes it. Braces are counted so an arrow function
 * or a JSX element inside a prop does not end the tag early.
 */
export function openingTags(source: string, names: readonly string[]): string[] {
  const tags: string[] = [];
  for (const match of source.matchAll(new RegExp(`<(${names.join('|')})\\b`, 'g'))) {
    const start = match.index ?? 0;
    let depth = 0;
    let quote: string | null = null;
    let end = source.length;
    for (let index = start + match[0].length; index < source.length; index += 1) {
      const char = source[index];
      if (quote) {
        if (char === quote) {
          quote = null;
        }
        continue;
      }
      if (depth === 0 && (char === '"' || char === "'")) {
        quote = char;
      } else if (char === '{') {
        depth += 1;
      } else if (char === '}') {
        depth -= 1;
      } else if (char === '>' && depth === 0) {
        end = index + 1;
        break;
      }
    }
    tags.push(source.slice(start, end));
  }
  return tags;
}
