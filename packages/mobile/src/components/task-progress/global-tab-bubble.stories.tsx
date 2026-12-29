import { HomeSupportCard } from '../home/HomeSupportCard';
import { HomeStory } from '../home/Home.stories';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { HomeTabStatus } from '../../lib/long-tasks/use-home-tab-status';

const noop = () => {};

/** Home, with the Home tab item drawn by the production tab layout. */
const story = (name: string, homeTab: HomeTabStatus) => ({
  name,
  layout: 'fullscreen' as const,
  tab: 'home' as const,
  readiness: 'explicit' as const,
  homeTab,
  render: (controls: StoryRenderControls) => <HomeStory {...controls} notices={<HomeSupportCard onClose={noop} />} />,
});

const ring = (step: 0 | 25 | 50 | 75 | 100 | null) =>
  ({ indicator: { kind: 'ring', step }, spoken: 'Home, 2 tasks running' }) as const;

const stories: StoryModule = {
  title: 'Task progress / Global: Home tab',
  stories: {
    ring0: story('Ring at 0', ring(0)),
    ring25: story('Ring at a quarter', ring(25)),
    ring50: story('Ring at half', ring(50)),
    ring75: story('Ring at three quarters', ring(75)),
    ring100: story('Ring full', ring(100)),
    unknown: story('No number yet', ring(null)),
    attention: story('Needs a look', { indicator: { kind: 'attention' }, spoken: 'Home, 1 task needs a look' }),
    reset: story('The plain Home item', { indicator: { kind: 'none' } }),
  },
};
export default stories;
