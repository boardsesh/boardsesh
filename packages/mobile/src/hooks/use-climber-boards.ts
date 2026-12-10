// The signed-in climber's boards and who the climber is, for a decision that
// reads where those boards are: a tick from the climber's home board leaves a
// session held at a gym (#8510, `resolveTickBoardContext`).
//
// Its own module so a caller's tests can stand in for the whole thing with one
// mock: both queries live behind the GraphQL hooks barrel.

import { useMemo } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useAuth } from '../providers/auth-provider';
import { useMyBoards } from '../lib/graphql/hooks';
import { useViewerUserId } from './use-viewer-user-id';

const NO_BOARDS: readonly UserBoard[] = [];

export type ClimberBoards = {
  /** The signed-in climber, or null while not known. Null never means "somebody else". */
  viewerUserId: string | null;
  /**
   * The climber's boards, owned and followed: the plain `myBoards` roster the
   * drawer host keeps warm, so reading it here costs no request. Empty until it
   * has loaded, which a caller must read as "no evidence", never as "no boards".
   * Only its first page (20 boards, pinned and recently opened first), so a
   * board missing from it is no evidence either.
   */
  boards: readonly UserBoard[];
};

export function useClimberBoards(): ClimberBoards {
  // `myBoards` refuses a signed-out caller, so it only runs signed in, like
  // every other reader of the roster.
  const { isAuthenticated } = useAuth();
  const viewerUserId = useViewerUserId();
  const { data: myBoards } = useMyBoards(undefined, { enabled: isAuthenticated });
  const boards = myBoards?.boards ?? NO_BOARDS;
  return useMemo(() => ({ viewerUserId, boards }), [viewerUserId, boards]);
}
