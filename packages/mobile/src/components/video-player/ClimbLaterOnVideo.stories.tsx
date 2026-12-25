import { NAMED_BOARD, theirVideo } from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { VideoPageScene, type SceneLater, type VideoPageSceneProps } from '../../dev/stories/VideoPageScene';
import { RAIL_BUTTONS, type RailLayout } from '../../lib/video-rail';
import { AlwaysDark } from '../../providers/theme-provider';

// Climb later in the player (#6002). The footage is as bright as a white wall in the sun, because that is where the
// words and the button are hardest to see.

const WHITE_WALL = '#F1EFEA';
/** A violet board in a dark room, where the button has the least around it. */
const VIOLET = '#4B2FA8';
/** In nobody's gym. */
const VIDEO = theirVideo({ board: { ...NAMED_BOARD, gymName: 'Chalk Barn' } });
const { order, visible } = RAIL_BUTTONS.defaults;
const ALONE: RailLayout = { order, visible: { ...visible, like: false, comments: false, compare: false } };

type Shown = SceneLater & Pick<VideoPageSceneProps, 'railLayout' | 'footage' | 'sheet'>;
const later = (name: string, { isSaved, news, footage = WHITE_WALL, ...more }: Shown): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      <VideoPageScene
        {...controls}
        {...more}
        video={VIDEO}
        moment="playing"
        at={7}
        footage={footage}
        later={{ isSaved, news }}
      />
    </AlwaysDark>
  ),
});

const stories: StoryModule = {
  title: 'Beta videos / Climb later',
  stories: {
    notSaved: later('Not saved, over a bright wall', {}),
    justSaved: later('Just saved, with See list', { isSaved: true, news: 'saved' }),
    saved: later('Saved, after five seconds', { isSaved: true }),
    failed: later('Did not save', { news: 'notSaved' }),
    notRemoved: later('Did not come off', { isSaved: true, news: 'notRemoved' }),
    full: later('The list is full', { news: 'full' }),
    notSavedAlone: later('Not saved, the only button', { railLayout: ALONE }),
    justSavedAlone: later('Just saved, the only button', { railLayout: ALONE, isSaved: true, news: 'saved' }),
    notSavedViolet: later('Not saved, over violet', { footage: VIOLET }),
    savedViolet: later('Saved, over violet', { footage: VIOLET, isSaved: true }),
    sheet: later('The sheet of the climb, not saved', { sheet: 'fits' }),
    sheetSaved: later('The sheet of the climb, saved', { sheet: 'fits', isSaved: true }),
    sheetFailed: later('The sheet of the climb, did not save', { sheet: 'fits', news: 'notSaved' }),
    sheetFull: later('The sheet of the climb, the list is full', { sheet: 'fits', news: 'full' }),
  },
};
export default stories;
