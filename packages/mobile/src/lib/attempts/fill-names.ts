import {
  GET_SESSION_LOG_NAMES,
  type GetSessionLogNamesQueryResponse,
} from '@boardsesh/graphql/operations/activity-feed';
import { GET_CLIMB, type GetClimbQueryResponse } from '@boardsesh/graphql/operations';
import { isNetworkError, isServerUnavailableError } from '@boardsesh/offline-sync/error-classification';
import { tickTimeMs } from '@boardsesh/profile-stats';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { getDatabaseHandle } from '../../db';
import { climbNamesLocal, sessionsOfLogsLocal } from '../../db/queries/video-climbs-local';
import { realClimbName } from '../climb-name';
import { getHttpClient } from '../graphql/client';
import { getBoardConfigForPlaylist } from '../playlists/board-details-for-playlist';
import type { Archive } from './archive';
import { isNameless } from './catalog';
import { notifyArchive, subscribeArchive } from './changes';
import { dayOfLogs } from './log-names';
import type { AttemptProject, ProjectKey } from './types';

/** A video whose climb had no name on this phone when it was saved. */
type Nameless = Pick<AttemptProject, 'boardName' | 'climbUuid' | 'layoutId' | 'angle' | 'sessionId' | 'tickUuid'>;
type ClimbName = ProjectKey & { name: string };

/** Questions to the server before it rests. The names are not worth a burst when the app opens. */
const atOnce = 5;
const restMs = 15_000;
/** An import files many videos one after another. */
const settleMs = 2_000;
/** A log that was saved without signal can reach the server after we asked for its session. */
const againMs = 30 * 60_000;

const climbKey = ({ boardName, climbUuid }: ProjectKey) => JSON.stringify([boardName, climbUuid]);

const about = (json: 'payload' | 'project') =>
  ['boardName', 'climbUuid', 'layoutId', 'angle', 'sessionId', 'tickUuid']
    .map((field) => `json_extract(${json},'$.${field}') AS ${field}`)
    .join(',');
/** Saved ones and those that still have to be sorted, the newest first. The plus keeps SQLite off the state, which
 * nearly every video shares. */
const nameless = ({ catalog }: Archive) =>
  catalog.db.getAllAsync<Nameless>(
    `SELECT * FROM (
       SELECT ${about('payload')},filmed FROM clips
         WHERE ${isNameless('payload')} AND +state IN ('ready','remote','missing')
       UNION ALL SELECT ${about('project')},filmedMs FROM review
         WHERE ${isNameless('project')} AND state IN ('ready','missing')
     ) WHERE NOT EXISTS (SELECT 1 FROM climb_names WHERE board=boardName AND climb=climbUuid)
     ORDER BY filmed DESC`,
    [],
  );

/** Another video of the same climb can have been saved with its name. The newest says what it is called now. */
const namesInLibrary = ({ catalog }: Archive, climbs: readonly ProjectKey[]) =>
  catalog.db.getAllAsync<ClimbName>(
    `SELECT board AS boardName,climb AS climbUuid,json_extract(payload,'$.climbName') AS name,MAX(filmed)
     FROM json_each(?) wanted JOIN clips
       ON board=json_extract(wanted.value,'$[0]') AND climb=json_extract(wanted.value,'$[1]')
     WHERE NOT ${isNameless('payload')} GROUP BY board,climb`,
    [JSON.stringify(climbs.map(({ boardName, climbUuid }) => [boardName, climbUuid]))],
  );

/** Only for climbs without a name here. One that is there never changes, and the videos themselves are not edited. */
async function keep(archive: Archive, names: readonly ClimbName[]) {
  if (names.length) {
    await archive.run(() =>
      archive.transaction(async () => {
        for (const { boardName, climbUuid, name } of names) {
          await archive.catalog.db.runAsync('INSERT OR IGNORE INTO climb_names(board,climb,name) VALUES(?,?,?)', [
            boardName,
            climbUuid,
            name,
          ]);
        }
      }),
    );
    notifyArchive();
  }
}

/** What can be asked: every session that one of these videos is on a log of, or else the climb itself. */
type Question = { key: string; ask: () => Promise<readonly ClimbName[]> };

async function questions(archive: Archive, videos: readonly Nameless[]): Promise<Question[]> {
  const db = getDatabaseHandle();
  const logs = videos.flatMap(({ sessionId, tickUuid }) => (sessionId === null && tickUuid !== null ? tickUuid : []));
  const rows = db && logs.length ? await sessionsOfLogsLocal(db, archive.owner, logs).catch(() => []) : [];
  const sessionOfLog = new Map(
    rows.flatMap(({ uuid, sessionId, climbedAt }) => {
      const at = tickTimeMs(climbedAt);
      const session = sessionId ?? (Number.isFinite(at) ? dayOfLogs(archive.owner, at) : null);
      return session ? [[uuid, session] as const] : [];
    }),
  );
  const found = new Map<string, Question>();
  for (const { boardName, climbUuid, layoutId, angle, sessionId, tickUuid } of videos) {
    const session = sessionId ?? sessionOfLog.get(tickUuid ?? '');
    if (session) {
      found.set(session, { key: session, ask: () => namesOfSession(session) });
    }
    const board = layoutId === null ? null : getBoardConfigForPlaylist(boardName, layoutId);
    if (board) {
      const key = climbKey({ boardName, climbUuid });
      found.set(key, { key, ask: () => nameOfClimb({ boardName, climbUuid }, board, angle) });
    }
  }
  return [...found.values()];
}

async function namesOfSession(sessionId: string): Promise<readonly ClimbName[]> {
  const { sessionDetail } = await getHttpClient().request<GetSessionLogNamesQueryResponse>(GET_SESSION_LOG_NAMES, {
    sessionId,
  });
  return (sessionDetail?.ticks ?? []).flatMap(({ boardType, climbUuid, climbName }) =>
    climbName ? { boardName: boardType, climbUuid, name: climbName } : [],
  );
}

async function nameOfClimb(
  climb: ProjectKey,
  { layoutId, sizeId, setIds }: { layoutId: number; sizeId: number; setIds: readonly number[] },
  angle: number,
): Promise<readonly ClimbName[]> {
  const { climb: found } = await getHttpClient().request<GetClimbQueryResponse>(GET_CLIMB, {
    ...climb,
    layoutId,
    sizeId,
    setIds: setIds.join(','),
    angle: Math.round(angle),
  });
  return found?.name ? [{ ...climb, name: found.name }] : [];
}

/**
 * Finds the names of climbs that a video was saved without, because their board was not on the phone and there was
 * no signal. First what this phone knows by now, and then the server, a few questions at a time: it hears which
 * session or climb, and never that or when there is a video. Returns the way to stop.
 */
export function fillNames(archive: Archive): () => void {
  const askedAt = new Map<string, number>();
  const isDue = ({ key }: Question) => Date.now() - (askedAt.get(key) ?? -Infinity) >= againMs;
  let isStopped = false;
  let isBusy = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const isOn = () => !isStopped && archive.current();

  const later = (ms: number) => {
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = isOn() ? setTimeout(() => void look(), ms) : null;
  };
  /** True when there is more to ask. */
  const round = async (): Promise<boolean> => {
    const videos = await archive.run(() => nameless(archive));
    if (!videos.length) {
      return false;
    }
    const open = new Map(videos.map((video) => [climbKey(video), video]));
    const learn = async (names: readonly ClimbName[]) => {
      // The server has names for climbs it doesn't know. Such a climb stays open, for whoever is asked next.
      const good = names.filter(({ name }) => realClimbName(name) && name.length <= 1024);
      const wanted = good.filter((climb) => open.delete(climbKey(climb)));
      if (isOn()) {
        await keep(archive, wanted);
      }
    };
    await learn(await archive.run(() => namesInLibrary(archive, [...open.values()])));
    const db = getDatabaseHandle();
    if (db && open.size) {
      await learn(await climbNamesLocal(db, archive.owner, [...open.values()]).catch(() => []));
    }
    const isOpen = (video: Nameless) => open.has(climbKey(video));
    let left = atOnce;
    while (isOn() && open.size && onlineManager.isOnline()) {
      const [next] = (await questions(archive, videos.filter(isOpen))).filter(isDue);
      if (!next || left === 0) {
        return !!next;
      }
      left -= 1;
      askedAt.set(next.key, Date.now());
      try {
        await learn(await next.ask());
      } catch (error) {
        if (isNetworkError(error) || isServerUnavailableError(error)) {
          askedAt.delete(next.key);
          return false;
        }
        // The server answered, and would say the same if we asked again now.
      }
    }
    return false;
  };
  const look = async (): Promise<void> => {
    if (isBusy) {
      return later(settleMs);
    }
    isBusy = true;
    const hasMore = await round().catch(() => false);
    isBusy = false;
    if (hasMore) {
      later(restMs);
    }
  };

  const stops = [
    subscribeArchive(() => later(settleMs)),
    onlineManager.subscribe((isOnline) => isOnline && later(0)),
    focusManager.subscribe((isFocused) => isFocused && later(0)),
  ];
  later(0);
  return () => {
    isStopped = true;
    if (timer !== null) {
      clearTimeout(timer);
    }
    stops.forEach((stop) => stop());
  };
}
