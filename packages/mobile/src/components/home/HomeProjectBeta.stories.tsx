import { useEffect } from 'react';
import { Image } from 'react-native';
import { FLAT_STILL, theirVideo } from '../../dev/fixtures/videos';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useAllThere } from '../../dev/stories/VideoPageScene';
import { HomeStory } from './Home.stories';
import { HomeProjectBetaSectionView } from './HomeProjectBetaSection';
import type { ProjectBeta } from './project-beta';

// New beta for your projects on Home (#8250). Every still is one flat colour.

const noop = () => {};

type Told = { name: string; grade: number; tries: number; sessions: number; newCount: number; climbers: string[] };

function beta(id: string, { name, grade, tries, sessions, newCount, climbers }: Told): ProjectBeta {
  const { climb } = theirVideo();
  const video = (displayName: string, index: number) =>
    theirVideo({
      id: `story-${id}-${index}`,
      climb: { ...climb, uuid: `story-climb-${id}`, name },
      climber: { id: `story-climber-${id}-${index}`, displayName, avatarUrl: null },
      seconds: 24 + index * 7,
    });
  const [first, ...others] = climbers;
  return {
    project: {
      latest: {
        climbUuid: `story-climb-${id}`,
        boardType: 'kilter',
        layoutId: 1,
        angle: 40,
        status: 'attempt',
        attemptCount: 2,
        climbedAt: '2026-12-18T18:00:00.000Z',
        difficulty: grade,
        climbName: name,
      },
      tries,
      sessions,
      lastTriedMs: Date.parse('2026-12-18T18:00:00.000Z'),
    },
    newCount,
    videos: [video(first, 0), ...others.map((climber, index) => video(climber, index + 1))],
    postedAt: '2026-12-20T10:00:00.000Z',
  };
}

const FEATURED = beta('one', {
  name: 'Left Hand First',
  grade: 22,
  tries: 12,
  sessions: 3,
  newCount: 3,
  climbers: ['Morgan', 'Kim', 'Robin'],
});
const SECOND = beta('two', {
  name: 'Slab Dog',
  grade: 20,
  tries: 4,
  sessions: 1,
  newCount: 1,
  climbers: ['Sam'],
});
const LONG = {
  name: 'The Very Long Way Round the Corner and Back Down Again',
  grade: 28,
  tries: 140,
  sessions: 21,
  newCount: 12,
  climbers: ['Maximiliana Featherstonehaugh', 'Bartholomew Wolfeschlegelstein', 'Kim'],
};

function ProjectBetaStory({ shown, onReady, onError }: StoryRenderControls & { shown: readonly ProjectBeta[] }) {
  const isThere = useAllThere(['feed', 'stills'], onReady);
  useEffect(() => Image.getSize(FLAT_STILL, () => isThere('stills'), onError), [isThere, onError]);
  return (
    <HomeStory
      onReady={() => isThere('feed')}
      onError={onError}
      sections={<HomeProjectBetaSectionView beta={shown} onWatch={noop} onOpenClimb={noop} />}
    />
  );
}

const page = { layout: 'fullscreen', tab: 'home', readiness: 'explicit' } as const;

const stories: StoryModule = {
  title: 'Home / New beta for your projects',
  stories: {
    'featured-and-rows': {
      ...page,
      name: 'Three projects with new videos',
      render: (controls) => (
        <ProjectBetaStory {...controls} shown={[FEATURED, SECOND, beta('three', { ...LONG, newCount: 2 })]} />
      ),
    },
    one: {
      ...page,
      name: 'One project with new videos',
      render: (controls) => <ProjectBetaStory {...controls} shown={[FEATURED]} />,
    },
    'long-name': {
      ...page,
      name: 'A long name, long climbers and many tries',
      render: (controls) => <ProjectBetaStory {...controls} shown={[beta('long', LONG), SECOND]} />,
    },
  },
};
export default stories;
