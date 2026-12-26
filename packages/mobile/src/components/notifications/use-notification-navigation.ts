import { useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { toBoardName } from '@boardsesh/board-config';
import type { GroupedNotification, SocialEntityType } from '@boardsesh/shared-schema';
import { useMarkGroupAsRead } from '../../lib/graphql/hooks/use-notifications';
import { getActiveBoardWriteGeneration, useActiveBoard } from '../../lib/graphql/use-active-board';
import { getCredentialGeneration } from '../../lib/privacy/privacy-cache';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { useClimbModerationEnabled, useDirectoryReportsEnabled } from '../../providers/feature-flags-provider';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { defaultAngle } from '../../lib/boards/default-angle';
import { sprayImportRoute } from '../../lib/spray/spray-import-progress';
import { gymPageHref } from '../gym-page/gym-page-route';
import { notificationClimbRender } from './notification-climb-render';
import { notificationToClimb } from './notification-to-climb';
import { directoryNoticeRoute, isDirectoryNoticeType } from './directory-notice-route';
import { explainDirectoryNotice } from './explain-directory-notice';
import { isAboutClimbOutOfReach } from './report-answer-notice';
import { useExplainLinkOff } from './use-explain-link-off';
import { useOpenVideoNotice } from './use-open-video-notice';
import { videoNoticeOf } from './video-notice';
import { aboutBoardHref, reviewBoardReportsHref } from '../../lib/boards/about-board-href';
import { useActivateBoard } from '../../lib/boards/use-activate-board';
import { fetchBoardByUuid } from '../../lib/graphql/hooks/fetch-board-by-uuid';
import { reportError } from '../../lib/error-reporting';

/** Opens the comment thread for an entity. Supplied by the screen, which hosts the sheet. */
export type OpenCommentThread = (entityType: SocialEntityType, entityId: string, isOwnLog: boolean) => void;

/** Only ever sent to whoever the log is of. The thread under a `comment_reply` can be on anybody's. */
const OWN_LOG_TYPES: ReadonlySet<GroupedNotification['type']> = new Set(['comment_on_tick', 'vote_on_tick']);

/**
 * The types that hang off a comment thread. Tapping one opens the thread rather
 * than a climb — including `vote_on_comment`, whose `threadEntity*` the resolver
 * walks one hop to the entity the liked comment actually sits under.
 */
const THREAD_TYPES: ReadonlySet<GroupedNotification['type']> = new Set([
  'comment_reply',
  'comment_on_tick',
  'comment_on_climb',
  'comment_on_session',
  'comment_on_playlist',
  'comment_on_board',
  'comment_on_gym',
  'vote_on_tick',
  'vote_on_comment',
]);

/**
 * What tapping a notification row does. Marks the group read first (only when it
 * is unread, matching web), then routes by type.
 *
 * Every type lands somewhere:
 *
 * - `new_follower` opens the follower's profile when there is one of them, and
 *   the follow-back list when there are more. A group only carries its first
 *   three actors, so the list screen re-fetches all of them by group key.
 * - `follow_request` opens the requester's profile. Its group key is the
 *   requester, so the row always names exactly one person.
 * - `board_access_requested` (to a board's owner) opens the board's Manage
 *   access, where every waiting request can be answered; a row with one
 *   climber also answers in place (Approve / Decline).
 * - `board_access_approved` (to the climber who asked) puts them on the board,
 *   as a pick in the board picker would, and lands on Climbs.
 * - `comment_*`, `vote_on_tick` and `vote_on_comment` open the thread the row is about, via the
 *   `threadEntityType`/`threadEntityId` pair the resolver fills for exactly
 *   these types.
 * - `gym_claim_approved` opens the gym's page, where the new staff start.
 * - The directory notices (Report a problem, staff actions on boards) open the
 *   board picker on the board's review or detail sheet, the gym's edit screen,
 *   the gym's page on a denied claim (with the claim offered again), or, with
 *   nothing left to open, a short explanation (`directoryNoticeRoute`).
 *   With the `directory-reports` flag off they still open the board, on its
 *   plain detail sheet: no review sheet and no "Ask {{gym}} to list it again".
 * - A notice about the climber's own video opens that video, on why it is off
 *   the climb when it is. One about a video they reported opens the climb: that
 *   video is never on their screens again.
 * - A like on the climber's video opens that video, or its climb when the video can't be watched.
 * - A comment on the climber's video, or a reply to theirs under any video, opens that video with
 *   the comments up at that comment.
 * - `climber_report_answered` opens the profile of the climber they reported.
 * - `beta_link_taken_off` says in a dialog why their link came off. The two about
 *   a link they reported open the climb.
 * - everything climb-bearing opens the climb.
 *
 * Two rows are deliberately coarser than they look:
 *
 * - `new_climbs_synced` has no mobile setter-profile route to open (the Climbs
 *   tab's `setters` screen is a filter picker, not a profile), so it falls
 *   through to the climb branch. That is safe: the resolver populates
 *   `climbUuid` + `boardType` for exactly this type.
 * - A `proposal_*` row carrying a `proposalUuid` opens the Moderation feed on
 *   that proposal rather than the climb — the report thread, its votes and the
 *   climb preview are all there, which is what the row is actually about. Web
 *   appends the uuid to the climb URL instead; mobile has a dedicated feed. The
 *   feed is ONE root-stack modal (`app/moderation.tsx`), so the same push works
 *   from the Home bell and from the You tab and there is no tab to pick. With
 *   the `climb-moderation-kill` flag off there is no feed to open, so those rows
 *   fall through to the plain climb, exactly as before.
 *
 * The climb page is reached by the flat `ref` route. It needs three coordinates
 * (layout, angle, size) and reads layout + angle from `board_climbs`; see the
 * ladder below for what fills the gaps. www had a server-side twin of this
 * resolution until W-20b (#4439) removed the web notification centre — mobile is
 * the only client now.
 */
export function useNotificationNavigation(openCommentThread: OpenCommentThread) {
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();
  const moderationEnabled = useClimbModerationEnabled();
  const directoryReportsEnabled = useDirectoryReportsEnabled();
  // The scalars this callback actually reads, rather than the board object, so
  // an unrelated field moving (name, followers, gym) can't churn the callback.
  const { data: activeBoard } = useActiveBoard();
  const activeBoardType = activeBoard?.boardType;
  const activeBoardAngle = activeBoard?.angle;
  const activeBoardLayoutId = activeBoard?.layoutId;
  const activeBoardSizeId = activeBoard?.sizeId;
  const activeBoardSetIds = activeBoard?.setIds;
  // `mutate` only — the mutation RESULT object gets a new identity on every
  // state flip (idle → pending → success), which would churn this callback,
  // then the screen's `renderItem`, then every memoized row, on each tap.
  const { mutate: markGroupAsRead } = useMarkGroupAsRead();
  // Read at tap time through a ref, so a new `t` never churns the callback (and
  // with it the screen's `renderItem` and every memoized row).
  const { t } = useTranslation('notifications');
  const translateRef = useRef(t);
  useEffect(() => {
    translateRef.current = t;
  }, [t]);

  // The owner said yes: bind the board and land on Climbs. Read through a ref
  // so the bind's own dependencies never churn this callback.
  const activateBoard = useActivateBoard({ returnTo: '/(tabs)/climbs', recognizesHeldBox: false });
  const activateBoardRef = useRef(activateBoard);
  useEffect(() => {
    activateBoardRef.current = activateBoard;
  }, [activateBoard]);

  const openVideoNotice = useOpenVideoNotice();
  const explainLinkOff = useExplainLinkOff();

  // Bumped on every tap. The approval branch fetches the board before binding,
  // and a later tap (a second approval, or any row that routes elsewhere) must
  // not be overwritten when that slower fetch lands.
  const tapGenerationRef = useRef(0);

  const openClimb = useCallback(
    (notification: GroupedNotification) => {
      const { climbUuid, boardType, climbLayoutId, climbAngle } = notification;
      if (!climbUuid || !boardType || isAboutClimbOutOfReach(notification)) {
        return;
      }

      const boardName = toBoardName(boardType);
      if (!boardName) {
        return;
      }

      const sameBoard = activeBoardType === boardType;

      // Layout is the one coordinate that can't be guessed: the climb query
      // filters on it, so a wrong layout is a "climb not found" dead end rather
      // than a cosmetic miss. The resolver reads it off `board_climbs`, which
      // covers every climb-bearing type; the two fallbacks only carry an OTA'd
      // client that is briefly ahead of the backend deploy.
      const layoutId = climbLayoutId ?? (sameBoard ? activeBoardLayoutId : undefined) ?? null;

      // Size + sets come from the reader's own board only when the climb really
      // sits on that layout, so it draws on their wall instead of the layout's
      // biggest size. Otherwise leave them off and let the `ref` branch resolve
      // them from the layout.
      const onReadersLayout = sameBoard && layoutId != null && layoutId === activeBoardLayoutId;

      // Angle ladder: the setter's own angle when they fixed one (that's where
      // the climb's grade and stats live, and it's what web uses), then the
      // reader's board, then the board default.
      const angle = climbAngle ?? (sameBoard ? activeBoardAngle : undefined) ?? defaultAngle(boardName);

      // The row carries the climb's frames, so open the drawer straight away
      // rather than routing through the climb page. That page is the `ref`
      // fallback for callers holding only a uuid: it re-fetches by uuid, shows a
      // spinner while it does, and ignores `preview` (see its docblock). Preview
      // rather than active because a notification tap is browsing — it should
      // not append to the reader's queue.
      const render = notificationClimbRender(notification);
      if (render) {
        const climb = notificationToClimb(notification, angle);
        if (climb) {
          openClimbInPlayDrawer(
            {
              kind: 'climb',
              climb,
              boardConfig: {
                boardName: render.boardConfig.boardName,
                layoutId: render.boardConfig.layoutId,
                sizeId: render.boardConfig.sizeId,
                setIds: render.boardConfig.setIds.join(','),
                angle,
              },
            },
            { openPlayDrawer, router },
            { preview: true },
          );
          return;
        }
      }

      openClimbInPlayDrawer(
        {
          kind: 'ref',
          climbUuid,
          boardType,
          layoutId,
          angle,
          sizeId: onReadersLayout ? activeBoardSizeId : undefined,
          setIds: onReadersLayout ? activeBoardSetIds : undefined,
        },
        { openPlayDrawer, router },
      );
    },
    [
      activeBoardType,
      activeBoardAngle,
      activeBoardLayoutId,
      activeBoardSizeId,
      activeBoardSetIds,
      openPlayDrawer,
      router,
    ],
  );

  return useCallback(
    (notification: GroupedNotification) => {
      tapGenerationRef.current += 1;
      if (!notification.isRead) {
        markGroupAsRead(notification);
      }

      if (notification.type === 'board_access_requested') {
        if (notification.entityId) {
          router.push({
            pathname: '/settings/privacy-access',
            params: { kind: 'board', resourceId: notification.entityId },
          });
        }
        return;
      }

      if (notification.type === 'board_access_approved') {
        const boardUuid = notification.entityId;
        if (!boardUuid) {
          return;
        }
        // Captured before the fetch. The result is dropped, with no bind and no
        // fallback navigation, when by the time it lands the climber tapped
        // another row, picked or cleared a board anywhere (the write generation
        // moves), or the account changed: the fetch answered for the old
        // credentials, and `activateBoardRef.current` would bind it with the
        // new account's setter.
        const tapGeneration = tapGenerationRef.current;
        const boardWriteGeneration = getActiveBoardWriteGeneration();
        const credentialGeneration = getCredentialGeneration();
        const isSuperseded = () =>
          tapGeneration !== tapGenerationRef.current ||
          boardWriteGeneration !== getActiveBoardWriteGeneration() ||
          credentialGeneration !== getCredentialGeneration();
        fetchBoardByUuid(boardUuid)
          .then(async (board) => {
            if (isSuperseded()) {
              return;
            }
            if (board) {
              await activateBoardRef.current(board);
              return;
            }
            // Gone or taken back since: the board sheet says what is left.
            router.push(aboutBoardHref(boardUuid));
          })
          .catch((error: unknown) => {
            reportError(error);
            if (isSuperseded()) {
              return;
            }
            router.push(aboutBoardHref(boardUuid));
          });
        return;
      }

      const videoNotice = videoNoticeOf(notification, () => openClimb(notification));
      if (videoNotice) {
        const tapGeneration = tapGenerationRef.current;
        openVideoNotice(videoNotice, () => tapGeneration !== tapGenerationRef.current);
        return;
      }

      if (notification.type === 'beta_link_taken_off') {
        const tapGeneration = tapGenerationRef.current;
        explainLinkOff(notification, () => tapGeneration !== tapGenerationRef.current);
        return;
      }

      if (notification.type === 'app_feedback_reply') {
        if (notification.entityId && /^\d+$/.test(notification.entityId)) {
          router.push({ pathname: '/bug-reports/[id]', params: { id: notification.entityId } });
        }
        return;
      }

      if (notification.type === 'new_follower') {
        // One follower reads as "go see who this is"; several read as "let me
        // deal with all of them", which is the follow-back list.
        if (notification.actorCount === 1 && notification.actors.length > 0) {
          router.push({ pathname: '/users/[userId]', params: { userId: notification.actors[0].id } });
          return;
        }
        // The group key must ride along. `notificationActors` matches the
        // (type, entityType, entityId) triple exactly, and a follower
        // notification's entityId is the FOLLOWED user's id (follows.ts) — never
        // null — so omitting it matches no rows and the list comes back empty.
        router.push({
          pathname: '/users/connections',
          params: { mode: 'newFollowers', entityId: notification.entityId ?? '' },
        });
        return;
      }

      if (notification.type === 'spray_wall_detection_completed') {
        if (notification.sprayWallUuid && notification.sprayVersionId) {
          router.push(
            sprayImportRoute({
              wallUuid: notification.sprayWallUuid,
              versionId: notification.sprayVersionId,
              resetOfWallUuid: notification.sprayResetOfWallUuid ?? null,
            }),
          );
        } else {
          router.push('/boards');
        }
        return;
      }

      if (notification.type === 'climber_report_answered') {
        if (notification.entityId) {
          router.push({ pathname: '/users/[userId]', params: { userId: notification.entityId } });
        }
        return;
      }

      if (notification.type === 'follow_request') {
        const requesterId = notification.actors[0]?.id ?? notification.entityId;
        if (requesterId) {
          router.push({ pathname: '/users/[userId]', params: { userId: requesterId } });
        }
        return;
      }

      if (THREAD_TYPES.has(notification.type)) {
        const { threadEntityType, threadEntityId } = notification;
        if (threadEntityType && threadEntityId) {
          openCommentThread(threadEntityType, threadEntityId, OWN_LOG_TYPES.has(notification.type));
          return;
        }
        // No thread resolved — an OTA'd client briefly ahead of the backend
        // deploy. Fall through rather than return, so a row that still carries
        // a climb opens that instead of doing nothing.
      }

      if (isDirectoryNoticeType(notification.type)) {
        const route = directoryNoticeRoute(notification);
        if (!route) {
          return;
        }
        switch (route.kind) {
          case 'review':
            router.push(
              directoryReportsEnabled ? reviewBoardReportsHref(route.boardUuid) : aboutBoardHref(route.boardUuid),
            );
            return;
          case 'board':
            router.push(
              aboutBoardHref(route.boardUuid, { relistGym: directoryReportsEnabled ? route.relistGym : null }),
            );
            return;
          case 'gym_edit':
            router.push({ pathname: '/gyms/edit', params: { gymUuid: route.gymUuid } });
            return;
          case 'gym_claim_denied':
            router.push(gymPageHref(route.gymUuid, 'root', undefined, { claimDenied: true }));
            return;
          case 'explain':
            explainDirectoryNotice(route, translateRef.current);
            return;
        }
      }

      if (notification.type === 'gym_claim_approved' && notification.entityId) {
        // entityId is the gym uuid. The gym page opens in staff mode: Start
        // here, the boards with their staff actions, and the staff tools.
        router.push(gymPageHref(notification.entityId));
        return;
      }

      const { climbUuid, boardType } = notification;

      // Every proposal row about a specific proposal lands in the feed, whatever
      // the outcome it announces (created, voted, approved, rejected, or one on
      // your own climb) — they all want the same screen.
      if (moderationEnabled && notification.type.startsWith('proposal_') && notification.proposalUuid) {
        router.push({
          // One root modal, whichever tab the bell was tapped in — it presents
          // above the tabs (and above the player) rather than inside a stack.
          pathname: '/moderation',
          // Omit the climb coordinates rather than passing empty strings: the
          // feed treats a blank uuid as "no climb to scroll to", and a bare
          // `proposal_vote` row genuinely carries none.
          params: {
            proposalUuid: notification.proposalUuid,
            ...(climbUuid ? { climbUuid } : {}),
            ...(boardType ? { boardType } : {}),
          },
        });
        return;
      }

      openClimb(notification);
    },
    // All scalars or stable singletons (expo-router's `useRouter` hands back the
    // module-level imperative api; `openPlayDrawer` is empty-dep in its
    // provider, and the screen memoizes `openCommentThread` with empty deps),
    // which is what keeps the screen's `renderItem` — and so every row's memo —
    // from invalidating on unrelated renders.
    [
      moderationEnabled,
      directoryReportsEnabled,
      explainLinkOff,
      markGroupAsRead,
      openClimb,
      openCommentThread,
      openVideoNotice,
      router,
    ],
  );
}
