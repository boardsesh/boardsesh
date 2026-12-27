import { describe, expect, it } from 'vitest';
import type { ReviewCandidate, ReviewMatch } from '../../attempts/match-clips';
import { climbChoices } from '../climb-choices';

const climb = (climbUuid: string, tickUuid: string | null = null, angle = 40) => ({
  boardName: 'kilter',
  climbUuid,
  climbName: climbUuid,
  layoutId: 8,
  angle,
  isMirror: false,
  sessionId: tickUuid && 'session',
  tickUuid,
});
const at = (climbUuid: string, tickUuid: string | null, tickAt: number | null = 1): ReviewCandidate => ({
  project: climb(climbUuid, tickUuid),
  tickAt,
  wallAt: tickAt === null ? 1 : null,
});
const say = (input: Partial<Parameters<typeof climbChoices>[0]>) =>
  climbChoices({ current: null, recent: [], ...input }).map(({ kind, project }) =>
    [kind, project.climbUuid, project.tickUuid].filter(Boolean).join(' '),
  );

describe('which climbs to offer for a video', () => {
  it('keeps the lit climb separate from either log when changing a choice', () => {
    const wall = at('tall', null, null);
    const match = { suggested: wall, candidates: [at('slab', 't1'), at('tall', 't2')] };
    const input = { match, recent: [wall] };
    expect(say(input)).toEqual(['suggested tall', 'nearby slab t1', 'nearby tall t2']);
    expect(say({ ...input, current: climb('tall', 't2') })).toEqual([
      'current tall t2',
      'nearby tall',
      'nearby slab t1',
    ]);
    expect(say({ ...input, current: climb('slab', 't1') })).toEqual([
      'current slab t1',
      'nearby tall',
      'nearby tall t2',
    ]);
    const choices = climbChoices({ ...input, current: wall.project });
    expect(choices).toHaveLength(3);
    expect(choices[0]).toMatchObject({ kind: 'current', wallAt: 1, tickAt: null, needsAngle: false });
  });

  it('offers the closest log by name when nothing else explains the video', () => {
    const match: ReviewMatch = { suggested: null, candidates: [], nearest: at('slab', 't1', 7) };
    expect(say({ match, recent: [at('roof', null)] })).toEqual(['nearby slab t1', 'recent roof']);
    // Chosen before, it still says when it was logged.
    expect(climbChoices({ current: climb('slab', 't1'), match, recent: [] })).toMatchObject([
      { kind: 'current', tickAt: 7 },
    ]);
  });

  it('goes from the likeliest to the least likely and names every log once', () => {
    const match: ReviewMatch = {
      suggested: at('tall', 't1'),
      candidates: [at('tall', 't1'), at('slab', null, null)],
      session: [at('arete', 't0'), at('tall', 't1'), at('tall', 't2'), at('roof', 't3')],
    };
    expect(say({ match, previous: climb('arete', 't0'), recent: [at('roof', null), at('crimp', null)] })).toEqual([
      'suggested tall t1',
      'nearby slab',
      'previous arete t0',
      'session tall t2',
      'session roof t3',
      'recent crimp',
    ]);
  });

  it('asks for the angle of a climb the wall lit without saying it, and not when it did', () => {
    const match: ReviewMatch = {
      suggested: null,
      candidates: [{ ...at('app', null, null), isGuess: true }, at('slab', null, null)],
    };
    const choices = climbChoices({ current: null, match, recent: [at('crimp', null)] });
    expect(choices.map(({ project, needsAngle }) => [project.climbUuid, needsAngle])).toEqual([
      ['app', true],
      ['slab', false],
      ['crimp', true],
    ]);
  });

  it('puts the next log of the session on its own, before the rest of it', () => {
    const match: ReviewMatch = {
      suggested: null,
      candidates: [],
      next: at('tall', 't1'),
      session: [at('arete', 't0'), at('tall', 't1')],
    };
    expect(say({ match })).toEqual(['next tall t1', 'session arete t0']);
  });

  it('keeps an answer on top of a fresh suggestion, with what is known about its log', () => {
    const match: ReviewMatch = { suggested: at('tall', 't1', 9), candidates: [at('tall', 't1', 9)] };
    const [first, second] = climbChoices({ current: climb('slab', 't4'), match, recent: [] });
    expect([first.kind, second.kind]).toEqual(['current', 'nearby']);
    expect(first.tickAt).toBeNull();
    expect(second.tickAt).toBe(9);
    expect(climbChoices({ current: climb('tall', 't1'), match, recent: [] })).toMatchObject([
      { kind: 'current', tickAt: 9 },
    ]);
  });

  it('carries only the climb over from another session, and asks for the angle of a recent one', () => {
    const [previous, recent] = climbChoices({
      current: null,
      previous: climb('slab', 't9'),
      recent: [at('crimp', null)],
    });
    expect(previous).toMatchObject({ needsAngle: false, project: { climbUuid: 'slab', tickUuid: null } });
    expect(recent.needsAngle).toBe(true);
  });
});
