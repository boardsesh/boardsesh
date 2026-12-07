import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Where the partner credit-band badges are read from.
 *
 * Internal to `@boardsesh/board-render`: this module is in neither the package
 * exports nor the barrel, so only the package's own tests can redirect the
 * badge reads (to make a badge go missing). Production code cannot. Even a
 * redirected directory serves nothing but the committed badge bytes, because
 * `partner-watermark.ts` always checks every badge against the manifest in
 * `PARTNER_BADGE_DIRECTORY`, never one beside the redirected files.
 *
 * Resolved from this file rather than the working directory so tests, scripts
 * and the backend container all find the same files. The service Docker
 * context copies the whole package directory, so the badges ship with the
 * source that reads them.
 */
export const PARTNER_BADGE_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '../assets/partner-badge');

let badgeDirectory = PARTNER_BADGE_DIRECTORY;

export function partnerBadgeDirectory(): string {
  return badgeDirectory;
}

/** Test seam: read the badge PNGs from `directory` until called again with no argument. */
export function setPartnerBadgeDirectoryForTests(directory: string = PARTNER_BADGE_DIRECTORY): void {
  badgeDirectory = directory;
}
