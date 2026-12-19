import type { BoardName } from '@/app/lib/types';

// A physical board's catalogue climb is a noindex alias. Keep the board in
// the link for visitors while discouraging crawls and speculative rendering
// of each copy. Spray climbs have no alternative catalogue URL.
export const catalogueAliasLinkProps = { rel: 'nofollow', prefetch: false } as const;

export function climbLinkProps(boardName: BoardName, boardSlug?: string) {
  return boardSlug && boardName !== 'spray' ? catalogueAliasLinkProps : undefined;
}
