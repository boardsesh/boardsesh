import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// UI text is sentence case (docs/design/ai-design-guidelines.md, "Typography").
// A style transform or a bare `toUpperCase()` ignores the climber's language:
// German ß becomes SS and Turkish i loses its dot.

const MOBILE_ROOT = resolve(__dirname, '../../..');
const SKIPPED_FOLDERS = new Set(['__tests__', 'dev', 'node_modules']);
const UPPERCASED_TEXT = [/textTransform:\s*['"]uppercase['"]/, />\s*\{[^{}\n]*\.toUpperCase\(\)\}/];

function componentFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED_FOLDERS.has(entry.name) ? [] : componentFiles(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function uppercasesText(source: string): boolean {
  const code = source.replace(/^\s*(\/\/|\*).*$/gm, '');
  return UPPERCASED_TEXT.some((pattern) => pattern.test(code));
}

describe('UI text case', () => {
  it('spots both ways of uppercasing text', () => {
    expect(uppercasesText("label: { textTransform: 'uppercase' }")).toBe(true);
    expect(uppercasesText('<Text>\n  {title.toUpperCase()}\n</Text>')).toBe(true);
    expect(uppercasesText("// No `textTransform: 'uppercase'` here")).toBe(false);
  });

  it('never uppercases text in the app', () => {
    const offenders = ['app', 'src']
      .flatMap((folder) => componentFiles(join(MOBILE_ROOT, folder)))
      .filter((path) => uppercasesText(readFileSync(path, 'utf8')))
      .map((path) => relative(MOBILE_ROOT, path));
    expect(offenders).toEqual([]);
  });
});
