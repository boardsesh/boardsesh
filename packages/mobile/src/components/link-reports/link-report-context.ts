import { createContext, useContext } from 'react';
import type { BetaLink } from '@boardsesh/shared-schema';

export type LinkToReport = {
  link: Pick<BetaLink, 'link' | 'climb_uuid' | 'foreign_username'>;
  boardName: string;
  /** For the sheet to say which climb it is on. */
  climbName: string;
};

export const LinkReportContext = createContext<((report: LinkToReport) => void) | null>(null);

/** Whether that sheet is open, for a player that stops under it. */
export const LinkReportOpenContext = createContext(false);

/** Opens the sheet to report a link. Null for somebody who can't, because they are signed out. */
export const useReportLink = () => useContext(LinkReportContext);

export const useIsReportingLink = () => useContext(LinkReportOpenContext);
