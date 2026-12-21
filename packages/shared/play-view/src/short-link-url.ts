// Imported by native startup. Keep board metadata out of this module.
export const SHORT_LINK_HOST = 'bse.sh';
export const SHORT_LINK_PREFIXES = ['c', 'p', 'u', 't', 's', 'g', 'b'] as const;
const shortPath = new RegExp(`^/[${SHORT_LINK_PREFIXES.join('')}]/[A-Za-z0-9]{8}$`);

/** Accept the precise share URL grammar, without userinfo, query parameters or fragments. */
export function parseShortLink(url: string): string | null {
  const origin = `https://${SHORT_LINK_HOST}`;
  if (!url.startsWith(origin)) {
    return null;
  }
  const path = url.slice(origin.length);
  return shortPath.test(path) ? path : null;
}
