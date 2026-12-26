vi.mock('../../AccessibleBottomSheetTextInput', async () => {
  const { BottomSheetTextInput } = await import('@expo/ui/community/bottom-sheet');
  return { AccessibleBottomSheetTextInput: BottomSheetTextInput };
});
import { fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { vi } from 'vitest';
import type { AscentFeedItem, UpdateTickInput } from '@boardsesh/graphql/operations';

vi.mock('../TickBoardPicker', () => ({
  TickBoardPicker: ({
    onSelect,
    onBack,
  }: {
    onSelect: (board: { uuid: string; name: string } | null) => void;
    onBack: () => void;
  }) =>
    createElement(
      'div',
      null,
      createElement('button', { onClick: () => onSelect(null) }, 'Choose None'),
      createElement(
        'button',
        { onClick: () => onSelect({ uuid: 'homewall-uuid', name: 'Homewall' }) },
        'Choose Homewall',
      ),
      createElement('button', { onClick: onBack }, 'Back to edit'),
    ),
}));

const mutations = vi.hoisted(() => ({
  updateMutate: vi.fn(),
  deleteMutate: vi.fn(),
}));

const pickerSelections = vi.hoisted(() => ({
  date: new Date(2026, 0, 9, 0, 0, 0, 0),
  time: new Date(2026, 0, 9, 20, 15, 0, 0),
}));

const nativePlatform = vi.hoisted(() => ({ OS: 'ios' as 'ios' | 'android' }));
const sheetProps = vi.hoisted(() => ({ androidContentSized: undefined as boolean | undefined }));
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
const spray = vi.hoisted(() => ({
  movable: false,
  detail: null as { uuid: string; angle: number; ascensionist_count: number; difficulty: string } | null,
}));

const dateTimePickerAndroid = vi.hoisted(() => ({
  open: vi.fn(
    ({ mode, onChange }: { mode: 'date' | 'time'; onChange: (event: { type: 'set' }, selectedDate?: Date) => void }) =>
      onChange({ type: 'set' }, mode === 'date' ? pickerSelections.date : pickerSelections.time),
  ),
}));

vi.mock('react-native', () => ({
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  ScrollView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    disabled,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
    disabled?: boolean;
  }) => createElement('button', { 'aria-label': accessibilityLabel, disabled, onClick: () => onPress?.() }, children),
  Alert: { alert: vi.fn() },
  Platform: nativePlatform,
  PlatformColor: (name: string) => name,
  DynamicColorIOS: ({ light }: { light: string }) => light,
  StyleSheet: {
    create: (styles: Record<string, unknown>) => styles,
    flatten: (style: unknown) => style,
    hairlineWidth: 1,
  },
  // The tick rows read the OS text scale to decide whether to stack. Held at 1
  // so the two-seam layout is what these tests exercise.
  useWindowDimensions: () => ({ width: 393, height: 852, scale: 3, fontScale: 1 }),
}));

vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetTextInput: ({
    value,
    onChangeText,
    placeholder,
    accessibilityLabel,
  }: {
    value: string;
    onChangeText: (value: string) => void;
    placeholder?: string;
    accessibilityLabel?: string;
  }) =>
    createElement('textarea', {
      placeholder,
      'aria-label': accessibilityLabel,
      value,
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
    }),
}));

vi.mock('@react-native-community/datetimepicker', () => ({
  default: ({ mode, onChange }: { mode: 'date' | 'time'; onChange: (event: unknown, selectedDate?: Date) => void }) =>
    createElement(
      'button',
      {
        'data-testid': `picker-${mode}`,
        onClick: () => onChange({ type: 'set' }, mode === 'date' ? pickerSelections.date : pickerSelections.time),
      },
      mode,
    ),
  DateTimePickerAndroid: dateTimePickerAndroid,
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@boardsesh/board-react', () => ({
  useEffectiveClimbStats: (...args: unknown[]) => args[4],
  useUpdateTick: () => ({ mutate: mutations.updateMutate, isPending: false }),
  useDeleteTick: () => ({ mutate: mutations.deleteMutate, isPending: false }),
}));
export const dialog = {
  questions: [] as { message: string }[],
  /** How many videos the server says are on each log. */
  videos: async (_uuids: readonly string[]): Promise<ReadonlyMap<string, number>> => new Map(),
  refreshed: 0,
};
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => (question: { message: string }) => {
    dialog.questions.push(question);
    return Promise.resolve(true);
  },
}));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => 'the client' }));
vi.mock('../../../lib/climb-videos/video-lists', () => ({ refreshVideoLists: () => (dialog.refreshed += 1) }));
vi.mock('../../climb-videos/use-videos-on-logs', () => ({
  useVideosOnLogs: () => (uuids: readonly string[]) => dialog.videos(uuids),
}));
vi.mock('../../Sheet', () => ({
  Sheet: ({
    children,
    header,
    footer,
    androidContentSized,
  }: {
    children?: ReactNode;
    header?: ReactNode;
    footer?: ReactNode;
    androidContentSized?: boolean;
  }) => {
    sheetProps.androidContentSized = androidContentSized;
    return createElement('div', null, header, children, footer);
  },
}));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) =>
    createElement('button', { disabled, onClick: onPress }, title),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Icon', () => ({ Icon: () => createElement('span') }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    accessibilityLabel,
    disabled,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
    disabled?: boolean;
  }) => createElement('button', { 'aria-label': accessibilityLabel, disabled, onClick: () => onPress?.() }, children),
}));
vi.mock('../../StarRating', () => ({
  StarRating: ({ onChange }: { onChange: (rating: number) => void }) =>
    createElement('button', { onClick: () => onChange(0) }, 'Clear stars'),
}));
vi.mock('../../SegmentedControl', () => ({
  SegmentedControl: ({
    options,
    onSelect,
  }: {
    options: Array<{ key: string; label: string }>;
    onSelect: (key: string) => void;
  }) =>
    createElement(
      'div',
      null,
      ...options.map((option) =>
        createElement(
          'button',
          { key: option.key, 'data-testid': `status-${option.key}`, onClick: () => onSelect(option.key) },
          option.label,
        ),
      ),
    ),
}));
vi.mock('../../GlassSurface', () => ({ GlassSurface: () => null }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('react-native-gesture-handler', () => ({
  ScrollView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../tick', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../tick')>();
  return {
    ...actual,
    // Exercise a destination change while keeping the fixed-wall rule intact.
    shouldShowAngleRow: (boardName: string, angles: number[]) =>
      spray.movable || actual.shouldShowAngleRow(boardName, angles),
  };
});
vi.mock('@boardsesh/board-config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/board-config')>();
  return {
    ...actual,
    ANGLES: { kilter: [25, 30, 40, 45], tension: [25, 30, 40, 45] },
  };
});
vi.mock('../../play-drawer/AngleSlider', () => ({
  AngleSlider: ({ angles, onChange }: { angles: number[]; value: number; onChange: (angle: number) => void }) =>
    createElement(
      'div',
      null,
      ...angles.map((angle) =>
        createElement(
          'button',
          { key: angle, 'data-testid': `angle-option-${angle}`, onClick: () => onChange(angle) },
          `${angle}°`,
        ),
      ),
    ),
}));
vi.mock('../../tick/AngleGlyph', () => ({ AngleGlyph: () => null }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useGrades: () => ({
    data: [
      { difficultyId: 18, name: '6b/V4' },
      { difficultyId: 20, name: '6c/V5' },
    ],
  }),
  useClimb: (variables: { angle: number } | null) => ({
    data: variables?.angle === spray.detail?.angle ? spray.detail : null,
  }),
}));
vi.mock('../../../lib/haptics', () => ({
  hapticSuccess: vi.fn(),
  hapticError: vi.fn(),
  hapticSelection: vi.fn(),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    colorScheme: 'light',
    variant: 'liquidGlass',
    m3: { outline: '#ddd' },
    systemColors: {
      fill: '#eee',
      label: '#111',
      secondaryLabel: '#666',
      tertiaryLabel: '#999',
      separator: '#ddd',
      secondaryBackground: '#fff',
    },
    brandColors: {
      primary: '#6D28D9',
      primaryFill: '#6D28D9',
      onPrimary: '#FFFFFF',
      warning: '#B45309',
      error: '#C81E1E',
    },
    spacing: new Proxy({}, { get: () => 0 }),
    borderRadius: new Proxy({}, { get: () => 0 }),
    opacity: { disabled: 0.4 },
    textStyles: { subheadline: {} },
  }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => toast }));
vi.mock('../../../theme/tokens', () => ({
  spacing: new Proxy({}, { get: () => 0 }),
  borderRadius: new Proxy({}, { get: () => 0 }),
}));

vi.mock('../../privacy/ContentAudienceControl', () => ({ ContentAudienceControl: () => null }));

import { LogbookEditSheet } from '../LogbookEditSheet';

export function makeAscent(overrides: Partial<AscentFeedItem> = {}): AscentFeedItem {
  return {
    uuid: 'tick-1',
    climbUuid: 'climb-1',
    climbName: 'Moon Patrol',
    setterUsername: null,
    boardType: 'kilter',
    boardId: null,
    boardDisplayName: null,
    layoutId: 1,
    angle: 40,
    isMirror: false,
    status: 'send',
    attemptCount: 3,
    quality: 4,
    difficulty: 20,
    difficultyName: 'V5',
    consensusDifficulty: 20,
    consensusDifficultyName: 'V5',
    boardseshDifficulty: null,
    boardseshConfidence: null,
    qualityAverage: null,
    isBenchmark: false,
    isNoMatch: false,
    comment: '',
    climbedAt: new Date(2026, 0, 8, 10, 5, 0, 0).toISOString(),
    frames: null,
    hasBetaVideo: null,
    ...overrides,
  };
}

export function renderSheet(ascent = makeAscent(), gradeRequired = false) {
  const sheetRef = { current: null };
  const onClose = vi.fn();
  const sheet = (entry: AscentFeedItem) =>
    createElement(LogbookEditSheet, { sheetRef, ascent: entry, onClose, gradeRequired });
  const { rerender } = render(sheet(ascent));
  return { rerender: (entry: AscentFeedItem) => rerender(sheet(entry)) };
}

export function save() {
  fireEvent.click(screen.getByText('mobile.tick.save'));
}

export function firstUpdateVariables(): { uuid: string; input: UpdateTickInput } {
  const [variables] = mutations.updateMutate.mock.calls[0] as [{ uuid: string; input: UpdateTickInput }, unknown];
  return variables;
}

export { dateTimePickerAndroid, mutations, nativePlatform, pickerSelections, sheetProps, spray, toast };
