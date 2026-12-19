import { useWindowDimensions } from 'react-native';
import { CPP_STORY_SCENES, CPP_STORY_TARGETS, type CppStoryTarget } from '../fixtures/cpp-scenes';
import { cppWorkoutView, createCppStoryPresentation } from '../fixtures/cpp-presentation';
import { StoryBoardFixtureContext } from './story-board-fixture';
import type { ComponentStory, StoryModule, StoryRenderControls } from './types';
import filters from '../../components/climbs/ClimbFilters.stories';
import { cppLogbookStory } from '../../components/you/LogbookScreen.stories';
import queue from '../../components/play-drawer/QueueSheet.stories';
import workout from '../../components/session-screen/pre-session/WorkoutGenerator.stories';
import status from '../../components/board-presence/WallStatus.stories';
import kiosk from '../../components/board-presence/wall-kiosk/WallKiosk.stories';
import setting from '../../components/outline-editor/SprayEditor.stories';
import playlist, { CppProjectsStory } from '../../components/playlist/PlaylistDetail.stories';
import pickers from '../../components/climbs/ClimbPickers.stories';
import beta, { CppBetaStory } from '../../components/share-beta/Beta.stories';

function CppWorkout(controls: StoryRenderControls) {
  const { width } = useWindowDimensions();
  return workout.stories[cppWorkoutView(width)].render(controls);
}

const scenes: Record<string, ComponentStory> = {
  search: filters.stories.open,
  logbook: cppLogbookStory,
  queue: queue.stories['up-next'],
  workout: { ...workout.stories.volume, render: (controls) => <CppWorkout {...controls} /> },
  status: status.stories.connected,
  kiosk: kiosk.stories.live,
  setting: setting.stories.setting,
  playlist: { ...playlist.stories.populated, render: (controls) => <CppProjectsStory {...controls} /> },
  holds: pickers.stories.holds,
  beta: { ...beta.stories.share, render: (controls) => <CppBetaStory {...controls} /> },
};
export default {
  title: 'Store / Custom product pages',
  stories: Object.fromEntries(
    (Object.keys(CPP_STORY_TARGETS) as CppStoryTarget[]).flatMap((target) => {
      const { label } = CPP_STORY_TARGETS[target];
      return CPP_STORY_SCENES[target].map((scene) => {
        const presentation = createCppStoryPresentation(target, scene);
        const source = scenes[scene];
        return [
          `${target}-${scene}`,
          {
            ...source,
            name: `${label} / ${scene}`,
            render: (controls) => (
              <StoryBoardFixtureContext value={presentation}>{source.render(controls)}</StoryBoardFixtureContext>
            ),
          } satisfies ComponentStory,
        ];
      });
    }),
  ),
} satisfies StoryModule;
