import { useQuery } from '@tanstack/react-query';
import type { SessionInvitePreview } from '@boardsesh/shared-schema';
import { usePrivacyCredentialScope } from '../../../hooks/use-privacy-scoped-state';
import { getCredentialGeneration } from '../../privacy/privacy-cache';
import { readSessionRestoreBoard } from '../../boards/session-restore-board';
import { useSessionArtworkRequest } from './use-session-artwork-request';
import {
  GET_SESSION_DETAIL,
  GET_SESSION_DETAIL_WITH_ARTWORK,
  GET_SESSION_INVITE_PREVIEW,
  type GetSessionDetailQueryResponse,
  type GetSessionInvitePreviewResponse,
} from '@boardsesh/graphql/operations';
import {
  GET_SESSION,
  GET_SESSION_OWNER,
  type GetSessionOwnerQueryResponse,
  type GetSessionQueryResponse,
  type SessionPreview,
} from '../operations';
import { getHttpClient } from '../client';

const SESSION_DETAIL_STALE_TIME_MS = 30 * 1000;

/**
 * Full detail for a single past session (the Strava-style activity view):
 * aggregate stats, participant breakdown, grade distribution, and the full
 * per-climb tick list. Backed by the shared session detail operation with
 * an optional native sharing field.
 */
export function useSessionDetail(sessionId: string | undefined) {
  const request = useSessionArtworkRequest();
  return useQuery({
    queryKey: ['sessionDetail', sessionId],
    queryFn: () =>
      request<GetSessionDetailQueryResponse>(GET_SESSION_DETAIL_WITH_ARTWORK, { sessionId }, GET_SESSION_DETAIL).then(
        (response) => response.sessionDetail,
      ),
    enabled: !!sessionId,
    staleTime: SESSION_DETAIL_STALE_TIME_MS,
  });
}

/**
 * A session preview as the join screen reads it. `invite` is set only when the
 * preview was rebuilt from `sessionInvitePreview` because `session` had nothing
 * to say (see {@link useSessionPreview}).
 */
export type JoinSessionPreview = SessionPreview & {
  invite?: {
    /**
     * `live`: someone connected between the two reads and `session` still had
     * nothing on a second ask. Joinable, with the roster unknown.
     * `dormant`: the session is running and nobody is connected. Joinable.
     * `host_away`: running, with no board path available to this viewer.
     * `ended`: it is over.
     */
    state: 'live' | 'dormant' | 'host_away' | 'ended';
    /** The host's display name, which an empty roster cannot supply. */
    hostName: string | null;
    /** An authorized geometry restore cannot tell whether a restricted session is permanent. */
    permanenceUnknown?: boolean;
  };
};

/**
 * Turn an invite preview into the shape the join screen already renders.
 *
 * The fallback has no roster. The join screen uses only the path, lifecycle,
 * host name and permanence flag. Fill unused fields with their empty values.
 *
 * `boardPath` is `''` when the backend gave none (an ended session, or a
 * withheld wall). `SessionPreview.boardPath` is a plain string for every other
 * reader, so it is not widened here; both of those states are dead ends the
 * join screen shows before it reads the path.
 *
 * Returns null for a missing session only. A running session with no board
 * path comes back as `host_away`, never null: null renders "Session not found",
 * which is the wrong thing to tell someone whose invite is good (#6004). A
 * `live` invite is a running session too; see {@link fetchSessionPreview} for
 * how one gets here.
 */
export function sessionPreviewFromInvite(invite: SessionInvitePreview): JoinSessionPreview | null {
  if (invite.state === 'not_found') {
    return null;
  }
  const state = invite.state !== 'ended' && !invite.boardPath ? 'host_away' : invite.state;
  return {
    id: invite.sessionId,
    name: null,
    boardPath: invite.boardPath ?? '',
    color: null,
    goal: null,
    isPublic: false,
    isPermanent: invite.isPermanent,
    startedAt: null,
    endedAt: null,
    users: [],
    invite: { state, hostName: invite.hostName },
  };
}

/**
 * The join screen can recover a dormant session without a live roster.
 * Keep the fallback in its own viewer-scoped cache because the board path
 * can be private. In-session readers still see only the live preview.
 */
export function useSessionPreview(sessionId: string | undefined, options?: { inviteFallback?: boolean }) {
  const inviteFallback = options?.inviteFallback === true;
  const generation = usePrivacyCredentialScope();
  return useQuery<JoinSessionPreview | null>({
    queryKey: inviteFallback
      ? ['sessionPreview', sessionId, 'inviteFallback', generation]
      : ['sessionPreview', sessionId],
    queryFn: () => fetchSessionPreview(sessionId, inviteFallback, generation),
    enabled: !!sessionId,
    staleTime: 10 * 1000,
  });
}

/** The fetch behind {@link useSessionPreview}. Exported for tests. */
export async function fetchSessionPreview(
  sessionId: string | undefined,
  inviteFallback: boolean,
  generation = getCredentialGeneration(),
): Promise<JoinSessionPreview | null> {
  if (!sessionId) {
    return null;
  }
  const assertCurrentViewer = () => {
    if (inviteFallback && generation !== getCredentialGeneration()) {
      throw new Error('Account changed while loading the session invite');
    }
  };
  assertCurrentViewer();
  const { session } = await getHttpClient().request<GetSessionQueryResponse>(GET_SESSION, { sessionId });
  assertCurrentViewer();
  if (session || !inviteFallback) {
    return session;
  }

  let invite: SessionInvitePreview;
  try {
    const response = await getHttpClient().request<GetSessionInvitePreviewResponse>(GET_SESSION_INVITE_PREVIEW, {
      sessionId,
    });
    invite = response.sessionInvitePreview;
  } catch (error) {
    // A backend that predates the preview must still support a live join.
    if (error instanceof Error && /Cannot query field "sessionInvitePreview" on type "Query"/.test(error.message)) {
      return null;
    }
    throw error;
  }
  assertCurrentViewer();
  if (invite.state === 'live') {
    // The host reconnected between reads. Prefer a roster if one is available.
    const retried = await getHttpClient()
      .request<GetSessionQueryResponse>(GET_SESSION, { sessionId })
      .catch(() => null);
    assertCurrentViewer();
    if (retried?.session) {
      return retried.session;
    }
  }
  if (invite.state === 'ended' || (invite.state !== 'not_found' && invite.boardPath)) {
    return sessionPreviewFromInvite(invite);
  }

  // The public preview cannot name an invite-only session or private spray
  // wall even to an approved climber. Only the authenticated restore query
  // can supply their geometry. The public lifecycle alone never grants access.
  const target = await readSessionRestoreBoard(sessionId);
  assertCurrentViewer();
  if (target.status === 'ended' && (target.board || invite.state !== 'not_found')) {
    return sessionPreviewFromInvite({ ...invite, state: 'ended', boardPath: null });
  }
  if (target.status !== 'active' || !target.geometryPath || !target.board || target.board.angle == null) {
    return sessionPreviewFromInvite(invite);
  }
  const restored = sessionPreviewFromInvite({
    ...invite,
    state: invite.state === 'live' ? 'live' : 'dormant',
    boardPath: target.geometryPath,
  });
  if (restored?.invite && invite.state === 'not_found') {
    restored.invite.permanenceUnknown = true;
  }
  return restored;
}

/**
 * Database user UUID of whoever started a session, or null when the server
 * won't say (non-member, anonymous creator, or a bundle newer than the backend
 * — see GET_SESSION_OWNER's note on why this is its own document).
 *
 * Unlike `useSessionDetail`, this resolves for a ZERO-TICK session: sessionDetail
 * returns null until the first ascent is logged, which is exactly when someone
 * joins a friend's fresh party and wants back out of it. Ownership never changes
 * for a given session id, so this is cached hard.
 */
export function useSessionOwnerUserId(sessionId: string | undefined) {
  return useQuery<string | null>({
    queryKey: ['sessionOwner', sessionId],
    queryFn: () =>
      getHttpClient()
        .request<GetSessionOwnerQueryResponse>(GET_SESSION_OWNER, { sessionId })
        .then((response) => response.session?.createdByUserId ?? null),
    enabled: !!sessionId,
    // Immutable for the life of a session — no reason to ever refetch it.
    staleTime: Infinity,
    // A failure here must degrade to "ownership unknown", never to a retry
    // storm behind a confirmation sheet the climber is staring at.
    retry: 1,
  });
}
