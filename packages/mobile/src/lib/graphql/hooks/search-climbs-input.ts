import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import { withActiveSprayWall } from '../../spray/active-spray-wall';
import { useActiveBoard } from '../use-active-board';
import { useGradeSourceSearchInput } from './search-grade-source';

/** Resolve the same input for the request and its cache key, counts included. */
export function useSearchClimbsInput(input: ClimbSearchInput): ClimbSearchInput {
  const { data: board } = useActiveBoard();
  return withActiveSprayWall(useGradeSourceSearchInput(input), board);
}
