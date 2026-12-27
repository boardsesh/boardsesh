import type { LogbookOpenSource } from '@boardsesh/analytics';
import { createLocalCalendar, type ProfileSummary } from '@boardsesh/profile-stats';
import { useQueryClient } from '@tanstack/react-query';
import { memo, useCallback, useImperativeHandle, useMemo, useState, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useHideOnScroll } from '../../hooks/use-hide-on-scroll';
import { useMountedOnFirstOpen } from '../../hooks/use-mounted-on-first-open';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import type { ScrollEdgeBackdrop } from '../../hooks/use-scroll-edge-backdrop';
import { nowMs } from '../../lib/clock';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { usePublicProfile } from '../../lib/graphql/hooks/use-social';
import { PROFILE_SECTIONS, useProfileSectionLayout, visibleProfileSections } from '../../lib/profile-sections';
import {
  isSameProfileScope,
  profileScopeKey,
  useProfileScope,
  type ProfileScopeMode,
  type ProfileScopeRequest,
} from '../../lib/profile-scope-store';
import {
  trackProfileScopeChanged,
  trackProfileSectionTapped,
} from '../../lib/profile-summary/profile-summary-analytics';
import type { ProfileDetailSetup } from '../../lib/profile-summary/detail-route';
import { logbookScopeOnScreen, profileLogbookHref } from '../../lib/profile-summary/logbook-href';
import { useProfileSummary } from '../../lib/profile-summary/use-profile-summary';
import { useScopedRouter } from '../../lib/routing/scoped-navigation';
import { ProfileBetaShelf } from '../you/ProfileBetaShelf';
import { useContributionStanding } from '../contributions/use-contribution-points';
import { ProfileBenchmarksShelf } from './benchmarks/ProfileBenchmarksShelf';
import { benchmarkTermOfScope } from './benchmarks/use-benchmark-text';
import { ProfilePlaylistsShelf } from '../you/ProfilePlaylistsShelf';
import { FollowButton } from '../you/PublicProfileHeaderBlock';
import { selectionFromRequest } from './profile-scope-menu';
import { ProfilePointsShelf } from './points/ProfilePointsShelf';
import { PublicProfilePoints } from './points/PublicProfilePoints';
import { compareOwnerOf } from './points/public-points-model';
import { ProfileCreatedClimbsRow } from './ProfileCreatedClimbsRow';
import { ProfileVideosRow } from './ProfileVideosRow';
import { ProfileScreenView, type ProfileScreenBody } from './ProfileScreenView';
import { ProfileSectionsSheet } from './ProfileSectionsSheet';
import { invalidateProfileShelves } from './refresh-profile-shelves';
import type { ProfileSummaryActions, ProfileSummaryShelves } from './ProfileSummaryContent';
import type { RecapEntry } from './recap/recap-entry';
import { useOpenProfileDetail } from './use-open-profile-detail';
import { useOpenTopSend } from './use-open-top-send';
import { useProfileImportHint } from './use-profile-import-hint';
import { useProfilePreviews } from './use-profile-previews';
import { useProfileScopeMenu } from './use-profile-scope-menu';
import { useYearRecapEntries } from './use-year-recap-entries';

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
  /**
   * Name and avatar at the top of the hero. Defaults to someone else's profile only: your own tab
   * has no name on it, while your own profile opened from a feed shows it like anyone's.
   */
  identityInHero?: boolean;
  ref?: Ref<ProfileScreenHandle>;
};

/** What the chrome over the Profile asks of it: the Logbook bar button opens the scope on screen. */
export type ProfileScreenHandle = {
  openLogbook: (source: LogbookOpenSource) => void;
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
  identityInHero = mode === 'other',
  ref,
}: ProfileScreenProps) {
  const { t } = useTranslation('you');
  const router = useScopedRouter();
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
  const openDetail = useOpenProfileDetail({ userId, scope, mode });
  const openTopSend = useOpenTopSend(mode);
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

  const yearRecap = useYearRecapEntries({ mode, userId, scope, summary, hasImportedTicks, today });
  const importHint = useProfileImportHint({
    mode,
    hasImportedTicks,
    boards: summary?.boards ?? EMPTY_BOARDS,
    standsDown: yearRecap.importCardStandsDown,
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

  // Every way into the Logbook opens the scope on screen; the Logbook screen counts the visit.
  const logbookScope = useMemo(
    () => logbookScopeOnScreen(selection, scope, currentMonth),
    [selection, scope, currentMonth],
  );
  const openLogbook = useCallback(
    (source: LogbookOpenSource) => {
      if (userId) {
        router.push(profileLogbookHref({ userId, scope: logbookScope, source }));
      }
    },
    [userId, logbookScope, router],
  );
  useImperativeHandle(ref, () => ({ openLogbook }), [openLogbook]);
  const [editOpen, setEditOpen] = useState(false);
  const mountEditSheet = useMountedOnFirstOpen(editOpen);
  // Read alongside the summary while Points is shown, so the shelf draws from a
  // warm cache and does not push later shelves down a round trip after first
  // paint. A hidden section reads nothing until Edit sections first opens, which
  // lists Points only when the server shows this climber points.
  const pointsAvailable =
    useContributionStanding(userId, isSelf && (sections.includes('points') || mountEditSheet)).data != null;
  // The Points shelf waits for your privacy settings to caption itself, so the
  // read starts here with the standing's instead of when the shelf mounts.
  usePrivacySettings({ userId, enabled: isSelf && sections.includes('points') });
  const closeEdit = useCallback(() => setEditOpen(false), []);
  const { onImport, onDismiss } = importHint;
  const { onPlayYear, onImport: onImportLogbook, onDismissPromo } = yearRecap;

  const actions = useMemo<ProfileSummaryActions>(
    () => ({
      onSocialPress: (list) => {
        trackProfileSectionTapped('social', mode);
        // "Find your crew" is your own page's line only; someone else's counts always open their lists.
        if (isSelf && followers === 0 && following === 0) {
          router.push('/users/search');
        } else if (userId) {
          router.push({ pathname: '/users/connections', params: { userId, mode: list } });
        }
      },
      onOpenTopSend: openTopSend,
      onSeeAllTopSends: () => openDetail('top-sends'),
      onSeeAllGrades: () => openDetail('grades'),
      onSeeAllDays: () => openDetail('climbing-days'),
      onSeeAllMonths: () => openDetail('months'),
      // The full Logbook and Sessions sit on pushed screens in the stack this profile is in.
      onSeeAllLogbook: userId ? () => openLogbook('profile_card') : undefined,
      onSeeAllSessions: userId
        ? () => {
            trackProfileSectionTapped('sessions', mode);
            // Pushed in the stack this profile is in, so Back returns here from any tab.
            router.push({ pathname: '/users/[userId]/sessions', params: { userId } });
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
      // The recap story reads this scope's summary from the cache: the month or year and board on screen.
      onPlayRecap: isSelf
        ? (entry: RecapEntry) => {
            if (entry.kind === 'year') {
              onPlayYear(entry.year);
            } else if (entry.kind === 'yearImport') {
              onImportLogbook();
            } else {
              router.push('/profile-recap');
            }
          }
        : undefined,
      onPlayYearRecap: isSelf ? onPlayYear : undefined,
      onImportLogbook: isSelf ? onImportLogbook : undefined,
      onDismissYearRecap: isSelf ? onDismissPromo : undefined,
      onImport,
      onDismissImportHint: onDismiss,
      onEditSections: () => setEditOpen(true),
    }),
    [
      mode,
      isSelf,
      followers,
      following,
      userId,
      router,
      openLogbook,
      openTopSend,
      openDetail,
      onImport,
      onDismiss,
      onPlayYear,
      onImportLogbook,
      onDismissPromo,
    ],
  );

  // Benchmarks counts every send ever on the scope's board; a month or year Profile captions it "All time".
  const benchmarksAllTime = (resolved?.period ?? scope.period) !== 'allTime';
  const benchmarkTerm = useMemo(
    () =>
      benchmarkTermOfScope(
        scope.boardType,
        (menuSummary?.boards ?? EMPTY_BOARDS).map((board) => board.boardType),
      ),
    [scope.boardType, menuSummary],
  );
  const openBenchmarks = useCallback((setup: ProfileDetailSetup) => openDetail('benchmarks', setup), [openDetail]);
  const shelves = useMemo<ProfileSummaryShelves>(
    () =>
      userId
        ? {
            // Your own standing only. Someone else's comes with their profile (`publicPoints`).
            points: isSelf ? <ProfilePointsShelf userId={userId} /> : undefined,
            benchmarks: (
              <ProfileBenchmarksShelf
                userId={userId}
                boardType={scope.boardType}
                layoutId={scope.layoutId}
                allTimeCaption={benchmarksAllTime}
                onOpen={openBenchmarks}
                isSelf={isSelf}
              />
            ),
            playlists: <ProfilePlaylistsShelf userId={userId} />,
            betaVideos: <ProfileBetaShelf userId={userId} />,
          }
        : {},
    [userId, scope.boardType, scope.layoutId, benchmarksAllTime, openBenchmarks, isSelf],
  );

  // At the foot: your own videos, or the climbs that somebody else set, hidden when they set none.
  const footerLink = useMemo(() => {
    if (isSelf) {
      return <ProfileVideosRow />;
    }
    return userId ? <ProfileCreatedClimbsRow userId={userId} /> : undefined;
  }, [isSelf, userId]);

  const profile = publicProfile.data;
  const identity = useMemo(
    () =>
      identityInHero && profile
        ? {
            name: profile.displayName || t('mobile.unknownName'),
            avatarUri: profile.avatarUrl,
            instagramUrl: profile.instagramUrl,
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
    [identityInHero, profile, currentUserId, t],
  );

  // Someone else's rung and points, from their profile read: the follower line's run and their shelf.
  const contributionStanding = isSelf ? null : (profile?.contributionStanding ?? null);
  const ownerName = profile?.displayName || t('mobile.unknownName');
  const publicPoints = useMemo(
    () =>
      contributionStanding ? (
        <PublicProfilePoints
          standing={contributionStanding}
          owner={compareOwnerOf(ownerName, profile?.avatarUrl ?? null)}
          viewerId={currentUserId}
        />
      ) : undefined,
    [contributionStanding, ownerName, profile?.avatarUrl, currentUserId],
  );

  const { refetch: refetchSummary, isRefetching } = query;
  const refetchProfile = publicProfile.refetch;
  const queryClient = useQueryClient();
  const refresh = useCallback(() => {
    void refetchSummary();
    void refetchProfile();
    refetchPreviews();
    if (userId) {
      void invalidateProfileShelves(queryClient, userId, isSelf);
    }
  }, [refetchSummary, refetchProfile, refetchPreviews, queryClient, userId, isSelf]);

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
          yearRecapPromo: yearRecap.promo,
          // One import invitation at a time: a card that already offers it stands the hero's link down.
          recapImportBoard: importHint.importHint || yearRecap.promo?.kind === 'import' ? null : yearRecap.importBoard,
          shelves,
          publicPoints,
          contributionStanding,
          footerLink,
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
    yearRecap.promo,
    yearRecap.importBoard,
    shelves,
    publicPoints,
    contributionStanding,
    footerLink,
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
      {isSelf && mountEditSheet ? (
        <ProfileSectionsSheet
          visible={editOpen}
          onClose={closeEdit}
          benchmarkTerm={benchmarkTerm}
          pointsAvailable={pointsAvailable}
        />
      ) : null}
    </>
  );
});

const EMPTY_MONTHS: string[] = [];
const EMPTY_YEARS: number[] = [];
const EMPTY_BOARDS: [] = [];
