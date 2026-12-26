// The review of imported videos without an archive: a still is the empty tile, and a climb comes from the
// story fixtures. For large text set the simulator's content size and shoot `list` again.
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { StoryClimbThumbnail } from '../../dev/stories/StoryClimbRow';
import type { StoryModule } from '../../dev/stories/types';
import type { ReviewClip } from '../../lib/attempts/review';
import { groupReadings, readClips, type ReadClip } from '../../lib/attempts/review-groups';
import { savedPiles } from '../../lib/attempts/saved-piles';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { AlwaysDark } from '../../providers/theme-provider';
import { storyColors } from '../story-player/story-palette';
import { ClimbHeadingView, type ClimbHeadingProps } from './ClimbHeading';
import { FilmGateView } from './FilmGate';
import { ImportGateView } from './ImportGate';
import { ReviewList } from './ReviewList';
import { ReviewSavedView } from './ReviewSavedView';

const noop = () => {};
const archive = { uri: () => null, current: () => true } as unknown as Archive;
const evening = new Date(2026, 11, 21, 18, 0).getTime();
const picture = { width: 44, height: 56 };

const climbAt = (index: number, tickUuid: string): AttemptProject => ({
  boardName: STORY_BOARD.boardName,
  layoutId: STORY_BOARD.layoutId,
  angle: STORY_BOARD.angle,
  isMirror: false,
  climbUuid: STORY_CLIMBS[index].uuid,
  climbName: STORY_CLIMBS[index].name,
  tickUuid,
  sessionId: 'session',
});
const film = (id: string, minutes: number, patch: Partial<ReviewClip> = {}): ReviewClip => ({
  id,
  addedAt: evening,
  filmedMs: evening + minutes * 60_000,
  durationMs: 23_000,
  width: 1080,
  height: 1920,
  bytes: 1,
  project: null,
  outcome: null,
  ...patch,
});
const clips: readonly ReviewClip[] = [
  film('one', 0, { project: climbAt(0, 'a'), outcome: 'try' }),
  film('two', 6, { project: climbAt(0, 'a'), outcome: 'send' }),
  film('three', 21, { project: climbAt(1, 'b'), outcome: 'try' }),
  film('four', 24, { project: climbAt(1, 'b') }),
  film('five', 40),
  film('six', 42),
  film('gone', 55, { missing: true }),
];

const filed = (id: string, minutes: number, project: AttemptProject, outcome: Attempt['outcome']): Attempt => ({
  ...project,
  id,
  outcome,
  recordedAt: evening + minutes * 60_000,
  attemptNumber: 1,
  durationMs: 23_000,
  width: 1080,
  height: 1920,
  bytes: 1,
  startMs: 0,
  endMs: 23_000,
  coverMs: 0,
  local: true,
  cloud: false,
  postId: null,
});
const unlogged = { ...climbAt(2, ''), tickUuid: null };
const piles = savedPiles(
  [
    filed('one', 0, climbAt(0, 'a'), 'try'),
    filed('two', 6, climbAt(0, 'a'), 'send'),
    filed('three', 21, climbAt(1, 'b'), 'try'),
    filed('four', 30, unlogged, 'try'),
    filed('five', 34, unlogged, 'send'),
  ],
  () => false,
);

function StoryHeading({ project, detail, note }: ClimbHeadingProps) {
  const climb = STORY_CLIMBS.find(({ uuid }) => uuid === project.climbUuid);
  return (
    <ClimbHeadingView
      name={project.climbName}
      grade={{ label: 'V4', color: storyColors.accent }}
      detail={detail}
      note={note}
      picture={
        climb ? (
          <StoryClimbThumbnail
            climbUuid={climb.uuid}
            frames={climb.frames}
            boardName={STORY_BOARD.boardName}
            layoutId={STORY_BOARD.layoutId}
            sizeId={STORY_BOARD.sizeId}
            setIds={STORY_BOARD.setIds}
            size={picture}
          />
        ) : null
      }
    />
  );
}

function List({ loading = false }: { loading?: boolean }) {
  const [videos, setVideos] = useState(clips);
  const groups = useMemo(
    () => groupReadings(readClips(videos, new Map(), new Map()), new Map(), () => evening + 7 * 60_000),
    [videos],
  );
  const flip = ({ clip, outcome }: ReadClip) =>
    setVideos((before) =>
      before.map((video) => (video.id === clip.id ? { ...video, outcome: outcome === 'try' ? 'send' : 'try' } : video)),
    );
  return (
    <ReviewList
      archive={archive}
      groups={groups}
      loading={loading}
      busy={false}
      onOpen={noop}
      onFlip={flip}
      onChange={noop}
      Heading={StoryHeading}
    />
  );
}

function Stage({ children }: { children: React.ReactNode }) {
  const { top } = useSafeAreaInsets();
  return (
    <AlwaysDark>
      <View style={[styles.stage, { paddingTop: top }]}>{children}</View>
    </AlwaysDark>
  );
}

function Saved({ linked }: { linked: number }) {
  return (
    <Stage>
      <ReviewSavedView
        archive={archive}
        count={5}
        linked={linked}
        covers={clips.slice(0, 3)}
        piles={piles}
        logged={new Set()}
        waiting={new Set()}
        isBackedUp={false}
        onOpen={noop}
        onLog={noop}
        Heading={StoryHeading}
      />
    </Stage>
  );
}

function Gate({ screen, access }: { screen: 'intro' | 'limited'; access: 'unasked' | 'denied' | 'limited' }) {
  return (
    <ImportGateView
      screen={screen}
      access={access}
      busy={false}
      notice={null}
      onContinue={noop}
      onChoose={noop}
      onPick={noop}
      onSettings={noop}
      onClose={noop}
    />
  );
}

const styles = StyleSheet.create({ stage: { flex: 1, backgroundColor: storyColors.ground } });

const stories: StoryModule = {
  title: 'My attempts / Review videos',
  stories: {
    list: {
      name: 'A session, piled per climb',
      layout: 'fullscreen',
      render: () => (
        <Stage>
          <List />
        </Stage>
      ),
    },
    matching: {
      name: 'Still reading the logbook',
      layout: 'fullscreen',
      render: () => (
        <Stage>
          <List loading />
        </Stage>
      ),
    },
    saved: {
      name: 'Saved',
      layout: 'fullscreen',
      render: () => <Saved linked={0} />,
    },
    'saved-linked': {
      name: 'Saved, and still in their photos',
      layout: 'fullscreen',
      render: () => <Saved linked={5} />,
    },
    'import-intro': {
      name: 'Before the first import',
      layout: 'fullscreen',
      render: () => <Gate screen="intro" access="unasked" />,
    },
    'import-denied': {
      name: 'Before the first import, with Photos off',
      layout: 'fullscreen',
      render: () => <Gate screen="intro" access="denied" />,
    },
    'film-intro': {
      name: 'After the first video filmed here',
      layout: 'fullscreen',
      render: () => <FilmGateView busy={false} onContinue={noop} onClose={noop} />,
    },
    'import-limited': {
      name: 'Import with access to some photos',
      layout: 'fullscreen',
      render: () => <Gate screen="limited" access="limited" />,
    },
  },
};
export default stories;
