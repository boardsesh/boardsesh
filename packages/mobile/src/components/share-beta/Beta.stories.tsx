import { formatGrade } from '@boardsesh/play-view';
import type { BetaLink } from '@boardsesh/shared-schema';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { STORY_ASCENTS } from '../../dev/fixtures/ascents';
import { STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { buildCppBetaShare } from '../../dev/fixtures/cpp-beta';
import { StoryBoard } from '../../dev/stories/StoryBoard';
import { StorySprayBoard } from '../../dev/stories/StorySprayBoard';
import { useStoryBoardFixture } from '../../dev/stories/story-board-fixture';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useVisibleArtReadiness } from '../../dev/stories/use-visible-art-readiness';
import { nowMs } from '../../lib/clock';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { buildShareBetaListItems, type ShareBetaListItem } from '../../lib/share-beta-list';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { BetaVideoCardView } from '../play-drawer/BetaVideoCardView';
import { Text } from '../Text';
import { ProfileBetaShelfView } from '../you/ProfileBetaShelfView';
import { ShareBetaAscentRowView } from './ShareBetaAscentRowView';
import { ShareBetaView } from './ShareBetaView';
const noop = () => {};
const shareAssetId = (item: ShareBetaListItem) => (item.kind === 'ascent' ? item.ascent.uuid : null);
const formatStoryGrade = (grade: string | null | undefined, board?: string | null) =>
  formatGrade(grade, 'v-grade', board);
const noDifficultyGrade = () => null;
const clips: BetaLink[] = [0, 1, 2, 3].map((index) => ({
  climb_uuid: STORY_CLIMBS[0].uuid,
  link: `https://www.instagram.com/reel/story${index}/`,
  foreign_username: ['alex', 'morgan', 'sam', 'alex'][index],
  thumbnail: null,
  angle: 40,
  is_listed: true,
  created_at: '2026-10-26T10:00:00Z',
  tick_uuid: null,
  board_id: null,
}));
export function CppBetaStory(controls: StoryRenderControls) {
  const presentation = useStoryBoardFixture();
  const fixture = useMemo(() => buildCppBetaShare(presentation), [presentation]);
  return <ShareStory {...controls} fixture={fixture} />;
}

function ShareStory({
  onReady,
  onError,
  fixture,
}: StoryRenderControls & { fixture?: ReturnType<typeof buildCppBetaShare> }) {
  const { t } = useTranslation('session');
  const { brandColors, systemColors } = useTheme();
  const [searchText, setSearchText] = useState('');
  const [attached, setAttached] = useState(false);
  const { onDisplayed: markReady, onViewableItemsChanged } = useVisibleArtReadiness(shareAssetId, onReady);
  const feed = fixture?.ascents ?? STORY_ASCENTS;
  const ascents = useMemo(
    () => feed.filter((ascent) => ascent.climbName?.toLowerCase().includes(searchText.toLowerCase())),
    [feed, searchText],
  );
  const listItems = useMemo(
    () =>
      buildShareBetaListItems({
        ascents,
        suggestions: fixture?.suggestions ?? ascents.slice(0, 1),
        isSearching: searchText.length > 0,
      }),
    [ascents, fixture, searchText],
  );

  const activate = useCallback(() => setAttached(true), []);
  const renderItem = useCallback(
    ({ item }: { item: ShareBetaListItem }) => {
      if (item.kind === 'section') {
        const suggested = item.source === 'suggested';
        return (
          <Text
            emphasized
            variant="footnote"
            color={suggested ? brandColors.primary : systemColors.secondaryLabel}
            style={{ paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[1] }}
            accessibilityRole="header"
          >
            {suggested ? t('mobile.betaVideos.shareSuggestedTitle') : t('mobile.betaVideos.shareOtherAscents')}
          </Text>
        );
      }
      const index = feed.findIndex((ascent) => ascent.uuid === item.ascent.uuid);
      const climb = (fixture?.climbs ?? STORY_CLIMBS)[index];
      const onDisplayed = () => markReady(item.ascent.uuid);
      const relativeTime = formatRelativeTime(new Date(nowMs() - (index + 1) * 15 * 60_000).toISOString());
      return (
        <ShareBetaAscentRowView
          ascent={item.ascent}
          source={item.source}
          onActivate={activate}
          boardseshActive={false}
          formatGrade={formatStoryGrade}
          formatGradeByDifficultyId={noDifficultyGrade}
          relativeTime={fixture ? relativeTime : '2 hours ago'}
          thumbnail={
            <View style={{ width: 60, height: 76 }}>
              {fixture?.spray ? (
                <StorySprayBoard
                  geometry={fixture.spray}
                  frames={climb.frames}
                  onReady={onDisplayed}
                  onError={onError}
                />
              ) : (
                <StoryBoard board={fixture?.board} climb={climb} onReady={onDisplayed} onError={onError} />
              )}
            </View>
          }
        />
      );
    },
    [activate, brandColors.primary, feed, fixture, markReady, onError, systemColors.secondaryLabel, t],
  );
  return (
    <ShareBetaView
      isAuthenticated
      onSignIn={noop}
      onClose={noop}
      thumbnail={null}
      caption={
        attached
          ? t('mobile.betaVideos.attachSuccess')
          : (fixture?.caption ?? 'Finally linked the moves. Keep the left heel high!')
      }
      link={clips[0].link}
      previewLoading={false}
      searchText={searchText}
      onSearchChange={setSearchText}
      attachError={null}
      attaching={false}
      loading={false}
      loadingMore={false}
      listItems={listItems}
      renderItem={renderItem}
      onViewableItemsChanged={onViewableItemsChanged}
      handleEndReached={noop}
      isSearching={searchText.length > 0}
    />
  );
}
function SignedOutShareStory() {
  return (
    <ShareBetaView
      isAuthenticated={false}
      onSignIn={noop}
      onClose={noop}
      thumbnail={null}
      caption={null}
      link={clips[0].link}
      previewLoading={false}
      searchText=""
      onSearchChange={noop}
      attachError={null}
      attaching={false}
      loading={false}
      loadingMore={false}
      listItems={[]}
      renderItem={() => null}
      handleEndReached={noop}
      isSearching={false}
    />
  );
}
const clipKeyOf = ({ link }: BetaLink) => link;
const renderClip = ({ item }: { item: BetaLink }) => <BetaVideoCardView link={item} size="compact" onPress={noop} />;
function ShelfStory() {
  const [expanded, setExpanded] = useState(true);
  return (
    <View style={{ flex: 1, paddingTop: 64 }}>
      <ProfileBetaShelfView
        items={clips}
        renderItem={renderClip}
        keyExtractor={clipKeyOf}
        isLoading={false}
        isLoadingMore={false}
        expanded={expanded}
        onToggle={() => setExpanded((previous) => !previous)}
        onLoadMore={noop}
        onSeeAll={noop}
      />
    </View>
  );
}
const stories: StoryModule = {
  title: 'Beta / Sharing',
  stories: {
    share: {
      name: 'Attach shared beta to a logged climb',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ShareStory {...controls} />,
    },
    signedOut: { name: 'Shared beta while signed out', layout: 'fullscreen', render: () => <SignedOutShareStory /> },
    shelf: { name: 'Recent beta clips', layout: 'fullscreen', render: () => <ShelfStory /> },
  },
};
export default stories;
