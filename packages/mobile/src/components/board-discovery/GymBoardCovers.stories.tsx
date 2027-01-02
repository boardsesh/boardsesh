import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { UserBoard } from '@boardsesh/shared-schema';
import {
  STORY_COVERS_BIG_GYM,
  STORY_COVERS_GYM_UUID,
  STORY_COVERS_SHAPES,
  STORY_COVERS_THREE,
  STORY_COVERS_UNFINISHED,
} from '../../dev/fixtures/gym-board-covers';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { useTheme } from '../../providers/theme-provider';
import { SheetTopBar } from '../SheetTopBar';
import { gymBoardCovers } from './gym-board-covers';
import { PickerGymRowSection } from './PickerGymRowSection';

const noop = () => {};
const CAPABILITIES = { canPin: true, canDownload: false, canOpenDetails: true, canManage: true, canReport: false };

/**
 * The top of the picker as Home's pill opens it. A tap moves the ring; the live picker closes too. The last board is
 * somebody else's, so it has no menu.
 */
function CoversStory({ gymBoards, isLoading }: { gymBoards: UserBoard[]; isLoading: boolean }) {
  const { t } = useTranslation('common');
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  const [activeBoard, setActiveBoard] = useState(gymBoards[0]);
  const row = useMemo(() => {
    const covers = gymBoardCovers({
      gymUuid: STORY_COVERS_GYM_UUID,
      leadUuids: [gymBoards[0].uuid],
      activeBoard,
      ownBoards: [],
      gymBoards: isLoading ? undefined : gymBoards,
      rememberedAngles: {},
    });
    return {
      gymUuid: STORY_COVERS_GYM_UUID,
      gymName: gymBoards[0].gymName ?? null,
      covers,
      isLoading,
      holdsHeight: isLoading,
      boardUuids: new Set(covers.map(({ board }) => board.uuid)),
    };
  }, [activeBoard, gymBoards, isLoading]);
  const itemOptions = useMemo(
    () => ({ climbersBoardKeys: new Set(gymBoards.slice(0, -1).map(({ uuid }) => uuid)), currentUserId: 'story' }),
    [gymBoards],
  );
  const pick = useCallback((board: UserBoard) => setActiveBoard(board), []);
  return (
    <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: systemColors.background }}>
      <SheetTopBar
        title={t('mobile.nav.boards')}
        leading={{ kind: 'close', onPress: noop, accessibilityLabel: 'Close' }}
      />
      <PickerGymRowSection
        row={row}
        itemOptions={itemOptions}
        menuCapabilities={CAPABILITIES}
        onPick={pick}
        onDetails={noop}
        onMenuAction={noop}
        onSeeGym={noop}
      />
    </View>
  );
}

const coversStory = (name: string, gymBoards: UserBoard[], isLoading = false): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'layout',
  render: () => <CoversStory gymBoards={gymBoards} isLoading={isLoading} />,
});

const stories: StoryModule = {
  title: 'Boards / Gym row',
  stories: {
    default: coversStory('Three boards at the gym, on the first', STORY_COVERS_THREE),
    bigGym: coversStory('More boards than fit, and long names', STORY_COVERS_BIG_GYM),
    shapes: coversStory('Boards of different shapes, each shown whole', STORY_COVERS_SHAPES),
    unfinished: coversStory('A Spraywall whose import is not finished', STORY_COVERS_UNFINISHED),
    loading: coversStory('The gym’s list is still being read', STORY_COVERS_THREE, true),
  },
};
export default stories;
