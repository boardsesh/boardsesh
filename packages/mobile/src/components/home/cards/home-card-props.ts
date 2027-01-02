import { useCallback } from 'react';
import type { ClimbArtThumbnail } from '../../ClimbArtCard';
import type { HomeCardClimb } from './home-card-climb';

/** What every climb card on Home takes. */
export type HomeCardProps = {
  climb: HomeCardClimb;
  /** Everything there is to say, also what the card has no room to print. */
  accessibilityLabel: string;
  /** Its place on the shelf, handed back to `onOpen`. */
  position: number;
  onOpen: (position: number) => void;
  testID: string;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
};

export function useCardPress({ onOpen, position }: Pick<HomeCardProps, 'onOpen' | 'position'>) {
  return useCallback(() => onOpen(position), [onOpen, position]);
}
