// @vitest-environment jsdom
// The composer's save path: what it sends, and what it keeps when that fails.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { LogbookNoteSheetViewProps } from '../LogbookNoteSheetView';

type SaveCallbacks = { onSuccess: () => void; onError: () => void };
const save = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
vi.mock('@boardsesh/board-react', () => ({ useUpdateTick: () => save }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${Object.values(options).join()}` : key),
  }),
}));
vi.mock('../../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V5' }) }));
vi.mock('../../../../lib/boardsesh-grade-display', () => ({ resolveTickDefaultGradeName: () => '6c/V5' }));
const guard = vi.hoisted(() => ({ input: null as { dirty: boolean } | null, requestClose: vi.fn() }));
vi.mock('../../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: (input: { dirty: boolean }) => {
    guard.input = input;
    return { requestClose: guard.requestClose, enablePanDownToClose: !input.dirty };
  },
}));
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../../../lib/analytics', () => ({ track: analytics.track }));
vi.mock('../../../../lib/clock', () => ({ nowMs: () => Date.parse('2026-06-01T12:10:00Z') }));
vi.mock('../../../../lib/haptics', () => ({ hapticError: vi.fn() }));
const privacy = vi.hoisted(() => ({ audience: undefined as string | undefined, calls: [] as unknown[][] }));
vi.mock('../../../../lib/graphql/hooks/use-resource-privacy', () => ({
  useContentAudience: (...args: unknown[]) => {
    privacy.calls.push(args);
    return { data: privacy.audience ? { audience: privacy.audience } : undefined };
  },
}));
// The view is props only; a bare form is enough to drive the container.
const view = vi.hoisted(() => ({ props: null as LogbookNoteSheetViewProps | null }));
vi.mock('../LogbookNoteSheetView', () => ({
  LogbookNoteSheetView: (props: LogbookNoteSheetViewProps) => {
    view.props = props;
    return createElement(
      'div',
      null,
      createElement('textarea', {
        'aria-label': 'note',
        value: props.text,
        onChange: (event: { target: { value: string } }) => props.onChangeText(event.target.value),
      }),
      createElement('button', { type: 'button', onClick: props.onSave, disabled: !props.canSave }, 'save'),
    );
  },
}));

import { LogbookNoteSheet } from '../LogbookNoteSheet';

const climb = { uuid: 'climb-1', name: 'Guessing Games', difficulty: '6c/V5' } as unknown as Climb;

function makeEntry(overrides: Partial<LogbookEntry> = {}): LogbookEntry {
  return {
    uuid: 'tick-1',
    climb_uuid: 'climb-1',
    angle: 40,
    is_mirror: false,
    tries: 3,
    quality: 4,
    difficulty: 20,
    comment: '',
    climbed_at: '2026-06-01T12:00:00',
    is_ascent: true,
    status: 'send',
    upvotes: 0,
    downvotes: 0,
    commentCount: 0,
    ...overrides,
  };
}

const onClose = vi.fn();
const sheet = (entry: LogbookEntry | null) =>
  createElement(LogbookNoteSheet, {
    target: entry ? { entry, climb } : null,
    boardName: 'kilter',
    angle: 40,
    boardseshActive: false,
    surface: 'player_card',
    onClose,
  });

function viewProps(): LogbookNoteSheetViewProps {
  if (!view.props) {
    throw new Error('the composer drew nothing');
  }
  return view.props;
}

function lastCallbacks(): SaveCallbacks {
  return save.mutate.mock.calls.at(-1)?.[1] as SaveCallbacks;
}

beforeEach(() => {
  save.mutate.mockClear();
  save.isPending = false;
  analytics.track.mockClear();
  onClose.mockClear();
  privacy.audience = undefined;
  privacy.calls = [];
  view.props = null;
});

describe('LogbookNoteSheet', () => {
  it('saves the note and nothing else on the log, then closes', () => {
    const { getByLabelText, getByText } = render(sheet(makeEntry()));
    fireEvent.change(getByLabelText('note'), { target: { value: '  Left heel, then go. ' } });
    fireEvent.click(getByText('save'));

    expect(save.mutate).toHaveBeenCalledTimes(1);
    expect(save.mutate.mock.calls[0]?.[0]).toEqual({ uuid: 'tick-1', input: { comment: 'Left heel, then go.' } });
    expect(onClose).not.toHaveBeenCalled();
    act(() => lastCallbacks().onSuccess());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the words and says so when the save fails', () => {
    const { getByLabelText, getByText } = render(sheet(makeEntry()));
    fireEvent.change(getByLabelText('note'), { target: { value: 'Left heel' } });
    fireEvent.click(getByText('save'));
    act(() => lastCallbacks().onError());

    expect(viewProps()).toMatchObject({
      text: 'Left heel',
      error: 'mobile.logbook.note.saveFailed',
      canSave: true,
      visible: true,
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('sends one saved event, saying whether the log had a note, and none of its words', () => {
    const { getByLabelText, getByText } = render(sheet(makeEntry({ comment: 'Old words' })));
    fireEvent.change(getByLabelText('note'), { target: { value: 'New words' } });
    fireEvent.click(getByText('save'));
    expect(analytics.track).not.toHaveBeenCalled();
    act(() => lastCallbacks().onSuccess());

    expect(analytics.track.mock.calls).toEqual([
      ['Logbook Note Saved', { surface: 'player_card', result: 'send', minutesSinceLog: 10, edited: true }],
    ]);
  });

  it('lets a note be cleared, which is not a note saved', () => {
    const { getByLabelText, getByText } = render(sheet(makeEntry({ comment: 'Old words' })));
    fireEvent.change(getByLabelText('note'), { target: { value: '' } });
    fireEvent.click(getByText('save'));
    expect(save.mutate.mock.calls[0]?.[0]).toEqual({ uuid: 'tick-1', input: { comment: '' } });
    act(() => lastCallbacks().onSuccess());
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it.each([
    ['public', 'mobile.logbook.note.audiencePublic'],
    ['followers', 'mobile.logbook.note.audienceFollowers'],
    ['only_me', 'mobile.logbook.note.audienceOnlyMe'],
    [undefined, null],
  ])('says who can read it: %s', (audience, line) => {
    privacy.audience = audience;
    render(sheet(makeEntry()));
    expect(privacy.calls.at(-1)).toEqual(['tick', 'tick-1']);
    expect(viewProps().audience).toBe(line);
  });

  it('puts a starter in the field without saving', () => {
    render(sheet(makeEntry()));
    const starter = viewProps().starters[0];
    act(() => viewProps().onInsertStarter(starter?.text ?? ''));
    expect(viewProps().text).toBe('mobile.logbook.note.starterCrux');
    expect(save.mutate).not.toHaveBeenCalled();
  });

  it('asks before losing changed words, and only then', () => {
    const { getByLabelText } = render(sheet(makeEntry()));
    expect(guard.input?.dirty).toBe(false);
    fireEvent.change(getByLabelText('note'), { target: { value: 'Left' } });
    expect(guard.input?.dirty).toBe(true);
    expect(viewProps().onCancel).toBe(guard.requestClose);
  });

  // A crew advancing the queue closes the composer mid-sentence.
  it('brings the draft back for its own log, and never shows it on another', () => {
    const { getByLabelText, rerender } = render(sheet(makeEntry()));
    fireEvent.change(getByLabelText('note'), { target: { value: 'Half a sent' } });
    rerender(sheet(null));
    rerender(sheet(makeEntry()));
    expect(viewProps().text).toBe('Half a sent');
    rerender(sheet(makeEntry({ uuid: 'tick-2', comment: 'Its own' })));
    expect(viewProps().text).toBe('Its own');
  });

  it('names the grade only for a log at the angle on show', () => {
    const { rerender } = render(sheet(makeEntry()));
    expect(viewProps().subtitle).toBe('Guessing Games · V5');
    expect(viewProps().starters.map((starter) => starter.id)).toContain('soft');
    rerender(sheet(makeEntry({ uuid: 'steeper', angle: 50 })));
    expect(viewProps().subtitle).toBe('Guessing Games');
    expect(viewProps().starters.map((starter) => starter.id)).not.toContain('soft');
  });
});
