import { taskActionObject, type TaskRecord } from '@boardsesh/long-tasks';

/** Ends this close together become one message. */
export const FOLD_MS = 2000;

type How = 'success' | 'failure';
/** One message on the phone, about one task or several that ended the same way. */
export type EndedNotice = { readonly how: How; readonly records: readonly TaskRecord[] };

export type EndedNoticesIO = {
  /** Shows it, in place of the one with the same identifier. */
  show: (identifier: string, notice: EndedNotice) => void;
  dismiss: (identifier: string) => void;
  now: () => number;
};

/** A task is in one message at most, so the first one in it names it for good. */
const identifierOf = ({ records }: EndedNotice) => `long-task:${records[0]?.id}`;

/**
 * Which messages the phone has about tasks that ended. The first end goes out at once and one that follows shortly
 * takes its place: waiting for more would lose it, because iOS can suspend the app before the wait is over.
 */
export function createEndedNotices({ show, dismiss, now }: EndedNoticesIO) {
  let shown: { notice: EndedNotice; at: number }[] = [];

  const put = (notice: EndedNotice, at: number) => {
    shown.push({ notice, at });
    show(identifierOf(notice), notice);
  };

  const holds = (notice: EndedNotice, id: string) => notice.records.some((record) => record.id === id);

  /** `next` is shown right after this, so nothing with that identifier is dismissed under it. */
  const takeOut = (id: string, next?: string) => {
    const old = shown.find(({ notice }) => holds(notice, id));
    if (!old) {
      return;
    }
    shown = shown.filter((other) => other !== old);
    const oldIdentifier = identifierOf(old.notice);
    const rest = { how: old.notice.how, records: old.notice.records.filter((record) => record.id !== id) };
    const isLeft = rest.records.length > 0;
    if (oldIdentifier !== next && !(isLeft && identifierOf(rest) === oldIdentifier)) {
      dismiss(oldIdentifier);
    }
    if (isLeft) {
      put(rest, old.at);
    }
  };

  return {
    takeBack: (id: string) => takeOut(id),
    tell: (record: TaskRecord, how: How) => {
      const at = now();
      const isRecent = (shownAt: number) => at - shownAt < FOLD_MS;
      // Only a failure is ever taken back, so nothing else has to be known for longer.
      shown = shown.filter(({ notice, at: shownAt }) => notice.how === 'failure' || isRecent(shownAt));
      const near = shown.find(
        ({ notice, at: shownAt }) =>
          isRecent(shownAt) &&
          notice.how === how &&
          !holds(notice, record.id) &&
          notice.records.some(({ kind }) => taskActionObject(kind) === taskActionObject(record.kind)),
      );
      const notice = { how, records: [...(near?.notice.records ?? []), record] };
      takeOut(record.id, identifierOf(notice));
      shown = shown.filter((other) => other !== near);
      put(notice, at);
    },
  };
}
