import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { CompLiveSnapshot } from '@boardsesh/graphql/operations';
import { STORY_COMP_LIVE, STORY_COMP_TIME_ZONE, STORY_SERVER_NOW_MS } from '../../dev/fixtures/comp-live';
import type { StoryModule } from '../../dev/stories/types';
import { buildCompViewerModel } from '../../lib/comps/comp-viewer-model';
import { CompTimeZoneContext } from '../../lib/comps/comp-time-zone';
import { useTheme } from '../../providers/theme-provider';
import { CompSheet } from './CompSheet';

// Behind the wall button's "Comp on this board" (epic #8916, slice 7): what is
// on, who is on the mat, and the plain ask to keep other apps off the board.

const noop = () => {};

function Sheet({ snapshot }: { snapshot: CompLiveSnapshot | null }) {
  const { systemColors } = useTheme();
  const model = useMemo(
    () =>
      snapshot
        ? buildCompViewerModel({ comp: snapshot.comp, snapshot, myEntries: [], nowMs: STORY_SERVER_NOW_MS })
        : null,
    [snapshot],
  );
  return (
    <CompTimeZoneContext.Provider value={STORY_COMP_TIME_ZONE}>
      <View style={[styles.fill, { backgroundColor: systemColors.background }]}>
        <CompSheet visible onClose={noop} model={model} onWatch={model ? noop : undefined} />
      </View>
    </CompTimeZoneContext.Provider>
  );
}

const stories: StoryModule = {
  title: 'Comps / Comp sheet',
  stories: {
    live: {
      name: 'Climb 3 live, Sam on the mat',
      layout: 'fullscreen',
      render: () => <Sheet snapshot={STORY_COMP_LIVE} />,
    },
    loading: { name: 'Still loading the comp', layout: 'fullscreen', render: () => <Sheet snapshot={null} /> },
  },
};
export default stories;

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
