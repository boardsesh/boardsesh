// Videos that stay in the climber's own photos and can't play, without an archive or the phone's photos.
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import type { StoryModule } from '../../dev/stories/types';
import type { Trouble } from '../../lib/attempts/cant-play';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { CantPlayView } from './CantPlay';
import type { CloudProgress } from './FromCloud';
import { FindVideos } from './FindVideos';
import { OutOfReach } from './OutOfReach';

const noop = () => {};
const archive = {
  uri: () => null,
  current: () => true,
  links: { stills: { get: async () => null }, countUnmatched: async () => 48 },
} as unknown as Archive;
const [climb] = STORY_CLIMBS;
const portrait: Attempt = {
  id: 'one',
  boardName: STORY_BOARD.boardName,
  layoutId: STORY_BOARD.layoutId,
  angle: STORY_BOARD.angle,
  isMirror: false,
  climbUuid: climb.uuid,
  climbName: climb.name,
  tickUuid: null,
  sessionId: null,
  outcome: 'send',
  recordedAt: new Date(2026, 11, 21, 18, 0).getTime(),
  attemptNumber: 3,
  durationMs: 23_000,
  width: 1080,
  height: 1920,
  bytes: 1,
  startMs: 0,
  endMs: 23_000,
  coverMs: 0,
  local: true,
  link: 'here',
  cloud: false,
  postId: null,
};

function Player({ attempt = portrait, cloud = null }: { attempt?: Attempt; cloud?: CloudProgress | null }) {
  const { top } = useSafeAreaInsets();
  return (
    <View style={[styles.stage, { paddingTop: top }]}>
      <OutOfReach
        archive={archive}
        attempt={attempt}
        code="cloud"
        cloud={cloud}
        busy={cloud !== null}
        again={noop}
        onRemove={noop}
        onClose={noop}
      />
    </View>
  );
}

/** Half of the reasons at a time, because all of them don't fit on one screen. */
function Reasons({ reasons, notice = null }: { reasons: readonly Trouble[]; notice?: string | null }) {
  const { top, bottom } = useSafeAreaInsets();
  return (
    <AlwaysDark>
      <ScrollView
        style={styles.stage}
        contentContainerStyle={{ paddingTop: top, paddingBottom: bottom, gap: spacing[4] }}
      >
        {reasons.map((trouble) => (
          <CantPlayView key={trouble} trouble={trouble} busy={false} notice={notice} act={noop} onRemove={noop} />
        ))}
      </ScrollView>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({ stage: { flex: 1, backgroundColor: storyColors.ground } });

const stories: StoryModule = {
  title: 'My attempts / Linked videos',
  stories: {
    portrait: { name: 'In iCloud', layout: 'fullscreen', render: () => <Player /> },
    landscape: {
      name: 'In iCloud, filmed on its side',
      layout: 'fullscreen',
      render: () => <Player attempt={{ ...portrait, width: 1920, height: 1080, outcome: 'try' }} />,
    },
    fetching: {
      name: 'On its way out of iCloud',
      layout: 'fullscreen',
      render: () => <Player cloud={{ fraction: 0.4, stop: noop }} />,
    },
    access: {
      name: 'No access',
      layout: 'fullscreen',
      render: () => <Reasons reasons={['ask', 'settings', 'blocked', 'choose']} />,
    },
    lost: {
      name: 'Gone, on another phone, no room',
      layout: 'fullscreen',
      render: () => <Reasons reasons={['find', 'gone', 'offline', 'full', 'broken']} />,
    },
    find: { name: 'Videos from another phone', render: () => <FindVideos archive={archive} /> },
  },
};
export default stories;
