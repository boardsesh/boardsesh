import { formatGrade } from '@boardsesh/play-view';
import type { BetaLink } from '@boardsesh/shared-schema';
import { tickTimeMs } from '@boardsesh/profile-stats';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { STORY_ASCENTS } from '../../dev/fixtures/ascents';
import { STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { StoryBoard } from '../../dev/stories/StoryBoard';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useVisibleArtReadiness } from '../../dev/stories/use-visible-art-readiness';
import { buildShareBetaListItems, type ShareBetaListItem } from '../../lib/share-beta-list';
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
function ShareStory({ onReady, onError, repeatAscents = false }: StoryRenderControls & { repeatAscents?: boolean }) {
  const { t, i18n } = useTranslation('session');
  const [searchText, setSearchText] = useState('');
  const [attached, setAttached] = useState(false);
  const { onDisplayed: markReady, onViewableItemsChanged } = useVisibleArtReadiness(shareAssetId, onReady);
  const ascents = useMemo(
    () =>
      (repeatAscents
        ? [
            { ...STORY_ASCENTS[0], hasTickBetaVideo: true },
            {
              ...STORY_ASCENTS[0],
              uuid: 'story-repeat',
              status: 'send' as const,
              hasTickBetaVideo: false,
              climbedAt: '2026-10-27T10:30:00Z',
            },
            ...STORY_ASCENTS.slice(1),
          ]
        : STORY_ASCENTS
      ).filter((ascent) => ascent.climbName?.toLowerCase().includes(searchText.toLowerCase())),
    [searchText, repeatAscents],
  );
  const listItems = useMemo(
    () => buildShareBetaListItems({ ascents, suggestions: ascents.slice(0, 1), isSearching: searchText.length > 0 }),
    [ascents, searchText],
  );

  const activate = useCallback(() => setAttached(true), []);
  const renderItem = useCallback(
    ({ item }: { item: ShareBetaListItem }) =>
      item.kind === 'section' ? (
        <Text variant="footnote" style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
          {item.source === 'suggested'
            ? t('mobile.betaVideos.shareSuggestedTitle')
            : t('mobile.betaVideos.shareOtherAscents')}
        </Text>
      ) : (
        <ShareBetaAscentRowView
          ascent={item.ascent}
          source={item.source}
          onActivate={activate}
          boardseshActive={false}
          formatGrade={formatStoryGrade}
          formatGradeByDifficultyId={noDifficultyGrade}
          relativeTime={new Date(tickTimeMs(item.ascent.climbedAt)).toLocaleString(i18n.resolvedLanguage, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
          })}
          thumbnail={
            <View style={{ width: 60, height: 76 }}>
              <StoryBoard
                climb={STORY_CLIMBS[STORY_ASCENTS.findIndex((ascent) => ascent.climbUuid === item.ascent.climbUuid)]}
                onReady={() => markReady(item.ascent.uuid)}
                onError={onError}
              />
            </View>
          }
        />
      ),
    [activate, markReady, onError, t, i18n.resolvedLanguage],
  );
  return (
    <ShareBetaView
      isAuthenticated
      onSignIn={noop}
      onClose={noop}
      thumbnail={null}
      caption={attached ? 'Beta attached' : 'Finally linked the moves. Keep the left heel high!'}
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
function ShelfStory() {
  const [expanded, setExpanded] = useState(true);
  return (
    <View style={{ flex: 1, paddingTop: 64 }}>
      <ProfileBetaShelfView
        count={clips.length}
        isLoading={false}
        isLoadingMore={false}
        expanded={expanded}
        onToggle={() => setExpanded((previous) => !previous)}
        onLoadMore={noop}
        onSeeAll={noop}
      >
        {clips.map((clip) => (
          <BetaVideoCardView key={clip.link} link={clip} size="compact" onPress={noop} />
        ))}
      </ProfileBetaShelfView>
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
    repeatAscents: {
      name: 'Different beta videos on repeat ascents',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ShareStory {...controls} repeatAscents />,
    },
    signedOut: { name: 'Shared beta while signed out', layout: 'fullscreen', render: () => <SignedOutShareStory /> },
    shelf: { name: 'Recent beta clips', layout: 'fullscreen', render: () => <ShelfStory /> },
  },
};
export default stories;
