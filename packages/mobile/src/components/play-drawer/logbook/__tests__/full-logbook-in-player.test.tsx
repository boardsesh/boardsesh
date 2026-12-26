// @vitest-environment jsdom
// The full logbook with the player's own hooks around it, over the climbs the
// player moves through. It stays mounted while it is closed.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { onDay, SENT } from './helpers/entries';
import { drawn, list, logbookState, resetFullSheetStubs, sheet } from './helpers/full-sheet-stubs';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../use-own-log-videos', () => import('../../../../../test/log-videos-stub'));
vi.mock('../../../../lib/analytics', () => ({ track: analytics.track }));
vi.mock('../../../../hooks/use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return { usePrivacyScopedState: useState };
});

import { LogbookFullSheet } from '../LogbookFullSheet';
import { useFullLogbookSheet } from '../use-full-logbook-sheet';
import { useLogbookNoteSheet } from '../use-logbook-note-sheet';
import type { NoteDrafts } from '../use-note-drafts';

const climbA = { uuid: 'climb-1', name: 'Slow Burn', difficulty: 'V7' } as unknown as Climb;
const climbB = { uuid: 'climb-2', name: 'Next Climb', difficulty: 'V4' } as unknown as Climb;
const drafts = {} as NoteDrafts;
const noop = () => {};
const player = { current: null as unknown as ReturnType<typeof useLogbookNoteSheet> & { open: () => void } };

function Player({ climb }: { climb: Climb }) {
  const { climbUuid, open, close } = useFullLogbookSheet(climb.uuid);
  const note = useLogbookNoteSheet({
    displayedClimb: climb,
    boardConfig: { boardName: 'kilter', angle: 40 },
    hasSidePanel: false,
    onLogTry: noop,
  });
  player.current = { ...note, open };
  return (
    <LogbookFullSheet
      climb={climbUuid === null ? null : climb}
      boardName="kilter"
      layoutId={1}
      angle={40}
      noteTarget={note.target}
      noteDrafts={drafts}
      noteActions={note.fullLogbookActions}
      boardseshActive={false}
      onClose={close}
      onCloseNote={note.close}
      leaveClimb={noop}
    />
  );
}
const promptsSeenOn = () => analytics.track.mock.calls.map(([, properties]) => properties.surface);
const openLogbook = () => act(() => player.current.open());
const closeLogbook = () => act(() => sheet.props.onClose());
const cardShowsItsQuestion = (uuid = 'day-2') =>
  act(() => player.current.cardActions.onNotePromptSeen(onDay(2, { uuid })));

beforeEach(() => {
  resetFullSheetStubs();
  analytics.track.mockClear();
  logbookState.logbook = [onDay(1), onDay(2)];
});
afterEach(cleanup);

describe('the prompt event', () => {
  it('counts the question once the sheet is open, and never from the closed sheet on a return to the climb', () => {
    const { rerender } = render(<Player climb={climbA} />);
    openLogbook();
    expect(promptsSeenOn()).toEqual(['full_logbook']);
    closeLogbook();

    rerender(<Player climb={climbB} />);
    rerender(<Player climb={climbA} />);
    expect(promptsSeenOn()).toEqual(['full_logbook']);
    // So the event of this visit is still there for the card.
    cardShowsItsQuestion();
    expect(promptsSeenOn()).toEqual(['full_logbook', 'player_card']);
  });

  it('counts nothing when a new log puts a question in the closed sheet', () => {
    logbookState.logbook = [onDay(1, { comment: 'Heel first.' })];
    const { rerender } = render(<Player climb={climbA} />);
    openLogbook();
    closeLogbook();

    logbookState.logbook = [...logbookState.logbook, onDay(2, SENT)];
    rerender(<Player climb={climbA} />);
    expect(screen.getByTestId('logbook-note-gap')).toBeTruthy();
    expect(promptsSeenOn()).toEqual([]);
    cardShowsItsQuestion();
    expect(promptsSeenOn()).toEqual(['player_card']);
  });

  it('counts the question again on a later visit, when the sheet opens on rows it already had', () => {
    const { rerender } = render(<Player climb={climbA} />);
    openLogbook();
    closeLogbook();
    rerender(<Player climb={climbB} />);
    rerender(<Player climb={climbA} />);
    openLogbook();
    expect(promptsSeenOn()).toEqual(['full_logbook', 'full_logbook']);
  });
});

describe('the closed sheet', () => {
  it('draws no row again while the player moves through climbs', () => {
    const { rerender } = render(<Player climb={climbA} />);
    openLogbook();
    closeLogbook();
    const { renderItem, data } = list.props;
    drawn.count = 0;

    for (const climb of [climbB, climbA, { ...climbA }, climbB]) {
      rerender(<Player climb={climb} />);
    }
    expect(list.props.renderItem).toBe(renderItem);
    expect(list.props.data).toBe(data);
    // Once per climb for the sheet's own subtitle, and none for its rows.
    expect(drawn.count).toBe(4);
  });

  it('still opens the composer on the climb that is on show', () => {
    const { rerender } = render(<Player climb={climbB} />);
    rerender(<Player climb={climbA} />);
    openLogbook();
    fireEvent.click(screen.getByTestId('logbook-note-gap'));
    expect(player.current.target).toMatchObject({ climb: climbA, surface: 'full_logbook', entry: { uuid: 'day-2' } });
  });
});
