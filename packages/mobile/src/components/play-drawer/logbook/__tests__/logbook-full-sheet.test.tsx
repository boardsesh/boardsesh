// @vitest-environment jsdom
// The full logbook over a logbook in memory. The days, the rows, the project's
// headline and the chart are the real ones; the native sheet, its virtualised
// list and the note composer are stood in.
import { useImperativeHandle, type ReactNode, type Ref } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { NoteDrafts } from '../use-note-drafts';
import type { LogbookNoteTarget } from '../use-logbook-note-sheet';
import { makeEntry, onDay, SENT } from './helpers/entries';

vi.mock('react-native', async () => (await import('../../climbers/__tests__/helpers/native-stubs')).reactNative);
vi.mock('react-i18next', () => import('../../climbers/__tests__/helpers/english'));
vi.mock('../../../Text', async () => (await import('../../climbers/__tests__/helpers/native-stubs')).text);
vi.mock('../../../Icon', async () => (await import('../../climbers/__tests__/helpers/native-stubs')).icon);
vi.mock(
  '../../../PressableSurface',
  async () => (await import('../../climbers/__tests__/helpers/native-stubs')).pressable,
);
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: 'liquidGlass',
    brandColors: { primary: '#9784FF', success: '#34D399' },
    systemColors: { label: '#fff', secondaryLabel: '#aaa', tertiaryLabel: '#666', fill: '#333', accent: '#9784FF' },
  }),
}));
vi.mock(
  '../../../../hooks/use-grade-format',
  async () => (await import('../../climbers/__tests__/helpers/native-stubs')).gradeFormat,
);
vi.mock('../../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 34 }));
vi.mock('../../../../hooks/use-local-climb-ticks', () => ({ useLocalClimbTicks: () => undefined }));
vi.mock('../../../../lib/clock', () => ({ nowMs: () => Date.parse('2026-06-22T12:00:00Z') }));
const connectivity = vi.hoisted(() => ({ offline: false }));
vi.mock('../../../../lib/connectivity/use-connectivity', () => ({ useConnectivityField: () => connectivity.offline }));
// Every question on screen reports itself at once.
vi.mock('../../../../lib/offline-nudges/use-viewport-exposure', async () => {
  const { useEffect } = await import('react');
  return {
    useViewportExposure: (enabled: boolean, onExposed: () => void) => {
      useEffect(() => {
        if (enabled) {
          onExposed();
        }
      }, [enabled, onExposed]);
      return { viewRef: null, onLayout: () => {} };
    },
  };
});

type ListProps = {
  data: Array<{ key: string }>;
  renderItem: (info: { item: { key: string } }) => ReactNode;
  keyExtractor: (item: { key: string }) => string;
  ListHeaderComponent?: ReactNode;
  contentContainerStyle?: unknown;
};
const list = vi.hoisted(() => ({ props: null as unknown as ListProps }));
vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetFlatList: (props: ListProps) => {
    list.props = props;
    return (
      <div data-testid="list">
        {props.ListHeaderComponent}
        {props.data.map((item) => (
          <div key={props.keyExtractor(item)}>{props.renderItem({ item })}</div>
        ))}
      </div>
    );
  },
}));
type SheetProps = {
  ref?: Ref<unknown>;
  header: ReactNode;
  children: ReactNode;
  visible: boolean;
  snapPoints: string[];
  bodyClearsBottomInset?: boolean;
  onClose: () => void;
  onFullyDismissed?: () => void;
};
const sheet = vi.hoisted(() => ({ props: null as unknown as SheetProps }));
vi.mock('../../../ModalSheet', () => ({
  ModalSheet: (props: SheetProps) => {
    sheet.props = props;
    useImperativeHandle(props.ref, () => ({ sheetId: 'full-logbook-sheet' }));
    return (
      <section>
        {props.header}
        {props.children}
      </section>
    );
  },
}));
vi.mock('../../../SheetTopBar', () => ({
  SheetTopBar: (props: { title: string; subtitle?: string; leading: { kind: string; onPress: () => void } }) => (
    <header>
      <button type="button" onClick={props.leading.onPress}>
        {props.leading.kind}
      </button>
      <h1>{props.title}</h1>
      <p>{props.subtitle}</p>
    </header>
  ),
}));
type ComposerProps = { target: LogbookNoteTarget | null; parentSheetId?: string; drafts: NoteDrafts };
const composer = vi.hoisted(() => ({ props: null as ComposerProps | null }));
vi.mock('../LogbookNoteSheet', () => ({
  LogbookNoteSheet: (props: ComposerProps) => {
    composer.props = props;
    return null;
  },
}));

const logbookState = vi.hoisted(() => ({
  logbook: [] as unknown[],
  fetchedUuids: new Set<string>(['climb-1', 'climb-2']) as ReadonlySet<string>,
  error: null as Error | null,
  refetch: vi.fn(),
}));
const asked = vi.hoisted(() => ({ climbUuids: [] as string[] }));
vi.mock('@boardsesh/board-react', () => ({
  useLogbook: (_boardName: string, climbUuids: string[]) => {
    asked.climbUuids.push(...climbUuids);
    return logbookState;
  },
}));

import { LogbookFullSheet } from '../LogbookFullSheet';

type SheetOptions = Parameters<typeof LogbookFullSheet>[0];
const climb = { uuid: 'climb-1', name: 'Slow Burn', difficulty: 'V7' } as unknown as Climb;
const nextClimb = { uuid: 'climb-2', name: 'Next Climb', difficulty: 'V4' } as unknown as Climb;
const onWriteNote = vi.fn();
const onNotePromptSeen = vi.fn();
const onClose = vi.fn();
const onCloseNote = vi.fn();
const noteActions = { onWriteNote, onNotePromptSeen };
const noteDrafts = {} as NoteDrafts;

const element = (overrides: Partial<SheetOptions> = {}) => (
  <LogbookFullSheet
    climb={climb}
    boardName="kilter"
    layoutId={1}
    angle={40}
    noteTarget={null}
    noteDrafts={noteDrafts}
    noteActions={noteActions}
    boardseshActive={false}
    onClose={onClose}
    onCloseNote={onCloseNote}
    {...overrides}
  />
);
const show = (logbook: LogbookEntry[], overrides: Partial<SheetOptions> = {}) => {
  logbookState.logbook = logbook;
  return render(element(overrides));
};
const targetOn = (entry: LogbookEntry): LogbookNoteTarget => ({
  entry,
  climb,
  boardName: 'kilter',
  angle: 40,
  surface: 'full_logbook',
});
const keys = () => list.props.data.map(list.props.keyExtractor);
const text = () => screen.getByTestId('list').textContent ?? '';
const addNoteButtons = () => screen.queryAllByTestId('logbook-add-note');
/** Eight days: the newest without a note, 5 June with one. */
const EIGHT_DAYS = Array.from({ length: 8 }, (_, index) =>
  onDay(index + 1, index === 4 ? { comment: 'Heel first.' } : {}),
);

beforeEach(() => {
  asked.climbUuids = [];
  composer.props = null;
  logbookState.logbook = [];
  logbookState.fetchedUuids = new Set(['climb-1', 'climb-2']);
  logbookState.error = null;
  connectivity.offline = false;
  for (const mock of [onWriteNote, onNotePromptSeen, onClose, onCloseNote, logbookState.refetch]) {
    mock.mockClear();
  }
});
afterEach(cleanup);

describe('the full logbook as a project', () => {
  it('says how the project went, over every angle', () => {
    show([
      onDay(1, { angle: 45, tries: 4 }),
      onDay(10, { angle: 45, tries: 3 }),
      onDay(20, { ...SENT, tries: 2 }),
      makeEntry({ uuid: 'other-climb', climb_uuid: 'climb-2', tries: 50 }),
    ]);
    expect(screen.getByRole('heading').textContent).toBe('Your logbook');
    expect(screen.getByText('V7 · Slow Burn')).toBeTruthy();
    expect(screen.getByText('Sent on day 3')).toBeTruthy();
    expect(screen.getByText('9 tries over 3 weeks')).toBeTruthy();
  });

  it('numbers the days over all angles, newest first, whatever the board is set to', () => {
    show([onDay(1, { angle: 45 }), onDay(2), onDay(3, { angle: 45 })], { angle: 40 });
    expect(keys()).toEqual(['day:2026-06-03', 'day:2026-06-02', 'day:2026-06-01', 'angles', 'angle:40', 'angle:45']);
    expect(screen.getByLabelText(/^Day 3, .*1 try at 45°/)).toBeTruthy();
    expect(screen.getByLabelText(/^Day 2, .*1 try at 40°/)).toBeTruthy();
  });

  it('tells the angles apart at the end only when there is more than one', () => {
    show([onDay(1, { angle: 45 }), onDay(2)]);
    expect(text()).toMatch(/By angle40° · board is here · .*45° · /);
    cleanup();
    show([onDay(1), onDay(2)]);
    expect(text()).not.toContain('By angle');
  });

  it('draws the chart as one element for a screen reader', () => {
    show(EIGHT_DAYS);
    expect(screen.getByTestId('logbook-tries-chart').getAttribute('aria-label')).toBe(
      'Tries per day, 1 day with a note',
    );
  });

  it('keeps what a log says: its result, grade, stars, direction and note', () => {
    show([onDay(1, { ...SENT, tries: 3, difficulty: 23, quality: 4, is_mirror: true, comment: 'Hips in.' })], {
      boardName: 'tension',
    });
    expect(text()).toContain('Sent in 3 at 40°');
    expect(text()).toMatch(/V23 · 4★ · Mirror · /);
    expect(screen.getByText('Hips in.')).toBeTruthy();
  });

  it('names no direction on a board that cannot mirror', () => {
    show([onDay(1)]);
    expect(text()).not.toMatch(/Mirror|Original/);
  });
});

describe('folded days', () => {
  it('opens a run on a tap and keeps it open while the sheet is', () => {
    const { rerender } = show(EIGHT_DAYS);
    expect(keys()).toEqual(['day:2026-06-08', 'run:2026-06-07', 'day:2026-06-05', 'run:2026-06-04']);
    expect(screen.getByText('Days 6 to 7 · 2 tries')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Days 6 to 7 · 2 tries'));
    const opened = ['day:2026-06-08', 'day:2026-06-07', 'day:2026-06-06', 'day:2026-06-05', 'run:2026-06-04'];
    expect(keys()).toEqual(opened);

    // A saved note comes back as a new list of logs.
    logbookState.logbook = EIGHT_DAYS.map((entry) =>
      entry.uuid === 'day-7' ? { ...entry, comment: 'Closer.' } : { ...entry },
    );
    rerender(element());
    expect(keys()).toEqual(opened);
  });

  // Its note was the only thing holding the day open.
  it('keeps a day open after its note is cleared', () => {
    const { rerender } = show(EIGHT_DAYS);
    const before = keys();
    fireEvent.click(screen.getByLabelText('Heel first.'));
    logbookState.logbook = EIGHT_DAYS.map((entry) => ({ ...entry, comment: '' }));
    rerender(element());
    expect(keys()).toEqual(before);
  });

  it('folds them again for the next time it opens', () => {
    const { rerender } = show(EIGHT_DAYS);
    fireEvent.click(screen.getByLabelText('Days 6 to 7 · 2 tries'));
    rerender(element({ climb: null }));
    // Still on its way out: the rows do not move.
    expect(keys()).toHaveLength(5);
    act(() => sheet.props.onFullyDismissed?.());
    rerender(element());
    expect(keys()).toHaveLength(4);
  });
});

describe('notes', () => {
  it('asks its question once, on the newest log, and offers a quiet action on the rest', () => {
    show([onDay(1), onDay(2, { comment: 'Heel first.' }), onDay(3), onDay(4, SENT)]);
    expect(screen.getAllByTestId('logbook-note-gap')).toHaveLength(1);
    expect(screen.getByLabelText('What made it go?')).toBeTruthy();
    expect(onNotePromptSeen.mock.calls.map(([entry]) => entry.uuid)).toEqual(['day-4']);
    expect(addNoteButtons()).toHaveLength(2);

    fireEvent.click(addNoteButtons()[0]);
    expect(onWriteNote.mock.lastCall?.[0].uuid).toBe('day-3');
    fireEvent.click(screen.getByLabelText('Heel first.'));
    expect(onWriteNote.mock.lastCall?.[0].uuid).toBe('day-2');
  });

  it('asks nothing when the newest log has its note', () => {
    show([onDay(1), onDay(2, { comment: 'Heel first.' })]);
    expect(screen.queryByTestId('logbook-note-gap')).toBeNull();
    expect(onNotePromptSeen).not.toHaveBeenCalled();
    expect(addNoteButtons()).toHaveLength(1);
  });

  // It has no server row to write to yet.
  it('offers nothing on a log that is still saving', () => {
    show([onDay(1), onDay(2, { uuid: 'temp-2' })]);
    expect(screen.queryByTestId('logbook-note-gap')).toBeNull();
    expect(addNoteButtons()).toHaveLength(1);
  });

  it('opens the composer from its own native sheet, and takes it along when it closes', () => {
    const entry = onDay(1);
    const { rerender } = show([entry]);
    expect(composer.props).toBeNull();
    fireEvent.click(screen.getByTestId('logbook-note-gap'));
    rerender(element({ noteTarget: targetOn(entry) }));
    expect(composer.props).toMatchObject({
      target: { entry },
      parentSheetId: 'full-logbook-sheet',
      drafts: noteDrafts,
    });

    fireEvent.click(screen.getByText('close'));
    expect(onCloseNote.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0] ?? 0);
  });

  it('gives the list the same row renderer when a note opens or a day unfolds', () => {
    const { rerender } = show(EIGHT_DAYS);
    const { renderItem } = list.props;
    rerender(element({ noteTarget: targetOn(EIGHT_DAYS[7] as LogbookEntry) }));
    fireEvent.click(screen.getByLabelText('Days 6 to 7 · 2 tries'));
    expect(list.props.renderItem).toBe(renderItem);
  });
});

describe('the sheet around it', () => {
  it('is tall, runs under the bottom edge, and closes from its top bar or a pan down', () => {
    show([onDay(1)]);
    expect(sheet.props).toMatchObject({ visible: true, snapPoints: ['90%'], bodyClearsBottomInset: true });
    expect(list.props.contentContainerStyle).not.toMatchObject({ paddingBottom: 16 });
    fireEvent.click(screen.getByText('close'));
    act(() => sheet.props.onClose());
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  // The day numbers count what is here, so a missing stretch has to be said.
  it('says when older logs are missing, and nothing once they are here', () => {
    logbookState.fetchedUuids = new Set();
    connectivity.offline = true;
    const { rerender } = show([onDay(1)]);
    expect(text()).toContain('Your earlier logs on this climb need signal to load.');

    connectivity.offline = false;
    logbookState.error = new Error('500');
    rerender(element());
    fireEvent.click(screen.getByLabelText(/Tap to try again|try again/i));
    expect(logbookState.refetch).toHaveBeenCalledTimes(1);

    logbookState.fetchedUuids = new Set(['climb-1']);
    logbookState.error = null;
    rerender(element());
    expect(screen.queryByLabelText(/try again/i)).toBeNull();
  });

  // The player hands the sheet null the moment it closes, including when the
  // displayed climb changed under it.
  it('keeps the climb it was opened for while it dismisses, and asks for no other while closed', () => {
    const { rerender } = show([onDay(1), makeEntry({ uuid: 'next', climb_uuid: 'climb-2', comment: 'Other words' })]);
    rerender(element({ climb: null }));
    rerender(element({ climb: null }));
    expect(sheet.props.visible).toBe(false);
    expect(keys()).toEqual(['day:2026-06-01']);
    expect(screen.getByText('V7 · Slow Burn')).toBeTruthy();
    expect(new Set(asked.climbUuids)).toEqual(new Set(['climb-1']));

    rerender(element({ climb: nextClimb }));
    expect(screen.getByText('Other words')).toBeTruthy();
    expect(screen.getByText('V4 · Next Climb')).toBeTruthy();
  });

  it('drops the held climb when the board changes while closed', () => {
    const { rerender } = show([onDay(1)]);
    rerender(element({ climb: null }));
    asked.climbUuids = [];
    rerender(element({ climb: null, boardName: 'tension' }));
    expect(asked.climbUuids).toEqual([]);
  });

  it('stays closed with no climb', () => {
    show([], { climb: null });
    expect(sheet.props.visible).toBe(false);
  });
});
