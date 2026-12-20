import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { DOCS_LANGUAGES } from '@boardsesh/docs-links';

describe('translated partner reference affordances', () => {
  it.each(DOCS_LANGUAGES)('supplies the promised contract and mock in %s', (language) => {
    const suffix = language === 'en' ? '' : `.${language}`;
    const content = readFileSync(
      resolve(import.meta.dirname, `../../content/docs/api/partner/index${suffix}.mdx`),
      'utf8',
    );
    expect(content).toContain('href="/openapi-partner.json" download');
    expect(content).toContain('<CodeSample id="mock"');
    expect(content.indexOf('<CodeSample id="mock"')).toBeLessThan(content.indexOf('<ApiOperationIndex'));
    expect(content).toContain("import { CodeSample } from '@/components/code-sample';");
  });
});
