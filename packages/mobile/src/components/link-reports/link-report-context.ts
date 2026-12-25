import { createContext, useContext } from 'react';
import type { BetaLink } from '@boardsesh/shared-schema';

export type LinkToReport = {
  link: BetaLink;
  boardName: string;
  /** For the sheet to say which climb it is on. */
  climbName: string;
};

export const LinkReportContext = createContext<((report: LinkToReport) => void) | null>(null);

/** Opens the sheet to report a link. Null for somebody who can't, because they are signed out. */
export const useReportLink = () => useContext(LinkReportContext);
