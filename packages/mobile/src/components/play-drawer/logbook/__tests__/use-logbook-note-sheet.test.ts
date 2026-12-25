// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { Climb } from '@boardsesh/shared-schema';
import type { LogbookEntry } from '@boardsesh/board-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../../../lib/analytics', () => ({ track: analytics.track }));
vi.mock('../../../../lib/clock', () => ({ nowMs: () => Date.parse('2026-06-01T12:10:00Z') }));
vi.mock('../../../../hooks/use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return { usePrivacyScopedState: useState };
});

import { useLogbookNoteSheet } from '../use-logbook-note-sheet';

const climb = { uuid: 'climb-1', name: 'Guessing Games' } as unknown as Climb;
const nextClimb = { uuid: 'climb-2', name: 'Next' } as unknown as Climb;
const entry: LogbookEntry = {
  uuid: 'tick-1',
  climb_uuid: 'climb-1',
  angle: 40,
  is_mirror: false,
  tries: 3,
  quality: null,
  difficulty: null,
  comment: 'Private words',
  climbed_at: '2026-06-01T12:00:00',
  is_ascent: true,
  status: 'send',
  upvotes: 0,
  downvotes: 0,
  commentCount: 0,
};
const onLogTry = () => {};

type Shown = { displayedClimb: Climb | null; angle?: number; hasSidePanel?: boolean };

const onOpenThread = vi.fn();

function renderNoteSheet() {
  return renderHook(
    ({ displayedClimb, angle = 40, hasSidePanel = false }: Shown) =>
      useLogbookNoteSheet({
        displayedClimb,
        boardConfig: { boardName: 'kilter', angle },
        hasSidePanel,
        onLogTry,
        onOpenThread,
      }),
    { initialProps: { displayedClimb: climb } as Shown },
  );
}

beforeEach(() => analytics.track.mockClear());

describe('useLogbookNoteSheet', () => {
  it('opens on the tapped log and closes', () => {
    const { result } = renderNoteSheet();
    expect(result.current.target).toBeNull();
    act(() => result.current.cardActions.onWriteNote(entry));
    expect(result.current.target).toEqual({ entry, climb, boardName: 'kilter', angle: 40, surface: 'player_card' });
    act(() => result.current.close());
    expect(result.current.target).toBeNull();
  });

  it("hands the card the way to its log's likes and replies", () => {
    const { result } = renderNoteSheet();
    expect(result.current.cardActions.onOpenThread).toBe(onOpenThread);
  });

  // The climb it holds was graded at that angle, whatever the board is set to next.
  it('keeps the angle it was opened at', () => {
    const { result, rerender } = renderNoteSheet();
    act(() => result.current.cardActions.onWriteNote(entry));
    rerender({ displayedClimb: climb, angle: 55 });
    expect(result.current.target?.angle).toBe(40);
  });

  it('knows where the log was tapped: either column of the card, or the full logbook', () => {
    const { result, rerender } = renderNoteSheet();
    rerender({ displayedClimb: climb, hasSidePanel: true });
    act(() => result.current.cardActions.onWriteNote(entry));
    expect(result.current.target?.surface).toBe('side_panel');
    // One target, so the composer over the list replaces the card's.
    act(() => result.current.fullLogbookActions.onWriteNote(entry));
    expect(result.current.target?.surface).toBe('full_logbook');
  });

  it('counts one prompt for the card and the full logbook together', () => {
    const { result } = renderNoteSheet();
    act(() => {
      result.current.fullLogbookActions.onNotePromptSeen(entry);
      result.current.cardActions.onNotePromptSeen(entry);
    });
    expect(analytics.track.mock.calls).toEqual([
      ['Logbook Note Prompt Seen', { surface: 'full_logbook', result: 'send', minutesSinceLog: 10 }],
    ]);
  });

  it('closes when the displayed climb changes, and stays closed on the way back', () => {
    const { result, rerender } = renderNoteSheet();
    act(() => result.current.cardActions.onWriteNote(entry));
    rerender({ displayedClimb: nextClimb });
    expect(result.current.target).toBeNull();
    rerender({ displayedClimb: climb });
    expect(result.current.target).toBeNull();
  });

  it('ignores a log of a climb no longer on screen', () => {
    const { result, rerender } = renderNoteSheet();
    rerender({ displayedClimb: nextClimb });
    act(() => {
      result.current.cardActions.onWriteNote(entry);
      result.current.cardActions.onNotePromptSeen(entry);
    });
    expect(result.current.target).toBeNull();
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('reports the prompt once per climb open, with no words from the log', () => {
    const { result, rerender } = renderNoteSheet();
    act(() => {
      result.current.cardActions.onNotePromptSeen(entry);
      result.current.cardActions.onNotePromptSeen(entry);
    });
    rerender({ displayedClimb: { ...climb } as Climb });
    act(() => result.current.cardActions.onNotePromptSeen({ ...entry, uuid: 'tick-2' }));
    expect(analytics.track.mock.calls).toEqual([
      ['Logbook Note Prompt Seen', { surface: 'player_card', result: 'send', minutesSinceLog: 10 }],
    ]);

    rerender({ displayedClimb: nextClimb });
    rerender({ displayedClimb: climb });
    act(() => result.current.cardActions.onNotePromptSeen(entry));
    expect(analytics.track).toHaveBeenCalledTimes(2);
  });
});
