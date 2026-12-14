import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { StorySurface, StoryVariant } from '../../dev/stories/StoryCanvas';
import type { StoryModule } from '../../dev/stories/types';
import { spacing } from '../../theme/tokens';
import type { DriveStartOutcome } from './use-wall-control';
import type { WallGlowInput } from './use-wall-glow';
import { WallControlButton, type WallSwipePreview } from './WallControlButton';
import { resolveWallControl, type WallControlModel, type WallControlState, type WallHolder } from './wall-control';

// Swipe left to drive (#7113): the wall button's hints (‹‹ chevrons, the flat
// peek), flat progress mid-drag, the driving frost it lands on, and a
// crewmate's view of it. Pure inputs, like the wall button stories in
// CrewBrowse.stories. `try-it` is live: swipe it left to drive, tap to stop.

const noop = () => {};
const offered = (): DriveStartOutcome => 'unavailable';

/**
 * A climb's lit holds in Kilter's role colours. The board's top lands at the
 * button's trailing edge, so the top holds mix colours while driving.
 */
const GLOW: WallGlowInput = {
  key: 'drive-mode-story',
  holds: [
    { x: 30, y: 8, color: '#FF00FF' },
    { x: 75, y: 16, color: '#4DF5FD' },
    { x: 50, y: 30, color: '#FFA500' },
    { x: 25, y: 55, color: '#4DF5FD' },
    { x: 70, y: 75, color: '#FFA500' },
    { x: 40, y: 100, color: '#4DF5FD' },
    { x: 65, y: 125, color: '#00DD00' },
    { x: 25, y: 140, color: '#00DD00' },
  ],
  boardWidth: 100,
  boardHeight: 150,
};
/** Driving without hold geometry falls back to flat live amber. */
const NO_HOLDS: WallGlowInput = { ...GLOW, key: 'drive-mode-story-empty', holds: [] };

/** The model the player would build for one state, with the crewmate named. */
function storyModel(
  state: WallControlState,
  holder: WallHolder,
  { crewName = 'Sam', driveMode = 'off' }: { crewName?: string; driveMode?: 'off' | 'arming' | 'live' } = {},
): WallControlModel {
  const selfHolds = holder === 'self';
  const resolvePressAction = () => {
    if (state === 'connect') {
      return 'connect' as const;
    }
    if (state === 'crew') {
      return 'relay' as const;
    }
    if (selfHolds) {
      return 'disconnect' as const;
    }
    return 'noop' as const;
  };
  return resolveWallControl({
    commitButton: state === 'put_on_wall' ? 'putOnWall' : null,
    pressAction: resolvePressAction(),
    // A crewmate's face and name show only while their link is authoritative.
    holderIsAuthoritative: holder === 'crew',
    localConnected: selfHolds,
    pending: driveMode === 'arming' && state === 'connect',
    displayedLit: state === 'lit',
    offWall: false,
    wallHeldLocally: false,
    holderIsSelfAccount: false,
    selfFace: { name: 'You', avatarUrl: null },
    crewFace: { name: crewName, avatarUrl: null },
    confirmArmed: false,
    commitLabel: 'putOnWall',
    otherClimbLit: false,
    writing: false,
    // In a crew: swipes browse until the climber drives.
    navigationCommits: false,
    driveMode,
  });
}

type Variant = {
  label: string;
  model: WallControlModel;
  preview?: WallSwipePreview;
  glow?: WallGlowInput;
  /** The swipe offered (the flag on). */
  swipe?: boolean;
};

const PUT_ON_WALL = storyModel('put_on_wall', null);
const PUT_ON_SAMS_BOARD = storyModel('put_on_wall', 'crew');
const CONNECT = storyModel('connect', null);
const DISCONNECT = storyModel('lit', 'self');

const HINTS: readonly Variant[] = [
  { label: 'Flag off: no swipe, no hint', model: PUT_ON_WALL, swipe: false },
  { label: 'A, chevrons: Put on board', model: PUT_ON_WALL, preview: {} },
  { label: 'A+B, the peek mid-play: Put on board', model: PUT_ON_WALL, preview: { peek: true } },
  // Sam's phone holds his board: no swipe on it by design, Put on board relays to him.
  { label: "Sam's board: no swipe", model: PUT_ON_SAMS_BOARD, preview: { peek: true } },
  { label: 'A+B with no link', model: CONNECT, preview: { peek: true } },
  { label: 'A on Disconnect board (you hold it, not driving)', model: DISCONNECT, preview: {} },
];

// Browsing and relay controls stay plain. The no-lights control supplies no glow.
const BROWSING_ACTIONS: readonly Variant[] = [
  { label: 'Connect board, not driving', model: CONNECT, swipe: false },
  { label: 'Disconnect board, you hold it without driving', model: DISCONNECT, swipe: false },
  { label: 'Re-light board, connected but dark', model: storyModel('dark', 'self'), swipe: false },
  { label: 'Send to Sam, relayed LED control', model: storyModel('crew', 'crew'), swipe: false },
  {
    label: 'Your climb · no lights keeps its colours',
    model: { ...DISCONNECT, state: 'release_wall', tapAction: 'release_wall', labelKey: 'releaseWall', driving: false },
    glow: NO_HOLDS,
    swipe: false,
  },
];

const DRAG: readonly Variant[] = [
  { label: 'Dragged 30%: flat amber progress', model: PUT_ON_WALL, preview: { progress: 0.3 } },
  { label: 'Dragged 70%: let go lights every climb', model: PUT_ON_WALL, preview: { progress: 0.7 } },
];

const DRIVING: readonly Variant[] = [
  { label: 'You are driving: every climb lights', model: storyModel('lit', 'self', { driveMode: 'live' }) },
  {
    label: 'Driving without hold geometry: flat amber',
    model: storyModel('lit', 'self', { driveMode: 'live' }),
    glow: NO_HOLDS,
  },
  { label: "Your crewmate's view while Liz drives", model: storyModel('crew', 'crew', { crewName: 'Liz' }) },
];

function VariantStack({ variants, compact = false }: { variants: readonly Variant[]; compact?: boolean }) {
  return (
    <View style={styles.stack}>
      {variants.map(({ label, model, preview, glow = GLOW, swipe = true }) => (
        <StoryVariant key={label} label={label}>
          <StorySurface>
            <View style={compact ? styles.compactRow : styles.buttonRow}>
              <WallControlButton
                model={model}
                compact={compact}
                glow={glow}
                swipePreview={preview}
                onSwipe={swipe ? offered : undefined}
                onPress={noop}
                onLongPress={noop}
              />
            </View>
          </StorySurface>
        </StoryVariant>
      ))}
    </View>
  );
}

/** A second climb, so the moving frost has somewhere to change to. */
const GLOW_NEXT: WallGlowInput = {
  key: 'drive-mode-story-next',
  holds: [
    { x: 60, y: 10, color: '#FF00FF' },
    { x: 20, y: 28, color: '#00DD00' },
    { x: 80, y: 45, color: '#4DF5FD' },
    { x: 45, y: 62, color: '#FFA500' },
    { x: 15, y: 90, color: '#FF00FF' },
    { x: 85, y: 105, color: '#4DF5FD' },
    { x: 50, y: 128, color: '#00DD00' },
    { x: 30, y: 145, color: '#FFA500' },
  ],
  boardWidth: 100,
  boardHeight: 150,
};

/**
 * Driving, with Next every 2.5 s: the lights breathe, then change climbs. With
 * no board here, the frost runs its own release: the old lights go out, the
 * next climb's fill in from the right edge.
 */
function MovingFrost() {
  const [next, setNext] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => setNext((current) => !current), 2500);
    return () => clearInterval(timer);
  }, []);
  const model = useMemo(() => storyModel('lit', 'self', { driveMode: 'live' }), []);
  return (
    <StoryVariant label="Driving, Next every 2.5 s (still on Android, older binaries and Reduce Motion)">
      <StorySurface>
        <View style={styles.buttonRow}>
          <WallControlButton model={model} glow={next ? GLOW_NEXT : GLOW} onPress={noop} onLongPress={noop} />
        </View>
      </StorySurface>
    </StoryVariant>
  );
}

/** Arming lasts this long before the story's drive goes live, like a quick connect. */
const STORY_ARMING_MS = 700;

/** A live button: swipe it left to drive, tap the frost to stop. */
function TryIt() {
  const [phase, setPhase] = useState<'off' | 'arming' | 'live'>('off');
  useEffect(() => {
    if (phase !== 'arming') {
      return undefined;
    }
    const timer = setTimeout(() => setPhase('live'), STORY_ARMING_MS);
    return () => clearTimeout(timer);
  }, [phase]);
  const model = useMemo(
    () =>
      phase === 'live'
        ? storyModel('lit', 'self', { driveMode: 'live' })
        : storyModel('put_on_wall', null, { driveMode: phase }),
    [phase],
  );
  const swipe = useCallback((): DriveStartOutcome => {
    setPhase('arming');
    return 'started';
  }, []);
  const press = useCallback(() => setPhase((current) => (current === 'live' ? 'off' : current)), []);
  return (
    <StoryVariant label="Swipe left to drive; tap the frost to stop">
      <StorySurface>
        <View style={styles.buttonRow}>
          <WallControlButton model={model} glow={GLOW} onSwipe={swipe} onPress={press} onLongPress={noop} />
        </View>
      </StorySurface>
    </StoryVariant>
  );
}

const stories: StoryModule = {
  title: 'Play drawer / Swipe to drive',
  stories: {
    frostActions: {
      name: 'Plain browsing, relay and no-lights controls',
      render: () => <VariantStack variants={BROWSING_ACTIONS} />,
    },
    hints: {
      name: 'Swipe hints: chevrons (A) and the flat peek (B)',
      render: () => <VariantStack variants={HINTS} />,
    },
    drag: {
      name: 'Mid-swipe: flat progress from the trailing edge',
      render: () => <VariantStack variants={DRAG} />,
    },
    driving: {
      name: 'Driving, and the crewmate watching',
      render: () => <VariantStack variants={DRIVING} />,
    },
    workout: {
      name: "The workout's narrower button: chevrons, peek and a drag",
      render: () => <VariantStack compact variants={[HINTS[1], HINTS[2], DRAG[1]]} />,
    },
    movingFrost: {
      name: 'Driving: the frost breathes and changes climbs on Next',
      render: () => <MovingFrost />,
    },
    tryIt: {
      name: 'Try it: swipe the button',
      render: () => <TryIt />,
    },
  },
};

export default stories;

const styles = StyleSheet.create({
  stack: {
    gap: spacing[5],
  },
  // The width of a 375pt phone's row, so the stories show the real fit.
  buttonRow: {
    flexDirection: 'row',
    width: 343,
  },
  // Between ⏮ and ⏭ in a workout's top row on a 375pt phone.
  compactRow: {
    flexDirection: 'row',
    width: 239,
  },
});
