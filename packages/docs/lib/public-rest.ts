import type { OpenAPIDocument } from '@boardsesh/web-api-docs';

/** Docs describe the public read surface; www retains the complete deployment contract. */
export function projectPublicRestDocument(document: OpenAPIDocument): OpenAPIDocument {
  const paths = Object.fromEntries(
    Object.entries(document.paths ?? {}).filter(([path]) => path.startsWith('/api/v1/')),
  );
  const usedTags = new Set<string>();
  for (const pathItem of Object.values(paths)) {
    for (const operation of Object.values(pathItem ?? {})) {
      if (operation && typeof operation === 'object' && 'tags' in operation && Array.isArray(operation.tags)) {
        for (const tag of operation.tags) {
          if (typeof tag === 'string') {
            usedTags.add(tag);
          }
        }
      }
    }
  }
  return {
    ...document,
    info: {
      ...document.info,
      description:
        'Public climb, grade, board configuration and slug lookups under /api/v1/. These read endpoints do not require sign-in cookies.',
    },
    paths,
    tags: document.tags?.filter((tag) => usedTags.has(tag.name)),
    security: undefined,
    components: {
      ...document.components,
      securitySchemes: Object.fromEntries(
        Object.entries(document.components?.securitySchemes ?? {}).filter(([name]) => name !== 'session'),
      ),
    },
  };
}
