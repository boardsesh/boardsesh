// @vitest-environment jsdom
// The composer's two homes: over the player for the card, over the list for the full logbook.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import type { NoteDrafts } from '../use-note-drafts';
import type { LogbookNoteTarget } from '../use-logbook-note-sheet';
import { makeEntry } from './helpers/entries';

vi.mock('@boardsesh/board-react', () => ({ useUpdateTick: () => ({ mutateAsync: vi.fn() }) }));
vi.mock('react-i18next', () => import('../../climbers/__tests__/helpers/english'));
vi.mock('../../../../providers/dialog-provider', () => ({ useConfirm: () => vi.fn() }));
vi.mock('../../../../lib/privacy/privacy-cache', () => ({ getCredentialGeneration: () => 1 }));
vi.mock('../../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../../lib/haptics', () => ({ hapticError: vi.fn() }));
type FullProps = { climb: Climb | null; noteTarget: LogbookNoteTarget | null; noteDrafts: NoteDrafts };
type CardProps = { target: LogbookNoteTarget | null; drafts: NoteDrafts; parentSheetId?: string };
const shown = vi.hoisted(() => ({ full: null as unknown as FullProps, card: null as unknown as CardProps }));
vi.mock('../LogbookFullSheet', () => ({
  LogbookFullSheet: (props: FullProps) => {
    shown.full = props;
    return null;
  },
}));
vi.mock('../LogbookNoteSheet', () => ({
  LogbookNoteSheet: (props: CardProps) => {
    shown.card = props;
    return null;
  },
}));

import { LogbookSheets } from '../LogbookSheets';

const climb = { uuid: 'climb-1', name: 'Slow Burn' } as unknown as Climb;
const targetOn = (surface: LogbookNoteTarget['surface']): LogbookNoteTarget => ({
  entry: makeEntry(),
  climb,
  boardName: 'kilter',
  angle: 40,
  surface,
});
const noop = () => {};
const actions = { onWriteNote: noop, onNotePromptSeen: noop };
const element = (fullLogbookClimb: Climb | null, noteTarget: LogbookNoteTarget | null) => (
  <LogbookSheets
    fullLogbookClimb={fullLogbookClimb}
    boardName="kilter"
    layoutId={1}
    angle={40}
    noteTarget={noteTarget}
    fullLogbookActions={actions}
    boardseshActive={false}
    onCloseFullLogbook={noop}
    onCloseNote={noop}
    leaveClimb={noop}
  />
);

beforeEach(() => {
  shown.full = null as unknown as FullProps;
  shown.card = null as unknown as CardProps;
});
afterEach(cleanup);

describe('LogbookSheets', () => {
  it('mounts neither sheet until it is asked for', () => {
    render(element(null, null));
    expect(shown).toEqual({ full: null, card: null });
  });

  it('opens one composer, from where the log was tapped', () => {
    const fromCard = targetOn('player_card');
    const { rerender } = render(element(null, fromCard));
    expect(shown.full).toBeNull();
    expect(shown.card.target).toBe(fromCard);

    const fromList = targetOn('full_logbook');
    rerender(element(climb, fromList));
    expect(shown.card.target).toBeNull();
    expect(shown.full).toMatchObject({ climb, noteTarget: fromList });

    // The list is on its way out: nothing is left to present the composer from.
    rerender(element(null, fromList));
    expect(shown.card.target).toBeNull();
    expect(shown.full.noteTarget).toBeNull();
  });

  it('carries words from one composer to the other', () => {
    const { rerender } = render(element(null, targetOn('player_card')));
    act(() => shown.card.drafts.write('tick-1', 'Left heel'));
    rerender(element(climb, targetOn('full_logbook')));
    expect(shown.full.noteDrafts.drafts).toEqual(shown.card.drafts.drafts);
    expect(JSON.stringify(Object.entries(shown.full.noteDrafts.drafts))).toContain('Left heel');
  });
});
