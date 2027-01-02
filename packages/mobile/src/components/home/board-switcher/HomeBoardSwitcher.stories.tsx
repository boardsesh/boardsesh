import { useCallback, useMemo, useState } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { StoryHomeBoardPill } from '../../../dev/fixtures/home-board-pill';
import {
  STORY_SWITCHER_BIG_GYM,
  STORY_SWITCHER_GARAGE,
  STORY_SWITCHER_GYM,
  STORY_SWITCHER_KILTER,
  STORY_SWITCHER_MANY,
  STORY_SWITCHER_OWN,
  STORY_SWITCHER_SHAPES,
} from '../../../dev/fixtures/home-board-switcher';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../../dev/stories/types';
import { useStorySheetVisible } from '../../../dev/stories/use-story-sheet-visible';
import { homeBoardSummary } from '../board-pill/home-board-summary';
import { HomeStory } from '../Home.stories';
import { homeSwitcherBoards } from './home-switcher-boards';
import { HomeBoardSwitcherSheetView } from './HomeBoardSwitcherSheetView';
import type { SwitcherNote } from './use-home-board-switcher';

const noop = () => {};
const NO_ANGLES = {};
/** One element for good, as the live pill: a new one is a new native title view. */
const PILL = <StoryHomeBoardPill isExpanded />;
const PILL_GARAGE = (
  <StoryHomeBoardPill
    isExpanded
    fixture="tension-2-mirror"
    state={{ kind: 'board', summary: homeBoardSummary(STORY_SWITCHER_GARAGE) }}
  />
);

type Shown = {
  anchor?: UserBoard;
  gymBoards?: UserBoard[];
  isGymLoading?: boolean;
  ownBoards?: UserBoard[];
  isLoadingOwn?: boolean;
  hasMoreOwn?: boolean;
  note?: SwitcherNote;
  error?: string;
  isSignedOut?: boolean;
};

/** The sheet over Home. A tap moves the ring; the live sheet closes too. */
function SwitcherStory({
  anchor = STORY_SWITCHER_KILTER,
  gymBoards = STORY_SWITCHER_GYM,
  isGymLoading = false,
  ownBoards = STORY_SWITCHER_OWN,
  isLoadingOwn = false,
  hasMoreOwn = false,
  note,
  error,
  isSignedOut = false,
  onReady,
  onError,
}: Shown & StoryRenderControls) {
  const isPageStill = useStorySheetVisible();
  const [isVisible, setIsVisible] = useState(true);
  const [current, setCurrent] = useState(anchor);
  const boards = useMemo(
    () =>
      homeSwitcherBoards({
        anchor,
        currentUuid: current.uuid,
        currentAngle: current.angle,
        gymBoards: isGymLoading ? undefined : gymBoards,
        isGymLoading,
        ownBoards,
        rememberedAngles: NO_ANGLES,
      }),
    [anchor, current, gymBoards, isGymLoading, ownBoards],
  );
  const close = useCallback(() => setIsVisible(false), []);
  return (
    <>
      <HomeStory
        boardPill={anchor === STORY_SWITCHER_GARAGE ? PILL_GARAGE : PILL}
        state={isSignedOut ? 'signedOut' : 'empty'}
        onError={onError}
      />
      <HomeBoardSwitcherSheetView
        visible={isVisible && isPageStill}
        boards={boards}
        isLoadingOwn={isLoadingOwn}
        hasMoreOwn={hasMoreOwn}
        note={note ?? null}
        error={error ?? null}
        onSelect={setCurrent}
        onClose={close}
        onOpenPicker={noop}
        onSignIn={noop}
        onRetry={noop}
        onFullyDismissed={noop}
        onPresented={onReady}
      />
    </>
  );
}

const sheet = (name: string, shown: Shown = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  tab: 'home',
  readiness: 'explicit',
  render: (controls) => <SwitcherStory {...controls} {...shown} />,
});
const NONE: UserBoard[] = [];

const stories: StoryModule = {
  title: 'Home / Board sheet',
  stories: {
    default: sheet('Three boards at the gym, two elsewhere'),
    bigGym: sheet('More boards at the gym than fit, and long names', { gymBoards: STORY_SWITCHER_BIG_GYM }),
    shapes: sheet('Boards of different shapes, each shown whole', {
      anchor: STORY_SWITCHER_SHAPES[0],
      gymBoards: STORY_SWITCHER_SHAPES,
      ownBoards: STORY_SWITCHER_SHAPES,
    }),
    homeWall: sheet('On a board with no others at its gym: one list', {
      anchor: STORY_SWITCHER_GARAGE,
      gymBoards: NONE,
    }),
    manyBoards: sheet('Twenty boards elsewhere and more behind a tap, and a long gym name', {
      ownBoards: STORY_SWITCHER_MANY,
      hasMoreOwn: true,
    }),
    gymOnly: sheet('No boards outside the gym', { ownBoards: NONE }),
    onlyOne: sheet('One board and nothing else', {
      anchor: STORY_SWITCHER_GARAGE,
      gymBoards: NONE,
      ownBoards: NONE,
      note: { kind: 'onlyOne' },
    }),
    loading: sheet('Both lists are still being read', { isGymLoading: true, ownBoards: NONE, isLoadingOwn: true }),
    failed: sheet('The climber’s boards could not be read', { ownBoards: NONE, note: { kind: 'failed' } }),
    downloaded: sheet('No signal: the boards on this phone', {
      ownBoards: [STORY_SWITCHER_GARAGE],
      note: { kind: 'downloaded', notice: 'pickerNotice' },
    }),
    offline: sheet('No signal, and no boards on this phone', { ownBoards: NONE, note: { kind: 'offline' } }),
    switchFailed: sheet('A switch that failed', { error: "Couldn't move to Garage Tension. Try again." }),
    signedOut: sheet('Signed out', { ownBoards: NONE, note: { kind: 'signedOut' }, isSignedOut: true }),
  },
};
export default stories;
