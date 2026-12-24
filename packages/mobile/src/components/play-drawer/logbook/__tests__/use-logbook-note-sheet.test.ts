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

function renderNoteSheet() {
  return renderHook(
    ({ displayedClimb }: { displayedClimb: Climb | null }) =>
      useLogbookNoteSheet({ displayedClimb, surface: 'player_card', onLogTry }),
    { initialProps: { displayedClimb: climb as Climb | null } },
  );
}

beforeEach(() => analytics.track.mockClear());

describe('useLogbookNoteSheet', () => {
  it('opens on the tapped log and closes', () => {
    const { result } = renderNoteSheet();
    expect(result.current.target).toBeNull();
    act(() => result.current.cardActions.onWriteNote(entry));
    expect(result.current.target).toEqual({ entry, climb });
    act(() => result.current.close());
    expect(result.current.target).toBeNull();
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
