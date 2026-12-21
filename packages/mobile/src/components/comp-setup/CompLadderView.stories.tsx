import { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import type { CompSetupCategory } from '@boardsesh/graphql/operations/comps';
import { STORY_BOARD } from '../../dev/fixtures/climbs';
import { STORY_COMP_CATEGORY } from '../../dev/fixtures/comps';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { buildLadderItems } from '../../lib/comps/comp-ladder-items';
import { mainRungs } from '../../lib/comps/comp-category-rules';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { CompFootnote, CompGroup } from './CompFormParts';
import { CompLadderView } from './CompLadderView';
import type { CompBoard } from './use-comp-board';

const noop = () => {};

const STORY_COMP_BOARD: CompBoard = {
  boardName: STORY_BOARD.boardName,
  layoutId: STORY_BOARD.layoutId,
  sizeId: STORY_BOARD.sizeId,
  setIds: STORY_BOARD.setIds,
};

function Ladder({
  category,
  editable,
  onReady,
  onError,
}: StoryRenderControls & { category: CompSetupCategory; editable: boolean }) {
  const { systemColors } = useTheme();
  const items = useMemo(() => buildLadderItems(category), [category]);
  const expected = items.filter((item) => item.rung.frames).length;
  const painted = useRef(0);
  const onArtDisplayed = useMemo(
    () => () => {
      painted.current += 1;
      if (painted.current === expected) {
        onReady();
      }
    },
    [expected, onReady],
  );
  useEffect(() => {
    if (expected === 0) {
      onReady();
    }
  }, [expected, onReady]);
  const header = (
    <View style={styles.header}>
      {editable ? (
        <CompGroup footnote="The playlist is copied once. Changing it later doesn't change the comp.">
          <InsetGroupedActionRow label="Add climbs from a playlist" icon="playlist" onPress={noop} />
        </CompGroup>
      ) : (
        <CompFootnote>This category is ready, so its climbs stay as they are.</CompFootnote>
      )}
    </View>
  );
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <CompLadderView
        items={items}
        board={STORY_COMP_BOARD}
        editable={editable}
        supportsMirroring={false}
        mainCount={mainRungs(category).length}
        onAction={noop}
        header={header}
        onArtDisplayed={onArtDisplayed}
        onArtError={onError}
      />
    </View>
  );
}

const READY_CATEGORY: CompSetupCategory = { ...STORY_COMP_CATEGORY, status: 'ready' };
const EMPTY_CATEGORY: CompSetupCategory = { ...STORY_COMP_CATEGORY, rungs: [] };

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing[4], paddingBottom: spacing[4] },
});

const stories: StoryModule = {
  title: 'Comp setup / Ladder',
  stories: {
    draft: {
      name: 'Host, draft category: four climbs and a spare',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Ladder {...controls} category={STORY_COMP_CATEGORY} editable />,
    },
    ready: {
      name: 'Ready category: no menus',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Ladder {...controls} category={READY_CATEGORY} editable={false} />,
    },
    empty: {
      name: 'No climbs yet',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Ladder {...controls} category={EMPTY_CATEGORY} editable />,
    },
  },
};
export default stories;
