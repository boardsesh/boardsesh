import { createContext, useContext } from 'react';

export type HighlightTarget =
  | {
      kind: 'climb';
      id: string;
      boardType: string;
      layoutId: number;
      sizeId: number;
      setIds: string;
      angle: number;
      mirrored: boolean;
    }
  | { kind: 'playlist' | 'profile'; id: string }
  | { kind: 'session'; id: string; scope: 'personal' | 'crew' | 'both' }
  | { kind: 'month' | 'year'; period: string; timeZone: string; boardType?: string };

export type HighlightRequest = {
  target: HighlightTarget;
  // Local sheet content only. Artwork requests use the target alone.
  climbFrames?: string;
  reelCaption?: string;
  // Share via the system menu after the native preview has fully dismissed.
  url?: string;
};
export type HighlightOutcome = 'opened' | 'dismissed' | 'more';
export type OpenHighlight = (request: HighlightRequest) => Promise<HighlightOutcome>;

// Web, standalone surfaces and older native builds keep the original system share action.
export const HighlightShareContext = createContext<OpenHighlight | null>(null);
export function useHighlightShare() {
  return useContext(HighlightShareContext);
}
