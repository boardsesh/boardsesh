import { describe, expect, it } from 'vitest';
import { climbLog } from '../../../dev/fixtures/climb-logs';
import { logFact, needsALook, type LookReason, type SendFacts } from '../needs-a-look';

const UPRIGHT = { width: 1080, height: 1920, startMs: 0, endMs: 20_000 };
const FINE: SendFacts = { log: 'found', isChanged: false };
type Row = [string, Partial<Parameters<typeof needsALook>[0]>, Partial<SendFacts>, LookReason[]];

describe('whether a ticked send needs a look before it goes up', () => {
  it.each<Row>([
    ['nothing', {}, {}, []],
    ['a smaller upright video', { width: 720, height: 1280 }, {}, []],
    ['exactly a minute', { endMs: 60_000 }, {}, []],
    ['a minute out of a longer video', { startMs: 30_000, endMs: 90_000 }, {}, []],
    ['more than a minute', { endMs: 60_001 }, {}, ['long']],
    ['sideways', { width: 1920, height: 1080 }, {}, ['crop']],
    ['a 3:4 video', { width: 1536, height: 2048 }, {}, ['crop']],
    ['sideways with a crop they saved', { width: 1920, height: 1080, crop: { focusX: 0.5, focusY: 0.5 } }, {}, []],
    ['no log', {}, { log: 'none' }, ['log']],
    ['logs that didn’t load', {}, { log: 'unsure' }, ['unsure']],
    ['an edit in Photos', {}, { isChanged: true }, ['changed']],
    ['a phone that can’t say if it was edited', {}, { isChanged: null }, ['unsure']],
    [
      'all of it',
      { width: 1, height: 1, endMs: 90_000 },
      { log: 'none', isChanged: true },
      ['crop', 'long', 'changed', 'log'],
    ],
  ])('%s', (_what, clip, facts, reasons) => {
    expect(needsALook({ ...UPRIGHT, ...clip }, { ...FINE, ...facts })).toEqual(reasons);
  });
});

describe('whether a log is surely the one of a video', () => {
  const log = climbLog('mine');
  const filed = { tickUuid: null, recordedAt: Date.parse(log.climbed_at), angle: 40, isMirror: false };
  it.each([
    ['the one it is filed under', { ...filed, tickUuid: 'mine', angle: 55 }, log, 'found'],
    ['another one than it is filed under', { ...filed, tickUuid: 'other' }, log, 'none'],
    ['a new one', filed, null, 'none'],
    ['the send of that day', filed, log, 'found'],
    ['one of another day', filed, climbLog('mine', 24 * 5), 'none'],
    ['a try of that day', filed, climbLog('mine', 2, { is_ascent: false }), 'none'],
    ['the send at another angle', { ...filed, angle: 45 }, log, 'none'],
    ['the send the other way round', { ...filed, isMirror: true }, log, 'none'],
  ])('%s', (_what, clip, found, fact) => {
    expect(logFact(clip, found)).toBe(fact);
  });
});
