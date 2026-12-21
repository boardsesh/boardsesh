// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { CompLiveSnapshot, MyCompEntry } from '@boardsesh/graphql/operations';
import {
  STORY_COMP_FINISHED,
  STORY_COMP_LIVE,
  STORY_COMP_UPCOMING,
  STORY_MY_ENTRY,
  STORY_SERVER_NOW_MS,
} from '../../../dev/fixtures/comp-live';
import { buildCompViewerModel } from '../../../lib/comps/comp-viewer-model';
import type { CompViewerModel } from '../../../lib/comps/comp-viewer-types';

type Children = { children?: ReactNode };
type Labelled = Children & { testID?: string; accessibilityLabel?: string; accessibilityRole?: string };
type BarAction = {
  label?: string;
  accessibilityLabel?: string;
  onPress: () => void;
  testID?: string;
  kind?: string;
  prominent?: boolean;
};

vi.mock('react-native', () => ({
  View: ({ children, testID, accessibilityLabel }: Labelled) =>
    createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('../../../theme/tokens', () => ({
  spacing: new Proxy({}, { get: () => 8 }),
  borderRadius: new Proxy({}, { get: () => 8 }),
}));
vi.mock('../../sheet-snap-points', () => ({ MEDIUM_SNAP_POINTS: ['50%'], MEDIUM_LARGE_SNAP_POINTS: ['75%'] }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: new Proxy({}, { get: () => '#888' }) }),
}));
vi.mock('../../Text', () => ({
  Text: ({ children, accessibilityRole, testID }: Labelled) =>
    createElement('span', { role: accessibilityRole, 'data-testid': testID }, children),
}));
vi.mock('../../comp-setup/CompStatusPill', () => ({ CompCategoryStatusPill: () => null }));
vi.mock('../../Card', () => ({ Card: ({ children }: Children) => createElement('section', null, children) }));
type CardAction = { title: string; onPress: () => void };
vi.mock('../../CardActionRow', () => ({
  CardActionRow: ({ primary, secondary }: { primary: CardAction; secondary?: CardAction }) =>
    createElement(
      'div',
      { 'data-testid': 'card-actions' },
      createElement('button', { type: 'button', onClick: primary.onPress }, primary.title),
      secondary ? createElement('button', { type: 'button', onClick: secondary.onPress }, secondary.title) : null,
    ),
}));
vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: ({ climbUuid }: { climbUuid: string }) =>
    createElement('img', { alt: climbUuid, 'data-testid': 'climb-art' }),
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({ children, header }: Children & { header: ReactNode }) => createElement('div', null, header, children),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ leading, trailing }: { leading: BarAction; trailing?: BarAction }) =>
    createElement(
      'div',
      null,
      createElement('button', { type: 'button', onClick: leading.onPress }, leading.accessibilityLabel),
      trailing
        ? createElement(
            'button',
            {
              type: 'button',
              onClick: trailing.onPress,
              'data-testid': trailing.testID,
              'aria-label': trailing.accessibilityLabel,
              'data-look': `${trailing.kind ?? ''}${trailing.prominent ? ' prominent' : ''}`,
            },
            trailing.label,
          )
        : null,
    ),
}));

import { CompSheet } from '../CompSheet';
import { CompWatchHeader } from '../CompWatchHeader';
import { CompStandingRow } from '../CompWatchRows';

const BOARD = { boardName: 'kilter' as const, layoutId: 1, sizeId: 10, setIds: '1,20' };

function model(snapshot: CompLiveSnapshot, myEntries: MyCompEntry[] = []): CompViewerModel {
  const built = buildCompViewerModel({ comp: snapshot.comp, snapshot, myEntries, nowMs: STORY_SERVER_NOW_MS });
  if (!built) {
    throw new Error('fixture builds no model');
  }
  return built;
}

afterEach(cleanup);

describe('CompSheet', () => {
  it('says the board is in a comp and asks other apps to stay off, then opens the comp', () => {
    const onWatch = vi.fn();
    const onClose = vi.fn();
    render(<CompSheet visible onClose={onClose} model={model(STORY_COMP_LIVE)} onWatch={onWatch} />);
    expect(screen.getByText(/^climber\.sheet\.body/)).toBeTruthy();
    expect(screen.getByText('climber.sheet.otherApps')).toBeTruthy();
    expect(screen.getByText(/^climber\.sheet\.upNow.*Sam Okafor/)).toBeTruthy();
    expect(screen.getByLabelText(/climber\.livesA11y.*"left":2,"total":3/)).toBeTruthy();
    const open = screen.getByTestId('comp-sheet-watch');
    // A top-bar button: the brand capsule, a short word that keeps the title
    // centred, and a spoken name that starts with what it shows.
    expect(open.getAttribute('data-look')).toBe('forward prominent');
    expect(open.textContent).toBe('climber.sheet.open');
    expect(open.getAttribute('aria-label')).toBe('climber.sheet.watch');
    fireEvent.click(open);
    expect(onWatch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('climber.sheet.close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('waits for the comp without a way forward', () => {
    render(<CompSheet visible onClose={vi.fn()} model={null} onWatch={vi.fn()} />);
    expect(screen.getByText('climber.screen.loading')).toBeTruthy();
    expect(screen.queryByTestId('comp-sheet-watch')).toBeNull();
  });
});

describe('CompWatchHeader', () => {
  it('draws the climb on the wall beside its words, never under them', () => {
    render(<CompWatchHeader model={model(STORY_COMP_LIVE)} board={BOARD} you={{}} />);
    const art = screen.getByTestId('climb-art');
    const panel = screen.getByTestId('comp-watch-climb');
    expect(art.parentElement).toBe(panel);
    expect(art.children).toHaveLength(0);
    expect(panel.textContent).toContain('Sam Okafor');
  });

  it('offers I am in with the consent line to a climber not entered yet', () => {
    const join = { title: 'climber.join.action', onPress: vi.fn() };
    render(<CompWatchHeader model={model(STORY_COMP_UPCOMING)} board={BOARD} you={{ join }} />);
    expect(screen.getByText('climber.join.consent')).toBeTruthy();
    fireEvent.click(screen.getByText('climber.join.action'));
    expect(join.onPress).toHaveBeenCalledTimes(1);
  });

  it('shows Leave with until when it works, and a failed leave in words', () => {
    const leave = { title: 'leave', onPress: vi.fn() };
    const upcoming = model(STORY_COMP_UPCOMING, [STORY_MY_ENTRY]);
    const { rerender } = render(
      <CompWatchHeader model={upcoming} board={BOARD} you={{ leave, leaveNote: 'until 6 pm' }} />,
    );
    expect(screen.getByText('until 6 pm')).toBeTruthy();
    rerender(
      <CompWatchHeader model={upcoming} board={BOARD} you={{ leave, leaveNote: 'until 6 pm', error: 'closed' }} />,
    );
    expect(screen.queryByText('until 6 pm')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('closed');
  });

  it('points to the logbook once the climber’s category is over', () => {
    const logbook = { title: 'climber.you.logbookAction', onPress: vi.fn() };
    render(<CompWatchHeader model={model(STORY_COMP_FINISHED, [STORY_MY_ENTRY])} board={BOARD} you={{ logbook }} />);
    expect(screen.getByText('climber.you.logbook')).toBeTruthy();
    fireEvent.click(screen.getByText('climber.you.logbookAction'));
    expect(logbook.onPress).toHaveBeenCalledTimes(1);
  });

  it('keeps Leave beside I am in for an entrant who can still join another category', () => {
    const join = { title: 'climber.join.action', onPress: vi.fn() };
    const leave = { title: 'leave', onPress: vi.fn() };
    render(
      <CompWatchHeader model={model(STORY_COMP_UPCOMING, [STORY_MY_ENTRY])} board={BOARD} you={{ join, leave }} />,
    );
    expect(screen.getByTestId('card-actions').textContent).toBe('climber.join.actionleave');
    fireEvent.click(screen.getByText('leave'));
    expect(leave.onPress).toHaveBeenCalledTimes(1);
  });

  it('puts Leave beside the logbook, ahead of I am in', () => {
    const logbook = { title: 'climber.you.logbookAction', onPress: vi.fn() };
    const join = { title: 'climber.join.action', onPress: vi.fn() };
    const leave = { title: 'leave', onPress: vi.fn() };
    const finished = model(STORY_COMP_FINISHED, [STORY_MY_ENTRY]);
    const { rerender } = render(<CompWatchHeader model={finished} board={BOARD} you={{ logbook, join, leave }} />);
    expect(screen.getByTestId('card-actions').textContent).toBe('climber.you.logbookActionleave');
    rerender(<CompWatchHeader model={finished} board={BOARD} you={{ logbook, join }} />);
    expect(screen.getByTestId('card-actions').textContent).toBe('climber.you.logbookActionclimber.join.action');
  });

  it('draws no card for a spectator with nothing to do', () => {
    render(<CompWatchHeader model={model(STORY_COMP_LIVE)} board={BOARD} you={{}} />);
    expect(screen.queryByTestId('comp-watch-you')).toBeNull();
  });
});

describe('CompStandingRow', () => {
  it('starts the name at the gutter until someone has a place, then keeps a rank column', () => {
    const [row] = model(STORY_COMP_UPCOMING).divisions[0].rows;
    const { rerender } = render(<CompStandingRow row={row} showLives={false} showPlace={false} />);
    expect(screen.queryByTestId('comp-standing-place')).toBeNull();
    const [ranked] = model(STORY_COMP_LIVE).divisions[0].rows;
    rerender(<CompStandingRow row={ranked} showLives showPlace />);
    expect(screen.getByTestId('comp-standing-place').textContent).toBe('climber.place {"place":1}');
  });
});
