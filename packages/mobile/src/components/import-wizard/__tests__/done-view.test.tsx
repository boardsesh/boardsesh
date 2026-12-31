// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useLayoutEffect, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { savedForStory } from '../../../dev/fixtures/import-run';
import type { Archive } from '../../../lib/attempts/use-archive';

type Container = { children?: ReactNode };
type Pressed = Container & { onPress?: () => void; testID?: string; accessibilityLabel?: string };
type ViewProps = Container & { testID?: string; onLayout?: (event: object) => void };
type ListProps = {
  data: readonly { clip: { id: string } }[];
  numColumns: number;
  renderItem: (row: { item: object }) => ReactNode;
  keyExtractor: (item: object) => string;
  ListHeaderComponent: ReactNode;
  ListFooterComponent: ReactNode;
};
type MenuProps = {
  accessibilityLabel: string;
  actions: { label: string }[];
  onSelectIndex: (index: number) => void;
};
vi.mock('react-native', () => ({
  View: ({ children, testID, onLayout }: ViewProps) => {
    useLayoutEffect(() => onLayout?.({ nativeEvent: { layout: { width: 393 } } }), [onLayout]);
    return <div data-testid={testID}>{children}</div>;
  },
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({ data, numColumns, renderItem, keyExtractor, ...around }: ListProps) => (
    <>
      {around.ListHeaderComponent}
      <ul aria-label={`${numColumns} columns`}>
        {data.map((item) => (
          <li key={keyExtractor(item)}>{renderItem({ item })}</li>
        ))}
      </ul>
      {around.ListFooterComponent}
    </>
  ),
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' ') };
  return { useTranslation: () => words };
});
vi.mock('../../AppMenu', () => ({
  AppMenu: ({ accessibilityLabel, actions, onSelectIndex }: MenuProps) => (
    <div role="menu" aria-label={accessibilityLabel}>
      {actions.map(({ label }, index) => (
        <button key={label} role="menuitem" onClick={() => onSelectIndex(index)}>
          {label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ title, onPress, testID }: Pressed & { title: string }) =>
    onPress ? (
      <button data-testid={testID} onClick={onPress}>
        {title}
      </button>
    ) : (
      <p data-testid={testID}>{title}</p>
    ),
}));
vi.mock('../../BottomActionBar', () => ({
  BottomActionBar: ({
    actions,
    note,
  }: {
    actions: { title: string; onPress: () => void; testID: string }[];
    note: ReactNode;
  }) => [
    note,
    ...actions.map(({ title, onPress, testID }) => (
      <button key={testID} data-testid={testID} onClick={onPress}>
        {title}
      </button>
    )),
  ],
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-icon={name} /> }));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children, testID }: Pressed) => <div data-testid={testID}>{children}</div>,
}));
vi.mock('../../LargeContentViewer', () => ({ LargeContentViewer: ({ children }: Container) => <>{children}</> }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress, testID, accessibilityLabel }: Pressed) => (
    <button data-testid={testID} aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ title, trailing, trailingAccessory }: ComponentProps<'header'> & Record<string, never>) => (
    <header>
      <h1>{title}</h1>
      {trailingAccessory}
      <button onClick={(trailing as { onPress: () => void }).onPress}>close</button>
    </header>
  ),
}));
vi.mock('../../attempts/AttemptStill', () => ({ AttemptStill: () => null }));
vi.mock('../../attempts/review-text', () => ({ useReviewText: () => ({ clock: (at: number) => `t${at}` }) }));
vi.mock('../use-check-text', () => ({
  useCheckText:
    () =>
    ({ key }: { key: string }) =>
      key,
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <p>{children}</p> }));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock('../../your-videos/AttemptGrade', () => ({ useAttemptGrade: () => ({ label: 'V4', color: 'violet' }) }));

import { DoneView } from '../DoneView';

const spies = {
  onOpen: vi.fn(),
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
  saved: 0 as number | null,
  isAllPrivate: true,
  tiles: [],
  toPost: 0,
  isOnePerClimb: false,
  toLog: 0,
  toShare: 0,
  leftToCheck: 0,
  readyCount: 0,
  missed: 0,
  onRetry: null,
  notice: null,
  last: null,
  isUndoing: false,
  ...spies,
};
/** An attempt and a send of one climb, and a send of another. The climber answered the second one. */
const three = { ...nothing, saved: 3, tiles: savedForStory({ count: 3 }) };
const tiles = () => screen.getAllByRole('listitem');
const menuOf = (tile: HTMLElement) => within(tile).queryByRole('menu');
const menuItems = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map(({ textContent }) => textContent);
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it('has a tile for every saved video, also a second one of a climb and one that they answered', () => {
  render(<DoneView {...three} />);
  expect(screen.getByRole('heading').textContent).toBe('wizard.done.saved 3');
  expect(screen.getByRole('list', { name: '3 columns' })).toBeTruthy();
  const { recordedAt } = three.tiles[1].clip;
  expect(tiles().map((tile) => within(tile).getByTestId(/^done-video-/).dataset.testid)).toEqual([
    'done-video-video-0',
    'done-video-video-1',
    'done-video-video-2',
  ]);
  expect(screen.getByTestId('done-video-video-1').getAttribute('aria-label')).toBe(
    `Left Hand First V4, bulk.ascent, share.filmed t${recordedAt}`,
  );
});

it('opens the video that was tapped', () => {
  render(<DoneView {...three} />);
  fireEvent.click(screen.getByTestId('done-video-video-1'));
  expect(spies.onOpen).toHaveBeenCalledExactlyOnceWith('video-1');
});

it('has the way back only on what was filed without a tap, by name and time', () => {
  render(<DoneView {...three} />);
  expect(tiles().map((tile) => menuOf(tile) !== null)).toEqual([true, false, true]);
  const menu = menuOf(tiles()[2])!;
  expect(menu.getAttribute('aria-label')).toBe(`wizard.done.options Fender Bender t${three.tiles[2].clip.recordedAt}`);
  expect(menuItems(menu)).toEqual(['bulk.logged', 'bulk.undo']);
  fireEvent.click(within(menu).getByText('bulk.undo'));
  expect(spies.onUndo).toHaveBeenCalledExactlyOnceWith('video-2');
  expect(spies.onOpen).not.toHaveBeenCalled();
});

it('gives the whole video back only where it was cut', () => {
  render(<DoneView {...three} tiles={savedForStory({ count: 4, isTrimmed: true })} />);
  expect(tiles().map((tile) => within(tile).queryAllByRole('menuitem').length)).toEqual([4, 0, 4, 4]);
  // Why it was filed and what is left of it: to read, in the menu and with the tile.
  expect(menuItems(menuOf(tiles()[0])!)).toEqual(['bulk.logged', 'check.trimmed 0:14', 'bulk.undo', 'check.undoTrim']);
  expect(screen.getByTestId('done-video-video-0').getAttribute('aria-label')).toContain(
    ', bulk.logged, check.trimmed 0:14',
  );
  fireEvent.click(within(menuOf(tiles()[0])!).getByText('check.undoTrim'));
  expect(spies.onUndoTrim).toHaveBeenCalledExactlyOnceWith('video-0');
  expect(spies.onUndo).not.toHaveBeenCalled();
});

it('says what the check doubts, in the menu of the tile and to a screen reader', () => {
  render(<DoneView {...three} tiles={savedForStory({ count: 3, isDoubted: true })} />);
  // First in the menu, where a tap on it does nothing.
  const menu = menuOf(tiles()[2])!;
  expect(menuItems(menu)).toEqual(['bulk.checkFinish', 'bulk.logged', 'bulk.undo']);
  fireEvent.click(within(menu).getByText('bulk.checkFinish'));
  expect(spies.onUndo).not.toHaveBeenCalled();
  fireEvent.click(within(menu).getByText('bulk.undo'));
  expect(spies.onUndo).toHaveBeenCalledExactlyOnceWith('video-2');
  expect(screen.getByTestId('done-video-video-2').getAttribute('aria-label')).toContain('bulk.checkFinish');
  expect(screen.getAllByText('bulk.checkFinish')).toHaveLength(1);
});

it('keeps Send or Attempt as a glyph beside the doubt, apart from the word that can drop on a narrow tile', () => {
  render(<DoneView {...three} tiles={savedForStory({ count: 3, isDoubted: true })} />);
  const glyphs = tiles().map((tile) => [...tile.querySelectorAll<HTMLElement>('[data-icon]')]);
  expect(glyphs.map((icons) => icons.map(({ dataset }) => dataset.icon))).toEqual([
    ['circle'],
    ['tick.fill'],
    ['tick.fill', 'warning'],
  ]);
  const [tick, warning] = glyphs[2];
  expect(tick.parentElement).toBe(warning.parentElement);
  expect(tick.parentElement!.textContent).toBe('');
});

it('has no bar without a send to post, and posts nothing by itself', () => {
  const page = render(<DoneView {...three} />);
  expect(screen.queryByTestId('done-post')).toBeNull();
  page.rerender(<DoneView {...three} toPost={2} />);
  expect(spies.onPost).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('wizard.done.post 2'));
  expect(spies.onPost).toHaveBeenCalledOnce();
});

it('lists only what is left to do', () => {
  const page = render(<DoneView {...three} />);
  expect(screen.queryByTestId('done-next')).toBeNull();
  page.rerender(<DoneView {...three} toLog={1} leftToCheck={2} readyCount={4} />);
  const rows = within(screen.getByTestId('done-next')).getAllByRole('button');
  expect(rows.map((row) => row.dataset.testid)).toEqual(['done-check', 'done-log', 'done-save-ready']);
  fireEvent.click(screen.getByTestId('done-log'));
  expect(spies.onLog).toHaveBeenCalledOnce();
  expect(spies.onCheck).not.toHaveBeenCalled();
  // Over the grid, so a long one doesn't hide them.
  const list = screen.getByRole('list');
  expect(rows[0].compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('has what is about the whole import in the menu of the top bar', () => {
  const page = render(<DoneView {...three} toShare={2} />);
  const menu = () => screen.getByRole('menu', { name: 'wizard.working.options' });
  expect(menuItems(menu())).toEqual(['yours.title', 'wizard.done.instagram 2', 'wizard.done.undoAll']);
  fireEvent.click(within(menu()).getByText('wizard.done.instagram 2'));
  fireEvent.click(within(menu()).getByText('wizard.done.undoAll'));
  expect([spies.onShare, spies.onUndoAll, spies.onSeeAll].map((spy) => spy.mock.calls.length)).toEqual([1, 1, 0]);
  // Not while one is on its way back, and not when they answered all of them.
  page.rerender(<DoneView {...three} isUndoing />);
  expect(menuItems(menu())).toEqual(['yours.title']);
  page.rerender(<DoneView {...three} tiles={three.tiles.map(({ clip }) => ({ clip, filed: null }))} />);
  expect(menuItems(menu())).toEqual(['yours.title']);
});

it('says so when nothing is saved', () => {
  render(<DoneView {...nothing} leftToCheck={3} />);
  expect(screen.getByRole('heading').textContent).toBe('wizard.done.none');
  expect(screen.queryAllByRole('listitem')).toEqual([]);
  expect(screen.queryByText('wizard.done.private')).toBeNull();
  expect(screen.getByTestId('done-check')).toBeTruthy();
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

it('says that one video per climb is posted only where that leaves a send out', () => {
  const page = render(<DoneView {...three} toPost={2} />);
  expect(screen.queryByText('wizard.done.postNote')).toBeNull();
  page.rerender(<DoneView {...three} toPost={2} isOnePerClimb />);
  expect(screen.getByText('wizard.done.postNote')).toBeTruthy();
  page.rerender(<DoneView {...three} isOnePerClimb />);
  expect(screen.queryByText('wizard.done.postNote')).toBeNull();
});

it('says that only they can see them for as long as that is so', () => {
  const page = render(<DoneView {...three} />);
  expect(screen.getByText('wizard.done.private')).toBeTruthy();
  page.rerender(<DoneView {...three} isAllPrivate={false} />);
  expect(screen.queryByText('wizard.done.private')).toBeNull();
});

it('has no number before it is known', () => {
  render(<DoneView {...nothing} saved={null} />);
  expect(screen.getByRole('heading').textContent).toBe('attempts.import');
  expect(screen.queryByText('wizard.done.private')).toBeNull();
});
