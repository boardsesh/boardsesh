import { createLocalCalendar, type ProfileSummary } from '@boardsesh/profile-stats';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useHideOnScroll } from '../../hooks/use-hide-on-scroll';
import { useMountedOnFirstOpen } from '../../hooks/use-mounted-on-first-open';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import type { ScrollEdgeBackdrop } from '../../hooks/use-scroll-edge-backdrop';
import { nowMs } from '../../lib/clock';
import { usePublicProfile } from '../../lib/graphql/hooks/use-social';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { PROFILE_SECTIONS, useProfileSectionLayout, visibleProfileSections } from '../../lib/profile-sections';
import {
  isSameProfileScope,
  profileScopeKey,
  useProfileScope,
  type ProfileScopeMode,
  type ProfileScopeRequest,
} from '../../lib/profile-scope-store';
import {
  trackLogbookOpenedFromProfile,
  trackProfileScopeChanged,
  trackProfileSectionTapped,
} from '../../lib/profile-summary/profile-summary-analytics';
import { useProfileSummary } from '../../lib/profile-summary/use-profile-summary';
import { useScopedRouter } from '../../lib/routing/scoped-navigation';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { ProfileBetaShelf } from '../you/ProfileBetaShelf';
import { ProfilePlaylistsShelf } from '../you/ProfilePlaylistsShelf';
import { FollowButton } from '../you/PublicProfileHeaderBlock';
import { selectionFromRequest } from './profile-scope-menu';
import { ProfileScreenView, type ProfileScreenBody } from './ProfileScreenView';
import { ProfileSectionsSheet } from './ProfileSectionsSheet';
import type { ProfileSummaryActions, ProfileSummaryShelves } from './ProfileSummaryContent';
import type { TopSendCardItem } from './TopSendsShelf';
import { useProfileImportHint } from './use-profile-import-hint';
import { useProfilePreviews } from './use-profile-previews';
import { useProfileScopeMenu } from './use-profile-scope-menu';

export type ProfileScreenProps = {
  /** Whose profile. Undefined while the signed-in account resolves. */
  userId: string | undefined;
  /** `self`: the signed-in climber's own Profile tab. `other`: someone else's profile. */
  mode: ProfileScopeMode;
  /** The signed-in climber, for Follow on someone else's profile. */
  currentUserId?: string;
  /** Height of the chrome drawn over the top of the list. */
  topInset: number;
  scrollEdge?: ScrollEdgeBackdrop;
};

/**
 * The one-scroll Profile (#8682): one scope drives the hero and every card. Reads the
 * `profileSummary` query plus one page each of the logbook and session feeds and the follow
 * counts; nothing walks the whole logbook.
 */
export const ProfileScreen = memo(function ProfileScreen({
  userId,
  mode,
  currentUserId,
  topInset,
  scrollEdge,
}: ProfileScreenProps) {
  const { t } = useTranslation('you');
  const router = useScopedRouter();
  const { openPlayDrawer } = useDrawerHost();
  const nativeRootHeader = useNativeRootHeader();
  const { scrollBottomPadding } = useBottomChromeMetrics();
  const onScroll = useHideOnScroll(scrollEdge?.listProps.onScroll);
  const isSelf = mode === 'self';

  const [scope, setScope] = useProfileScope(profileScopeKey(mode, userId ?? ''));
  const { summary, topSends, hasImportedTicks, isCurrent, timeZone, query } = useProfileSummary({
    userId,
    scope,
    mode,
  });
  const calendar = useMemo(() => createLocalCalendar(timeZone), [timeZone]);
  const today = calendar.dateOf(nowMs());
  const currentMonth = today.slice(0, 7);

  const layout = useProfileSectionLayout();
  // Someone else's profile follows the defaults: the layout is the owner's own preference.
  const sections = useMemo(() => visibleProfileSections(isSelf ? layout : PROFILE_SECTIONS.defaults), [isSelf, layout]);
  const {
    logbook,
    sessions,
    refetch: refetchPreviews,
  } = useProfilePreviews({
    userId,
    calendar,
    logbookShown: sections.includes('logbook'),
    sessionsShown: sections.includes('sessions'),
  });
  const publicProfile = usePublicProfile(userId);
  const followers = publicProfile.data?.followerCount ?? 0;
  const following = publicProfile.data?.followingCount ?? 0;

  const importHint = useProfileImportHint({
    mode,
    userId,
    hasImportedTicks,
    boardType: summary?.boards[0]?.boardType ?? null,
  });

  // A scope that fails drops the stand-in numbers, so the capsule's rows come from the last summary
  // shown for this climber: there is always a way back to a scope that loads.
  const [lastShown, setLastShown] = useState<{ userId: string; summary: ProfileSummary } | null>(null);
  if (summary && userId && (lastShown?.summary !== summary || lastShown.userId !== userId)) {
    setLastShown({ userId, summary });
  }
  const menuSummary = summary ?? (lastShown && lastShown.userId === userId ? lastShown.summary : null);
  const resolved = summary?.scope;
  const menuScope = menuSummary?.scope;
  const selection = useMemo(
    () =>
      isCurrent && resolved
        ? { period: resolved.period, month: resolved.month, year: resolved.year, boardType: resolved.boardType }
        : selectionFromRequest(scope, currentMonth),
    [isCurrent, resolved, scope, currentMonth],
  );
  const selectScope = useCallback(
    (next: ProfileScopeRequest) => {
      if (isSameProfileScope(next, scope)) {
        return;
      }
      setScope(next);
      trackProfileScopeChanged(next, mode);
    },
    [scope, setScope, mode],
  );
  const scopeMenu = useProfileScopeMenu({
    selection,
    requested: scope,
    availableMonths: menuScope?.availableMonths ?? EMPTY_MONTHS,
    availableYears: menuScope?.availableYears ?? EMPTY_YEARS,
    boards: menuSummary?.boards ?? EMPTY_BOARDS,
    currentMonth,
    onSelect: selectScope,
  });

  const [editOpen, setEditOpen] = useState(false);
  const mountEditSheet = useMountedOnFirstOpen(editOpen);
  const closeEdit = useCallback(() => setEditOpen(false), []);
  const { onImport, onDismiss } = importHint;

  const actions = useMemo<ProfileSummaryActions>(
    () => ({
      onSocialPress: () => {
        trackProfileSectionTapped('social', mode);
        if (followers === 0 && following === 0) {
          router.push('/users/search');
        } else if (userId) {
          router.push({ pathname: '/users/connections', params: { userId, mode: 'followers' } });
        }
      },
      onOpenTopSend: (item: TopSendCardItem) => {
        if (item.layoutId === null) {
          return;
        }
        trackProfileSectionTapped('topSends', mode);
        openClimbInPlayDrawer(
          {
            kind: 'ref',
            climbUuid: item.climbUuid,
            boardType: item.boardType,
            layoutId: item.layoutId,
            angle: item.angle,
            sizeId: item.sizeId,
            setIds: item.setIds,
          },
          { openPlayDrawer, router },
        );
      },
      // The full Logbook and Sessions sit on pushed screens in this tab's stack.
      onSeeAllLogbook: isSelf
        ? () => {
            trackLogbookOpenedFromProfile(mode);
            router.push('/profile/logbook');
          }
        : undefined,
      onSeeAllSessions: isSelf
        ? () => {
            trackProfileSectionTapped('sessions', mode);
            router.push('/profile/sessions');
          }
        : undefined,
      onOpenSession: (sessionId: string) => {
        trackProfileSectionTapped('sessions', mode);
        router.push(
          isSelf
            ? { pathname: '/profile/session/[sessionId]', params: { sessionId } }
            : { pathname: '/session/[sessionId]', params: { sessionId } },
        );
      },
      // The recap story reads this scope's summary from the cache: the month and board on screen.
      onPlayRecap: isSelf ? () => router.push('/profile-recap') : undefined,
      onImport,
      onDismissImportHint: onDismiss,
      onEditSections: () => setEditOpen(true),
    }),
    [mode, isSelf, followers, following, userId, router, openPlayDrawer, onImport, onDismiss],
  );

  const shelves = useMemo<ProfileSummaryShelves>(
    () =>
      userId
        ? { playlists: <ProfilePlaylistsShelf userId={userId} />, betaVideos: <ProfileBetaShelf userId={userId} /> }
        : {},
    [userId],
  );

  const profile = publicProfile.data;
  const identity = useMemo(
    () =>
      !isSelf && profile
        ? {
            name: profile.displayName || t('mobile.unknownName'),
            avatarUri: profile.avatarUrl,
            action:
              currentUserId && currentUserId !== profile.id ? (
                <FollowButton
                  targetUserId={profile.id}
                  isFollowedByMe={profile.isFollowedByMe}
                  currentUserId={currentUserId}
                  displayName={profile.displayName || t('mobile.unknownName')}
                />
              ) : undefined,
          }
        : undefined,
    [isSelf, profile, currentUserId, t],
  );

  const { refetch: refetchSummary, isRefetching } = query;
  const refetchProfile = publicProfile.refetch;
  const refresh = useCallback(() => {
    void refetchSummary();
    void refetchProfile();
    refetchPreviews();
  }, [refetchSummary, refetchProfile, refetchPreviews]);

  // The placard reads only this scope's own answer: the previous scope's numbers are not an answer.
  const {
    isOffline,
    isBlocked,
    reason: blockedReason,
  } = useOfflineQueryState({
    status: query.status,
    fetchStatus: query.fetchStatus,
    data: isCurrent ? query.data : undefined,
    error: query.error,
  });

  const body: ProfileScreenBody = useMemo(() => {
    if (summary && (isCurrent || !isBlocked)) {
      return {
        kind: 'ready',
        content: {
          summary,
          // The scope before stands in while the one picked loads: drawn faded, never as this scope's.
          stale: !isCurrent,
          perspective: mode,
          sections,
          scopeMenu,
          identity,
          followers,
          following,
          today,
          topSends,
          logbook,
          sessions,
          importHint: importHint.importHint,
          shelves,
          actions,
          scrollEdgeProps: scrollEdge?.listProps,
          onScroll,
          refreshing: isRefetching,
          onRefresh: refresh,
        },
      };
    }
    if (isBlocked && blockedReason) {
      return {
        kind: 'blocked',
        reason: blockedReason,
        effectiveOffline: isOffline,
        onRetry: refetchSummary,
        scopeMenu: menuSummary ? scopeMenu : null,
      };
    }
    return { kind: 'loading' };
  }, [
    summary,
    isCurrent,
    isBlocked,
    blockedReason,
    isOffline,
    mode,
    sections,
    scopeMenu,
    identity,
    followers,
    following,
    today,
    topSends,
    logbook,
    sessions,
    importHint.importHint,
    shelves,
    actions,
    scrollEdge,
    onScroll,
    isRefetching,
    refresh,
    refetchSummary,
    menuSummary,
  ]);

  return (
    <>
      <ProfileScreenView
        body={body}
        errorTitle={t('mobile.profile.errorTitle')}
        topInset={topInset}
        bottomInset={scrollBottomPadding}
        nativeRootHeader={nativeRootHeader}
      />
      {isSelf && mountEditSheet ? <ProfileSectionsSheet visible={editOpen} onClose={closeEdit} /> : null}
    </>
  );
});

const EMPTY_MONTHS: string[] = [];
const EMPTY_YEARS: number[] = [];
const EMPTY_BOARDS: [] = [];
