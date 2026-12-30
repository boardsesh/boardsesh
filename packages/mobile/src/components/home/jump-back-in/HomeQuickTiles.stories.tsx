import type { StoryModule, StoryRenderControls } from '../../../dev/stories/types';
import { View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { HomeStory } from '../Home.stories';
import { QUICK_TILE_HEIGHT } from '../../QuickTile';
import { HomeQuickTilesView, type HomeQuickTilesViewProps } from './HomeQuickTilesView';
import { JumpBackInColumn } from './JumpBackInSection';

const noop = () => {};
const PROJECT = { name: 'Jawbreaker', grade: 'V5', tries: 12 };

function PlaceholderArt() {
  const { systemColors } = useTheme();
  return (
    <View style={{ width: QUICK_TILE_HEIGHT, height: QUICK_TILE_HEIGHT, backgroundColor: systemColors.tertiaryFill }} />
  );
}

type StoryProps = Partial<HomeQuickTilesViewProps> & Pick<StoryRenderControls, 'onError'>;

function QuickTilesStory({ onError, ...props }: StoryProps) {
  const tiles = (
    <JumpBackInColumn>
      <HomeQuickTilesView
        project={PROJECT}
        projectArt={<PlaceholderArt />}
        showLists
        showVideos
        climbLaterCount={7}
        onOpenProject={noop}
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
    'no-project': {
      ...page,
      name: 'No project yet',
      render: ({ onError }) => <QuickTilesStory onError={onError} project={null} />,
    },
    'new-beta': {
      ...page,
      name: 'New beta on the top project',
      render: ({ onError }) => <QuickTilesStory onError={onError} hasNewBeta />,
    },
    'large-text': {
      ...page,
      name: 'Large text: one column, long name (set the simulator to AX1)',
      render: ({ onError }) => (
        <QuickTilesStory
          onError={onError}
          fontScale={1.786}
          hasNewBeta
          project={{ name: 'Supercalifragilistic Traverse', grade: 'V14', tries: 112 }}
        />
      ),
    },
  },
};
export default stories;
