// The one-scroll Profile for stories, under the real Profile chrome. Props only: every number comes
// from `buildProfileSummary` over tick-fact fixtures (see profile-summary-data.ts). Every page state
// goes through `ProfileScreenView`, the body the connected screen renders.
import type { PrivacyRelationship, PrivacySettings } from '@boardsesh/graphql/operations/privacy';
import type { PublicUserProfile } from '@boardsesh/shared-schema';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { GlassActionToolbar } from '../../components/chrome/GlassActionToolbar';
import { barItemsFactory, symbolBarItem, type RootBarItem } from '../../components/chrome/root-bar-items';
import { ChromeIconButton } from '../../components/ChromeIconButton';
import type { ClimbListThumbnail } from '../../components/ClimbListThumbnail';
import { GlassIconButton } from '../../components/GlassIconButton';
import { iconMap } from '../../components/icon-map';
import type { ProfileScopeSelection } from '../../components/profile/profile-scope-menu';
import { ProfileScreenView, type ProfileScreenBody } from '../../components/profile/ProfileScreenView';
import { PrivateProfile } from '../../components/profile/PublicProfileSummaryScreen';
import type {
  ProfileSummaryActions,
  ProfileSummaryContentProps,
  ProfileSummaryShelves,
} from '../../components/profile/ProfileSummaryContent';
import { useProfileScopeMenu } from '../../components/profile/use-profile-scope-menu';
import { ReadableColumn } from '../../components/ReadableColumn';
import { UserAvatarToolbarActionView } from '../../components/user-drawer/UserAvatarToolbarActionView';
import { ProfileTopChromeView } from '../../components/you/ProfileTopChromeView';
import { GlassProfileTrailingActions, MaterialLogbookAction } from '../../components/you/ProfileTrailingActions';
import { useNativeRootBarItems } from '../../hooks/use-native-root-bar-items';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import type { OfflineQueryReason } from '../../hooks/use-offline-query-state';
import { DEFAULT_PROFILE_SCOPE } from '../../lib/profile-scope-store';
import { PROFILE_SECTION_IDS, type ProfileSectionId } from '../../lib/profile-sections';
import { useTheme } from '../../providers/theme-provider';
import { ToastProvider } from '../../providers/toast-provider';
import { selectByVariant } from '../../theme/variants';
import { StoryClimbThumbnail } from '../stories/StoryClimbRow';
import type { StoryRenderControls } from '../stories/types';
import { useStoryBottomInset } from '../stories/use-story-bottom-inset';
import { PROFILE_STORY_TODAY } from './profile-summary-facts';
import type { ProfileStoryFixture } from './profile-summary-data';

/** What the page under the hero shows. `ready` draws the fixture; the rest are the screen's other states. */
export type ProfileStoryBody =
  /**
   * `shelves`: the connected shelves' views, which the page otherwise leaves out. `publicPoints`,
   * `contributionStanding` and `rungPlacement`: another climber's Points shelf and follower-line rung.
   */
  | ({ kind: 'ready'; sections?: readonly ProfileSectionId[]; shelves?: ProfileSummaryShelves } & Pick<
      ProfileSummaryContentProps,
      'publicPoints' | 'contributionStanding' | 'rungPlacement'
    >)
  | { kind: 'loading' }
  /** `scope`: the scope asked for. Leave it out for a first open with nothing to fall back to. */
  | { kind: 'blocked'; reason: OfflineQueryReason; effectiveOffline: boolean; scope?: ProfileScopeSelection }
  /** Another climber's private profile: their name and Request to follow over the lock. */
  | { kind: 'private' };

// The shelf is virtualised: only the cards on screen paint their art.
const VISIBLE_CARDS = 2;
const noop = () => {};
const STORY_MONTH = PROFILE_STORY_TODAY.slice(0, 7);
const READY: ProfileStoryBody = { kind: 'ready' };
// What ProfileScreen wires today. The four cards that open a detail screen have See all on every
// profile; Logbook, Sessions and the recap open from your own profile only.
const OTHER_ACTIONS: Omit<ProfileSummaryActions, 'onDismissImportHint'> = {
  onSocialPress: noop,
  onOpenTopSend: noop,
  onSeeAllTopSends: noop,
  onSeeAllGrades: noop,
  onSeeAllDays: noop,
  onSeeAllMonths: noop,
  onOpenSession: noop,
  onImport: noop,
  onEditSections: noop,
};
const OWN_ACTIONS: Omit<ProfileSummaryActions, 'onDismissImportHint'> = {
  ...OTHER_ACTIONS,
  onSeeAllLogbook: noop,
  onSeeAllSessions: noop,
  onPlayRecap: noop,
  onPlayYearRecap: noop,
  onImportLogbook: noop,
};

/** A top-sends thumbnail that reports ready once every card has painted its board art. */
export function useReadyThumbnail(count: number, { onReady, onError }: StoryRenderControls) {
  const shown = useRef(new Set<string>());
  useEffect(() => {
    if (count === 0) {
      onReady();
    }
  }, [count, onReady]);
  return useMemo(
    () =>
      function ReadyThumbnail(props: ComponentProps<typeof ClimbListThumbnail>) {
        const { climbUuid } = props;
        const handleDisplayed = useCallback(() => {
          shown.current.add(climbUuid ?? '');
          if (shown.current.size >= Math.min(count, VISIBLE_CARDS)) {
            onReady();
          }
        }, [climbUuid]);
        return <StoryClimbThumbnail {...props} onArtDisplayed={handleDisplayed} onArtError={onError} />;
      },
    [count, onReady, onError],
  );
}

/**
 * The native bar items the real Profile uses: Logbook then Share on your own, Share on a pushed
 * profile with Back leading.
 */
function useStoryBarItems(isPublic: boolean, labels: { share: string; back: string; logbook: string }) {
  const nativeBarItems = useNativeRootBarItems();
  const { share: shareLabel, back: backLabel, logbook: logbookLabel } = labels;
  // A glass button inside a native bar item draws a second ring, so share is an item too.
  const shareItems = useMemo(() => {
    if (!nativeBarItems) {
      return undefined;
    }
    const share = symbolBarItem({
      label: shareLabel,
      symbol: 'square.and.arrow.up',
      onPress: noop,
      identifier: 'story.shareProfile',
    });
    const logbook = symbolBarItem({
      label: logbookLabel,
      symbol: iconMap.logbook.ios,
      onPress: noop,
      identifier: 'story.profileLogbook',
    });
    const items: RootBarItem[] = isPublic ? [share] : [logbook, share];
    return barItemsFactory(items);
  }, [nativeBarItems, isPublic, shareLabel, logbookLabel]);
  const backItems = useMemo(
    () =>
      nativeBarItems && isPublic
        ? barItemsFactory([
            symbolBarItem({ label: backLabel, symbol: 'chevron.backward', onPress: noop, identifier: 'story.back' }),
          ])
        : undefined,
    [nativeBarItems, isPublic, backLabel],
  );
  return { nativeBarItems, shareItems, backItems };
}

/** The capsule the fixture's scope shows, or the scope a blocked page asked for. */
function useStoryScopeMenu(fixture: ProfileStoryFixture, asked: ProfileScopeSelection | undefined) {
  const { scope, boards } = fixture.summary;
  const selection = useMemo(
    () => asked ?? { period: scope.period, month: scope.month, year: scope.year, boardType: scope.boardType },
    [asked, scope],
  );
  return useProfileScopeMenu({
    selection,
    requested: DEFAULT_PROFILE_SCOPE,
    availableMonths: scope.availableMonths,
    availableYears: scope.availableYears,
    boards,
    currentMonth: STORY_MONTH,
    onSelect: noop,
  });
}

export function ProfileSummaryStory({
  fixture,
  body = READY,
  onReady,
  onError,
}: { fixture: ProfileStoryFixture; body?: ProfileStoryBody } & StoryRenderControls) {
  const { variant, systemColors } = useTheme();
  const { t } = useTranslation('you');
  const { t: tCommon } = useTranslation('common');
  const insets = useSafeAreaInsets();
  const bottomInset = useStoryBottomInset();
  const nativeRootHeader = useNativeRootHeader();
  const isPublic = fixture.perspective === 'other';
  const shareLabel = tCommon('ariaLabels.shareProfile');
  const backLabel = tCommon('ariaLabels.back');
  const logbookLabel = t('tabs.logbook');
  const { nativeBarItems, shareItems, backItems } = useStoryBarItems(isPublic, {
    share: shareLabel,
    back: backLabel,
    logbook: logbookLabel,
  });
  const [topInset, setTopInset] = useState(insets.top + 96);
  const [hintVisible, setHintVisible] = useState(fixture.importHint);
  const [yearCardVisible, setYearCardVisible] = useState(true);
  const sections = body.kind === 'ready' ? (body.sections ?? PROFILE_SECTION_IDS) : PROFILE_SECTION_IDS;
  const paintsArt = body.kind === 'ready' && sections.includes('topSends');
  const Thumbnail = useReadyThumbnail(paintsArt ? fixture.topSends.length : 0, { onReady, onError });
  const actions = useMemo(
    () => ({
      ...(isPublic ? OTHER_ACTIONS : OWN_ACTIONS),
      onDismissImportHint: () => setHintVisible(false),
      onDismissYearRecap: isPublic ? undefined : () => setYearCardVisible(false),
    }),
    [isPublic],
  );
  const scopeMenu = useStoryScopeMenu(fixture, body.kind === 'blocked' ? body.scope : undefined);

  const accountAction = isPublic ? (
    <GlassIconButton
      iconName="back"
      iconColor={systemColors.label}
      fallbackColor={systemColors.fill}
      onPress={noop}
      accessibilityLabel={backLabel}
    />
  ) : (
    <UserAvatarToolbarActionView
      variant={selectByVariant(variant, { material: 'material', liquidGlass: 'glass' } as const)}
      avatarName="Sam Okafor"
      onPress={noop}
    />
  );
  const shareAction = (
    <GlassIconButton
      iconName="share"
      iconColor={systemColors.label}
      fallbackColor={systemColors.fill}
      onPress={noop}
      accessibilityLabel={shareLabel}
    />
  );
  // Your own Profile puts the Logbook button before Share, as `ProfileTopChrome` does.
  const ownTrailingActions = selectByVariant(variant, {
    material: (
      <>
        <MaterialLogbookAction onPress={noop} accessibilityLabel={logbookLabel} />
        <ChromeIconButton icon="share" role="action" appearance="bare" onPress={noop} accessibilityLabel={shareLabel} />
      </>
    ),
    liquidGlass: (
      <GlassProfileTrailingActions
        logbook={{ onPress: noop, accessibilityLabel: logbookLabel }}
        share={{ onPress: noop, accessibilityLabel: shareLabel }}
      />
    ),
  });
  const trailingActions = isPublic ? shareAction : ownTrailingActions;
  const identity = fixture.identityName
    ? {
        name: fixture.identityName,
        action: <Button title={t('mobile.social.followAction')} icon="person.badge.plus" onPress={noop} size="small" />,
      }
    : undefined;

  let screenBody: ProfileScreenBody | undefined;
  if (body.kind === 'ready') {
    screenBody = {
      kind: 'ready',
      content: {
        summary: fixture.summary,
        perspective: fixture.perspective,
        sections,
        scopeMenu,
        identity,
        name: fixture.identityName?.split(' ')[0],
        followers: fixture.followers,
        following: fixture.following,
        today: fixture.today ?? PROFILE_STORY_TODAY,
        topSends: fixture.topSends,
        logbook: fixture.logbook,
        sessions: fixture.sessions,
        importHint: hintVisible ? { boardType: 'kilter', board: null } : null,
        yearRecapPromo: yearCardVisible ? (fixture.yearRecapPromo ?? null) : null,
        recapImportBoard: fixture.recapImportBoard ?? null,
        shelves: body.shelves,
        publicPoints: body.publicPoints,
        contributionStanding: body.contributionStanding,
        rungPlacement: body.rungPlacement,
        actions,
        Thumbnail,
      },
    };
  } else if (body.kind === 'blocked') {
    screenBody = {
      kind: 'blocked',
      reason: body.reason,
      effectiveOffline: body.effectiveOffline,
      onRetry: noop,
      scopeMenu: body.scope ? scopeMenu : null,
    };
  } else if (body.kind === 'loading') {
    screenBody = body;
  }

  return (
    <View style={[styles.fill, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.fill}>
        {screenBody ? (
          <ProfileScreenView
            body={screenBody}
            errorTitle={t('mobile.profile.errorTitle')}
            topInset={topInset}
            bottomInset={bottomInset}
            nativeRootHeader={nativeRootHeader}
          />
        ) : (
          <PrivateStoryBody
            profile={privateProfileOf(fixture)}
            topInset={topInset}
            nativeRootHeader={nativeRootHeader}
          />
        )}
      </ReadableColumn>
      <ProfileTopChromeView
        hideTabs
        activeTab="progress"
        onSelectTab={noop}
        displayName={isPublic ? null : 'Sam Okafor'}
        onHeightChange={setTopInset}
        accountAction={selectByVariant(variant, {
          material: accountAction,
          liquidGlass: <GlassActionToolbar actionCount={1}>{accountAction}</GlassActionToolbar>,
        })}
        leftItems={backItems}
        rightItems={shareItems}
        trailingActions={nativeBarItems ? undefined : trailingActions}
      />
    </View>
  );
}

const PRIVATE_CLIMBER_ID = 'story-private-climber';

/**
 * The placard's Follow button reads who is looking, their privacy settings and how they relate to
 * the climber, and reports a failed request as a toast. A private client seeded with all three keeps
 * the story off the network and shows Request to follow, the button a climber sees on a private
 * profile they don't follow.
 */
function privateStoryQueryClient(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['profile'], { profile: null });
  client.setQueryData<PrivacySettings>(['privacySettings', undefined], {
    isPrivate: false,
    privacyRevision: 1,
    defaultSessionAudience: 'public',
    anonymousOnForeignBoards: false,
    enabled: true,
  });
  client.setQueryData<PrivacyRelationship>(['privacyRelationship', undefined, PRIVATE_CLIMBER_ID], {
    userId: PRIVATE_CLIMBER_ID,
    isPrivate: true,
    isFollowing: false,
    requestPending: false,
  });
  return client;
}

function PrivateStoryBody(props: Omit<ComponentProps<typeof PrivateProfile>, 'viewerId'>) {
  const [queryClient] = useState(privateStoryQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <PrivateProfile {...props} viewerId={undefined} />
      </ToastProvider>
    </QueryClientProvider>
  );
}

/** The private placard's profile: the fixture's climber, with their activity held back. */
function privateProfileOf(fixture: ProfileStoryFixture): PublicUserProfile {
  return {
    id: PRIVATE_CLIMBER_ID,
    displayName: fixture.identityName,
    followerCount: fixture.followers,
    followingCount: fixture.following,
    isFollowedByMe: false,
    isPrivate: true,
    canViewActivity: false,
  };
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
