import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { VideoLibraryError, type LibraryErrorCode } from '../../../modules/video-intake/src/library-contract';
import { cloudDownloads } from '../../lib/attempts/cloud-downloads';
import { openLatest, type MayFetch } from '../../lib/attempts/open-latest';
import type { Attempt } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { useGetFromCloud, useMayFetch } from '../attempts/use-may-fetch';
import { useQueuedVideo } from './use-queued-video';
import type { Watchable } from './use-watch-source';

/** What can be said about the file of any video of theirs, saved or not. */
export type FileTold =
  | { kind: 'closed' }
  /** `fraction` is null until the phone says how far it is. `stop` is null while nothing is being fetched. */
  | { kind: 'opening'; fraction: number | null; stop: (() => void) | null }
  /** The iCloud queue has it, and goes on without this page. `fraction` is null while others go first. */
  | { kind: 'coming'; fraction: number | null; stop: () => void }
  /** `serial`: no two openings have the same, so another one is another player. */
  | { kind: 'open'; uri: string; serial: number }
  | { kind: 'stuck'; code: LibraryErrorCode };
/** `of`: the attempt as it was when it opened. */
type Told = Exclude<FileTold, { kind: 'open' }> | (Extract<FileTold, { kind: 'open' }> & { of: Attempt });

export type AttemptSource = {
  told: Told;
  /** Only while it is open. */
  watchable: Watchable | null;
  /** Opens it once more. Only when the climber asked for it does it come over the network. */
  again: (isAsked: boolean) => void;
};

const CLOSED: Told = { kind: 'closed' };
let openings = 0;

/**
 * The attempt the way it is by now: a trim, a mark or a post since the player opened. The first one stays for one
 * that is not in the library any more.
 */
export function useAttemptNow(archive: Archive, listed: Attempt): [Attempt, (now: Attempt) => void] {
  const [now, setNow] = useState(listed);
  const revision = useArchiveRevision();
  const { id } = listed;
  useEffect(() => {
    let isLatest = true;
    archive.links.known(id).then(
      (known) => {
        if (isLatest && known && archive.current()) {
          setNow(known);
        }
      },
      () => {},
    );
    return () => {
      isLatest = false;
    };
  }, [archive, id, revision]);
  return [now, setNow];
}

type SourceOptions = {
  /** Its page may have a player, and nothing is over it. */
  isWanted: boolean;
  /** They are looking at it, so its download goes before the others. */
  isActive: boolean;
  /** The editor works on the file, so it stays open while they are in another app. */
  isEditing: boolean;
  /** What the phone says about it once it is open. */
  onNow: (now: Attempt) => void;
};

/**
 * The file of an attempt, open for as long as its page wants it. By itself it only opens what is on the phone. A
 * video that is in iCloud or in their personal storage waits until they press the button, also on the page that
 * loads before its turn. From iCloud it comes through the queue, which goes on when they swipe away. Every opening
 * is let go of once: when they swipe on, close the player, put another screen over it or leave the app.
 */
export function useAttemptSource(
  archive: Archive,
  attempt: Attempt,
  { isWanted, isActive, isEditing, onNow }: SourceOptions,
): AttemptSource {
  const mayFetch = useMayFetch();
  const getFromCloud = useGetFromCloud(archive);
  const [told, tell] = useState<Told>(CLOSED);
  const [visit, setVisit] = useState(0);
  const isAsked = useRef(false);
  const again = useCallback((asked: boolean) => {
    isAsked.current = asked;
    setVisit((last) => last + 1);
  }, []);

  const [isAsleep, setAsleep] = useState(false);
  // A download goes on while they are in another app: nothing plays from it yet.
  const mayRest = useRef(false);
  const isHeld = told.kind === 'open' || (told.kind === 'stuck' && told.code === 'unreadable');
  mayRest.current = isHeld && !isEditing;
  const isBehind = useRef(AppState.currentState === 'background');
  useEffect(() => {
    const listener = AppState.addEventListener('change', (next) => {
      isBehind.current = next === 'background';
      if (next === 'active') {
        setAsleep(false);
      } else if (next === 'background' && mayRest.current) {
        setAsleep(true);
      }
    });
    return () => listener.remove();
  }, []);

  const isOn = isWanted && !isAsleep;
  const latest = useRef({ attempt, onNow });
  latest.current = { attempt, onNow };
  const { id } = attempt;
  useEffect(() => {
    if (!isOn) {
      return;
    }
    const { attempt: before } = latest.current;
    // Only this time. Whoever comes back to it later has not asked again.
    const isWished = isAsked.current;
    isAsked.current = false;
    let isHere = true;
    // Only what comes out of their personal storage belongs to this page. A link goes through the queue.
    const isFetching = isWished && !before.link;
    const downloads = cloudDownloads(archive);
    const mayFetchAgain: MayFetch = () => downloads.mayFetchAgain(id);
    const isBack = !!before.link && !isWished && downloads.wasFetched(id);
    const mayUse = isBack ? mayFetchAgain : null;
    const opening = openLatest(
      archive,
      before,
      (fraction) => isHere && tell({ kind: 'opening', fraction, stop: opening.release }),
      isFetching ? mayFetch : mayUse,
    );
    tell({ kind: 'opening', fraction: null, stop: isFetching ? opening.release : null });
    const stick = (code: LibraryErrorCode) => isHere && tell({ kind: 'stuck', code });
    const read = async () => {
      try {
        const { uri, now: linked } = await opening.opened;
        const now = linked ?? (before.link ? undefined : before);
        if (!isHere) {
          return;
        }
        if (!now) {
          opening.release();
          stick('gone');
          return;
        }
        if (linked) {
          latest.current.onNow(linked);
        }
        if (isBehind.current) {
          // It got here while they were in another app, and nothing is held open there. If they asked for a download,
          // the next opening may use the network too, in case the phone didn't keep it.
          isAsked.current = isFetching;
          setAsleep(true);
          return;
        }
        openings += 1;
        tell({ kind: 'open', uri, serial: openings, of: now });
      } catch (failure) {
        const code = failure instanceof VideoLibraryError ? failure.code : 'unreadable';
        // What the phone just said about it decides what the climber can do.
        const now = before.link ? await archive.links.latest(id).catch(() => undefined) : undefined;
        if (now && isHere) {
          latest.current.onNow(now);
        }
        if (code === 'cloud' && before.link && isWished) {
          await getFromCloud([id], { isWanted: () => isHere, first: true });
        }
        // They stopped it, or didn't want to use mobile data. It is where it was.
        stick(code === 'cancelled' ? 'cloud' : code);
      }
    };
    void read();
    return () => {
      isHere = false;
      opening.release();
      tell(CLOSED);
    };
  }, [archive, id, isOn, visit, mayFetch, getFromCloud]);

  const shown = useQueuedVideo(archive, id, { told, isInFront: isOn && isActive, again });
  const now = isOn ? shown : CLOSED;
  const { startMs, endMs, durationMs } = attempt;
  const onBroke = useCallback(() => tell({ kind: 'stuck', code: 'unreadable' }), []);
  const uri = now.kind === 'open' ? now.uri : null;
  const serial = now.kind === 'open' ? now.serial : 0;
  const watchable = useMemo<Watchable | null>(
    () =>
      uri === null
        ? null
        : {
            // The part they kept belongs to the player, so another trim is another one.
            key: [serial, startMs, endMs].join('-'),
            source: uri,
            seconds: durationMs / 1000,
            kept: { start: startMs / 1000, end: endMs / 1000 },
            onBroke,
          },
    [uri, serial, startMs, endMs, durationMs, onBroke],
  );
  return { told: now, watchable, again };
}
