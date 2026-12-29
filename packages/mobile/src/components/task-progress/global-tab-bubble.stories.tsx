import { useMemo, useState } from 'react';
import { useHomeTabMock, type HomeTabMock } from '../../dev/fixtures/task-progress-tab-bubble';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { HomeSupportCard } from '../home/HomeSupportCard';
import { HomeStory } from '../home/Home.stories';
import { RunningNowRow } from './RunningNowRow';

const noop = () => {};

type BubbleProps = StoryRenderControls & { mock: HomeTabMock; leave: boolean };

/** Home with its "Running now" row, and the Home tab item saying the same thing. */
function Bubble({ mock, leave, onReady, ...controls }: BubbleProps) {
  const [ready, setReady] = useState(false);
  useHomeTabMock(mock, ready, leave);
  const handlers = useMemo(
    () => ({
      ...controls,
      onReady: () => {
        setReady(true);
        onReady();
      },
    }),
    [controls, onReady],
  );
  return (
    <HomeStory
      {...handlers}
      notices={
        <>
          <RunningNowRow
            title={mock.attention ? "1 video didn't post" : 'Posting 3 videos and 2 more'}
            detail={mock.attention ? 'Tap to try again.' : '2 of 3 · Keeps going if you leave Boardsesh.'}
            state={mock.attention ? 'failed' : 'running'}
            progress={mock.attention ? null : 0.5}
            onPress={noop}
          />
          <HomeSupportCard onClose={noop} />
        </>
      }
    />
  );
}

const story = (name: string, mock: HomeTabMock, leave = false) => ({
  name,
  layout: 'fullscreen' as const,
  tab: 'home' as const,
  readiness: 'explicit' as const,
  render: (controls: StoryRenderControls) => <Bubble {...controls} mock={mock} leave={leave} />,
});

/** Selected (on Home) and unselected (left for another tab). */
const pair = (key: string, name: string, mock: HomeTabMock) => ({
  [key]: story(name, mock),
  [`${key}Away`]: story(`${name}, from another tab`, mock, true),
});

const stories: StoryModule = {
  title: 'Task progress / Global: Home tab',
  stories: {
    ...pair('dotRunning', 'T1 dot while running', { badge: ' ' }),
    ...pair('badgeRunning', 'T1 count while running', { badge: '2' }),
    ...pair('badgeAttention', 'T1 needs a look', { badge: '!', attention: true }),
    ...pair('ringRunning', 'T2 ring at half', { ring: 50 }),
    ...pair('ringAttention', 'T2 needs a look', { ring: 0, attention: true }),
    ...pair('bothRunning', 'T3 ring and count', { ring: 50, badge: '2' }),
    ...pair('bothAttention', 'T3 needs a look', { ring: 0, attention: true, badge: '!' }),
    ringStep0: story('T2 ring at 0', { ring: 0 }),
    ringStep25: story('T2 ring at a quarter', { ring: 25 }),
    ringStep75: story('T2 ring at three quarters', { ring: 75 }),
    ringStep100: story('T2 ring full', { ring: 100 }),
    ringCycle: story('T2 ring swapping every second', { ring: 'cycle' }),
    reset: story('The plain Home item', {}),
  },
};
export default stories;
