import { describe, expect, it } from 'vitest';
import {
  INITIAL_FOLLOWER,
  followerTarget,
  noteOwnDrive,
  noteTaken,
  stepFollower,
  type FollowedClimb,
  type FollowerInput,
  type FollowerMemory,
  type FollowerTarget,
} from '../comp-follower-machine';
import { ServerLog, ladder, rungId, snapshotOf } from './comp-live-test-snapshot';

function climb(key: string): FollowedClimb {
  return {
    key,
    rungUuid: key,
    climbUuid: `climb-${key}`,
    name: null,
    gradeLabel: null,
    frames: 'p1r12',
    mirrored: false,
    angle: 40,
  };
}

const onClimb = (key: string): FollowerTarget => ({ kind: 'climb', climb: climb(key) });

function input(overrides: Partial<FollowerInput>): FollowerInput {
  return { enabled: true, target: onClimb('r1'), driveStartedAt: null, taken: false, retake: false, ...overrides };
}

/** Runs one step and, like the hook, notes a drive the step started. */
function run(memory: FollowerMemory, step: Partial<FollowerInput>, startedAt: number | null = null) {
  const result = stepFollower(memory, input(step));
  const started = result.actions.some((action) => action.kind === 'start_drive' || action.kind === 'take_back');
  return {
    memory: started ? noteOwnDrive(result.memory, startedAt) : result.memory,
    kinds: result.actions.map((action) => action.kind),
  };
}

describe('stepFollower', () => {
  it('puts the climb in the queue and starts the drive', () => {
    const { memory, kinds } = run(INITIAL_FOLLOWER, {}, 100);
    expect(kinds).toEqual(['show_climb', 'start_drive']);
    expect(memory.phase).toBe('following');
    expect(memory.ownDriveStartedAt).toBe(100);
  });

  it('follows the next climb without starting a second drive', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    const { memory, kinds } = run(first, { target: onClimb('r2'), driveStartedAt: 100 });
    expect(kinds).toEqual(['show_climb']);
    expect(memory.shownKey).toBe('r2');
  });

  it('follows a swap to the spare', () => {
    const first = run(INITIAL_FOLLOWER, { target: onClimb('r2') }, 100).memory;
    expect(run(first, { target: onClimb('r2-spare'), driveStartedAt: 100 }).kinds).toEqual(['show_climb']);
  });

  it('does nothing while the climb stays the same', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    expect(run(first, { driveStartedAt: 100 }).kinds).toEqual([]);
  });

  it('keeps the drive on when nothing is lit after a skip', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    const { memory, kinds } = run(first, { target: { kind: 'no_climb' }, driveStartedAt: 100 });
    expect(kinds).toEqual([]);
    expect(memory.phase).toBe('following');
  });

  it('stops its drive at a break and starts again after it', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    const paused = run(first, { target: { kind: 'break' }, driveStartedAt: 100 });
    expect(paused.kinds).toEqual(['stop_drive']);
    expect(paused.memory.phase).toBe('break');
    const resumed = run(paused.memory, {}, 200);
    expect(resumed.kinds).toEqual(['show_climb', 'start_drive']);
  });

  it('stops its drive at the end of the category and of the comp', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    expect(run(first, { target: { kind: 'idle' }, driveStartedAt: 100 }).kinds).toEqual(['stop_drive']);
    const over = run(first, { target: { kind: 'over' }, driveStartedAt: 100 });
    expect(over.kinds).toEqual(['stop_drive']);
    expect(over.memory.phase).toBe('over');
  });

  it('never stops a drive it did not start', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    // The climber stopped it and started their own.
    expect(run(first, { target: { kind: 'break' }, driveStartedAt: 300 }).kinds).toEqual([]);
    expect(run(first, { enabled: false, driveStartedAt: 300 }).kinds).toEqual([]);
  });

  it('stops its drive when the phone stops lighting the board', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    const off = run(first, { enabled: false, driveStartedAt: 100 });
    expect(off.kinds).toEqual(['stop_drive']);
    expect(off.memory).toEqual(INITIAL_FOLLOWER);
  });

  it('waits for Take it back once another phone takes the board', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    const taken = run(first, { taken: true });
    expect(taken.kinds).toEqual([]);
    expect(taken.memory.phase).toBe('taken');
    // The next climb still goes in the queue, but the board stays theirs.
    const next = run(taken.memory, { target: onClimb('r2') });
    expect(next.kinds).toEqual(['show_climb']);
    expect(next.memory.phase).toBe('taken');
    const back = run(next.memory, { target: onClimb('r2'), retake: true }, 400);
    expect(back.kinds).toEqual(['take_back']);
    expect(back.memory.phase).toBe('following');
    expect(back.memory.ownDriveStartedAt).toBe(400);
  });

  it('takes the board back for good even while presence still names the other phone', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    const taken = run(first, { taken: true }).memory;
    const back = run(taken, { taken: true, retake: true }, 400).memory;
    const stale = run(back, { taken: true, driveStartedAt: 400 });
    expect(stale.memory.phase).toBe('following');
    const settled = run(stale.memory, { driveStartedAt: 400 }).memory;
    // Someone takes it again: that latches.
    expect(run(settled, { taken: true }).memory.phase).toBe('taken');
  });

  it('starts out taken when another phone already has the board', () => {
    expect(run(INITIAL_FOLLOWER, { taken: true }).memory.phase).toBe('taken');
  });

  it('marks the board taken when the start is refused for that reason', () => {
    const first = stepFollower(INITIAL_FOLLOWER, input({})).memory;
    expect(noteTaken(first).phase).toBe('taken');
    expect(run(noteTaken(first), {}).kinds).toEqual([]);
  });

  it('does not retry a failed start until the climb changes or the judge asks', () => {
    // No drive came on: startDrive refused (no board in range, say).
    const first = run(INITIAL_FOLLOWER, {}).memory;
    const failed = run(first, {});
    expect(failed.kinds).toEqual([]);
    expect(failed.memory.phase).toBe('stopped');
    expect(run(failed.memory, { target: onClimb('r2') }).kinds).toEqual(['show_climb', 'start_drive']);
    expect(run(failed.memory, { retake: true }).kinds).toEqual(['take_back']);
  });
});

describe('stepFollower: it never acts against a choice', () => {
  it('leaves a drive the host stopped off, on the next climb too, until Light it', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    const stopped = run(first, { driveStartedAt: null });
    expect(stopped.kinds).toEqual([]);
    expect(stopped.memory.phase).toBe('stopped');
    const next = run(stopped.memory, { target: onClimb('r2') });
    expect(next.kinds).toEqual(['show_climb']);
    expect(next.memory.phase).toBe('stopped');
    expect(run(next.memory, { target: onClimb('r2'), retake: true }).kinds).toEqual(['take_back']);
  });

  it('keeps the board taken through a break, and says so', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    const taken = run(first, { taken: true }).memory;
    const onBreak = run(taken, { target: { kind: 'break' }, taken: false });
    expect(onBreak.memory.phase).toBe('taken');
    const resumed = run(onBreak.memory, { target: onClimb('r2') });
    expect(resumed.kinds).toEqual(['show_climb']);
    expect(resumed.memory.phase).toBe('taken');
  });

  it('keeps the board taken while following is off and back on', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    const taken = run(first, { taken: true }).memory;
    const off = run(taken, { enabled: false, taken: false }).memory;
    expect(off.phase).toBe('off');
    expect(run(off, {}).kinds).toEqual(['show_climb']);
  });

  it('forgets both once the comp is over', () => {
    const first = run(INITIAL_FOLLOWER, {}, 100).memory;
    const taken = run(first, { taken: true }).memory;
    const over = run(taken, { target: { kind: 'over' }, taken: false }).memory;
    expect(over.phase).toBe('over');
    expect(over.takenLatched).toBe(false);
  });
});

describe('followerTarget', () => {
  it('reads the live climb from the staff snapshot', () => {
    const target = followerTarget(snapshotOf(ladder(2), []));
    expect(target).toMatchObject({ kind: 'climb', climb: { rungUuid: rungId(2), frames: 'p1r12' } });
  });

  it('reads a break, the gap between categories, and the end', () => {
    expect(followerTarget(snapshotOf(ladder(2), [], 'paused')).kind).toBe('break');
    expect(followerTarget(snapshotOf(ladder(2), [], 'finished')).kind).toBe('idle');
    expect(followerTarget(null).kind).toBe('idle');
    const finished = { ...snapshotOf(ladder(2), [], 'finished'), phase: 'finished' as const };
    expect(followerTarget(finished).kind).toBe('over');
  });

  it('has no climb after a skip', () => {
    const log = new ServerLog();
    log.add('rung_skipped', null, rungId(2));
    const rungs = ladder(2).map((rung) => (rung.id === rungId(2) ? { ...rung, state: 'skipped' as const } : rung));
    expect(followerTarget(snapshotOf(rungs, log.events)).kind).toBe('no_climb');
  });
});
