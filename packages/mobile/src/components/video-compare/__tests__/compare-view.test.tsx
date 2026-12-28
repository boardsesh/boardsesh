// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GhostPlacement } from '@boardsesh/video-compare';
import type { Comparison, ComparisonChange } from '../../../lib/video-compare/comparison';
import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';
import type { SharedBy } from '../use-share-comparison';

type Shared<Value> = { value: Value };
type Look = { placement: Shared<GhostPlacement>; strength: Shared<number> };
const { screenNow } = vi.hoisted(() => ({
  screenNow: { ghost: null as unknown, fade: null as unknown, said: [] as string[] },
}));

const { sharing } = vi.hoisted(() => ({
  sharing: { isAvailable: false, shown: null as unknown, fade: null as unknown },
}));

type HostProps = { children?: ReactNode };
vi.mock('react-native', () => ({
  View: function View({ children, onLayout }: HostProps & { onLayout?: (event: unknown) => void }) {
    useEffect(() => onLayout?.({ nativeEvent: { layout: { width: 400, height: 600 } } }), [onLayout]);
    return <div>{children}</div>;
  },
  Platform: { OS: 'ios', select: (choices: { default?: unknown }) => choices.default },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, absoluteFill: {} },
  AccessibilityInfo: { announceForAccessibility: (words: string) => screenNow.said.push(words) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('react-native-reanimated', async () => ({
  ...(await import('./fake-reanimated')).reanimated,
  // Read again on every look, like the real one.
  useDerivedValue: <Value,>(read: () => Value) => ({
    get value() {
      return read();
    },
  }),
}));
vi.mock('react-native-gesture-handler', () => {
  const chain: object = new Proxy({}, { get: () => () => chain });
  const gesture = () => chain;
  return {
    Gesture: {
      Pan: gesture,
      Pinch: gesture,
      Rotation: gesture,
      LongPress: gesture,
      Simultaneous: gesture,
    },
    GestureDetector: ({ children }: HostProps) => children,
  };
});
vi.mock('expo-video', async () => (await import('./fake-video')).expoVideo);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: HostProps) => <div>{children}</div> }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new' }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {}, hapticSuccess: () => {} }));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('react-i18next', () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join(' ')}` : key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../Text', () => ({ Text: ({ children }: HostProps) => <span>{children}</span> }));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock('../../SegmentedControl', () => ({ SegmentedControl: () => null }));
vi.mock('../CompareNotice', () => ({ CompareNotice: () => null }));
vi.mock('../CompareNames', () => ({
  CompareNames: ({ fade }: { fade: Shared<number> }) => {
    screenNow.fade = fade;
    return null;
  },
}));
vi.mock('../CompareControls', () => ({
  CompareControls: ({ deck, timeline }: { deck: { seek: (to: number) => void }; timeline: { dots: number[] } }) => (
    <button onClick={() => deck.seek(timeline.dots[0])}>go to the first dot</button>
  ),
}));
vi.mock('../CompareVideo', () => ({
  CompareVideo: ({
    ghost,
    actions = [],
    onAction,
  }: {
    ghost?: Look | null;
    actions?: { name: string; label: string }[];
    onAction?: (event: unknown) => void;
  }) => {
    if (ghost) {
      screenNow.ghost = ghost;
    }
    return actions.map(({ name, label }) => (
      <button key={name} onClick={() => onAction?.({ nativeEvent: { actionName: name } })}>
        {label}
      </button>
    ));
  },
}));
vi.mock('../LineUpStrips', () => ({
  LineUpStrips: ({ seek }: { seek: Record<'a' | 'b', (to: number) => void> }) => {
    const both = (a: number, b: number) => () => {
      seek.a(a);
      seek.b(b);
    };
    return (
      <>
        <button onClick={both(12, 15)}>stop both later</button>
        <button onClick={both(5, 7)}>stop both on the hold</button>
      </>
    );
  },
}));
vi.mock('../LineUpScrubber', () => ({ LineUpScrubber: () => null }));
vi.mock('../../BottomActionBar', () => ({
  BottomActionBar: ({ actions }: { actions: { title: string; disabled?: boolean; onPress: () => void }[] }) =>
    actions.map(({ title, disabled, onPress }) => (
      <button key={title} disabled={disabled} onClick={onPress}>
        {title}
      </button>
    )),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({
    trailing,
    trailingAccessory,
  }: {
    trailing: { label: string; onPress: () => void };
    trailingAccessory: ReactNode;
  }) => (
    <>
      {trailingAccessory}
      <button onClick={trailing.onPress}>{trailing.label}</button>
    </>
  ),
}));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) => (
    <button onClick={onPress}>{accessibilityLabel}</button>
  ),
}));
vi.mock('../CompareTopBar', () => ({
  CompareTopBar: ({ menu, share }: { menu: { label: string; onSelect: () => void }[]; share?: ReactNode }) => (
    <>
      {share}
      {menu.map(({ label, onSelect }) => (
        <button key={label} onClick={onSelect}>
          {label}
        </button>
      ))}
    </>
  ),
}));
vi.mock('../../../../modules/video-cut/src/pair', () => ({
  isPairExportAvailable: () => sharing.isAvailable,
  canSaveVideo: () => true,
}));
vi.mock('../CompareShareButton', () => ({
  CompareShareButton: ({ onPick }: { onPick: (destination: 'photos', by: SharedBy) => void }) => (
    <button onClick={() => onPick('photos', { handle: null, name: null })}>share</button>
  ),
}));
vi.mock('../use-share-comparison', () => ({
  useShareComparison: ({ shown, fade }: { shown: { current: unknown }; fade: Shared<number> }) => {
    const [making, setMaking] = useState<object | null>(null);
    return {
      making,
      pick: () => {
        sharing.shown = shown.current;
        sharing.fade = fade.value;
        setMaking({});
      },
      stop: () => setMaking(null),
    };
  },
}));
vi.mock('../SharingPage', () => ({
  SharingPage: ({ onCancel }: { onCancel: () => void }) => <button onClick={onCancel}>stop making</button>,
}));

import { CompareView } from '../CompareView';
import { becomes, players } from './fake-video';

const NAMES = { a: 'You', b: '@samclimbs' };
const SOURCES = { a: 'mine.mov', b: 'theirs.mp4' };
const NO_ACTIONS: [] = [];
const PLACED: GhostPlacement = { x: 0.2, y: 0.1, scale: 1.2, turn: 5 };
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const ghost = () => screenNow.ghost as Look;

/** The view with its changes kept, as the screen around it does. */
function show(first: Comparison) {
  const kept = { now: first };
  function Kept() {
    const [now, setNow] = useState(first);
    kept.now = now;
    const change = useCallback(
      ({ videos, ...rest }: ComparisonChange) =>
        setNow((last) => ({ ...last, ...rest, videos: { ...last.videos, ...videos } })),
      [],
    );
    return (
      <CompareView
        title="Proud Mary"
        subtitle={null}
        onClose={() => {}}
        comparison={now}
        sources={SOURCES}
        names={NAMES}
        onChange={change}
        actions={NO_ACTIONS}
      />
    );
  }
  render(<Kept />);
  becomes('mine.mov', 'readyToPlay');
  becomes('theirs.mp4', 'readyToPlay');
  return kept;
}
const asGhost = () => comparison({ mode: 'ghost', moves: [{ id: 'hold', at: { a: 5, b: 7 }, ghost: PLACED }] });

beforeEach(() => {
  players.length = 0;
  Object.assign(screenNow, { ghost: null, fade: null, said: [] });
  Object.assign(sharing, { isAvailable: false, shown: null, fade: null });
});
afterEach(cleanup);

describe('CompareView', () => {
  it('keeps the ghost and what is under it in sight while it is being placed', () => {
    show(asGhost());
    const fade = screenNow.fade as Shared<number>;
    for (const [shown, placing] of [
      [0, 0.35],
      [0.5, 0.5],
      [1, 0.7],
    ]) {
      fade.value = shown;
      expect(ghost().strength.value).toBe(shown);
      press('lineUp.start');
      expect(ghost().strength.value).toBe(placing);
      press('stop both later');
      press('actions.done');
      press('go to the first dot');
      expect(ghost().strength.value).toBe(shown);
    }
  });

  it('changes between split and ghost while lining up, with an unsaved match and its ghost kept', () => {
    const kept = show({ ...asGhost(), mode: 'split' });
    press('lineUp.start');
    press('stop both later');
    expect(screen.queryByRole('button', { name: 'lineUp.nudge.right' })).toBeNull();
    press('lineUp.toGhost');
    expect(kept.now.mode).toBe('ghost');
    press('lineUp.nudge.right');
    press('lineUp.toSplit');
    expect(kept.now.mode).toBe('split');
    press('lineUp.here');
    expect(kept.now.moves[1]).toMatchObject({ at: { a: 12, b: 15 }, ghost: { ...PLACED, x: PLACED.x + 0.01 } });
  });

  it('saves a ghost that was only moved with the buttons for screen readers', () => {
    const kept = show(asGhost());
    expect(screen.queryByRole('button', { name: 'lineUp.nudge.right' })).toBeNull();
    press('lineUp.start');
    press('lineUp.nudge.right');
    // Moving the videos after that leaves it where it was put.
    press('stop both later');
    press('lineUp.here');
    expect(kept.now.moves).toMatchObject([
      { id: 'hold', ghost: PLACED },
      { id: 'new', at: { a: 12, b: 15 }, ghost: { ...PLACED, x: PLACED.x + 0.01 } },
    ]);
  });

  it('says when a move is in the way, replaces it, and brings it back', () => {
    const kept = show(asGhost());
    press('lineUp.start');
    press('stop both on the hold');
    expect(screenNow.said.at(-1)).toBe('lineUp.clash 1');
    press('lineUp.replace 1');
    expect(screenNow.said.at(-1)).toBe('lineUp.didReplace 1');
    expect(kept.now.moves).toEqual([{ id: 'new', at: { a: 5, b: 7 }, ghost: PLACED }]);
    press('lineUp.undo');
    expect(kept.now.moves).toMatchObject([{ id: 'hold' }]);
    press('stop both later');
    press('actions.done');
    expect(screenNow.said.at(-1)).toBe('lineUp.onMoves 2');
    expect(kept.now.moves).toHaveLength(2);
  });

  it('turns every ghost over with the video under it, and leaves them alone for the ghost itself', () => {
    const kept = show(asGhost());
    press('compare.flipYours');
    expect(kept.now.moves[0].ghost).toEqual(PLACED);
    press('compare.flip @samclimbs');
    expect(kept.now.moves[0].ghost).toEqual({ ...PLACED, x: -PLACED.x, turn: -PLACED.turn });
    expect(ghost().placement.value.x).toBe(-PLACED.x);
  });

  it('offers no Undo for the only move after its ghost would come back the wrong way round', () => {
    const kept = show(asGhost());
    press('go to the first dot');
    becomes('mine.mov', 'readyToPlay');
    press('lineUp.remove');
    expect(kept.now.moves).toEqual([]);
    expect(screenNow.said.at(-1)).toBe('lineUp.removed');
    expect(screen.getByRole('button', { name: 'lineUp.undo' })).toBeTruthy();
    press('compare.flip @samclimbs');
    expect(screen.queryByRole('button', { name: 'lineUp.undo' })).toBeNull();
    // Flipped back, it fits again.
    press('compare.flip @samclimbs');
    press('lineUp.undo');
    expect(kept.now.moves[0].ghost).toEqual(PLACED);
  });
});

describe('sharing from the view', () => {
  it('is not there on a build that cannot make the video, nor while moves are lined up', () => {
    show(asGhost());
    expect(screen.queryByRole('button', { name: 'share' })).toBeNull();
    cleanup();
    sharing.isAvailable = true;
    show(asGhost());
    expect(screen.queryByRole('button', { name: 'share' })).not.toBeNull();
    press('lineUp.start');
    expect(screen.queryByRole('button', { name: 'share' })).toBeNull();
  });

  it('gives what is on screen, lets go of both videos and brings them back', () => {
    sharing.isAvailable = true;
    show(asGhost());
    const shown = screenNow.fade as Shared<number>;
    shown.value = 0.3;
    press('share');
    expect(sharing.fade).toBe(0.3);
    expect(sharing.shown).toMatchObject({ moves: [{ id: 'hold' }], timeline: { dots: [7] } });
    expect(screen.queryByRole('button', { name: 'go to the first dot' })).toBeNull();
    press('stop making');
    expect(screen.queryByRole('button', { name: 'go to the first dot' })).not.toBeNull();
    expect((screenNow.fade as Shared<number>).value).toBe(0.3);
  });
});
