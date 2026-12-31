import { useEffect, useMemo } from 'react';
import { STORY_BOARDS } from '../../../dev/fixtures/boards';
import { importedVideo, storyArchive } from '../../../dev/fixtures/import-run';
import type { StoryModule, StoryRenderControls } from '../../../dev/stories/types';
import { useStoryPhotos } from '../../../dev/stories/use-story-photos';
import { BoardThumbnail } from '../../boards/BoardThumbnail';
import { HomeStory } from '../Home.stories';
import { canHide, type HomeImportState } from './home-import-state';
import { HomeBoardCardView } from './HomeBoardCardView';
import { HomeImportHeroView } from './HomeImportHeroView';
import { JumpBackInColumn } from './JumpBackInSection';
import { useHeroStills } from './use-hero-stills';

const noop = () => {};
/** The pictures come out of the library a moment after the page does. */
const SETTLE_MS = 700;
const VIDEOS = [0, 1, 2].map(importedVideo);
const VIDEO_IDS = VIDEOS.map(({ id }) => id);
const { boardName, layoutId, sizeId, setIds } = STORY_BOARDS['kilter-original-12x12'].board;
const BOARD = { boardType: boardName, layoutId, sizeId, setIds };

type StoryProps = StoryRenderControls & { state: HomeImportState; hasStills?: boolean };

function ImportHeroStory({ onReady, onError, state, hasStills = true }: StoryProps) {
  const photos = useStoryPhotos(onError);
  const archive = useMemo(() => storyArchive(photos ?? []), [photos]);
  const stills = useHeroStills(archive, photos && hasStills ? VIDEOS : [], VIDEO_IDS);
  useEffect(() => {
    if (!photos) {
      return undefined;
    }
    const timer = setTimeout(onReady, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [photos, onReady]);
  // Under the board card, as on Home: Climb is the one filled button.
  const section = (
    <JumpBackInColumn>
      <HomeBoardCardView
        state={{
          kind: 'board',
          summary: { name: 'Kilter 12×12', detail: 'Blochaus · 40°' },
          session: null,
          climbingHere: 0,
        }}
        thumbnail={<BoardThumbnail board={BOARD} size="large" />}
        onClimb={noop}
        onSwitchBoard={noop}
        onFindBoard={noop}
        onStartSession={noop}
        onOpenSession={noop}
        onJoinHere={noop}
        onRetry={noop}
      />
      <HomeImportHeroView
        state={state}
        stills={stills}
        onOpen={noop}
        onRetry={noop}
        onPost={noop}
        onHide={canHide(state) ? noop : undefined}
      />
    </JumpBackInColumn>
  );
  return <HomeStory sections={section} state="empty" onError={onError} />;
}

const page = { layout: 'fullscreen', tab: 'home', readiness: 'explicit' } as const;
const story = (name: string, state: HomeImportState, hasStills = true) => ({
  ...page,
  name,
  render: (controls: StoryRenderControls) => <ImportHeroStory {...controls} state={state} hasStills={hasStills} />,
});

const stories: StoryModule = {
  title: 'Home / Import card',
  stories: {
    default: story('4 videos need a look', {
      kind: 'look',
      count: 4,
      filed: 17,
      status: null,
      progress: { fraction: 17 / 21, tone: 'active' },
    }),
    importing: story('Videos coming in', {
      kind: 'importing',
      title: 'Importing 23 videos',
      status: 'Bringing in 9 of 23',
      progress: { fraction: 9 / 23, tone: 'active' },
    }),
    'just-started': story(
      'Nothing in yet, so no pictures',
      {
        kind: 'importing',
        title: 'Importing 23 videos',
        status: 'Getting your videos ready',
        progress: { fraction: null, tone: 'active' },
      },
      false,
    ),
    waiting: story('Waiting for a signal', {
      kind: 'importing',
      title: 'Importing 23 videos',
      status: 'Waiting for a signal',
      progress: { fraction: 9 / 23, tone: 'frozen' },
    }),
    'waiting-with-questions': story('Waiting for a signal, with questions to answer', {
      kind: 'importing',
      title: 'Importing 23 videos',
      status: 'Waiting for a signal',
      progress: { fraction: 9 / 23, tone: 'frozen' },
      canCheck: true,
    }),
    'waiting-videos': story('Videos that wait from an earlier import', {
      kind: 'look',
      count: 8,
      filed: 0,
      status: null,
      progress: null,
    }),
    question: story('A question to answer', { kind: 'question', title: 'Use mobile data for 2 videos?' }),
    done: story('Done, with sends to post', { kind: 'done', title: '23 videos saved', toPost: 6, places: 23 }),
    'done-reading': story(
      'Done, while the sends are counted',
      { kind: 'done', title: '23 videos saved', toPost: null, places: 23 },
      false,
    ),
    'nothing-to-post': story('Done, with nothing to post', {
      kind: 'done',
      title: '23 videos saved',
      toPost: 0,
      places: 23,
    }),
    failed: story(
      'No video came in',
      { kind: 'ended', title: 'Importing 23 videos', status: 'Your phone is full', canRetry: true },
      false,
    ),
    stopped: story('Stopped by the climber', {
      kind: 'ended',
      title: 'Importing 23 videos',
      status: 'Stopped',
      canRetry: false,
    }),
  },
};
export default stories;
