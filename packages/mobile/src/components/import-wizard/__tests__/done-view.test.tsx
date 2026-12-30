// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';

type Container = { children?: ReactNode };
type RowProps = { title: string; onPress: () => void; testID: string };
vi.mock('react-native', () => ({
  View: ({ children }: Container) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) => <>{ListHeaderComponent}</>,
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' ') };
  return { useTranslation: () => words };
});
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ title, onPress, testID }: RowProps) => (
    <button data-testid={testID} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../InsetGroupedList', () => ({ InsetGroupedList: ({ children }: Container) => <>{children}</> }));
vi.mock('../../NavigationChevron', () => ({ NavigationChevron: () => null }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress, testID }: Container & RowProps) => (
    <button data-testid={testID} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: () => null }));
vi.mock('../../attempts/AttemptStill', () => ({ AttemptStill: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <p>{children}</p> }));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock('../FiledRow', () => ({ FiledClimbRow: () => null, FiledVideoRow: () => null }));

import { DoneView } from '../DoneView';

const spies = {
  onUndo: vi.fn(),
  onUndoTrim: vi.fn(),
  onUndoAll: vi.fn(),
  onPost: vi.fn(),
  onLog: vi.fn(),
  onShare: vi.fn(),
  onCheck: vi.fn(),
  onSaveReady: vi.fn(),
  onSeeAll: vi.fn(),
  onClose: vi.fn(),
};
const nothing = {
  archive: {} as Archive,
  saved: 0,
  filed: [],
  pictures: new Map(),
  covers: [],
  toPost: 0,
  toLog: 0,
  toShare: 0,
  leftToCheck: 0,
  readyCount: 0,
  takingSpace: 0,
  missed: 0,
  onRetry: null,
  notice: null,
  last: null,
  isUndoing: false,
  renderGrade: () => null,
  ...spies,
};
const buttons = () => screen.getAllByRole('button').map((button) => button.dataset.testid);
afterEach(cleanup);

it('offers only what there is to do', () => {
  render(<DoneView {...nothing} />);
  expect(buttons()).toEqual(['done-see']);
  expect(screen.getByText('wizard.done.none')).toBeTruthy();
  cleanup();
  render(<DoneView {...nothing} saved={12} toPost={3} toLog={1} leftToCheck={2} takingSpace={4} />);
  expect(buttons()).toEqual(['done-post', 'done-log', 'done-check', 'done-see']);
  expect(screen.getByText('wizard.done.space 4')).toBeTruthy();
  fireEvent.click(screen.getByTestId('done-log'));
  expect(spies.onLog).toHaveBeenCalledOnce();
  expect(spies.onPost).not.toHaveBeenCalled();
});

it('has the way to Instagram only when there are sends', () => {
  render(<DoneView {...nothing} saved={3} toShare={2} />);
  expect(buttons()).toEqual(['done-instagram', 'done-see']);
  fireEvent.click(screen.getByText('wizard.done.instagram 2'));
  expect(spies.onShare).toHaveBeenCalledOnce();
});

it('takes the answer back that led here', () => {
  const onUndo = vi.fn();
  render(<DoneView {...nothing} saved={3} last={{ line: 'Last answer: Moonage', onUndo }} />);
  expect(screen.getByText('Last answer: Moonage')).toBeTruthy();
  fireEvent.click(screen.getByText('bulk.undo'));
  expect(onUndo).toHaveBeenCalledOnce();
});

it('never leaves out that some did not come in', () => {
  render(<DoneView {...nothing} saved={3} missed={2} />);
  expect(screen.getByText('bulk.arriving.lost 2')).toBeTruthy();
  cleanup();
  const onRetry = vi.fn();
  render(<DoneView {...nothing} saved={3} missed={2} onRetry={onRetry} />);
  fireEvent.click(screen.getByTestId('done-retry'));
  expect(onRetry).toHaveBeenCalledOnce();
  expect(screen.queryByText('bulk.arriving.lost 2')).toBeNull();
});
