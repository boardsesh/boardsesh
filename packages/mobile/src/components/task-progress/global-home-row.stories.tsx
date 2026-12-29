import { HomeStory } from '../home/Home.stories';
import { HomeSupportCard } from '../home/HomeSupportCard';
import type { StoryModule } from '../../dev/stories/types';
import { RunningNowRow } from './RunningNowRow';

const noop = () => {};

const stories: StoryModule = {
  title: 'Task progress / Global: Home row',
  stories: {
    default: {
      name: 'Running now among the Home notices',
      layout: 'fullscreen',
      tab: 'home',
      readiness: 'explicit',
      render: (controls) => (
        <HomeStory
          {...controls}
          notices={
            <>
              <RunningNowRow
                title="Posting 3 videos and 2 more"
                detail="2 of 3 · Keeps going if you leave Boardsesh."
                state="running"
                progress={0.6}
                onPress={noop}
              />
              <HomeSupportCard onClose={noop} />
            </>
          }
        />
      ),
    },
  },
};
export default stories;
