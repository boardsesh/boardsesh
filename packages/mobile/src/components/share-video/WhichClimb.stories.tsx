import { useCallback, useMemo, useState } from 'react';
import { Image } from 'react-native';
import { formatGrade } from '@boardsesh/play-view';
import { STORY_ASCENTS } from '../../dev/fixtures/ascents';
import { STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { FLAT_STILL } from '../../dev/fixtures/videos';
import { StoryBoard } from '../../dev/stories/StoryBoard';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useVisibleArtReadiness } from '../../dev/stories/use-visible-art-readiness';
import { nowMs } from '../../lib/clock';
import { suggestedClimbs, type WhichClimbItem } from '../../lib/share-video/which-climb-list';
import { AlwaysDark } from '../../providers/theme-provider';
import { ShareBetaAscentRowView } from '../share-beta/ShareBetaAscentRowView';
import { PostPage } from '../video-post/PostPage';
import { CantPostView } from './CantPostView';
import type { ClimbItem } from './chosen-target';
import { HurdleView } from './HurdleView';
import { SharedVideoCard } from './SharedVideoCard';
import type { CantPostReason, Hurdle } from './share-video-step';
import { WhichClimbView } from './WhichClimbView';

// "Which climb?" for a video shared from Photos (#9081). One flat colour stands in for the footage.

const noop = () => {};
const HOUR_MS = 60 * 60_000;
const [CLOSEST = null] = STORY_ASCENTS;
const formatStoryGrade = (grade: string | null | undefined, board?: string | null) =>
  formatGrade(grade, 'v-grade', board);
const artOf = (item: WhichClimbItem) => (item.kind === 'log' ? item.log.uuid : null);

const Video = ({ filmedMs }: { filmedMs: number | null }) => (
  <SharedVideoCard
    still={<Image source={{ uri: FLAT_STILL }} style={{ width: '100%', height: '100%' }} />}
    seconds={24}
    filmedMs={filmedMs}
  />
);

const NOTHING = { isLoadingMore: false, onEndReached: noop, onShowMore: noop, onRetry: noop } as const;

const NoBoardsStory = () => (
  <AlwaysDark>
    <WhichClimbView
      hasStepBack={false}
      onLeave={noop}
      video={<Video filmedMs={nowMs() - 2 * HOUR_MS} />}
      text=""
      onChangeText={noop}
      name=""
      list={{ ...NOTHING, items: [], state: 'no-boards' }}
      isOffline={false}
      isBusy={false}
      renderClimb={() => <></>}
    />
  </AlwaysDark>
);

function ChooseStory({ hasMatch, onReady, onError }: StoryRenderControls & { hasMatch: boolean }) {
  const [text, setText] = useState('');
  const { onDisplayed, onViewableItemsChanged } = useVisibleArtReadiness(artOf, onReady);
  const list = useMemo(
    () => ({
      ...NOTHING,
      items: suggestedClimbs(hasMatch ? CLOSEST : null, STORY_ASCENTS),
      state: 'ready' as const,
    }),
    [hasMatch],
  );
  const renderClimb = useCallback(
    (item: ClimbItem) => {
      if (item.kind !== 'log') {
        throw new Error('This story has only logged climbs in it');
      }
      const { log } = item;
      const climb = STORY_CLIMBS.find(({ uuid }) => uuid === log.climbUuid) ?? STORY_CLIMBS[0];
      return (
        <ShareBetaAscentRowView
          ascent={log}
          source="other"
          onActivate={noop}
          boardseshActive={false}
          formatGrade={formatStoryGrade}
          formatGradeByDifficultyId={() => null}
          relativeTime="2 hours ago"
          thumbnail={<StoryBoard climb={climb} onReady={() => onDisplayed(log.uuid)} onError={onError} />}
        />
      );
    },
    [onDisplayed, onError],
  );
  return (
    <AlwaysDark>
      <WhichClimbView
        hasStepBack={false}
        onLeave={noop}
        video={<Video filmedMs={hasMatch ? nowMs() - 2 * HOUR_MS : null} />}
        text={text}
        onChangeText={setText}
        name=""
        list={list}
        isOffline={false}
        isBusy={false}
        renderClimb={renderClimb}
        onViewableItemsChanged={onViewableItemsChanged}
      />
    </AlwaysDark>
  );
}

const CLOSE = { title: '', leading: { kind: 'close', onPress: noop } } as const;

const HurdleStory = ({ hurdle }: { hurdle: Hurdle }) => (
  <AlwaysDark>
    <PostPage bar={CLOSE}>
      <HurdleView hurdle={hurdle} onSignIn={noop} onRetry={noop} />
    </PostPage>
  </AlwaysDark>
);

const CantPostStory = ({ reason }: { reason: CantPostReason }) => (
  <AlwaysDark>
    <PostPage bar={CLOSE}>
      <CantPostView
        video={<Video filmedMs={nowMs() - 2 * HOUR_MS} />}
        reason={reason}
        onCompare={noop}
        onAddLink={noop}
      />
    </PostPage>
  </AlwaysDark>
);

export default {
  title: 'Video / Which climb',
  stories: {
    match: {
      name: 'A climb logged close to when it was filmed',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ChooseStory {...controls} hasMatch />,
    },
    noMatch: {
      name: 'The file does not say when it was filmed',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ChooseStory {...controls} hasMatch={false} />,
    },
    noBoards: {
      name: 'No board and nothing logged yet',
      layout: 'fullscreen',
      render: () => <NoBoardsStory />,
    },
    signedOut: {
      name: 'Signed out',
      layout: 'fullscreen',
      render: () => <HurdleStory hurdle="signed-out" />,
    },
    tooLarge: {
      name: 'Over 4 GB',
      layout: 'fullscreen',
      render: () => <HurdleStory hurdle="too-large" />,
    },
    cantPost: {
      name: 'Can’t post yet: Compare tries or a reel link',
      layout: 'fullscreen',
      render: () => <CantPostStory reason="not-yet" />,
    },
    sideways: {
      name: 'Filmed sideways: Compare tries or a reel link',
      layout: 'fullscreen',
      render: () => <CantPostStory reason="sideways" />,
    },
  },
} satisfies StoryModule;
