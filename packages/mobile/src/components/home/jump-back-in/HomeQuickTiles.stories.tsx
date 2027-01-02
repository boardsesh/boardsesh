import type { StoryModule, StoryRenderControls } from '../../../dev/stories/types';
import type { LastPlaylist } from '../../../lib/playlists/last-playlist-memory';
import { HomeStory } from '../Home.stories';
import { HomeQuickTilesView, type HomeQuickTilesViewProps } from './HomeQuickTilesView';
import { JumpBackInColumn } from './JumpBackInSection';

const noop = () => {};
const PLAYLIST: LastPlaylist = {
  uuid: 'purple-people-eaters',
  name: 'Purple people eaters',
  cover: { coverBoardType: 'kilter', coverGradeLow: 16, coverGradeHigh: 20 },
};
const ALL_SLOTS = { lastPlaylist: 'tile', climbLater: 'tile', atLevel: 'tile', yourVideos: 'tile' } as const;

type StoryProps = Partial<HomeQuickTilesViewProps> & Pick<StoryRenderControls, 'onError'>;

function QuickTilesStory({ onError, ...props }: StoryProps) {
  const tiles = (
    <JumpBackInColumn>
      <HomeQuickTilesView
        slots={ALL_SLOTS}
        playlist={PLAYLIST}
        climbLaterCount={7}
        onOpenPlaylist={noop}
        onOpenLogbook={noop}
        onOpenClimbLater={noop}
        onOpenAtLevel={noop}
        onOpenVideos={noop}
        {...props}
      />
    </JumpBackInColumn>
  );
  return <HomeStory sections={tiles} state="empty" onError={onError} />;
}

const page = { layout: 'fullscreen', tab: 'home', readiness: 'layout' } as const;

const stories: StoryModule = {
  title: 'Home / Quick tiles',
  stories: {
    default: { ...page, name: 'All four', render: ({ onError }) => <QuickTilesStory onError={onError} /> },
    'plain-cover': {
      ...page,
      name: 'A playlist without grades',
      render: ({ onError }) => (
        <QuickTilesStory
          onError={onError}
          playlist={{ uuid: 'warm-ups', name: 'Warm ups', color: '#0F9F86', icon: '🔥', cover: {} }}
        />
      ),
    },
    'no-playlist': {
      ...page,
      name: 'No playlist opened yet: the logbook',
      render: ({ onError }) => <QuickTilesStory onError={onError} playlist={null} />,
    },
    loading: {
      ...page,
      name: 'Whose tiles they are is still being read',
      render: ({ onError }) => (
        <QuickTilesStory onError={onError} slots={{ ...ALL_SLOTS, lastPlaylist: 'placeholder' }} />
      ),
    },
    'large-text': {
      ...page,
      name: 'Large text: one column, long name (set the simulator to AX1)',
      render: ({ onError }) => (
        <QuickTilesStory
          onError={onError}
          fontScale={1.786}
          playlist={{ ...PLAYLIST, name: 'Supercalifragilistic Traverses' }}
        />
      ),
    },
  },
};
export default stories;
