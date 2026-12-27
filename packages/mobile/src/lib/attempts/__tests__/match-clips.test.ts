import { describe, it, expect } from 'vitest';
import type { VideoTick } from '../../../db/queries/video-ticks-local';
import { createReviewMatcher, type WallDisplay } from '../match-clips';
import { isBoundWall, readWallDisplays, wallRetentionMs, wallSnapshot } from '../match-wall';
import type { Archive } from '../archive';
import { acceptedReadings, readClips, reconcileEndings, reviewEnding } from '../review-groups';
import { suggestOutcomes } from '../suggest-outcome';

const now = Date.parse('2026-04-01T03:40:00.000Z');
const board = { uuid: 'wall', boardId: 99, layoutId: 8, boardType: 'kilter', angle: 40 };
const clip = { id: 'clip', filmedMs: now, durationMs: 40_000 };
const tick: VideoTick = {
  uuid: 'tick',
  boardType: 'kilter',
  climbName: 'Tall Order',
  climbUuid: 'tall',
  layoutId: 8,
  angle: 40,
  isMirror: false,
  sessionId: 'session',
  climbedAt: '2026-04-01 03:40:55',
  status: 'send',
};
const event = {
  climbUuid: 'tall',
  angle: 40,
  name: 'Tall Order',
  mirrored: false,
  seq: 2,
  sentAt: '2026-04-01T03:39:15Z',
};
const [display] = readWallDisplays(board, [event], now);
const match = (ticks: VideoTick[], displays: WallDisplay[] = []) =>
  createReviewMatcher(ticks, displays)([clip]).matches.get(clip.id)!;

describe('suggestions from local timestamps', () => {
  it('combines an earlier wall display with the owner’s later log, filling missing catalogue fields', () => {
    const { suggested, candidates } = match([{ ...tick, layoutId: null, climbName: null }], [display]);
    expect(candidates).toEqual([suggested]);
    expect(suggested).toEqual({
      project: { ...display.project, tickUuid: 'tick', sessionId: 'session' },
      wallAt: now - 45_000,
      tickAt: now + 55_000,
    });
  });

  it('takes the server’s words for no name as no name, and lets the wall say it', () => {
    const unnamed = { ...tick, climbName: 'Unknown Climb' };
    expect(match([unnamed], [display]).suggested?.project.climbName).toBe('Tall Order');
    expect(match([unnamed]).suggested?.project).toMatchObject({ climbName: '', tickUuid: 'tick' });
    // Offered by name only, so without one there is nothing to offer.
    const far = { ...unnamed, climbedAt: '2026-04-01 04:10:00' };
    expect(match([far])).toMatchObject({ next: undefined, nearest: undefined, session: [] });
  });

  it('can suggest a single tick for each of ten physical attempts without inventing an outcome', () => {
    const clips = Array.from({ length: 10 }, (_, index) => ({
      id: String(index),
      filmedMs: now - 25_000 * index,
      durationMs: 20_000,
    }));
    const { matches } = createReviewMatcher([tick], [])(clips);
    expect(matches.size).toBe(10);
    for (const result of matches.values()) {
      expect(result.suggested?.project.tickUuid).toBe('tick');
      expect(result.suggested?.project).not.toHaveProperty('outcome');
    }
  });

  it('keeps the climb and the finish replay without saving either tied recording as the send', () => {
    const recording = { ...clip, addedAt: now, width: 720, height: 1280, bytes: 500, outcome: null, project: null };
    const clips = [recording, { ...recording, id: 'edit', durationMs: 18_000, addedAt: now + 1000 }];
    const { matches, logs } = createReviewMatcher([tick], [display])(clips);
    const outcomes = suggestOutcomes(clips, matches, logs);
    const ending = reviewEnding({ rank: 0.92, anchorMs: 9000 }, recording.durationMs);
    if (!ending) {
      throw new Error('Expected a finish replay');
    }
    const { defaults, hints } = reconcileEndings(clips, outcomes, {
      hints: new Map([[recording.id, ending]]),
      visited: new Set(clips.map(({ id }) => id)),
    });
    const readings = readClips(clips, matches, defaults, hints);
    expect(readings.map(({ project }) => project?.tickUuid)).toEqual(['tick', 'tick']);
    expect(readings.map(({ hint }) => hint)).toEqual(['send', null]);
    expect(hints.get(recording.id)?.loop).toEqual([5.5, 10.5]);
    expect(acceptedReadings(readings).size).toBe(0);
    const picked = [{ ...recording, outcome: 'send' as const }, clips[1]];
    const confirmed = suggestOutcomes(picked, matches, logs);
    expect([...acceptedReadings(readClips(picked, matches, confirmed)).keys()]).toEqual([recording.id]);
  });

  it('never substitutes the import time and detaches unrelated tick and session IDs from recents', () => {
    const { matches, recent } = createReviewMatcher([tick], [display])([{ ...clip, filmedMs: null }]);
    expect(matches.get('clip')).toEqual({ suggested: null, candidates: [] });
    expect(recent).toHaveLength(1);
    expect(recent[0].project).toEqual({ ...display.project, sessionId: null, tickUuid: null });
  });

  it('leaves a choice when two nearby ticks could both explain a video', () => {
    const other = { ...tick, uuid: 'other', climbUuid: 'slab', climbedAt: '2026-04-01T03:41:30Z' };
    const result = match([other, tick]);
    expect(result.suggested).toBeNull();
    expect(result.candidates.map((choice) => choice.project.tickUuid)).toEqual(['tick', 'other']);
    expect(match([{ ...other, climbedAt: '2026-04-01T03:44:30Z' }, tick]).suggested?.project.tickUuid).toBe('tick');
  });

  it('takes the closest of several logs of one climb when they all say the same', () => {
    const again = { ...tick, uuid: 'again', climbedAt: '2026-04-01T03:41:30Z' };
    expect(match([again, tick]).suggested?.project.tickUuid).toBe('tick');
    const sends = match([{ ...again, status: 'attempt' }, tick]);
    expect(sends.suggested).toBeNull();
    expect(sends.candidates.map(({ project }) => project.tickUuid)).toEqual(['tick', 'again']);
  });

  it('takes the log made after filming over a closer one of the same climb from before it', () => {
    const earlier = { ...tick, uuid: 'earlier', status: 'attempt' as const, climbedAt: '2026-04-01T03:39:55Z' };
    const later = { ...earlier, uuid: 'later', climbedAt: '2026-04-01T03:41:50Z' };
    expect(match([earlier]).suggested?.project.tickUuid).toBe('earlier');
    expect(match([earlier, later]).suggested?.project.tickUuid).toBe('later');
  });

  it.each([
    ['its send', { status: 'send' as const }],
    ['another climb', { climbUuid: 'slab' }],
  ])('asks when the log made after filming has %s right behind it', (_, changes) => {
    const before = { ...tick, uuid: 'before', status: 'attempt' as const, climbedAt: '2026-04-01T03:39:59Z' };
    const after = { ...before, uuid: 'after', climbedAt: '2026-04-01T03:43:05Z' };
    const behind = { ...before, ...changes, uuid: 'behind', climbedAt: '2026-04-01T03:43:14Z' };
    expect(match([before, after]).suggested?.project.tickUuid).toBe('after');
    expect(match([before, after, behind]).suggested).toBeNull();
  });

  it('asks when another climb is as close, also behind a second log of the same climb', () => {
    const again = { ...tick, uuid: 'again', climbedAt: '2026-04-01T03:41:05Z' };
    const other = { ...tick, uuid: 'other', climbUuid: 'slab', climbedAt: '2026-04-01T03:41:30Z' };
    const result = match([other, again, tick]);
    expect(result.suggested).toBeNull();
    expect(result.candidates.map(({ project }) => project.tickUuid)).toEqual(['tick', 'again', 'other']);
  });

  it.each([{ angle: 50 }, { isMirror: true }, { layoutId: 3 }, { boardType: 'tension' }])(
    'keeps two choices when the same UUID has different settings %o',
    (changes) => {
      const result = match([{ ...tick, ...changes }], [display]);
      expect(result.suggested).toBeNull();
      expect(result.candidates).toHaveLength(2);
    },
  );

  it('offers a less certain log only as an alternative, and skips distant or unusable rows', () => {
    const result = match([
      { ...tick, uuid: 'temp-42' },
      { ...tick, climbedAt: 'bad' },
      { ...tick, climbedAt: '2026-04-01 03:47:00' },
      { ...tick, climbedAt: '2026-04-01 04:47:00' },
    ]);
    expect(result.suggested).toBeNull();
    expect(result.candidates).toHaveLength(1);
  });

  it('matches old imports throughout a 5,000-row logbook without truncating older dates', () => {
    const ticks = Array.from({ length: 5_000 }, (_, index) => ({
      ...tick,
      uuid: String(index),
      climbedAt: new Date(now - index * 3_600_000).toISOString(),
    }));
    const clips = [0, 99, 999, 4999].map((index) => ({
      ...clip,
      id: String(index),
      filmedMs: now - index * 3_600_000,
    }));
    const { matches } = createReviewMatcher(ticks, [])(clips);
    for (const { id } of clips) {
      expect(matches.get(id)?.suggested?.project.tickUuid).toBe(id);
    }
  });
});

describe('session logs', () => {
  const minutes = (count: number) => new Date(now + count * 60_000).toISOString();
  const slab = { ...tick, uuid: 'slab', climbUuid: 'slab', climbName: 'Slab', climbedAt: minutes(30) };
  const roof = { ...tick, uuid: 'roof', climbUuid: 'roof', climbName: 'Roof', climbedAt: minutes(50) };
  const elsewhere = { ...tick, uuid: 'home', sessionId: 'home', climbName: 'Home', climbedAt: minutes(20) };

  it('offers the next log of the session past ten minutes, without preselecting it', () => {
    const result = match([roof, slab]);
    expect(result.suggested).toBeNull();
    expect(result.next?.project.tickUuid).toBe('slab');
    expect(result.session?.map(({ project }) => project.tickUuid)).toEqual(['slab', 'roof']);
  });

  it('drops the next log when the wall showed another climb, or when a nearby log already explains the video', () => {
    expect(match([slab], [display]).next).toBeUndefined();
    const result = match([tick, slab]);
    expect(result.suggested?.project.tickUuid).toBe('tick');
    expect(result.next).toBeUndefined();
  });

  it('lists the session the review was opened from when two overlap, and none for an unrelated day', () => {
    const opened = { id: 'session', startedAt: now - 1_000, endedAt: now + 3_600_000 };
    const sessionOf = (session?: typeof opened, filmedMs = now) =>
      createReviewMatcher(
        [slab, elsewhere],
        [],
        session,
      )([{ ...clip, filmedMs }])
        .matches.get('clip')
        ?.session?.map(({ project }) => project.tickUuid);
    expect(sessionOf()).toEqual(['home']);
    expect(sessionOf(opened)).toEqual(['slab']);
    expect(sessionOf(opened, now - 86_400_000)).toBeUndefined();
  });

  it('reaches back to the start of the opened session for a project logged once at the end', () => {
    const late = { ...slab, climbedAt: minutes(100) };
    const from = (session?: { id: string; startedAt: number; endedAt: null }) =>
      createReviewMatcher([late], [], session)([clip]).matches.get('clip')?.next?.project.tickUuid;
    expect(from()).toBeUndefined();
    expect(from({ id: 'session', startedAt: now - 60_000, endedAt: null })).toBe('slab');
  });

  it('keeps the tries before the first log when the session is only known to start there', () => {
    const start = now + 30 * 60_000;
    const opened = createReviewMatcher([slab], [], { id: 'session', startedAt: start, endedAt: start })([clip]);
    expect(opened.matches.get('clip')?.next?.project.tickUuid).toBe('slab');
  });

  it('places logs that have no session yet by the clock, alone or inside a known session', () => {
    const waiting = { ...slab, sessionId: null };
    const ids = (ticks: (typeof tick)[]) => {
      const result = match(ticks);
      return [result.next?.project.tickUuid, result.session?.map(({ project }) => project.tickUuid)];
    };
    expect(ids([waiting as typeof tick, { ...roof, climbedAt: minutes(40) }])).toEqual(['slab', ['slab', 'roof']]);
    expect(ids([waiting as typeof tick, { ...roof, sessionId: null } as unknown as typeof tick])).toEqual([
      'slab',
      ['slab', 'roof'],
    ]);
  });
});

describe('wall evidence', () => {
  it('keeps the climb lit at the start for confirmation when a different climb was logged nearby', () => {
    const other = { ...tick, climbUuid: 'other', climbName: 'Different problem' };
    const recording = { ...clip, addedAt: now, width: 720, height: 1280, bytes: 500, outcome: null, project: null };
    const { matches, logs } = createReviewMatcher([other], [display])([recording]);
    const result = matches.get(clip.id)!;
    expect(result.suggested).toEqual({ project: display.project, wallAt: display.wallAt, tickAt: null });
    expect(result.candidates.map(({ project }) => project.tickUuid)).toContain('tick');
    const outcomes = suggestOutcomes([recording], matches, logs);
    expect(outcomes.size).toBe(0);
    const readings = readClips([recording], matches, outcomes);
    expect(readings[0]).toMatchObject({ evidence: 'lit', isReady: false });
    expect(acceptedReadings(readings).size).toBe(0);
  });

  it('keeps a repeated display without choosing between nearly simultaneous logs', () => {
    const other = { ...tick, uuid: 'other', climbUuid: 'other', climbedAt: '2026-04-01 03:40:40' };
    const repeated = { ...display, wallAt: now + 10_000 };
    const result = match([tick, other], [repeated, display]);
    expect(result.suggested).toEqual({ project: display.project, wallAt: display.wallAt, tickAt: null });
    expect(result.candidates.map(({ project }) => project.tickUuid)).toEqual(['other', 'tick']);
  });

  it('still shows the display when the matching log came more than five minutes later', () => {
    const late = { ...tick, climbedAt: '2026-04-01 03:47:00' };
    expect(match([late], [display]).suggested).toEqual({
      project: display.project,
      wallAt: display.wallAt,
      tickAt: null,
    });
  });

  it.each(['2026-04-01 03:40:55', '2026-04-01 03:44:00'])(
    'requires one clear wall when a log at %s disagrees',
    (climbedAt) => {
      const other = { ...tick, climbUuid: 'other', climbedAt };
      expect(match([{ ...tick, climbedAt, angle: 50 }], [display]).suggested).toBeNull();
      const hidden = { ...display, project: { ...display.project, climbName: '' } };
      for (const walls of [
        [display, { ...display, wallUuid: 'another' }],
        [{ ...display, wallAt: now + 20_000 }],
        [{ ...display, angleKnown: false }],
        [{ ...display, mirrorKnown: false }],
        [hidden],
      ]) {
        expect(match([other], walls).suggested).toBeNull();
      }
    },
  );

  it('uses the last display before filming, never the next climb after the video', () => {
    const other = { ...display, project: { ...display.project, climbUuid: 'other' } };
    const prior = { ...other, wallAt: now - 60_000 };
    const next = { ...other, wallAt: now + clip.durationMs + 1 };
    expect(match([], [display, next, prior]).suggested?.project).toEqual(display.project);
    expect(match([], [next, { ...display, wallAt: now - 301_000 }]).candidates).toEqual([]);
  });

  it('suppresses a preselection when the display changed during filming', () => {
    const changed = { ...display, wallAt: now + 25_000, project: { ...display.project, climbUuid: 'next' } };
    const result = match([], [display, changed]);
    expect(result.suggested).toBeNull();
    expect(result.candidates).toHaveLength(2);
  });

  it('uses a corroborating log for unknown orientation or angle, never the sender’s session', () => {
    const displays = readWallDisplays(
      { ...board, boardType: 'tension' },
      [
        {
          ...event,
          angle: null,
          mirrored: null,
          source: 'aurora',
          sentByDisplayName: 'another climber',
          sentByUserId: 'another-account',
          frames: 'private',
          sessionId: 'not-mine',
        },
      ],
      now,
    );
    expect(JSON.stringify(displays)).not.toMatch(/another|private|not-mine/);
    expect(match([], displays).suggested).toBeNull();
    const { suggested } = match([{ ...tick, boardType: 'tension', angle: 45, isMirror: true }], displays);
    expect(suggested).toMatchObject({
      wallAt: display.wallAt,
      project: { isMirror: true, angle: 45, sessionId: 'session' },
    });
  });

  it('respects a redacted backfill even after another replay of the live wall', () => {
    const snapshot = wallSnapshot({} as Archive);
    const mirrored = { ...display, project: { ...display.project, isMirror: true } };
    snapshot.add([mirrored], now);
    snapshot.add([{ ...display, mirrorKnown: false, project: { ...display.project, climbName: '' } }], now);
    snapshot.add([mirrored], now);
    expect(snapshot.read()[0].project).toMatchObject({ climbName: '', isMirror: true });
    expect(match([], snapshot.read().slice()).suggested).toBeNull();
    expect(createReviewMatcher([], snapshot.read())([clip]).recent).toEqual([]);
  });

  it('can suggest wall-only history without orientation on a board that cannot mirror', () => {
    const history = [{ ...event, mirrored: null }];
    expect(match([], readWallDisplays(board, history, now)).suggested?.project.climbUuid).toBe('tall');
    const unsure = match([], readWallDisplays({ ...board, boardType: 'tension' }, history, now));
    expect(unsure).toMatchObject({ suggested: null, candidates: [{ isGuess: true }] });
  });

  it('requires a matching active wall and keeps recent events isolated across archive lifetimes', () => {
    expect(isBoundWall(board, { boardId: 99, boardUuid: board.uuid })).toBe(true);
    expect(isBoundWall(board, { boardId: 98, boardUuid: board.uuid })).toBe(false);
    expect(isBoundWall(board, { boardId: 99, boardUuid: 'other' })).toBe(false);
    expect(isBoundWall({ ...board, boardId: null }, { boardId: 99 })).toBe(false);
    const owner = {} as Archive;
    const other = {} as Archive;
    const first = wallSnapshot(owner);
    first.add([display], now);
    first.add([{ ...display, mirrorKnown: false }], now);
    expect(wallSnapshot(owner).read()).toEqual([display]);
    expect(wallSnapshot(other).read()).toEqual([]);
    first.add([], now + wallRetentionMs);
    expect(first.read()).toEqual([]);
    expect(readWallDisplays(board, [event], now + wallRetentionMs)).toEqual([]);
  });
});

describe('the log closest to a video that none of them explains', () => {
  const HOUR = 60 * 60_000;
  const log = (uuid: string, hours: number, changes: Partial<VideoTick> = {}): VideoTick => ({
    ...tick,
    uuid,
    climbUuid: uuid,
    climbName: uuid,
    sessionId: null,
    climbedAt: new Date(now + hours * HOUR).toISOString(),
    ...changes,
  });
  const nearest = (...ticks: VideoTick[]) => match(ticks).nearest?.project.tickUuid;

  it('is the nearest in time, before or after, and is only offered', () => {
    expect(nearest(log('before', -2), log('after', 1))).toBe('after');
    expect(nearest(log('before', -2), log('after', 3))).toBe('before');
    expect(match([log('after', 1)])).toMatchObject({ suggested: null, candidates: [] });
  });

  it('is a try when they never sent it', () => {
    expect(nearest(log('other', -2), log('project', -0.5, { status: 'attempt' }))).toBe('project');
  });

  it('is the send of a climb that they tried and sent around then, whichever was closer', () => {
    const on = { climbUuid: 'same' };
    const lap = log('lap', -0.3, { ...on, status: 'attempt' });
    expect(nearest(log('warm-up', -0.5), lap, log('top', -1, on))).toBe('top');
    expect(nearest(log('warm-up', -0.5), lap, log('top', 5, on))).toBe('top');
  });

  it('has the name of the try when the send came without one', () => {
    const lap = log('lap', -0.3, { climbUuid: 'same', climbName: 'Arete', status: 'attempt' });
    const top = log('top', -1, { climbUuid: 'same', climbName: null, layoutId: null });
    expect(match([lap, top]).nearest?.project).toMatchObject({ tickUuid: 'top', climbName: 'Arete', layoutId: 8 });
  });

  it('is still the try when they sent it at another angle, or on another day', () => {
    const on = { climbUuid: 'same' };
    const project = log('project', -0.5, { ...on, status: 'attempt' });
    expect(nearest(project, log('flatter', -0.6, { ...on, angle: 20 }), log('last-week', -170, on))).toBe('project');
  });

  it('is nothing from another day, without a name, or when the file does not say when it was filmed', () => {
    expect(nearest(log('yesterday', -13), log('tomorrow', 12.5))).toBeUndefined();
    // The named one is further away, so calling that the closest would be a wrong match.
    expect(nearest(log('nameless', 1, { climbName: null }), log('after', 3))).toBeUndefined();
    const undated = createReviewMatcher([log('after', 1)], [])([{ ...clip, filmedMs: null }]);
    expect(undated.matches.get('clip')?.nearest).toBeUndefined();
  });

  it('gives way to the next log of the session, which says when it was', () => {
    const result = match([log('soon', 0.5)]);
    expect([result.next?.project.tickUuid, result.nearest]).toEqual(['soon', undefined]);
  });

  it('gives way to a log that is close enough to be the one', () => {
    const result = match([tick, log('after', 1)]);
    expect([result.suggested?.project.tickUuid, result.nearest]).toEqual(['tick', undefined]);
  });
});
