import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// UI text is sentence case (docs/design/ai-design-guidelines.md, "Typography").
// A style transform or a bare `toUpperCase()` ignores the climber's language:
// German ß becomes SS and Turkish i loses its dot.

const MOBILE_ROOT = resolve(__dirname, '../../..');
const SKIPPED_FOLDERS = new Set(['__tests__', 'dev', 'node_modules']);
const UPPERCASE_STYLE = /textTransform:[^,}\n]*['"]uppercase['"]/;
// Any call in a component file, except capitalising one letter (`charAt(0)`, an initial).
const UPPERCASE_CALL = /(?<!charAt\(0\))\.to(Locale)?UpperCase\(/;
// A debug overlay that prints its own English phase names.
const ALLOWED_CALLS = new Set(['src/components/sheet-keyboard-calibration.tsx']);

function componentFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED_FOLDERS.has(entry.name) ? [] : componentFiles(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Plain `.ts` modules are only checked for the style: they uppercase ids and hex colours for good reasons. */
function uppercasesText(path: string, source: string): boolean {
  const code = source.replace(/^\s*(\/\/|\*).*$/gm, '');
  return UPPERCASE_STYLE.test(code) || (path.endsWith('.tsx') && !ALLOWED_CALLS.has(path) && UPPERCASE_CALL.test(code));
}

describe('UI text case', () => {
  it('spots both ways of uppercasing text', () => {
    expect(uppercasesText('styles.ts', "label: { textTransform: 'uppercase' }")).toBe(true);
    expect(uppercasesText('styles.ts', "label: { textTransform: active ? 'uppercase' : 'none' }")).toBe(true);
    expect(uppercasesText('Row.tsx', '<Text>{title.toUpperCase()}</Text>')).toBe(true);
    expect(uppercasesText('Row.tsx', "const label = t('title', { name }).toLocaleUpperCase(locale);")).toBe(true);
    expect(uppercasesText('Row.tsx', 'const initial = name.charAt(0).toUpperCase();')).toBe(false);
    expect(uppercasesText('Row.tsx', "// No `textTransform: 'uppercase'` here")).toBe(false);
  });

  it('never uppercases text in the app', () => {
    const offenders = ['app', 'src']
      .flatMap((folder) => componentFiles(join(MOBILE_ROOT, folder)))
      .filter((path) => uppercasesText(relative(MOBILE_ROOT, path), readFileSync(path, 'utf8')))
      .map((path) => relative(MOBILE_ROOT, path));
    expect(offenders).toEqual([]);
  });
});
