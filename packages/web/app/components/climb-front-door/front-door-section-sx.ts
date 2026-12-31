import { themeTokens } from '@/app/theme/theme-config';

/** A text link inside a climb page's section: a 44px target, as the CI gate wants (docs/web/public-page-design.md). */
export const frontDoorTextLinkSx = {
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: 44,
  fontWeight: themeTokens.typography.fontWeight.semibold,
};

// Shared by the "nothing here yet" and the "this did not load" lines. Same
// muted weight for both: a degraded read is not an error the reader caused, and
// shouting about a supplementary section would be louder than the climb.
export const frontDoorMutedLineSx = { m: 0, color: 'var(--neutral-500)' };
