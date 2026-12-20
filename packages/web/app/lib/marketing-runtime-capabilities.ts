import { DOCS_LANGUAGES, buildDocsUrl } from '@boardsesh/docs-links';

/** Public service configuration that cannot be baked into static marketing HTML. */
export type MarketingRuntimeCapabilities = {
  enableExpoAuthBridge: boolean;
  developerHref: string;
  hasMonthlySupport: boolean;
};

export function parseMarketingRuntimeCapabilities(candidate: unknown): MarketingRuntimeCapabilities | null {
  if (typeof candidate !== 'object' || candidate === null) {
    return null;
  }
  const capabilities = candidate as Record<string, unknown>;
  if (
    typeof capabilities.enableExpoAuthBridge !== 'boolean' ||
    typeof capabilities.hasMonthlySupport !== 'boolean' ||
    !isDeveloperDocsUrl(capabilities.developerHref)
  ) {
    return null;
  }
  return {
    enableExpoAuthBridge: capabilities.enableExpoAuthBridge,
    developerHref: capabilities.developerHref,
    hasMonthlySupport: capabilities.hasMonthlySupport,
  };
}

/** Accept only canonical public docs destinations, without queries or credentials. */
export function isDeveloperDocsUrl(candidate: unknown): candidate is string {
  return (
    typeof candidate === 'string' &&
    DOCS_LANGUAGES.some((language) =>
      ['api', 'developers'].some((section) => candidate === buildDocsUrl(section, language)),
    )
  );
}
