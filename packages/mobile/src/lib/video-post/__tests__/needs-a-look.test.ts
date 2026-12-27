import { describe, expect, it } from 'vitest';
import { climbLog } from '../../../dev/fixtures/climb-logs';
import { NAMED_BOARD } from '../../../dev/fixtures/videos';
import { logFact, logOf, needsALook, type LookReason, type PlaceSoFar, type SendFacts } from '../needs-a-look';

const UPRIGHT = { width: 1080, height: 1920, startMs: 0, endMs: 20_000 };
const FINE: SendFacts = { log: 'found', isChanged: false };
type Row = [string, Partial<Parameters<typeof needsALook>[0]>, Partial<SendFacts>, LookReason[]];

describe('whether a ticked send needs a look before it goes up', () => {
  it.each<Row>([
    ['nothing', {}, {}, []],
    ['a smaller upright video', { width: 720, height: 1280 }, {}, []],
    ['exactly a minute', { endMs: 60_000 }, {}, []],
    ['an uncertain logged send', { checkFinishBeforePost: true }, {}, ['finish']],
    ['a minute out of a longer video', { startMs: 30_000, endMs: 90_000 }, {}, []],
    ['more than a minute', { endMs: 60_001 }, {}, ['long']],
    ['sideways', { width: 1920, height: 1080 }, {}, ['crop']],
    ['a 3:4 video', { width: 1536, height: 2048 }, {}, ['crop']],
    ['sideways with a crop they saved', { width: 1920, height: 1080, crop: { focusX: 0.5, focusY: 0.5 } }, {}, []],
    ['no log', {}, { log: 'none' }, ['log']],
    ['logs that didn’t load', {}, { log: 'unsure' }, ['unsure']],
    ['an edit in Photos', {}, { isChanged: true }, ['changed']],
    ['an edit in Photos that the app took in before', { isResetByEdit: true }, {}, ['changed']],
    ['a phone that can’t say if it was edited', {}, { isChanged: null }, ['unsure']],
    [
      'all of it',
      { width: 1, height: 1, endMs: 90_000, checkFinishBeforePost: true },
      { log: 'none', isChanged: true },
      ['finish', 'crop', 'long', 'changed', 'log'],
    ],
  ])('%s', (_what, clip, facts, reasons) => {
    expect(needsALook({ ...UPRIGHT, ...clip }, { ...FINE, ...facts })).toEqual(reasons);
  });
});

const log = climbLog('mine');
const filed = { tickUuid: null, recordedAt: Date.parse(log.climbed_at), angle: 40, isMirror: false };

describe('whether a log is surely the one of a video', () => {
  it.each([
    ['the one it is filed under', { ...filed, tickUuid: 'mine', angle: 55 }, log, [], 'found'],
    ['that one, with another send that day', { ...filed, tickUuid: 'mine' }, log, [climbLog('other', 3)], 'found'],
    ['another one than it is filed under', { ...filed, tickUuid: 'other' }, log, [], 'none'],
    ['a new one', filed, null, [], 'none'],
    ['the only send of that day', filed, log, [], 'found'],
    ['one of two sends that day', filed, log, [climbLog('other', 3)], 'none'],
    ['the send of that day, there twice', filed, log, [log], 'found'],
    ['a send next to a try of that day', filed, log, [climbLog('try', 3, { is_ascent: false })], 'found'],
    ['a send next to one at another angle', filed, log, [climbLog('steep', 3, { angle: 55 })], 'found'],
    ['one of another day', filed, climbLog('mine', 24 * 5), [], 'none'],
    ['a try of that day', filed, climbLog('mine', 2, { is_ascent: false }), [], 'none'],
    ['the send at another angle', { ...filed, angle: 45 }, log, [], 'none'],
    ['the send the other way round', { ...filed, isMirror: true }, log, [], 'none'],
    ['the send of the day an undated one came in', { ...filed, undated: { sessionId: null } }, log, [], 'none'],
    ['the one an undated one is on', { ...filed, undated: { sessionId: null }, tickUuid: 'mine' }, log, [], 'found'],
  ])('%s', (_what, clip, found, others, fact) => {
    expect(logFact(clip, found, found ? [found, ...others] : others)).toBe(fact);
  });
});

describe('whether the log and the board can go up unseen', () => {
  const clip = { ...filed, tickUuid: 'mine' };
  const place = ({
    log: given,
    ...changes
  }: Partial<Omit<PlaceSoFar, 'log'>> & { log?: Partial<PlaceSoFar['log']> }) => ({
    board: NAMED_BOARD,
    boardList: 'ready' as const,
    isReady: true,
    problem: null,
    ...changes,
    log: {
      on: { kind: 'log' as const, log },
      choices: { list: 'ready' as const, logs: [log] },
      isWaiting: false,
      audience: 'public' as const,
      ...given,
    },
  });
  const among = (...logs: (typeof log)[]) => ({ log: { choices: { list: 'ready' as const, logs } } });
  const SAME_MOMENT = { ...climbLog('other'), climbed_at: log.climbed_at };
  it.each<[string, Parameters<typeof place>[0], ReturnType<typeof logOf>]>([
    ['everything is known', {}, 'found'],
    ['there is no board', { board: null }, 'found'],
    ['the logbook didn’t load', { log: { choices: { list: 'failed', logs: [] } } }, 'unsure'],
    ['the boards didn’t load', { board: null, boardList: 'failed' }, 'unsure'],
    ['the logbook is loading', { log: { choices: { list: 'loading', logs: [] } } }, null],
    ['the boards are loading', { board: null, boardList: 'loading' }, null],
    ['nobody said yet who sees the log', { log: { audience: 'unknown' } }, null],
    ['the log is still being saved', { log: { isWaiting: true } }, null],
    ['it would be a new log', { log: { on: { kind: 'new', angle: 40, climbedAt: log.climbed_at } } }, 'none'],
    ['its log isn’t in the logbook', { log: { on: { kind: 'unseen' } } }, 'unsure'],
    ['something has to be done first', { isReady: false, problem: 'Pick a grade' }, 'unsure'],
    ['an older log is there too', among(climbLog('old', 30), log), 'found'],
    ['a newer log can have named the board', among(climbLog('new', 1), log), 'unsure'],
    ['another log of the same moment can have named it', among(log, SAME_MOMENT), 'unsure'],
    ['two logs of the same moment have no board', { ...among(log, SAME_MOMENT), board: null }, 'found'],
  ])('%s', (_what, changes, fact) => {
    expect(logOf(clip, place(changes))).toBe(fact);
  });
});
