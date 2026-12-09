import type { Document, HttpMethods, OperationObject } from 'fumadocs-openapi';

const HTTP_METHODS = [
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'options',
  'trace',
] as const satisfies readonly HttpMethods[];
export type ApiDocumentId = 'partner' | 'rest';

export function operationSlug(method: string, path: string): string {
  return `${method.toLowerCase()}-${path
    .replace(/\{([^}]+)\}/g, 'by-$1')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()}`;
}

export function apiOperations(document: Document): { method: HttpMethods; path: string; operation: OperationObject }[] {
  return Object.entries(document.paths ?? {}).flatMap(([path, pathItem]) => {
    if (!pathItem) {
      return [];
    }
    return HTTP_METHODS.flatMap((method) => {
      const operation = pathItem[method];
      return operation ? [{ method, path, operation }] : [];
    });
  });
}

/** Keep schemas and inherited request context with each standalone Markdown operation. */
export function apiOperationDocument(document: Document, method: HttpMethods, path: string): Document {
  const pathItem = document.paths?.[path];
  if (!pathItem?.[method]) {
    throw new Error(`Unknown OpenAPI operation: ${method.toUpperCase()} ${path}`);
  }
  return {
    ...document,
    paths: {
      [path]: Object.fromEntries(
        Object.entries(pathItem).filter(([key]) => key === method || !HTTP_METHODS.some((verb) => verb === key)),
      ),
    },
  };
}
