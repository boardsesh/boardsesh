import { projectPublicRestDocument } from '../lib/public-rest';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { generateFiles } from 'fumadocs-openapi';
import { createOpenAPI } from 'fumadocs-openapi/server';
import { generatePublicApiDocument } from '@boardsesh/public-api';
import { generateOpenApiDocument } from '@boardsesh/web-api-docs';
import { DOCS_LANGUAGES } from '@boardsesh/docs-links';
import { operationSlug, type ApiDocumentId } from '../lib/api-operations';

const documents = { partner: generatePublicApiDocument(), rest: projectPublicRestDocument(generateOpenApiDocument()) };
await mkdir('public', { recursive: true });
for (const [id, document] of Object.entries(documents)) {
  await writeFile(`public/openapi-${id}.json`, `${JSON.stringify(document, null, 2)}\n`);
  const directory = `content/docs/api/${id}/operations`;
  await mkdir(directory, { recursive: true });
  // This directory contains generated output only; remove stale operation pages.
  for (const filename of await readdir(directory)) {
    if (filename.endsWith('.mdx') || filename.startsWith('meta.')) {
      await rm(join(directory, filename));
    }
  }
  const input = createOpenAPI({ input: { [id]: `./public/openapi-${id}.json` } });
  await generateFiles({
    input,
    output: directory,
    per: 'operation',
    groupBy: 'none',
    name: (entry) => {
      if (entry.type !== 'operation') {
        throw new Error('Only REST operations belong in this reference.');
      }
      return operationSlug(entry.item.method, entry.item.path);
    },
    frontmatter: (title, description) => ({ title, description: description ?? title }),
    addGeneratedComment: false,
    beforeWrite(files) {
      const translated = [];
      const slugs = new Set<string>();
      for (const file of files) {
        const props = /<OpenAPIPage document="([^"]+)" operations=\{(\[[^\n]+\])\}/.exec(file.content);
        if (!props) {
          throw new Error(`Fumadocs did not emit an operation for ${file.path}`);
        }
        const operations = JSON.parse(props[2]) as { method: string; path: string }[];
        if (operations.length !== 1) {
          throw new Error(`Expected one operation in ${file.path}`);
        }
        if (slugs.has(file.path)) {
          throw new Error(`Duplicate API operation path: ${file.path}`);
        }
        slugs.add(file.path);
        const operation = operations[0];
        let banner = /^---\n[\s\S]*?\n---/.exec(file.content)?.[0];
        if (!banner) {
          throw new Error(`Missing API metadata for ${file.path}`);
        }
        const entry = this.generatedEntries[id].find((entry) => entry.path === file.path);
        if (!entry) {
          throw new Error(`Missing generated operation entry for ${file.path}`);
        }
        banner = banner.replace(
          /^title:.*$/m,
          `title: ${JSON.stringify(`${entry.info.title} (${operation.method.toUpperCase()} ${operation.path})`)}`,
        );

        for (const lang of DOCS_LANGUAGES) {
          const suffix = lang === 'en' ? '' : `.${lang}`;
          const path = file.path.replace(/\.mdx$/, `${suffix}.mdx`);
          const content = `${banner}\n\nimport { APIPage } from '@/components/api-page';\n\n<APIPage document="${id as ApiDocumentId}" operations={${JSON.stringify(operations)}} />\n\n[${documents[id as ApiDocumentId].info.title}](/${lang}/api/${id})\n`;
          translated.push({ path, content });
        }
      }
      files.splice(0, files.length, ...translated);
    },
  });
}
