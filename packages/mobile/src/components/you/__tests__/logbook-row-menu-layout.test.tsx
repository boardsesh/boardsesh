// @vitest-environment jsdom
// The hold menu hosts a Logbook row in a horizontal container on Android
// (`longPressBody` in AppMenu.android). A row that doesn't fill it shrinks to
// its content: the climb name gets no width and Delete shows behind it (#9008).
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { ViewStyle } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Yoga from 'yoga-layout';

const captured = vi.hoisted(() => ({ rowStyle: undefined as unknown, headerStyle: undefined as unknown }));

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFill: {} },
  View: ({ testID, style, children }: { testID?: string; style?: unknown; children?: ReactNode }) => {
    if (testID?.startsWith('logbook-entry-')) {
      captured.rowStyle = style;
    }
    return createElement('div', null, children);
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: { children?: ReactNode }) => createElement('div', null, children) },
  Extrapolation: { CLAMP: 'clamp' },
  interpolate: () => 0,
  runOnJS: (callback: unknown) => callback,
  useAnimatedReaction: () => {},
  useAnimatedStyle: () => ({}),
}));
vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
  useExclusiveGestures: () => ({}),
  useSimultaneousGestures: () => ({}),
  useTapGesture: () => ({}),
}));
vi.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  default: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../climb-actions/ClimbMenu', () => ({ ClimbMenu: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../../AppMenu', () => ({ AppMenu: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../../use-full-swipe', () => ({
  useFullSwipe: () => ({ gesture: {}, onOpened: () => {}, onClosed: () => {} }),
}));
vi.mock('../../use-swipe-arm', () => ({
  useSwipeArm: () => ({
    armedRef: { current: false },
    openSideRef: { current: null },
    arm: () => {},
    settle: () => {},
    disarm: () => {},
  }),
}));
vi.mock('../../use-swipe-direction-lock', () => ({ useSwipeDirectionLock: () => ({}) }));
vi.mock('../../PressableSurface', () => {
  const surface = ({ children, style }: { children?: ReactNode; style?: unknown }) => {
    captured.headerStyle = style;
    return createElement('div', null, children);
  };
  return { PressableSurface: surface, StaticPressableSurface: surface };
});
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../StatusPill', () => ({ StatusPill: () => null }));
vi.mock('../../../lib/haptics', () => ({
  hapticLight: () => {},
  hapticMedium: () => {},
  hapticSelection: () => {},
  hapticSuccess: () => {},
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    brandColors: { primaryFill: '#6D28D9' },
    systemColors: {},
    m3SurfaceContainers: { low: '#low' },
    variant: 'material',
  }),
}));

import { LogbookSwipeShell } from '../LogbookSwipeShell';
import { LogbookSessionHeaderView } from '../logbook-sessions/LogbookSessionHeaderView';

const HOST_WIDTH = 380;

function flattenStyle(style: unknown): ViewStyle {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  return style && typeof style === 'object' ? (style as ViewStyle) : {};
}

/** Lays the captured body out around a `flex: 1` name column and a 60pt grade column. */
function measureBody(style: unknown, hostDirection: 'row' | 'column') {
  const { flexGrow, flexShrink } = flattenStyle(style);
  const host = Yoga.Node.create();
  host.setWidth(HOST_WIDTH);
  host.setFlexDirection(hostDirection === 'row' ? Yoga.FLEX_DIRECTION_ROW : Yoga.FLEX_DIRECTION_COLUMN);
  const body = Yoga.Node.create();
  body.setFlexDirection(Yoga.FLEX_DIRECTION_ROW);
  body.setFlexGrow(flexGrow);
  body.setFlexShrink(flexShrink);
  const nameColumn = Yoga.Node.create();
  nameColumn.setFlex(1);
  nameColumn.setHeight(48);
  const gradeColumn = Yoga.Node.create();
  gradeColumn.setWidth(60);
  body.insertChild(nameColumn, 0);
  body.insertChild(gradeColumn, 1);
  host.insertChild(body, 0);
  try {
    host.calculateLayout(undefined, undefined, Yoga.DIRECTION_LTR);
    return {
      bodyWidth: body.getComputedWidth(),
      bodyHeight: body.getComputedHeight(),
      nameWidth: nameColumn.getComputedWidth(),
    };
  } finally {
    host.freeRecursive();
  }
}

const filled = { bodyWidth: HOST_WIDTH, bodyHeight: 48, nameWidth: HOST_WIDTH - 60 };

afterEach(cleanup);

describe('Logbook rows inside the hold menu', () => {
  it.each(['row', 'column'] as const)('a tick row fills a %s host and keeps its name column', (hostDirection) => {
    render(
      <LogbookSwipeShell
        ascent={{ uuid: 'tick-1' } as AscentFeedItem}
        menu={{
          rows: [],
          onSelectIndex: () => {},
          menuKey: 'climb',
          accessibilityActions: [],
          onAccessibilityAction: () => {},
        }}
        onActivate={() => {}}
        onDeleteRequest={() => {}}
        actionable
        accessibilityLabel="Sent Test Climb"
        rowStyle={{ flexDirection: 'row' }}
      >
        <span>Test Climb</span>
      </LogbookSwipeShell>,
    );
    expect(measureBody(captured.rowStyle, hostDirection)).toEqual(filled);
  });

  it.each(['row', 'column'] as const)('a session header fills a %s host', (hostDirection) => {
    render(
      <LogbookSessionHeaderView
        leading="Tuesday"
        leadingIsName={false}
        secondary={null}
        caption={null}
        gradeLabel="V5"
        gradeColor="#fff"
        liveLabel={null}
        openable
        pinned={false}
        stacked={false}
        accessibilityLabel="Tuesday"
        onPress={() => {}}
        menuActions={[{ label: 'Share' }]}
        onSelectMenuAction={() => {}}
      />,
    );
    expect(measureBody(captured.headerStyle, hostDirection)).toEqual(filled);
  });

  it('fills the pinned header on its target, so the ripple is not covered', () => {
    render(
      <LogbookSessionHeaderView
        leading="Tuesday"
        leadingIsName={false}
        secondary={null}
        caption={null}
        gradeLabel="V5"
        gradeColor="#fff"
        liveLabel={null}
        openable
        pinned
        stacked={false}
        accessibilityLabel="Tuesday"
        onPress={() => {}}
      />,
    );
    expect(flattenStyle(captured.headerStyle).backgroundColor).toBe('#low');
  });
});
