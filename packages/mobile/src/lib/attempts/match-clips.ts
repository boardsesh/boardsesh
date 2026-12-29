import { tickTimeMs } from '@boardsesh/profile-stats';
import type { TickStatus } from '@boardsesh/shared-schema';
import type { VideoTick } from '../../db/queries/video-ticks-local';
import { realClimbName } from '../climb-name';
import type { ReviewClip } from './review';
import { sessionMargin, type ReviewSession } from './review-session';
import { readProject, validTimestamp, type AttemptProject } from './types';

export type ReviewCandidate = {
  project: AttemptProject;
  /** The wall on the owner's tick, kept separate from the project saved with a video. */
  boardId?: number;
  wallAt: number | null;
  tickAt: number | null;
  /** The wall never said at which angle or in which direction it was lit, so these are guesses. */
  isGuess?: boolean;
};
export type ReviewMatch = {
  suggested: ReviewCandidate | null;
  candidates: readonly ReviewCandidate[];
  /** The next climb logged in this session, further away than a match may be. Offered by name, never preselected. */
  next?: ReviewCandidate;
  /** The log of that half day closest to this recording, when none is close enough to be a candidate. Offered by
   * name, never preselected. */
  nearest?: ReviewCandidate;
  /** Every climb logged in the session this recording belongs to, in the order they were logged. */
  session?: readonly ReviewCandidate[];
  /** Local search hints only. A day in the logbook is never a filing suggestion. */
  dayLogs?: readonly ReviewCandidate[];
  /** Board IDs for the narrowest available time window, before filtering logs for display. */
  loggedBoardIds?: readonly number[];
  /** Only when the nearby board displays identify one physical wall. */
  wallUuid?: string;
  /** Keep display visibility separate from a tick that may name the same climb. */
  displayed?: readonly AttemptProject[];
};
/** What the logbook says about one tick, for working out which recording shows the send. */
export type LoggedTick = { at: number; status: TickStatus };
export type LoggedSend = { project: AttemptProject; at: number };
export type WallDisplay = {
  wallUuid: string;
  wallAt: number;
  project: AttemptProject;
  mirrorKnown: boolean;
  angleKnown: boolean;
};
type Recording = Pick<ReviewClip, 'id' | 'filmedMs' | 'durationMs'>;
type Evidence = { project: AttemptProject; at: number; status?: TickStatus; wall?: WallDisplay; boardId?: number };
type Ranked = { candidate: ReviewCandidate; distance: number; eligible: boolean; status?: TickStatus };

const minute = 60_000;
const maxTickGap = 10 * minute;
const maxWallGap = 5 * minute;
const closeCall = 90_000;
export const maxNextGap = 120 * minute;
/** People log a good while after the climb, but a log from another day says nothing about this recording. */
export const maxNearestGap = 12 * 60 * minute;

function tickEvidence(tick: VideoTick): Evidence | null {
  try {
    const at = tickTimeMs(tick.climbedAt);
    if (!validTimestamp(at) || !tick.uuid) {
      return null;
    }
    const project = readProject({
      boardName: tick.boardType,
      climbUuid: tick.climbUuid,
      climbName: realClimbName(tick.climbName),
      layoutId: tick.layoutId ?? null,
      angle: tick.angle,
      isMirror: tick.isMirror,
      tickUuid: tick.uuid,
      sessionId: tick.sessionId ?? null,
    });
    const boardId = tick.boardId;
    return {
      project,
      at,
      status: tick.status,
      ...(boardId && boardId > 0 && Number.isSafeInteger(boardId) && { boardId }),
    };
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

/** People log each go, so one climb often has several logs close together. They only compete when they
 * disagree on the climb, its setup or the result. */
const isSameAnswer = (left: Ranked, right: Ranked) =>
  !!left.status && left.status === right.status && sameProject(left.candidate.project, right.candidate.project);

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

type LoggedSession = { from: number; until: number; ticks: Evidence[] };

function groupSessions(events: Evidence[], opened?: ReviewSession) {
  const sessions = new Map<string, LoggedSession>();
  const unsynced: Evidence[] = [];
  for (const event of events) {
    const id = event.project.sessionId;
    if (event.wall) {
      continue;
    }
    if (!id) {
      unsynced.push(event);
      continue;
    }
    const session = sessions.get(id) ?? { from: event.at, until: event.at, ticks: [] };
    session.until = event.at;
    session.ticks.push(event);
    sessions.set(id, session);
  }
  for (const [id, session] of sessions) {
    const own = opened?.id === id ? opened : undefined;
    // An inferred session "starts" at its first log, after the tries that led to it. So known times only widen this.
    session.from = Math.min(session.from - sessionMargin, own?.startedAt ?? Infinity);
    session.until = Math.max(session.until + sessionMargin, own?.endedAt ?? 0);
  }
  // A log made offline gets its session from the server later. Until then the clock places it.
  for (const event of unsynced) {
    const session = sessionOf(sessions, event.at, opened);
    if (session) {
      session.ticks.splice(firstAtOrAfter(session.ticks, event.at + 1), 0, event);
      session.until = Math.max(session.until, event.at + sessionMargin);
    } else {
      sessions.set(`unsynced ${event.at}`, {
        from: event.at - sessionMargin,
        until: event.at + sessionMargin,
        ticks: [event],
      });
    }
  }
  return sessions;
}

/** Two sessions can overlap in time. The one the climber came from wins, then the one with the closest log. */
function sessionOf(sessions: Map<string, LoggedSession>, start: number, opened?: ReviewSession) {
  const holds = (session?: LoggedSession) => !!session && start >= session.from && start <= session.until;
  const own = opened && sessions.get(opened.id);
  if (own && holds(own)) {
    return own;
  }
  let best: { session: LoggedSession; distance: number } | undefined;
  for (const session of sessions.values()) {
    if (!holds(session)) {
      continue;
    }
    const distance = Math.min(...session.ticks.map(({ at }) => Math.abs(at - start)));
    if (!best || distance < best.distance) {
      best = { session, distance };
    }
  }
  return best?.session;
}

const logged = ({ project, at, boardId }: Evidence): ReviewCandidate => ({
  project,
  wallAt: null,
  tickAt: at,
  ...(boardId && { boardId }),
});

/** A project is often logged once, after the last try. Point early recordings at that log without choosing it. */
function nextLog(session: LoggedSession, events: Evidence[], start: number, end: number) {
  const next = session.ticks.find(({ at }) => at >= end);
  if (!next || !next.project.climbName || next.at - end > maxNextGap) {
    return undefined;
  }
  const { displays } = nearby(events, start, end);
  const contradicted = displays.some((wall) => !sameProject(next.project, wall.project, wall));
  return contradicted ? undefined : logged(next);
}

/**
 * Of a climb that was tried and sent around then it is the send, whichever of the two was closer. Without a name
 * for the closest there is nothing to offer: the one after it isn't the closest.
 */
function nearestLog(events: Evidence[], start: number, end: number): ReviewCandidate | undefined {
  const near: Evidence[] = [];
  for (let i = firstAtOrAfter(events, start - maxNearestGap); i < events.length; i++) {
    const event = events[i];
    if (event.at > end + maxNearestGap) {
      break;
    }
    if (!event.wall) {
      near.push(event);
    }
  }
  const distance = ({ at }: Evidence) => Math.max(start - at, at - end, 0);
  const closest = (logs: Evidence[]) =>
    logs.reduce<Evidence | undefined>((best, log) => (best && distance(best) < distance(log) ? best : log), undefined);
  const best = closest(near);
  const climbName = best?.project.climbName;
  if (!best || !climbName) {
    return undefined;
  }
  const sends =
    best.status === 'attempt'
      ? near.filter(({ project, status }) => status !== 'attempt' && sameProject(best.project, project))
      : [];
  const { project, at } = closest(sends) ?? best;
  return logged({ project: { ...project, climbName, layoutId: project.layoutId ?? best.project.layoutId }, at });
}

/** When the clock leaves several possibilities, show what was lit for confirmation.
 * A single display during filming could already be the next climber's problem. */
function litAtStart(displays: WallDisplay[], ticks: Evidence[], start: number): ReviewCandidate | null {
  const [first] = displays;
  if (!first || first.wallAt > start || !first.project.climbName) {
    return null;
  }
  const { project, wallAt, wallUuid } = first;
  if (
    displays.some(
      (wall) =>
        wall.wallUuid !== wallUuid ||
        !wall.angleKnown ||
        !wall.mirrorKnown ||
        !wall.project.climbName ||
        !sameProject(project, wall.project),
    )
  ) {
    return null;
  }
  // A different setup for the very same climb needs a choice of angle, layout or direction.
  if (ticks.some((tick) => tick.project.climbUuid === project.climbUuid && !sameProject(project, tick.project))) {
    return null;
  }
  return { project: { ...project, tickUuid: null, sessionId: null }, wallAt, tickAt: null };
}

function boardIdsOf(ticks: readonly Pick<Evidence, 'boardId'>[]) {
  return [...new Set(ticks.flatMap(({ boardId }) => (boardId ? [boardId] : [])))];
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
  for (const { project, at, status, boardId } of ticks) {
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
      ...(boardId && { boardId }),
      wallAt: display?.wallAt ?? null,
    };
    const distance = gap + (at < start ? minute : 0);
    ranked.push({ candidate, distance, eligible: gap <= maxWallGap, status });
  }
  for (const wall of displays) {
    if (
      corroborated.has(wall) ||
      ranked.some(({ candidate }) => candidate.wallAt !== null && sameProject(candidate.project, wall.project, wall))
    ) {
      continue;
    }
    // A display by itself says nothing about who climbed or whether they sent.
    const isGuess = !wall.mirrorKnown || !wall.angleKnown;
    const candidate = { project: wall.project, wallAt: wall.wallAt, tickAt: null, ...(isGuess && { isGuess }) };
    ranked.push({
      candidate,
      distance: Math.max(0, start - wall.wallAt),
      eligible: !!wall.project.climbName && !isGuess,
    });
  }
  ranked.sort((left, right) => left.distance - right.distance);
  const [best, ...others] = ranked;
  // A log from before the recording is about an earlier go. One made afterwards that says the same is about this one.
  const later = others.find(
    (other) =>
      other.eligible &&
      other.distance - best.distance <= closeCall &&
      other.candidate.tickAt !== null &&
      other.candidate.tickAt >= start &&
      isSameAnswer(best, other),
  );
  const pick = best?.candidate.tickAt != null && best.candidate.tickAt < start ? (later ?? best) : best;
  // Counted from the log that is suggested, which can be further away than the closest one.
  const close = ranked.some(
    (other) => other !== pick && other.distance - pick.distance <= closeCall && !isSameAnswer(pick, other),
  );
  const changed = displays.some((wall) => !sameProject(pick.candidate.project, wall.project, wall));
  const clear = pick?.eligible && !close && !changed;
  // Even a wall that wins by minutes must agree on the setup when a log competes.
  const useClosest = clear && (pick.candidate.tickAt !== null || !ticks.length);
  const walls = new Set(displays.map((wall) => wall.wallUuid));
  const boardIds = boardIdsOf(ticks);
  const displayed = displays.flatMap(({ project }) => (project.climbName.trim() ? [project] : []));
  return {
    suggested: useClosest ? pick.candidate : litAtStart(displays, ticks, start),
    candidates: ranked.slice(0, 6).map(({ candidate }) => candidate),
    ...(boardIds.length > 0 && { loggedBoardIds: boardIds }),
    ...(walls.size === 1 &&
      displayed.length > 0 && {
        wallUuid: displays[0].wallUuid,
        displayed: displayed.slice(0, 6),
      }),
  };
}

export function createReviewMatcher(
  ticks: readonly VideoTick[],
  displays: readonly WallDisplay[],
  opened?: ReviewSession,
) {
  // Sort once for the batch. No tick is consumed: ten recordings can belong to one log.
  const events: Evidence[] = displays.map((wall) => ({ wall, at: wall.wallAt, project: wall.project }));
  for (const tick of ticks) {
    const event = tickEvidence(tick);
    if (event) {
      events.push(event);
    }
  }
  events.sort((left, right) => left.at - right.at);
  const sessions = groupSessions(events, opened);
  const logs = new Map<string, LoggedTick>();
  const sends: LoggedSend[] = [];
  for (const { project, at, status } of events) {
    if (project.tickUuid && status) {
      logs.set(project.tickUuid, { at, status });
      if (status !== 'attempt') {
        sends.push({ project, at });
      }
    }
  }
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
  // Share one slice per local calendar day across a batch. Midnight to
  // midnight can be 23 or 25 hours. Never substitute the date of import.
  const days = new Map<number, ReviewCandidate[]>();
  function logsThatDay(start: number) {
    const day = new Date(start);
    const midnight = day.setHours(0, 0, 0, 0);
    const known = days.get(midnight);
    if (known) {
      return known;
    }
    // Some time zones skip 00:00. Do not carry that day's 01:00 into tomorrow.
    const until = day.setHours(24, 0, 0, 0);
    const logs: ReviewCandidate[] = [];
    for (let i = firstAtOrAfter(events, midnight); i < events.length && events[i].at < until; i++) {
      if (!events[i].wall) {
        logs.push(logged(events[i]));
      }
    }
    days.set(midnight, logs);
    return logs;
  }
  return (clips: readonly Recording[]) => {
    const matches = new Map<string, ReviewMatch>();
    for (const clip of clips) {
      const match = matchRecording(events, clip);
      const start = clip.filmedMs;
      const session = validTimestamp(start) ? sessionOf(sessions, start, opened) : undefined;
      if (validTimestamp(start)) {
        const dayLogs = logsThatDay(start);
        if (dayLogs.length) {
          match.dayLogs = dayLogs;
        }
      }
      if (session) {
        match.session = session.ticks.filter(({ project }) => project.climbName).map(logged);
      }
      if (!match.loggedBoardIds && !match.wallUuid) {
        // An unnamed tick may contradict the named logs in the same session.
        const ids = boardIdsOf(session?.ticks ?? []);
        const known = ids.length ? ids : boardIdsOf(match.dayLogs ?? []);
        if (known.length) {
          match.loggedBoardIds = known;
        }
      }
      // A log close enough to be a candidate already explains the recording.
      if (validTimestamp(start) && !match.candidates.some(({ tickAt }) => tickAt !== null)) {
        const end = start + clip.durationMs;
        match.next = session && nextLog(session, events, start, end);
        match.nearest = match.next ? undefined : nearestLog(events, start, end);
      }
      matches.set(clip.id, match);
    }
    return { matches, recent, logs, sends };
  };
}
