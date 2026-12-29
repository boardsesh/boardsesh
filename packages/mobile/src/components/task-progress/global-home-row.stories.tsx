import type { ComponentProps } from 'react';
import { HomeStory } from '../home/Home.stories';
import { HomeSupportCard } from '../home/HomeSupportCard';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { RunningNowRow } from './RunningNowRow';

const noop = () => {};

type RowProps = Omit<ComponentProps<typeof RunningNowRow>, 'onPress'>;

const onHome = (name: string, row: RowProps) => ({
  name,
  layout: 'fullscreen' as const,
  tab: 'home' as const,
  readiness: 'explicit' as const,
  render: (controls: StoryRenderControls) => (
    <HomeStory
      {...controls}
      notices={
        <>
          <RunningNowRow {...row} onPress={noop} />
          <HomeSupportCard onClose={noop} />
        </>
      }
    />
  ),
});

const stories: StoryModule = {
  title: 'Task progress / Global: Home row',
  stories: {
    running: onHome('Several tasks', {
      title: 'Posting 3 videos and 2 more',
      detail: '2 of 3 · Keeps going if you leave Boardsesh.',
      look: 'running',
      progress: 0.6,
    }),
    attention: onHome('Something needs a look', {
      title: '1 task needs a look',
      detail: 'Tap to see why.',
      look: 'failed',
      progress: null,
    }),
    finished: onHome('Finished', { title: 'Finished', look: 'done', progress: 1 }),
  },
};
export default stories;
