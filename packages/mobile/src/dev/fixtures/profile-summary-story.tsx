// The Profile summary for stories, under the real Profile chrome. Props only: every number comes
// from `buildProfileSummary` over tick-fact fixtures (see profile-summary-data.ts).
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { GlassActionToolbar } from '../../components/chrome/GlassActionToolbar';
import { barItemsFactory, symbolBarItem } from '../../components/chrome/root-bar-items';
import type { ClimbListThumbnail } from '../../components/ClimbListThumbnail';
import { GlassIconButton } from '../../components/GlassIconButton';
import { ProfileSummaryContent, type ProfileSummaryActions } from '../../components/profile/ProfileSummaryContent';
import { ReadableColumn } from '../../components/ReadableColumn';
import { UserAvatarToolbarActionView } from '../../components/user-drawer/UserAvatarToolbarActionView';
import { ProfileTopChromeView } from '../../components/you/ProfileTopChromeView';
import { useNativeRootBarItems } from '../../hooks/use-native-root-bar-items';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { useTheme } from '../../providers/theme-provider';
import { selectByVariant } from '../../theme/variants';
import { StoryClimbThumbnail } from '../stories/StoryClimbRow';
import type { StoryRenderControls } from '../stories/types';
import { useStoryBottomInset } from '../stories/use-story-bottom-inset';
import { PROFILE_STORY_TODAY } from './profile-summary-facts';
import type { ProfileStoryFixture } from './profile-summary-data';

// The shelf is virtualised: only the cards on screen paint their art.
const VISIBLE_CARDS = 2;
const noop = () => {};
// The hero's wash runs up behind the status bar, the bar and the large title.
const HERO_TOP_BLEED = 260;
const ACTIONS: Omit<ProfileSummaryActions, 'onDismissImportHint'> = {
  onScopePress: noop,
  onSocialPress: noop,
  onPlayRecap: noop,
  onSeeAllTopSends: noop,
  onOpenTopSend: noop,
  onSeeAllGrades: noop,
  onSeeAllDays: noop,
  onSeeAllLogbook: noop,
  onSeeAllSessions: noop,
  onOpenSession: noop,
  onImport: noop,
  onEditSections: noop,
};

/** A top-sends thumbnail that reports ready once every card has painted its board art. */
function useReadyThumbnail(count: number, { onReady, onError }: StoryRenderControls) {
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

/** The native bar items the real Profile uses: Share trailing, and Back on a pushed profile. */
function useStoryBarItems(isPublic: boolean, shareLabel: string, backLabel: string) {
  const nativeBarItems = useNativeRootBarItems();
  // A glass button inside a native bar item draws a second ring, so share is an item too.
  const shareItems = useMemo(
    () =>
      nativeBarItems
        ? barItemsFactory([
            symbolBarItem({
              label: shareLabel,
              symbol: 'square.and.arrow.up',
              onPress: noop,
              identifier: 'story.shareProfile',
            }),
          ])
        : undefined,
    [nativeBarItems, shareLabel],
  );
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

export function ProfileSummaryStory({
  fixture,
  onReady,
  onError,
}: { fixture: ProfileStoryFixture } & StoryRenderControls) {
  const { variant, systemColors } = useTheme();
  const { t } = useTranslation('you');
  const { t: tCommon } = useTranslation('common');
  const insets = useSafeAreaInsets();
  const bottomInset = useStoryBottomInset();
  const nativeRootHeader = useNativeRootHeader();
  const isPublic = fixture.perspective === 'other';
  const shareLabel = tCommon('ariaLabels.shareProfile');
  const backLabel = tCommon('ariaLabels.back');
  const { nativeBarItems, shareItems, backItems } = useStoryBarItems(isPublic, shareLabel, backLabel);
  const [topInset, setTopInset] = useState(insets.top + 96);
  const [hintVisible, setHintVisible] = useState(fixture.importHint);
  const Thumbnail = useReadyThumbnail(fixture.topSends.length, { onReady, onError });
  const actions = useMemo(() => ({ ...ACTIONS, onDismissImportHint: () => setHintVisible(false) }), []);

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
  const identity = fixture.identityName
    ? {
        name: fixture.identityName,
        action: <Button title={t('mobile.social.followAction')} icon="person.badge.plus" onPress={noop} size="small" />,
      }
    : undefined;

  return (
    <View style={[styles.fill, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.fill}>
        <ProfileSummaryContent
          summary={fixture.summary}
          perspective={fixture.perspective}
          identity={identity}
          name={fixture.identityName?.split(' ')[0]}
          followers={fixture.followers}
          following={fixture.following}
          today={PROFILE_STORY_TODAY}
          topSends={fixture.topSends}
          logbook={fixture.logbook}
          sessions={fixture.sessions}
          importHint={hintVisible ? { boardType: 'kilter' } : null}
          actions={actions}
          topInset={topInset}
          bottomInset={bottomInset}
          nativeRootHeader={nativeRootHeader}
          topBleed={HERO_TOP_BLEED}
          Thumbnail={Thumbnail}
        />
      </ReadableColumn>
      <ProfileTopChromeView
        hideTabs
        activeTab="progress"
        onSelectTab={noop}
        displayName="Sam Okafor"
        onHeightChange={setTopInset}
        accountAction={selectByVariant(variant, {
          material: accountAction,
          liquidGlass: <GlassActionToolbar actionCount={1}>{accountAction}</GlassActionToolbar>,
        })}
        leftItems={backItems}
        rightItems={shareItems}
        shareAction={nativeBarItems ? undefined : shareAction}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
