// @vitest-environment jsdom
// The composer's save path: what it sends, and what it keeps when that fails.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { createElement } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { LogbookNoteSheetViewProps } from '../LogbookNoteSheetView';

type Save = { variables: { uuid: string; input: object }; land: () => Promise<void>; fail: () => Promise<void> };
const saves = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('@boardsesh/board-react', () => ({
  useUpdateTick: () => ({
    mutateAsync: (variables: Save['variables']) =>
      new Promise<void>((resolve, reject) => {
        saves.list.push({
          variables,
          land: () => act(async () => resolve()),
          fail: () => act(async () => reject(new Error('offline'))),
        });
      }),
  }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${Object.values(options).join()}` : key),
  }),
}));
vi.mock('../../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V5' }) }));
vi.mock('../../../../lib/boardsesh-grade-display', () => ({ resolveTickDefaultGradeName: () => '6c/V5' }));
// Only the native prompt is stood in for: the guard around it is the real one.
const dialog = vi.hoisted(() => ({
  asked: [] as Array<{ title: string; message?: string }>,
  answer: (_yes: boolean) => {},
}));
vi.mock('../../../../providers/dialog-provider', () => ({
  useConfirm: () => (options: { title: string; message?: string }) =>
    new Promise<boolean>((resolve) => {
      dialog.asked.push(options);
      dialog.answer = resolve;
    }),
}));
const credentials = vi.hoisted(() => ({ generation: 1 }));
vi.mock('../../../../lib/privacy/privacy-cache', () => ({ getCredentialGeneration: () => credentials.generation }));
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
// The view is props only, so its props are the whole contract.
const view = vi.hoisted(() => ({ props: null as LogbookNoteSheetViewProps | null }));
vi.mock('../LogbookNoteSheetView', () => ({
  LogbookNoteSheetView: (props: LogbookNoteSheetViewProps) => {
    view.props = props;
    return null;
  },
}));

import { LogbookNoteSheet } from '../LogbookNoteSheet';
import { useNoteDrafts } from '../use-note-drafts';
import type { LogbookNoteTarget } from '../use-logbook-note-sheet';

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
// The words outlive the sheet, so its host keeps them (LogbookSheets).
function Composer({ target }: { target: LogbookNoteTarget | null }) {
  return createElement(LogbookNoteSheet, { target, drafts: useNoteDrafts(), boardseshActive: false, onClose });
}
type Shown = { climb?: Partial<Climb>; angle?: number; boardName?: 'kilter' | 'spray' };
const sheet = (entry: LogbookEntry | null, { climb: overrides, angle = 40, boardName = 'kilter' }: Shown = {}) =>
  createElement(Composer, {
    target: entry ? { entry, climb: { ...climb, ...overrides }, boardName, angle, surface: 'player_card' } : null,
  });

function viewProps(): LogbookNoteSheetViewProps {
  if (!view.props) {
    throw new Error('the composer drew nothing');
  }
  return view.props;
}

function saveAt(index: number): Save {
  const save = saves.list[index] as Save | undefined;
  if (!save) {
    throw new Error(`no save ${index}`);
  }
  return save;
}

const type = (text: string) => act(() => viewProps().onChangeText(text));
const tapSave = () => act(async () => viewProps().onSave());
// Braces: Cancel hands back the guard's promise, which waits for the answer to its question.
const tapCancel = () =>
  act(async () => {
    viewProps().onCancel();
  });
const answer = (yes: boolean) => act(async () => dialog.answer(yes));

const logA = makeEntry({ uuid: 'log-a' });
const logB = makeEntry({ uuid: 'log-b', climb_uuid: 'climb-2' });
const onB: Shown = { climb: { uuid: 'climb-2', name: 'Second Climb' } };

beforeEach(() => {
  saves.list = [];
  dialog.asked = [];
  credentials.generation = 1;
  analytics.track.mockClear();
  onClose.mockClear();
  privacy.audience = undefined;
  privacy.calls = [];
  view.props = null;
});

describe('LogbookNoteSheet: one log', () => {
  it('saves the note and nothing else on the log, then closes', async () => {
    render(sheet(makeEntry()));
    type('  Left heel, then go. ');
    await tapSave();

    expect(saves.list).toHaveLength(1);
    expect(saveAt(0).variables).toEqual({ uuid: 'tick-1', input: { comment: 'Left heel, then go.' } });
    expect(viewProps().saving).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    await saveAt(0).land();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('sends one save however often Save is tapped while it runs', async () => {
    render(sheet(makeEntry()));
    type('Left heel');
    await tapSave();
    await tapSave();
    expect(saves.list).toHaveLength(1);
  });

  it('keeps the words and says so in the sheet when the save fails', async () => {
    render(sheet(makeEntry()));
    type('Left heel');
    await tapSave();
    await saveAt(0).fail();

    expect(viewProps()).toMatchObject({
      text: 'Left heel',
      error: 'mobile.logbook.note.saveFailed',
      canSave: true,
      saving: false,
      visible: true,
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.asked).toEqual([]);
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('forgets the words and the failure together when they are discarded', async () => {
    const { rerender } = render(sheet(makeEntry()));
    type('Left heel');
    await tapSave();
    await saveAt(0).fail();
    await tapCancel();
    expect(dialog.asked.at(-1)?.title).toBe('unsavedChanges.title');
    await answer(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(sheet(null));
    rerender(sheet(makeEntry()));
    expect(viewProps()).toMatchObject({ text: '', error: null });
  });

  it('asks before losing changed words, and only then', async () => {
    render(sheet(makeEntry()));
    expect(viewProps().enablePanDownToClose).toBe(true);
    type('Left');
    expect(viewProps().enablePanDownToClose).toBe(false);
    await tapCancel();
    await answer(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(viewProps().text).toBe('Left');
  });

  it('sends one saved event, saying whether the log had a note, and none of its words', async () => {
    render(sheet(makeEntry({ comment: 'Old words' })));
    type('New words');
    await tapSave();
    expect(analytics.track).not.toHaveBeenCalled();
    await saveAt(0).land();

    expect(analytics.track.mock.calls).toEqual([
      ['Logbook Note Saved', { surface: 'player_card', result: 'send', minutesSinceLog: 10, edited: true }],
    ]);
  });

  it('lets a note be cleared, which is not a note saved', async () => {
    render(sheet(makeEntry({ comment: 'Old words' })));
    type('');
    await tapSave();
    expect(saveAt(0).variables).toEqual({ uuid: 'tick-1', input: { comment: '' } });
    await saveAt(0).land();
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
    expect(saves.list).toEqual([]);
  });
});

describe('LogbookNoteSheet: the grade it quotes', () => {
  const starterIds = () => viewProps().starters.map((starter) => starter.id);

  it('leads the subtitle, and offers "Soft for", for a log at the angle it was opened at', () => {
    render(sheet(makeEntry()));
    expect(viewProps().subtitle).toBe('V5 · Guessing Games');
    expect(starterIds()).toContain('soft');
  });

  it.each([
    ['a log at another angle', makeEntry({ angle: 50 }), {}],
    [
      'a spray climb graded at another angle',
      makeEntry(),
      { boardName: 'spray', climb: { statsAngle: 30 } } satisfies Shown,
    ],
  ])('is left out for %s', (_label, entry, shown) => {
    render(sheet(entry, shown));
    expect(viewProps().subtitle).toBe('Guessing Games');
    expect(starterIds()).not.toContain('soft');
  });
});

// A crew advancing the queue closes the composer mid-sentence, or mid-save.
describe('LogbookNoteSheet: more than one log', () => {
  it('keeps the unsaved words of every log, each for its own', () => {
    const { rerender } = render(sheet(logA));
    type('Words on A');
    rerender(sheet(null));
    rerender(sheet(logB, onB));
    expect(viewProps().text).toBe('');
    type('Words on B');
    rerender(sheet(null));
    rerender(sheet(logA));
    expect(viewProps().text).toBe('Words on A');
    rerender(sheet(logB, onB));
    expect(viewProps().text).toBe('Words on B');
  });

  it('leaves the second log free while the first one saves, and closes neither early', async () => {
    const { rerender } = render(sheet(logA));
    type('Words on A');
    await tapSave();
    rerender(sheet(logB, onB));
    expect(viewProps()).toMatchObject({ saving: false, enablePanDownToClose: true, text: '' });

    type('Words on B');
    expect(viewProps().canSave).toBe(true);
    await tapSave();
    expect(saves.list.map((save) => (save as Save).variables)).toEqual([
      { uuid: 'log-a', input: { comment: 'Words on A' } },
      { uuid: 'log-b', input: { comment: 'Words on B' } },
    ]);

    await saveAt(0).land();
    expect(onClose).not.toHaveBeenCalled();
    expect(viewProps()).toMatchObject({ saving: true, text: 'Words on B' });
    await saveAt(1).fail();
    expect(viewProps()).toMatchObject({ saving: false, text: 'Words on B', error: 'mobile.logbook.note.saveFailed' });
    expect(analytics.track).toHaveBeenCalledTimes(1);
  });

  it('names the climb in a dialog when a save fails after its sheet closed, and tries again', async () => {
    const { rerender } = render(sheet(logA));
    type('Words on A');
    await tapSave();
    rerender(sheet(logB, onB));
    await saveAt(0).fail();

    expect(dialog.asked).toHaveLength(1);
    expect(dialog.asked[0]?.message).toBe('mobile.logbook.note.lateFailureMessage:Guessing Games');
    expect(viewProps().error).toBeNull();
    await answer(true);
    expect(saveAt(1).variables).toEqual({ uuid: 'log-a', input: { comment: 'Words on A' } });
    await saveAt(1).land();
    expect(dialog.asked).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps the words of a late failure the climber leaves for now', async () => {
    const { rerender } = render(sheet(logA));
    type('Words on A');
    await tapSave();
    rerender(sheet(null));
    await saveAt(0).fail();
    await answer(false);
    rerender(sheet(logA));
    expect(viewProps()).toMatchObject({ text: 'Words on A', error: 'mobile.logbook.note.saveFailed' });
  });

  it('still says so, and can resend, once the player is gone', async () => {
    const { unmount } = render(sheet(logA));
    type('Words on A');
    await tapSave();
    unmount();
    await saveAt(0).fail();
    expect(dialog.asked).toHaveLength(1);
    await answer(true);
    expect(saveAt(1).variables).toEqual({ uuid: 'log-a', input: { comment: 'Words on A' } });
  });

  it('says nothing about one account’s note to the next', async () => {
    const { rerender } = render(sheet(logA));
    type('Words on A');
    await tapSave();
    rerender(sheet(null));
    credentials.generation = 2;
    await saveAt(0).fail();
    expect(dialog.asked).toEqual([]);
  });
});
