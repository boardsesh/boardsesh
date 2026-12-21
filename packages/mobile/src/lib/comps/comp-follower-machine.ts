import type { CompLiveSnapshot } from '@boardsesh/graphql/operations/comp-live';

// The lighting follower as a pure state machine (epic #8916, slice 6). On the
// phone a host marked "This phone lights the board", it copies the comp's live
// climb into the local queue and keeps the existing open-ended drive on, so the
// auto-sender lights each climb as the host moves the comp on. It follows climb
// changes and swaps, stops at a break or at the end, and never takes the board
// back from another phone by itself: that waits for a press on Take it back.

export type FollowedClimb = {
  /** Changes when the climb on the wall must change: another climb, a spare, a flip. */
  key: string;
  rungUuid: string;
  climbUuid: string;
  name: string | null;
  gradeLabel: string | null;
  frames: string;
  mirrored: boolean;
  angle: number;
};

export type FollowerTarget =
  /** No category running (before the comp, between categories). */
  | { kind: 'idle' }
  | { kind: 'climb'; climb: FollowedClimb }
  /** Live, but nothing lit (after a skip, before Next climb). */
  | { kind: 'no_climb' }
  | { kind: 'break' }
  | { kind: 'over' };

export type FollowerPhase =
  /** Not following: no comp marked here, the flag is off, or another board is open. */
  | 'off'
  | 'idle'
  /** Lighting each climb. */
  | 'following'
  /** A start was tried for this climb and no drive is on now. */
  | 'stopped'
  | 'break'
  | 'over'
  /** Another phone has the board. */
  | 'taken';

export type FollowerMemory = {
  phase: FollowerPhase;
  /** The climb last put in the queue. */
  shownKey: string | null;
  /** The climb a drive start was last tried for: a failed start isn't repeated until the climb changes. */
  startTriedKey: string | null;
  /** `startedAt` of the drive this follower armed, so it only ever stops its own. */
  ownDriveStartedAt: number | null;
  /** Another phone took the board while this one followed; cleared by Take it back. */
  takenLatched: boolean;
  /**
   * `taken` at the last step. Only a change to taken latches it: just after
   * Take it back, presence still names the other phone for a moment.
   */
  sawTaken: boolean;
};

export const INITIAL_FOLLOWER: FollowerMemory = {
  phase: 'off',
  shownKey: null,
  startTriedKey: null,
  ownDriveStartedAt: null,
  takenLatched: false,
  sawTaken: false,
};

export type FollowerInput = {
  enabled: boolean;
  target: FollowerTarget;
  /** The drive on now, any drive. */
  driveStartedAt: number | null;
  /** Another phone holds the board (presence, or this phone's link was taken). */
  taken: boolean;
  /** Take it back (or Light it) was pressed since the last step. */
  retake: boolean;
};

export type FollowerAction =
  | { kind: 'show_climb'; climb: FollowedClimb }
  /** Start the open-ended drive on the climb now in the queue. */
  | { kind: 'start_drive' }
  /** Run the connect path first (it takes the board back), then start the drive. */
  | { kind: 'take_back' }
  | { kind: 'stop_drive' };

function stopOwn(memory: FollowerMemory, input: FollowerInput): FollowerAction[] {
  return memory.ownDriveStartedAt !== null && input.driveStartedAt === memory.ownDriveStartedAt
    ? [{ kind: 'stop_drive' }]
    : [];
}

/** One step: the memory to keep and what to do now, in order. */
export function stepFollower(
  memory: FollowerMemory,
  input: FollowerInput,
): { memory: FollowerMemory; actions: FollowerAction[] } {
  if (!input.enabled) {
    return { memory: INITIAL_FOLLOWER, actions: stopOwn(memory, input) };
  }
  const { target } = input;
  if (target.kind !== 'climb' && target.kind !== 'no_climb') {
    const phase: FollowerPhase = target.kind === 'idle' ? 'idle' : target.kind;
    // The queue may move on meanwhile, so the climb goes in again when the comp does.
    return {
      memory: {
        phase,
        shownKey: null,
        startTriedKey: null,
        ownDriveStartedAt: null,
        takenLatched: false,
        sawTaken: input.taken,
      },
      actions: stopOwn(memory, input),
    };
  }
  // A drive of ours that is no longer on is no longer ours to stop.
  const ownDriveStartedAt =
    memory.ownDriveStartedAt !== null && input.driveStartedAt === memory.ownDriveStartedAt
      ? memory.ownDriveStartedAt
      : null;
  const takenLatched = !input.retake && (memory.takenLatched || (input.taken && !memory.sawTaken));
  const sawTaken = input.taken;
  if (target.kind === 'no_climb') {
    const phase: FollowerPhase = takenLatched ? 'taken' : 'following';
    return { memory: { ...memory, phase, ownDriveStartedAt, takenLatched, sawTaken }, actions: [] };
  }
  const actions: FollowerAction[] = [];
  const { climb } = target;
  let { startTriedKey } = memory;
  if (climb.key !== memory.shownKey) {
    actions.push({ kind: 'show_climb', climb });
  }
  let phase: FollowerPhase;
  if (input.retake) {
    actions.push({ kind: 'take_back' });
    startTriedKey = climb.key;
    phase = 'following';
  } else if (takenLatched) {
    phase = 'taken';
  } else if (input.driveStartedAt !== null) {
    phase = 'following';
  } else if (startTriedKey !== climb.key) {
    actions.push({ kind: 'start_drive' });
    startTriedKey = climb.key;
    phase = 'following';
  } else {
    phase = 'stopped';
  }
  return {
    memory: { phase, shownKey: climb.key, startTriedKey, ownDriveStartedAt, takenLatched, sawTaken },
    actions,
  };
}

/** The drive this follower just armed: remembered so only it is ever stopped. */
export function noteOwnDrive(memory: FollowerMemory, startedAt: number | null): FollowerMemory {
  return startedAt === null || memory.ownDriveStartedAt === startedAt
    ? memory
    : { ...memory, ownDriveStartedAt: startedAt };
}

/** The start was refused because another phone holds the board. */
export function noteTaken(memory: FollowerMemory): FollowerMemory {
  return memory.takenLatched ? memory : { ...memory, takenLatched: true, phase: 'taken' };
}

/** What the follower should light for a comp, from its staff snapshot. */
export function followerTarget(snapshot: CompLiveSnapshot | null): FollowerTarget {
  if (!snapshot) {
    return { kind: 'idle' };
  }
  const running = snapshot.categories.find((category) => category.status === 'live' || category.status === 'paused');
  if (!running) {
    return snapshot.phase === 'finished' ? { kind: 'over' } : { kind: 'idle' };
  }
  if (running.status === 'paused') {
    return { kind: 'break' };
  }
  const setup = snapshot.comp.categories.find((category) => category.uuid === running.categoryUuid);
  const liveRung = running.liveRung;
  const rung = liveRung ? setup?.revealedRungs.find((candidate) => candidate.uuid === liveRung.rungUuid) : undefined;
  if (!setup || !rung?.frames) {
    return { kind: 'no_climb' };
  }
  return {
    kind: 'climb',
    climb: {
      key: `${rung.uuid}:${rung.climbUuid}:${rung.mirrored ? 'mirrored' : 'plain'}`,
      rungUuid: rung.uuid,
      climbUuid: rung.climbUuid,
      name: rung.climbName ?? null,
      gradeLabel: rung.gradeLabel ?? null,
      frames: rung.frames,
      mirrored: rung.mirrored,
      angle: setup.angle,
    },
  };
}
