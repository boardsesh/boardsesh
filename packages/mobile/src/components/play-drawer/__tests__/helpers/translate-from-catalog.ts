function lookup(catalog: unknown, key: string): string | undefined {
  let node = catalog;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) {
      return undefined;
    }
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Fills the real catalog string for `key`, so a test can read a whole sentence. */
export function translateFromCatalog(catalog: unknown, key: string, options?: Record<string, unknown>): string {
  const plural = typeof options?.count === 'number' ? `${key}_${options.count === 1 ? 'one' : 'other'}` : key;
  const template = lookup(catalog, plural) ?? lookup(catalog, key) ?? key;
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => {
    const value = options?.[name];
    return typeof value === 'string' || typeof value === 'number' ? `${value}` : '';
  });
}
