// The review of imported videos without an archive: a still is the empty tile, and a climb comes from the
// story fixtures. For large text set the simulator's content size and shoot `list` again.
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { StoryClimbThumbnail } from '../../dev/stories/StoryClimbRow';
import type { StoryModule } from '../../dev/stories/types';
import type { ReviewClip } from '../../lib/attempts/review';
import { groupReadings, readClips, type ReadClip } from '../../lib/attempts/review-groups';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { AlwaysDark } from '../../providers/theme-provider';
import { storyColors } from '../story-player/story-palette';
import { ClimbHeadingView, type ClimbHeadingProps } from './ClimbHeading';
import { ReviewList } from './ReviewList';
import { ReviewSaved } from './ReviewSaved';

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

const Stage = ({ children }: { children: React.ReactNode }) => (
  <AlwaysDark>
    <View style={styles.stage}>{children}</View>
  </AlwaysDark>
);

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
      render: () => (
        <Stage>
          <ReviewSaved archive={archive} count={11} covers={clips.slice(0, 3)} />
        </Stage>
      ),
    },
  },
};
export default stories;
