import { useEffect, type ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import type { BetaLink } from '@boardsesh/shared-schema';
import { FLAT_STILL, ownVideo, takenDown, theirVideo } from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { standInFor } from '../../lib/climb-videos/fold-links';
import type { ShownVideo, VideoStage } from '../../lib/climb-videos/shown-video';
import { videoInTheLine } from '../../lib/climb-videos/merge-videos';
import { spacing } from '../../theme/tokens';
import { BetaVideoCardView } from '../play-drawer/BetaVideoCardView';
import { ProfileBetaShelfView } from '../you/ProfileBetaShelfView';
import { HostedVideoCard } from './HostedVideoCard';
import { VideoGridCell } from './VideoGridCell';
import { VideosLine } from './VideosLine';

// The one card for a video (#9074), on a climb, on a profile and in the grid. It never plays by itself.

const noop = () => {};
const ON_CLIMB = { page: 'climb', angle: 40 } as const;
const ON_SHELF = { page: 'climber', isNamedBelow: false } as const;

const reel: BetaLink = {
  climb_uuid: 'story-climb',
  link: 'https://www.instagram.com/reel/story/',
  foreign_username: 'samclimbs',
  thumbnail: FLAT_STILL,
  angle: 40,
  is_listed: true,
  created_at: '2026-10-26T10:00:00Z',
  tick_uuid: null,
  board_id: null,
};
const theirs = theirVideo();
const { climb } = theirs;
const steeper = theirVideo({ id: 'story-steeper', climb: { ...climb, angle: 50 }, seconds: 71 });
/** Its climber added the reel above to the same climb. */
const alsoAReel = { linksElsewhere: [reel.link] };
const withoutPicture = theirVideo({ id: 'story-dark', posterUrl: null });

type Ready = Pick<StoryRenderControls, 'onReady' | 'onError'>;

/** The posters are images, so they have to be there before the picture is taken. */
function WithPosters({ onReady, onError, children }: Ready & { children: ReactNode }) {
  useEffect(() => Image.getSize(FLAT_STILL, onReady, onError), [onReady, onError]);
  return children;
}

function OnAClimb({ videos }: { videos: readonly ShownVideo[] }) {
  const items = [
    ...videos.map((video) => ({ kind: 'video' as const, key: video.id, video })),
    ...(standInFor(videos)(reel) ? [] : [{ kind: 'link' as const, key: reel.link, link: reel }]),
  ];
  return (
    <View>
      <VideosLine
        items={items}
        inTheLine={videoInTheLine(items)}
        isKnown
        isError={false}
        refetch={noop}
        onSeeWhy={noop}
      />
      <View style={styles.cards}>
        {items.map((item) =>
          item.kind === 'video' ? (
            <HostedVideoCard key={item.key} video={item.video} on={ON_CLIMB} onOpen={noop} />
          ) : (
            <BetaVideoCardView key={item.key} link={item.link} onPress={noop} />
          ),
        )}
      </View>
    </View>
  );
}

const onAClimb = (name: string, videos: readonly ShownVideo[]): ComponentStory => ({
  name,
  readiness: 'explicit',
  render: (controls) => (
    <WithPosters {...controls}>
      <OnAClimb videos={videos} />
    </WithPosters>
  ),
});
const yours = (name: string, stage: VideoStage, percent?: number) =>
  onAClimb(`Yours: ${name}`, [ownVideo(stage, percent), theirs]);

const POSTING: VideoStage = { kind: 'uploading', safeToLeave: true, pausedWhileAway: false };
const FAILED: VideoStage = { kind: 'failed', reason: 'kept-dropping', canTryAgain: true };

const ON_THE_SHELF = [ownVideo(POSTING, 43), theirs, steeper, reel];
const shelfKeyOf = (item: ShownVideo | BetaLink) => ('link' in item ? item.link : item.id);
const renderOnShelf = ({ item }: { item: ShownVideo | BetaLink }) =>
  'link' in item ? (
    <BetaVideoCardView link={item} size="compact" onPress={noop} />
  ) : (
    <HostedVideoCard video={item} size="compact" on={ON_SHELF} onOpen={noop} />
  );

function Shelf() {
  return (
    <ProfileBetaShelfView
      items={ON_THE_SHELF}
      renderItem={renderOnShelf}
      keyExtractor={shelfKeyOf}
      isLoading={false}
      isLoadingMore={false}
      expanded
      onToggle={noop}
      onLoadMore={noop}
      onSeeAll={noop}
    />
  );
}

function Grid() {
  const videos = [ownVideo(POSTING, 43), ownVideo(FAILED), theirs, steeper];
  return (
    <View style={styles.grid}>
      {videos.map((video, index) => (
        <View key={index} style={styles.cell}>
          <VideoGridCell item={{ kind: 'video', key: video.id, video }} areLinksNamed onOpen={noop} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  cards: { flexDirection: 'row', gap: spacing[3] },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '33%' },
});

const stories: StoryModule = {
  title: 'Beta videos / Cards',
  stories: {
    visitor: onAClimb('What a visitor sees', [theirs, steeper]),
    folded: onAClimb('A send that is also a reel: one card', [theirVideo(alsoAReel)]),
    foldedTwoAngles: onAClimb('The same climber at two angles: a card each, none for the reel', [
      theirVideo(alsoAReel),
      steeper,
    ]),
    notFolded: onAClimb('A reel of somebody else: its own card', [theirs]),
    foldedTakenDown: onAClimb('Taken down, so its reel has a card again', [
      { ...ownVideo(takenDown('DID_NOT_AGREE')), ...alsoAReel },
    ]),
    noPicture: onAClimb('A poster that did not load', [withoutPicture]),
    queued: yours('up next', { kind: 'queued' }),
    posting: yours('posting, 43%', POSTING, 43),
    paused: yours('paused', { kind: 'paused' }, 43),
    noSignal: yours('no signal', { kind: 'waiting-for-signal' }, 43),
    wifi: yours('waiting for Wi-Fi', { kind: 'waiting-for-wifi' }, 43),
    mobileData: yours('asking about mobile data', { kind: 'mobile-data-question' }),
    almostLive: yours('almost live', { kind: 'almost-live' }),
    elsewhere: yours('on its way from another phone', { kind: 'elsewhere' }),
    live: yours('live', { kind: 'live' }),
    failed: yours('did not post', FAILED, 43),
    tooLong: yours('can not be posted', { kind: 'failed', reason: 'too-long', canTryAgain: false }),
    deleted: yours('deleted on another phone', { kind: 'failed', reason: 'removed', canTryAgain: false }),
    hidden: yours('hidden while we check', takenDown('CHECKING')),
    takenDown: yours('taken down', takenDown('DID_NOT_AGREE')),
    shelf: {
      name: 'On a profile',
      readiness: 'explicit',
      render: (controls) => (
        <WithPosters {...controls}>
          <Shelf />
        </WithPosters>
      ),
    },
    grid: {
      name: 'See all',
      readiness: 'explicit',
      render: (controls) => (
        <WithPosters {...controls}>
          <Grid />
        </WithPosters>
      ),
    },
  },
};
export default stories;
