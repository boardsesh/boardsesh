// @vitest-environment jsdom
vi.mock('../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
// #5099 — a queue can legitimately hold climbs from more than one board:
// `decideAdd`'s "add anyway", a party peer on another wall, or a board switch
// that leaves the whole queue behind. Each row's thumbnail has to be drawn on
// the board its own climb belongs to; the queue's board is only the fallback.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, useRef, type ReactNode } from 'react';
import type { ClimbQueueItem } from '@boardsesh/queue';
import type { QueueItemRowBoard, QueueItemRowProps } from '../QueueItemRow';

type BoardProps = { boardName?: string; layoutId?: number; sizeId?: number; setIds?: string; angle?: number };
const recorded = vi.hoisted(() => ({ rows: [] as BoardProps[], menuTarget: null as unknown }));

vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ fontScale: 1, width: 390 }),
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children, accessibilityLabel }: { children?: ReactNode; accessibilityLabel?: string }) =>
    createElement('div', { 'aria-label': accessibilityLabel }, children),
  Pressable: ({ children }: { children?: ReactNode }) => createElement('button', null, children),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: Record<string, unknown>) => styles,
    hairlineWidth: 1,
  },
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: { children?: ReactNode }) => createElement('div', null, children) },
  useAnimatedStyle: (fn: () => unknown) => fn(),
  useSharedValue: (initial: unknown) => {
    const ref = useRef({ value: initial });
    return ref.current;
  },
  withSpring: (value: unknown) => value,
  withTiming: (value: unknown) => value,
  runOnJS: (fn: unknown) => fn,
}));
vi.mock('react-native-gesture-handler', () => {
  const proxy: Record<string, unknown> = new Proxy({}, { get: () => () => proxy }) as unknown as Record<
    string,
    unknown
  >;
  return {
    GestureDetector: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
    Gesture: { Pan: () => proxy, Tap: () => proxy, LongPress: () => proxy, Exclusive: () => ({}) },
  };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    systemColors: {
      secondaryBackground: '#fff',
      separator: '#ccc',
      secondaryLabel: 'secondaryLabel',
      tertiaryLabel: 'tertiaryLabel',
      error: 'systemRed',
    },
    brandColors: { primary: '#6D28D9', success: '#0a0', error: '#a00' },
  }),
}));
vi.mock('../../lib/haptics', () => ({ hapticSelection: vi.fn(), hapticMedium: vi.fn() }));
vi.mock('../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children) }));
vi.mock('../Icon', () => ({ Icon: () => createElement('span', { 'data-icon': 'true' }) }));
vi.mock('../ClimbListItemContent', () => ({
  ClimbListItemContent: (props: BoardProps) => {
    recorded.rows.push(props);
    return createElement('span');
  },
}));
vi.mock('../ClimbListThumbnail', () => ({}));
vi.mock('../board-presence/BoardDriverAvatar', () => ({ BoardDriverAvatar: () => createElement('span') }));
vi.mock('../../theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  spacing: { 1: 4, 2: 8, 3: 12 },
}));
vi.mock('../../theme/animations', () => ({ springs: { interactive: {} } }));
vi.mock('../play-drawer/queue-drag-math', () => ({ rowReorderShift: () => 0 }));
vi.mock('../climb-actions/ClimbActionsMenu', () => ({
  ClimbMenu: ({ children }: { children?: ReactNode }) => children,
  useClimbMenu: (target: unknown) => {
    recorded.menuTarget = target;
    return { rows: [], menuKey: 'none', accessibilityActions: [], onAccessibilityAction: () => {} };
  },
}));

const { QueueItemRow } = await import('../QueueItemRow');

// The queue is bound to the Kilter Original 12x12.
const queueBoard: QueueItemRowBoard = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };

function makeItem(uuid: string, climb: Record<string, unknown>): ClimbQueueItem {
  return { uuid, climb: { uuid: `climb-${uuid}`, name: uuid, frames: 'p1145r15', ...climb } } as ClimbQueueItem;
}

function renderRow(item: ClimbQueueItem, swipeSkip?: QueueItemRowProps['swipeSkip'], isEditMode = false) {
  return render(
    createElement(QueueItemRow, {
      item,
      position: 1,
      swipeSkip,
      isEditMode,
      board: queueBoard,
      isCurrentClimb: false,
      onPress: vi.fn(),
      onRemove: vi.fn(),
      onOpenActions: (queueItem) => ({
        climb: queueItem.climb,
        boardConfig: queueBoard,
        queueItemUuid: queueItem.uuid,
      }),
    }),
  );
}

beforeEach(() => {
  recorded.rows = [];
  vi.clearAllMocks();
});

describe('Up next swipe labels', () => {
  it.each([
    ['list', 'mobile.queue.skipList', false],
    ['incompatible', 'mobile.queue.skipBoard', true],
  ] as const)('shows and announces %s while preserving the queue position', (reason, label, edit) => {
    const { getByLabelText } = renderRow(makeItem('Ada', {}), reason, edit);
    expect(recorded.rows.at(-1)).toMatchObject({ primarySubtitleOverride: label });
    expect(getByLabelText(`Ada, mobile.queue.positionLabel, ${label}`)).toBeTruthy();
  });
});

describe('QueueItemRow board resolution (#5099)', () => {
  it('draws a Homewall row on the Homewall while the queue sits on the 12x12', () => {
    renderRow(makeItem('homewall', { boardType: 'kilter', layoutId: 8, angle: 30 }));

    const row = recorded.rows.at(-1);
    expect(row?.layoutId).toBe(8);
    expect(row?.sizeId).not.toBe(queueBoard.sizeId);
    // The angle its grade was baked at, not the wall the queue is bound to.
    expect(row?.angle).toBe(30);
    expect(recorded.menuTarget).toMatchObject({ queueItemUuid: 'homewall', boardConfig: { layoutId: 8, angle: 30 } });
  });

  it('leaves a row from the queue board on the queue board', () => {
    renderRow(makeItem('twelve', { boardType: 'kilter', layoutId: 1, angle: 40 }));

    expect(recorded.rows.at(-1)).toMatchObject({
      boardName: queueBoard.boardName,
      layoutId: queueBoard.layoutId,
      sizeId: queueBoard.sizeId,
      setIds: queueBoard.setIds,
      angle: queueBoard.angle,
    });
  });

  it('falls back to the queue board for a row that carries no board metadata', () => {
    // Older queue items and party-synced climbs from before the metadata
    // round-trip. These render fine today and must keep rendering.
    renderRow(makeItem('legacy', {}));

    expect(recorded.rows.at(-1)).toMatchObject({
      boardName: queueBoard.boardName,
      layoutId: queueBoard.layoutId,
      sizeId: queueBoard.sizeId,
    });
  });
});
