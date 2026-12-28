// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportJob } from '../../../lib/attempts/import-job-state';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { LoggedSend, ReviewCandidate, ReviewMatch } from '../../../lib/attempts/match-clips';
import type { OutcomeSuggestion } from '../../../lib/attempts/suggest-outcome';
import { useVideoReview } from '../use-video-review';

const { maps, pick, stop, show, success } = vi.hoisted(() => {
  const maps = () => ({ matches: new Map(), outcomes: new Map(), logs: new Map() });
  return {
    maps,
    success: vi.fn(),
    pick: vi.fn(),
    stop: vi.fn(),
    show: {
      job: null as ImportJob | null,
      revision: 0,
      found: { sends: [] as LoggedSend[], since: -Infinity, recent: [], loading: false, ...maps() },
    },
  };
});
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('../../../lib/attempts/use-ending-scan', () => ({ canCheckEndings: () => false, useEndingScan: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../open-intake', () => ({ openIntake: () => {}, hadNoPicker: () => false, hadNoRoom: async () => false }));
vi.mock('../use-import-gate', () => {
  const gate = { step: null, pass: async () => ({ kind: 'copy' }) };
  return { useImportGate: () => gate };
});
vi.mock('../use-link-questions', () => {
  const ask = async () => 'leave';
  return { useLinkQuestions: () => ask };
});
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => show.revision }));
vi.mock('../../../lib/attempts/import-job', () => ({
  startImport: pick,
  stopImport: stop,
}));
vi.mock('../../../lib/attempts/import-job-state', () => ({
  importJob: () => show.job,
  useImportJob: () => show.job,
  isImporting: (job: ImportJob | null) => !!job && job.phase !== 'done',
  hasFailed: (job: ImportJob | null) => job?.phase === 'done' && job.slots.length > 0,
}));
vi.mock('../../../lib/attempts/use-review-matches', () => ({ useReviewMatches: () => show.found }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {}, hapticSuccess: success }));

const project = {
  boardName: 'tension',
  layoutId: 8,
  angle: 40,
  isMirror: true,
  climbName: 'Moonlight',
  climbUuid: 'one',
  sessionId: 's1',
  tickUuid: 't1',
};
const first: ReviewClip = {
  id: 'a',
  addedAt: 1,
  filmedMs: 1,
  durationMs: 5000,
  width: 100,
  height: 100,
  bytes: 500,
  project: null,
  outcome: null,
};
const second: ReviewClip = { ...first, id: 'b', filmedMs: null };
const third: ReviewClip = { ...first, id: 'c', filmedMs: 3 };
/** What the logbook makes of these videos. */
function suggest(...entries: [ReviewClip, 'log' | 'lit', 'try' | 'send'][]) {
  const matches = new Map<string, ReviewMatch>();
  const outcomes = new Map<string, OutcomeSuggestion>();
  for (const [clip, evidence, outcome] of entries) {
    const isLogged = evidence === 'log';
    const suggested: ReviewCandidate = {
      project: isLogged ? project : { ...project, tickUuid: null },
      tickAt: isLogged ? 1 : null,
      wallAt: isLogged ? null : 1,
    };
    matches.set(clip.id, { suggested, candidates: [suggested] });
    outcomes.set(clip.id, { outcome, source: 'log' });
  }
  show.found = { ...show.found, matches, outcomes };
}
const job = (patch: Partial<ImportJob> = {}) =>
  ({ phase: 'importing', total: 2, landed: [], repeats: 0, slots: [], ...patch }) as unknown as ImportJob;
function phone(rows: ReviewClip[] = [first, second]) {
  const database = {
    current: vi.fn(() => true),
    reviewClips: vi.fn(async () => rows),
    updateReview: vi.fn(async () => {}),
    finishReview: vi.fn(async () => {}),
    discardReview: vi.fn(async () => {}),
  };
  const archive = database as unknown as Archive;
  const close = vi.fn();
  /** What the archive and the import say from now on. */
  const now = (clips: ReviewClip[], running: ImportJob | null = null) => {
    database.reviewClips.mockResolvedValue(clips);
    show.job = running;
    show.revision += 1;
  };
  const start = (mode: 'add' | 'resume' = 'resume', intent = { archive, mode, surface: 'logbook' as const }) =>
    renderHook((focused: boolean) => useVideoReview(intent, focused, close), { initialProps: true });
  return { database, archive, close, start, now };
}
beforeEach(() => {
  vi.resetAllMocks();
  show.job = null;
  show.found = { ...show.found, ...maps(), sends: [] };
});
afterEach(cleanup);

/** Lets the double tap window pass. */
const later = () => {
  vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1000);
};
describe('private video review', () => {
  const at = ({ current }: { current: ReturnType<typeof useVideoReview> }) => ({
    screen: current.place.screen,
    id: current.reading?.clip.id,
  });

  it('starts on the list, and one save files what the logbook suggested exactly as shown', async () => {
    suggest([first, 'log', 'try'], [second, 'log', 'send'], [third, 'lit', 'send']);
    const { database, start } = phone([first, second, third]);
    const { result } = start();
    await waitFor(() => expect(result.current.count).toBe(2));
    expect(at(result)).toEqual({ screen: 'list', id: undefined });
    expect(pick).not.toHaveBeenCalled();
    expect(database.updateReview).not.toHaveBeenCalled();
    act(() => result.current.finish());
    await waitFor(() => expect(result.current.place).toMatchObject({ screen: 'saved', saved: { ids: ['a', 'b'] } }));
    expect(database.finishReview).toHaveBeenCalledWith(
      ['a', 'b'],
      new Map([
        ['a', { project, outcome: 'try' }],
        ['b', { project, outcome: 'send' }],
      ]),
    );
    expect(success).toHaveBeenCalledTimes(1);
    expect(result.current.clips).toEqual([third]);
    act(() => result.current.showList());
    expect(at(result).screen).toBe('list');
  });

  it('flips a result in place, and a tap on a climb that was only lit accepts that climb', async () => {
    suggest([first, 'lit', 'send']);
    const { database, start } = phone([first, second]);
    const { result } = start();
    await waitFor(() => expect(result.current.ordered).toHaveLength(2));
    expect(result.current.count).toBe(0);
    const row = (id: string) => result.current.ordered.find(({ clip }) => clip.id === id)!;
    act(() => result.current.flip(row('a'), 'try'));
    const lit = { ...project, tickUuid: null };
    await waitFor(() => expect(result.current.count).toBe(1));
    expect(database.updateReview).toHaveBeenLastCalledWith(['a'], { project: lit, outcome: 'try' });
    act(() => result.current.flip(row('a'), 'send'));
    await waitFor(() => expect(row('a').outcome).toBe('send'));
    act(() => result.current.flip(row('b'), 'try'));
    await waitFor(() => expect(row('b').outcome).toBe('try'));
    // A result without a climb is no destination yet.
    expect(result.current.count).toBe(1);
    expect(at(result).screen).toBe('list');
  });

  it('takes quick taps on several rows, and shows what is stored when one fails', async () => {
    suggest([first, 'log', 'try'], [second, 'log', 'try'], [third, 'log', 'try']);
    const { database, start } = phone([first, second, third]);
    const { result } = start();
    await waitFor(() => expect(result.current.count).toBe(3));
    const outcomes = () => result.current.clips.map(({ outcome }) => outcome);
    const tap = (id: string) => {
      const row = result.current.ordered.find(({ clip }) => clip.id === id)!;
      result.current.flip(row, row.outcome === 'try' ? 'send' : 'try');
    };
    database.updateReview.mockReturnValue(new Promise(() => {}));
    act(() => ['a', 'b', 'c'].forEach(tap));
    expect(outcomes()).toEqual(['send', 'send', 'send']);
    expect(result.current.busy).toBe(false);
    act(() => tap('b'));
    expect(outcomes()).toEqual(['send', 'try', 'send']);
    database.updateReview.mockRejectedValueOnce(new Error('private/path'));
    act(() => tap('c'));
    await waitFor(() => expect(result.current.error).toBe('attempts.changeFailed'));
    expect(outcomes()).toEqual([null, null, null]);
  });

  it('hands on the sends on hand, those logged here, and which videos have no date', async () => {
    suggest([first, 'log', 'send'], [second, 'log', 'send']);
    show.found.sends = [{ project, at: 1 }];
    const { result } = phone([first, second]).start();
    await waitFor(() => expect(result.current.count).toBe(2));
    const here = { project, at: 2 };
    act(() => result.current.noteLogged(here));
    act(() => result.current.finish());
    await waitFor(() => expect(at(result).screen).toBe('saved'));
    const saved = { undated: new Set(['b']), book: { sends: [{ project, at: 1 }, here] } };
    expect(result.current.place).toMatchObject({ saved });
  });

  it('opens no video by itself after the climber answered or saved something', async () => {
    suggest([first, 'log', 'try']);
    const { start, now } = phone([first]);
    show.job = job();
    const { result, rerender } = start();
    await waitFor(() => expect(result.current.count).toBe(1));
    act(() => result.current.finish());
    await waitFor(() => expect(at(result).screen).toBe('saved'));
    now([third]);
    rerender(true);
    await waitFor(() => expect(result.current.clips).toEqual([third]));
    expect(at(result).screen).toBe('saved');
  });

  it('has a list to go back to once more videos join the only one', async () => {
    const { start, now, close } = phone([first]);
    const { result, rerender } = start();
    await waitFor(() => expect(result.current.isAlone).toBe(true));
    now([first, third]);
    rerender(true);
    await waitFor(() => expect(result.current.ordered).toHaveLength(2));
    expect(result.current.isAlone).toBe(false);
    act(() => result.current.back());
    expect(at(result).screen).toBe('list');
    expect(close).not.toHaveBeenCalled();
  });

  it('takes back a climb given to a pile, and a result together with the climb it asked for', async () => {
    const mine = { ...project, climbName: 'Other' };
    const answered = { ...second, project: mine, outcome: 'try' as const };
    const { start } = phone([first, answered]);
    const { result } = start();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => result.current.chooseFor(['a', 'b']));
    act(() => result.current.choose(project));
    await waitFor(() => expect(result.current.canUndo).toBe(true));
    expect(at(result).screen).toBe('list');
    act(() => result.current.undo());
    await waitFor(() => expect(result.current.canUndo).toBe(false));
    expect(result.current.clips).toEqual([first, answered]);

    act(() => result.current.watch('a'));
    act(() => result.current.mark('send'));
    await waitFor(() => expect(at(result).screen).toBe('choose'));
    act(() => result.current.choose(project));
    await waitFor(() => expect(at(result).screen).toBe('list'));
    act(() => result.current.undo());
    await waitFor(() => expect(at(result)).toEqual({ screen: 'play', id: 'a' }));
    expect(result.current.clips[0]).toEqual(first);
  });

  it('does not label the next video with the second tap of a double tap', async () => {
    suggest([first, 'log', 'try'], [third, 'lit', 'try']);
    const { database, start } = phone([first, third]);
    const { result } = start();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => result.current.watch('a'));
    act(() => result.current.mark('send'));
    await waitFor(() => expect(at(result).id).toBe('c'));
    act(() => result.current.mark('send'));
    expect(database.updateReview).toHaveBeenCalledTimes(1);
    later();
    act(() => result.current.mark('send'));
    await waitFor(() => expect(database.updateReview).toHaveBeenCalledTimes(2));
  });

  it('gives a whole pile one climb and comes back to where it was asked', async () => {
    const { database, start } = phone([first, second]);
    const { result } = start();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => result.current.chooseFor(['a', 'b']));
    expect(result.current.chosen.map(({ clip }) => clip.id)).toEqual(['a', 'b']);
    act(() => result.current.choose(project));
    await waitFor(() => expect(at(result).screen).toBe('list'));
    expect(database.updateReview.mock.calls).toEqual([[['a', 'b'], { project }]]);
    expect(result.current.groups).toHaveLength(1);
  });

  it('labels in the player with the climb on screen, moves on, and undoes on the same frame', async () => {
    suggest([first, 'log', 'try'], [third, 'log', 'try']);
    const { database, start } = phone([first, second, third]);
    const { result } = start();
    await waitFor(() => expect(result.current.ordered).toHaveLength(3));
    act(() => result.current.watch('a'));
    act(() => {
      result.current.remember(2.75);
      result.current.mark('send');
      result.current.mark('try');
    });
    // The third one has an answer already, so only the second still asks for one.
    await waitFor(() => expect(at(result)).toEqual({ screen: 'play', id: 'b' }));
    expect(database.updateReview.mock.calls).toEqual([[['a'], { outcome: 'send', project }]]);
    act(() => result.current.undo());
    await waitFor(() => expect(at(result).id).toBe('a'));
    expect(result.current.initialTime).toBe(2.75);
    expect(database.updateReview).toHaveBeenLastCalledWith(['a'], { outcome: null, project: null });
    expect(result.current.canUndo).toBe(false);
  });

  it('asks for a climb after a result without one, then goes on', async () => {
    const { start } = phone([first, second]);
    const { result } = start();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => result.current.watch('b'));
    act(() => result.current.mark('send'));
    await waitFor(() => expect(at(result).screen).toBe('choose'));
    act(() => result.current.choose(project));
    await waitFor(() => expect(at(result)).toEqual({ screen: 'play', id: 'a' }));
    act(() => result.current.skip());
    expect(at(result).screen).toBe('list');
    expect(result.current.count).toBe(1);
  });

  it('opens the only video at once, and leaving it leaves the review', async () => {
    const { start, close } = phone([first]);
    const { result } = start();
    await waitFor(() => expect(at(result)).toEqual({ screen: 'play', id: 'a' }));
    act(() => result.current.back());
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('walks back from the player to the list, and leaves from there', async () => {
    const { start, close } = phone();
    const { result } = start();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => result.current.watch('a'));
    act(() => result.current.chooseFor(['a']));
    act(() => result.current.back());
    expect(at(result)).toEqual({ screen: 'play', id: 'a' });
    act(() => result.current.back());
    expect(at(result).screen).toBe('list');
    expect(close).not.toHaveBeenCalled();
    act(() => result.current.back());
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('stays put on a failed write, and leaves a missing movie out of the next save', async () => {
    const answers = [first, second].map((clip) => ({ ...clip, project, outcome: 'send' as const }));
    const { database, start } = phone(answers);
    const { result } = start();
    await waitFor(() => expect(result.current.count).toBe(2));
    act(() => result.current.watch('a'));
    database.updateReview.mockRejectedValueOnce(new Error('private/path'));
    act(() => result.current.mark('try'));
    await waitFor(() => expect(result.current.error).toBe('attempts.changeFailed'));
    expect(at(result)).toEqual({ screen: 'play', id: 'a' });
    database.finishReview.mockRejectedValueOnce(new Error('private/path'));
    database.reviewClips.mockResolvedValue([answers[0], { ...answers[1], missing: true }]);
    act(() => result.current.finish());
    await waitFor(() => expect(result.current.count).toBe(1));
    act(() => result.current.finish());
    await waitFor(() =>
      expect(result.current.place).toMatchObject({ screen: 'saved', saved: { ids: [expect.any(String)] } }),
    );
    expect(database.finishReview).toHaveBeenLastCalledWith(['a'], expect.anything());
    expect(success).toHaveBeenCalledTimes(1);
  });

  it('adds videos on the list without moving anything that is open', async () => {
    const { start, now, close } = phone([first, second]);
    const { result, rerender } = start();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    pick.mockResolvedValue('started');
    act(() => result.current.add());
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    act(() => result.current.watch('b'));
    now([third, first, second], job());
    rerender(true);
    await waitFor(() => expect(result.current.clips).toHaveLength(3));
    expect(at(result)).toEqual({ screen: 'play', id: 'b' });
    expect(result.current.canAdd).toBe(false);
    // The pages keep their order while one is open, also behind the climbs. The list has it as it was filmed.
    const order = () => result.current.ordered.map(({ clip }) => clip.id);
    expect(order()).toEqual(['a', 'b', 'c']);
    act(() => result.current.chooseFor(['b']));
    expect(order()).toEqual(['a', 'b', 'c']);
    act(() => result.current.back());
    act(() => result.current.back());
    expect(order()).toEqual(['c', 'a', 'b']);
    pick.mockResolvedValue('dismissed');
    show.job = null;
    rerender(true);
    act(() => result.current.add());
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(2));
    expect(close).not.toHaveBeenCalled();
  });

  it('opens a single new video, but never last week’s one while the new one is on its way', async () => {
    const { start, now } = phone([first]);
    pick.mockImplementation(async () => {
      show.job = job({ total: 1 });
      return 'started';
    });
    const { result, rerender } = start('add');
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    show.job = null;
    rerender(true);
    expect(at(result).screen).toBe('list');
    now([second]);
    rerender(true);
    await waitFor(() => expect(at(result)).toEqual({ screen: 'play', id: 'b' }));
    expect(result.current.busy).toBe(false);
  });

  it('keeps a video that lands while a label is being saved', async () => {
    const { database, start, now } = phone();
    const { result, rerender } = start();
    await waitFor(() => expect(result.current.loaded).toBe(true));
    let written: () => void = () => {};
    database.updateReview.mockReturnValueOnce(new Promise<void>((done) => (written = done)));
    act(() => result.current.flip(result.current.ordered[0], 'try'));
    now([first, second, third], job());
    rerender(true);
    await waitFor(() => expect(result.current.clips).toHaveLength(3));
    act(() => written());
    await waitFor(() => expect(result.current.clips.some(({ outcome }) => outcome === 'try')).toBe(true));
    expect(result.current.clips.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });

  it('shows an import that is already running instead of opening Photos again', async () => {
    const { start, close } = phone([]);
    show.job = job();
    const { result } = start('add');
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(pick).not.toHaveBeenCalled();
    act(() => result.current.stop());
    expect(stop).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it('shows what an earlier import could not bring, and still opens Photos for new videos', async () => {
    const { start } = phone([]);
    show.job = job({ phase: 'done', slots: [{ index: 0, state: 'failed', problem: 'offline' }] as never });
    const { result } = start('resume');
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(pick).not.toHaveBeenCalled();
    expect(result.current.canAdd).toBe(true);
    start('add');
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
  });

  it('removes a video and stays open for the ones that landed meanwhile', async () => {
    const { database, start, close } = phone([first]);
    const { result } = start();
    await waitFor(() => expect(at(result).id).toBe('a'));
    database.discardReview.mockImplementationOnce(async () => {
      database.reviewClips.mockResolvedValue([second]);
    });
    act(() => result.current.remove());
    await waitFor(() => expect(result.current.clips).toEqual([second]));
    expect(at(result).screen).toBe('list');
    expect(close).not.toHaveBeenCalled();
    act(() => result.current.watch('b'));
    database.reviewClips.mockResolvedValue([]);
    act(() => result.current.remove());
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it('goes back when Photos is dismissed instead of opening videos from another day', async () => {
    const { start, close } = phone([first]);
    pick.mockResolvedValue('dismissed');
    const { result } = start('add');
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(result.current.place.screen).toBe('list');
  });

  it('says so when the picker breaks, and can open it again', async () => {
    const { start } = phone([]);
    pick.mockRejectedValueOnce(new Error('private/path'));
    const { result } = start('add');
    await waitFor(() => expect(result.current.error).toBe('attempts.importFailed'));
    pick.mockResolvedValue('started');
    act(() => result.current.add());
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(2));
    expect(result.current.error).toBeUndefined();
  });

  it('does not pop a superseding share route when the picker is interrupted', async () => {
    const { start, close } = phone([]);
    let resolve: () => void = () => {};
    pick.mockReturnValue(new Promise((done) => (resolve = () => done('dismissed'))));
    const { rerender } = start();
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    rerender(false);
    await act(async () => resolve());
    expect(close).not.toHaveBeenCalled();
    rerender(true);
    expect(close).toHaveBeenCalledTimes(1);
    expect(pick).toHaveBeenCalledTimes(1);
  });
});
