import { replaceEqualDeep } from '@tanstack/react-query';
import type { LogExtras as SchemaLogExtras } from '@boardsesh/graphql/operations/log-extras';
import type { ServerAnswer } from '../video-post/server-answer';

/** The likes, comments and videos of one log. The schema says what each field means. */
export type LogExtras = ServerAnswer<SchemaLogExtras>;

/** What a tap on this phone can change before the server is asked again. */
type Social = Pick<LogExtras, 'likeCount' | 'viewerLiked' | 'commentCount'>;

/**
 * What the server said about each log, by the log's uuid. A row listens to its own logs only, so an answer
 * for a page of rows, or one like, draws no other row again.
 */
export function createLogExtras() {
  const known = new Map<string, { extras: LogExtras; changedAt: number }>();
  const listeners = new Map<string, Set<() => void>>();
  /** The logs there was an answer about, also when that was nothing. */
  const heard = new Set<string>();
  const answerListeners = new Set<() => void>();
  /** Counts the changes made here, to tell an answer that was asked for before one of them. */
  let clock = 0;
  const tell = (tickUuid: string) => {
    for (const listener of listeners.get(tickUuid) ?? []) {
      listener();
    }
  };
  return {
    /** The same object until something in it changes. Undefined for a log nobody asked about, or that can't be read. */
    get: (tickUuid: string): LogExtras | undefined => known.get(tickUuid)?.extras,
    /** Whether the server had its say on this log. */
    wasHeard: (tickUuid: string): boolean => heard.has(tickUuid),
    /** Whenever an answer came in, also one that changes nothing. */
    onAnswer: (listener: () => void) => {
      answerListeners.add(listener);
      return () => void answerListeners.delete(listener);
    },
    subscribe(tickUuids: readonly string[], listener: () => void) {
      for (const tickUuid of tickUuids) {
        listeners.set(tickUuid, (listeners.get(tickUuid) ?? new Set()).add(listener));
      }
      return () => {
        for (const tickUuid of tickUuids) {
          const ofLog = listeners.get(tickUuid);
          ofLog?.delete(listener);
          if (ofLog?.size === 0) {
            listeners.delete(tickUuid);
          }
        }
      };
    },
    /** The moment to give to `hear`, taken when the logs are asked about. */
    now: () => clock,
    /** An answer. A log that was asked about and is missing from it can't be read any more. */
    hear(asked: readonly string[], answers: readonly LogExtras[], askedAt: number) {
      const byLog = new Map(answers.map((answer) => [answer.tickUuid, answer]));
      for (const tickUuid of asked) {
        heard.add(tickUuid);
        const before = known.get(tickUuid);
        const answer = byLog.get(tickUuid);
        if (!answer) {
          if (known.delete(tickUuid)) {
            tell(tickUuid);
          }
          continue;
        }
        const { likeCount, viewerLiked, commentCount } = before && before.changedAt > askedAt ? before.extras : answer;
        const extras = replaceEqualDeep(before?.extras, { ...answer, likeCount, viewerLiked, commentCount });
        if (extras !== before?.extras) {
          known.set(tickUuid, { extras, changedAt: before?.changedAt ?? 0 });
          tell(tickUuid);
        }
      }
      answerListeners.forEach((listener) => listener());
    },
    /** What this phone just did or heard. It wins over an answer that was already on its way. */
    patch(tickUuid: string, change: Partial<Social>) {
      const before = known.get(tickUuid);
      if (before) {
        clock += 1;
        known.set(tickUuid, { extras: { ...before.extras, ...change }, changedAt: clock });
        tell(tickUuid);
      }
    },
    /** For the next account. */
    clear() {
      const tickUuids = [...known.keys()];
      known.clear();
      heard.clear();
      tickUuids.forEach(tell);
    },
  };
}

export const logExtras = createLogExtras();
