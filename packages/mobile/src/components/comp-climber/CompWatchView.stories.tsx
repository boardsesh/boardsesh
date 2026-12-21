import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompLiveSnapshot, MyCompEntry } from '@boardsesh/graphql/operations';
import { STORY_BOARD } from '../../dev/fixtures/climbs';
import {
  STORY_COMP_FINISHED,
  STORY_COMP_LAST_LIFE,
  STORY_COMP_LIVE,
  STORY_COMP_UPCOMING,
  STORY_COMP_TIME_ZONE,
  STORY_MY_ENTRY,
  STORY_SERVER_NOW_MS,
} from '../../dev/fixtures/comp-live';
import type { StoryModule } from '../../dev/stories/types';
import { buildCompViewerModel } from '../../lib/comps/comp-viewer-model';
import { CompTimeZoneContext } from '../../lib/comps/comp-time-zone';
import { useTheme } from '../../providers/theme-provider';
import type { CompBoard } from '../comp-setup/use-comp-board';
import type { CompYouActions } from './CompWatchHeader';
import { CompWatchView } from './CompWatchView';

// The Comp screen (epic #8916, slice 7) as Ana sees it: her place in the
// rotation while climb 3 is live, her last life, and the end with a podium
// for each division and the link to her logbook. Lucía did not agree to show
// her name, so she reads as "Climber 3" everywhere.

const noop = () => {};

const STORY_COMP_BOARD: CompBoard = {
  boardName: STORY_BOARD.boardName,
  layoutId: STORY_BOARD.layoutId,
  sizeId: STORY_BOARD.sizeId,
  setIds: STORY_BOARD.setIds,
};

type YouKind = 'none' | 'join' | 'logbook';

function Screen({ snapshot, entered, youKind }: { snapshot: CompLiveSnapshot; entered: boolean; youKind: YouKind }) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const myEntries: MyCompEntry[] = useMemo(() => (entered ? [STORY_MY_ENTRY] : []), [entered]);
  const model = useMemo(
    () => buildCompViewerModel({ comp: snapshot.comp, snapshot, myEntries, nowMs: STORY_SERVER_NOW_MS }),
    [snapshot, myEntries],
  );
  const you = useMemo<CompYouActions>(() => {
    if (youKind === 'join') {
      return { join: { title: t('climber.join.action'), onPress: noop } };
    }
    if (youKind === 'logbook') {
      return { logbook: { title: t('climber.you.logbookAction'), onPress: noop } };
    }
    return {};
  }, [t, youKind]);
  if (!model) {
    return null;
  }
  return (
    <CompTimeZoneContext.Provider value={STORY_COMP_TIME_ZONE}>
      <View style={[styles.fill, { backgroundColor: systemColors.background }]}>
        <CompWatchView model={model} board={STORY_COMP_BOARD} you={you} />
      </View>
    </CompTimeZoneContext.Provider>
  );
}

const stories: StoryModule = {
  title: 'Comps / Comp screen',
  stories: {
    live: {
      name: 'Live: climb 3, Sam up, Ana waits her turn',
      layout: 'fullscreen',
      render: () => <Screen snapshot={STORY_COMP_LIVE} entered youKind="none" />,
    },
    lastLife: {
      name: "Ana's last life",
      layout: 'fullscreen',
      render: () => <Screen snapshot={STORY_COMP_LAST_LIFE} entered youKind="none" />,
    },
    finished: {
      name: 'Finished: two podiums and the logbook link',
      layout: 'fullscreen',
      render: () => <Screen snapshot={STORY_COMP_FINISHED} entered youKind="logbook" />,
    },
    upcoming: {
      name: "Before the start, with I'm in",
      layout: 'fullscreen',
      render: () => <Screen snapshot={STORY_COMP_UPCOMING} entered={false} youKind="join" />,
    },
  },
};
export default stories;

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
