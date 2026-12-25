import { tickTimeMs } from '@boardsesh/profile-stats';
import type { VideoTick } from '../../db/queries/video-ticks-local';
import type { ReviewClip } from './review';
import { readProject, validTimestamp, type AttemptProject } from './types';

export type ReviewCandidate = {
  project: AttemptProject;
  wallAt: number | null;
  tickAt: number | null;
};
export type ReviewMatch = { suggested: ReviewCandidate | null; candidates: readonly ReviewCandidate[] };
export type WallDisplay = {
  wallUuid: string;
  wallAt: number;
  project: AttemptProject;
  mirrorKnown: boolean;
  angleKnown: boolean;
};
type Recording = Pick<ReviewClip, 'id' | 'filmedMs' | 'durationMs'>;
type Evidence = { project: AttemptProject; at: number; wall?: WallDisplay };
type Ranked = { candidate: ReviewCandidate; distance: number; eligible: boolean };

const minute = 60_000;
const maxTickGap = 10 * minute;
const maxWallGap = 5 * minute;
const closeCall = 90_000;

function tickEvidence(tick: VideoTick): Evidence | null {
  try {
    const at = tickTimeMs(tick.climbedAt);
    if (!validTimestamp(at) || !tick.uuid) {
      return null;
    }
    const project = readProject({
      boardName: tick.boardType,
      climbUuid: tick.climbUuid,
      climbName: tick.climbName ?? '',
      layoutId: tick.layoutId ?? null,
      angle: tick.angle,
      isMirror: tick.isMirror,
      tickUuid: tick.uuid,
      sessionId: tick.sessionId ?? null,
    });
    return { project, at };
  } catch {
    // A pending temp ID, bad date or malformed row cannot anchor a recording.
    return null;
  }
}

function sameProject(left: AttemptProject, right: AttemptProject, wall?: WallDisplay) {
  return (
    left.boardName === right.boardName &&
    left.climbUuid === right.climbUuid &&
    (wall?.angleKnown === false || left.angle === right.angle) &&
    (wall?.mirrorKnown === false || left.isMirror === right.isMirror) &&
    (left.layoutId === null || right.layoutId === null || left.layoutId === right.layoutId)
  );
}

function firstAtOrAfter(events: Evidence[], time: number) {
  let lower = 0;
  let upper = events.length;
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);
    if (events[middle].at < time) {
      lower = middle + 1;
    } else {
      upper = middle;
    }
  }
  return lower;
}

/** An earlier display on the same wall stops being evidence once replaced.
 * Keep changes during filming as alternatives: someone else may have lit the next climb. */
function nearby(events: Evidence[], start: number, end: number) {
  const ticks: Evidence[] = [];
  const before = new Map<string, WallDisplay>();
  const during: WallDisplay[] = [];
  for (let i = firstAtOrAfter(events, start - maxTickGap); i < events.length; i++) {
    const event = events[i];
    if (event.at > end + maxTickGap) {
      break;
    }
    if (!event.wall) {
      ticks.push(event);
    } else if (event.at >= start - maxWallGap && event.at <= start) {
      before.set(event.wall.wallUuid, event.wall);
    } else if (event.at > start && event.at <= end) {
      during.push(event.wall);
    }
  }
  return { ticks, displays: [...before.values(), ...during] };
}

function matchRecording(events: Evidence[], clip: Recording): ReviewMatch {
  const start = clip.filmedMs;
  if (!validTimestamp(start) || !validTimestamp(clip.durationMs)) {
    return { suggested: null, candidates: [] };
  }
  const end = start + clip.durationMs;
  const { ticks, displays } = nearby(events, start, end);
  const ranked: Ranked[] = [];
  const corroborated = new Set<WallDisplay>();
  for (const { project, at } of ticks) {
    // A log can land while the camera is running. Logs before a clip are
    // useful, but weaker than a log just after the finish.
    const gap = Math.max(start - at, at - end, 0);
    const display = gap <= maxWallGap ? displays.find((wall) => sameProject(project, wall.project, wall)) : undefined;
    if (display) {
      corroborated.add(display);
    }
    const candidate = {
      project: {
        ...project,
        climbName: project.climbName || display?.project.climbName || '',
        layoutId: project.layoutId ?? display?.project.layoutId ?? null,
      },
      tickAt: at,
      wallAt: display?.wallAt ?? null,
    };
    const distance = gap + (at < start ? minute : 0);
    ranked.push({ candidate, distance, eligible: gap <= maxWallGap });
  }
  for (const wall of displays) {
    if (
      corroborated.has(wall) ||
      ranked.some(({ candidate }) => candidate.wallAt !== null && sameProject(candidate.project, wall.project, wall))
    ) {
      continue;
    }
    // A display by itself says nothing about who climbed or whether they sent.
    const candidate = { project: wall.project, wallAt: wall.wallAt, tickAt: null };
    ranked.push({
      candidate,
      distance: Math.max(0, start - wall.wallAt),
      eligible: !!wall.project.climbName && wall.mirrorKnown && wall.angleKnown,
    });
  }
  ranked.sort((left, right) => left.distance - right.distance);
  const [best, second] = ranked;
  const close = second && second.distance - best.distance <= closeCall;
  const changed = displays.some((wall) => !sameProject(best.candidate.project, wall.project, wall));
  return {
    suggested: best?.eligible && !close && !changed ? best.candidate : null,
    candidates: ranked.slice(0, 6).map(({ candidate }) => candidate),
  };
}

export function createReviewMatcher(ticks: readonly VideoTick[], displays: readonly WallDisplay[]) {
  // Sort once for the batch. No tick is consumed: ten recordings can belong to one log.
  const events: Evidence[] = displays.map((wall) => ({ wall, at: wall.wallAt, project: wall.project }));
  for (const tick of ticks) {
    const event = tickEvidence(tick);
    if (event) {
      events.push(event);
    }
  }
  events.sort((left, right) => left.at - right.at);
  const recent: ReviewCandidate[] = [];
  for (let i = events.length - 1; i >= 0 && recent.length < 20; i--) {
    const { project, wall, at } = events[i];
    if (!project.climbName || recent.some((entry) => sameProject(entry.project, project))) {
      continue;
    }
    // Manual selection from recents picks a climb, never an unrelated old log.
    recent.push({
      project: { ...project, sessionId: null, tickUuid: null },
      wallAt: wall ? at : null,
      tickAt: wall ? null : at,
    });
  }
  return (clips: readonly Recording[]) => {
    const matches = new Map<string, ReviewMatch>();
    for (const clip of clips) {
      matches.set(clip.id, matchRecording(events, clip));
    }
    return { matches, recent };
  };
}
