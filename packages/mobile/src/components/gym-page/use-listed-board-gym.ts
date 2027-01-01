import type { UserBoard } from '@boardsesh/shared-schema';
import { boardGymLink, isListedBoardGym, type BoardGymLink } from './board-gym-link';
import { useGymPageGym } from './use-gym-page-data';

/**
 * Board reads can omit the listing flag or name a home wall's private location.
 * Share the gym page's query with Home and keep the name off screen until verified.
 */
export function useListedBoardGym(board: UserBoard | null | undefined): BoardGymLink | null {
  const link = boardGymLink(board);
  const { data } = useGymPageGym(link?.gymUuid ?? null);
  if (!board || !link || !data || !isListedBoardGym(data, board)) {
    return null;
  }
  // A rename or merge can update the gym page before the active board refreshes.
  const gymName = data.name.trim();
  return gymName ? { gymUuid: data.uuid, gymName } : null;
}
