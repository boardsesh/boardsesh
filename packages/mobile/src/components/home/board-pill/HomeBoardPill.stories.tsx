import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { StoryHomeBoardPill } from '../../../dev/fixtures/home-board-pill';
import type { StoryModule, StoryRenderControls } from '../../../dev/stories/types';
import { spacing } from '../../../theme/tokens';
import { NativeTitleMaxWidthContext } from '../../chrome/native-header-action-context';
import { HomeStory } from '../Home.stories';
import type { HomeBoardPillState } from './use-home-board-pill-copy';

const NO_BOARD: HomeBoardPillState = { kind: 'noBoard' };
const FAILED: HomeBoardPillState = { kind: 'failed' };
const LOADING: HomeBoardPillState = { kind: 'loading' };
const HOME_WALL: HomeBoardPillState = {
  kind: 'board',
  summary: { name: "Marco's wall", place: '7 x 10', angle: '35°' },
};
/** A gym of 54 characters, on a board with a long name of its own. */
const LONG: HomeBoardPillState = {
  kind: 'board',
  summary: {
    name: 'The Tension Board 2 Mirror by the front desk',
    place: 'Southern Highlands Climbing and Bouldering Gym Bowral',
    angle: '40°',
  },
};

type StoryProps = StoryRenderControls & { state?: HomeBoardPillState; fixture?: string };

/** In Home's own bar. One element for good, as the live pill: a new one is a new native title view. */
function PillInBar({ onReady, onError, state, fixture }: StoryProps) {
  const pill = useMemo(
    () => <StoryHomeBoardPill state={state} fixture={fixture} onReady={onReady} onError={onError} />,
    [state, fixture, onReady, onError],
  );
  return <HomeStory boardPill={pill} state="empty" onError={onError} />;
}

/** What the bar leaves the pill, from a wide phone to none for the words. */
function PillWidths({ onReady, onError }: StoryRenderControls) {
  return (
    <View style={styles.widths}>
      {[260, 199, 172, 117, 111].map((width, index) => (
        <View key={width} style={[styles.slot, { width }]}>
          <NativeTitleMaxWidthContext.Provider value={width}>
            <StoryHomeBoardPill state={LONG} onReady={index === 0 ? onReady : undefined} onError={onError} />
          </NativeTitleMaxWidthContext.Provider>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  widths: { gap: spacing[4], alignItems: 'flex-start' },
  slot: { flexDirection: 'row' },
});

const page = { layout: 'fullscreen', tab: 'home', readiness: 'explicit' } as const;

const stories: StoryModule = {
  title: 'Home / Board pill',
  stories: {
    default: { ...page, name: 'On a gym board', render: (controls) => <PillInBar {...controls} /> },
    'home-wall': {
      ...page,
      name: 'On a home wall: the size in the place of a gym',
      render: (controls) => <PillInBar {...controls} state={HOME_WALL} fixture="kilter-homewall-7x10" />,
    },
    'long-gym': {
      ...page,
      name: 'A long board and gym name: the angle stays',
      render: (controls) => <PillInBar {...controls} state={LONG} />,
    },
    widths: {
      name: 'From a wide bar to one with no room for words',
      readiness: 'explicit',
      render: (controls) => <PillWidths {...controls} />,
    },
    'no-board': {
      ...page,
      name: 'No board yet',
      readiness: 'layout',
      render: (controls) => <PillInBar {...controls} state={NO_BOARD} />,
    },
    loading: {
      ...page,
      name: 'The board is still being read',
      readiness: 'layout',
      render: (controls) => <PillInBar {...controls} state={LOADING} />,
    },
    failed: {
      ...page,
      name: 'The stored board could not be read',
      readiness: 'layout',
      render: (controls) => <PillInBar {...controls} state={FAILED} />,
    },
  },
};
export default stories;
