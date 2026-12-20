import { projectPublicRestDocument } from '../public-rest';
import { describe, expect, it } from 'vite-plus/test';
import { generatePublicApiDocument } from '@boardsesh/public-api';
import { generateOpenApiDocument } from '@boardsesh/web-api-docs';
import type { Document } from 'fumadocs-openapi';
import { apiOperations, operationSlug } from '../api-operations';

describe('static API operation pages', () => {
  it.each([
    ['partner', generatePublicApiDocument()],
    ['rest', projectPublicRestDocument(generateOpenApiDocument())],
  ] as const)('%s has a unique usable route for every operation', (_name, document) => {
    const operations = apiOperations(document as unknown as Document);
    const slugs = operations.map(({ method, path }) => operationSlug(method, path));
    expect(operations.length).toBeGreaterThan(0);
    expect(new Set(slugs).size).toBe(operations.length);
    expect(slugs.every((slug) => /^[a-z0-9-]+$/.test(slug))).toBe(true);
  });
});
