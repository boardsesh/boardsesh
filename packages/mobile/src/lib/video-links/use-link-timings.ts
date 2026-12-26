import { useCallback, useEffect, useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { File } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { cutVideo } from '../../../modules/video-cut/src';
import { videoIntake } from '../../../modules/video-intake/src';
import { videoLibrary, type LinkedVideo, type VideoOpening } from '../../../modules/video-intake/src/library';
import { lookAtVideo } from '../share-video/look-at-video';
import {
  appBytes,
  compareWithBefore,
  describeGrowth,
  describeVersion,
  keepLinks,
  keptLinks,
  timed,
  timeStills,
} from './timings';

const HOLDER = 'timings';
const MOST_PICKED = 300;
const CUT_SECONDS = 60;
/** One line of ids for the other device. Its first word keeps anything else on the clipboard out. */
const SHARED_PREFIX = 'boardsesh-shared-ids ';

type Opened = { opening: VideoOpening; uri: string; video: LinkedVideo; durationMs: number };

export function useLinkTimings() {
  const [lines, setLines] = useState<string[]>([]);
  const [videos, setVideos] = useState<LinkedVideo[]>(keptLinks);
  const [opened, setOpened] = useState<Opened[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const isRunning = useRef(false);
  const openings = useRef(new Set<VideoOpening>());

  const say = useCallback((line: string) => setLines((before) => [...before, line]), []);

  const letGo = useCallback(() => {
    openings.current.forEach((opening) => opening.release());
    openings.current.clear();
    setOpened([]);
  }, []);
  useEffect(() => {
    const held = openings.current;
    return () => held.forEach((opening) => opening.release());
  }, []);

  /** One measurement at a time, or they slow each other down. */
  const run = async (work: (library: NonNullable<typeof videoLibrary>) => Promise<void>) => {
    if (isRunning.current) {
      return;
    }
    if (!videoLibrary) {
      say('This build has no links to videos');
      return;
    }
    isRunning.current = true;
    setIsBusy(true);
    try {
      await work(videoLibrary);
    } catch {
      say('Stopped: unexpected error');
    } finally {
      isRunning.current = false;
      setIsBusy(false);
    }
  };

  const linked = (found: LinkedVideo[]) => {
    letGo();
    setVideos(found);
    keepLinks(found);
    found.slice(0, 3).forEach(({ version }, index) => say(`Video ${index + 1}: ${describeVersion(version)}`));
  };

  const ask = () =>
    run(async (library) => {
      const answer = await timed(
        say,
        'Access',
        () => library.ask({ readChosen: true }),
        ({ access, chosen }) => `${access}, ${chosen.length} chosen in the prompt`,
      );
      if (answer?.chosen.length) {
        linked(answer.chosen);
      }
    });

  const pick = () =>
    run(async (library) => {
      const picked = await videoIntake?.pick({ owner: HOLDER, limit: MOST_PICKED });
      if (!picked) {
        return;
      }
      const before = appBytes();
      const links = await timed(
        say,
        `Linked ${picked.items.length}`,
        () => library.link(picked.job, HOLDER),
        (answers) => {
          const reasons = answers.flatMap((answer) => ('reason' in answer ? [answer.reason] : []));
          return reasons.length > 0
            ? `no link for ${reasons.length} (${[...new Set(reasons)].join(', ')})`
            : 'all of them';
        },
      );
      await videoIntake?.release(picked.job);
      const found = (links ?? []).flatMap((answer) => ('video' in answer ? [answer.video] : []));
      linked(found);
      await timeStills(library, found, say);
      say(describeGrowth(before, appBytes()));
    });

  /** The first two videos, as Compare would. They stay open, so they can be played again after a break. */
  const open = (network: boolean) =>
    run(async (library) => {
      letGo();
      const before = appBytes();
      const ready = await Promise.all(
        videos.slice(0, 2).map(async (video, index): Promise<Opened | null> => {
          const opening = library.open(video.link, { network });
          openings.current.add(opening);
          let steps = 0;
          opening.onProgress(() => (steps += 1));
          const answer = await timed(
            say,
            `Open ${index + 1}${network ? ' with iCloud' : ''}`,
            () => opening.opened,
            ({ isCopy }) => `${isCopy ? 'a copy' : 'no copy'}${steps > 0 ? `, ${steps} steps of progress` : ''}`,
          );
          return answer && { opening, uri: answer.uri, video, durationMs: answer.durationMs };
        }),
      );
      say(describeGrowth(before, appBytes()));
      setOpened(ready.filter((one) => one !== null));
    });

  const stop = () => {
    letGo();
    say('Let go of what was open or opening');
  };

  /** What Photos says about a video, against what our own reader finds in its file. */
  const checkFacts = () =>
    run(async () => {
      for (const [index, { uri, video, durationMs }] of opened.entries()) {
        const looked = await lookAtVideo(uri, Date.now());
        if (typeof looked === 'string') {
          say(`Facts ${index + 1}: ${looked}`);
          continue;
        }
        const { version, takenMs } = video;
        const isSameShape = looked.video.width === version.width && looked.video.height === version.height;
        const apart = looked.filmedMs === null || takenMs === null ? null : Math.abs(looked.filmedMs - takenMs) / 1000;
        say(
          [
            `Facts ${index + 1}: length ${Math.abs(durationMs - version.durationMs)} ms apart`,
            isSameShape ? 'same shape' : 'OTHER SHAPE',
            apart === null ? 'film time missing' : `film time ${Math.round(apart)} s apart`,
          ].join(', '),
        );
      }
    });

  const cut = (save: boolean) =>
    run(async (library) => {
      const [first] = opened;
      if (!first) {
        say('Open a video first');
        return;
      }
      const before = appBytes();
      const seconds = Math.min(CUT_SECONDS, first.durationMs / 1000);
      const made = await timed(
        say,
        `Cut of ${Math.round(seconds)} s`,
        () => cutVideo({ sourceUri: first.uri, startSeconds: 0, endSeconds: seconds, muted: true }),
        ({ bytes }) => `${(bytes / 1_000_000).toFixed(1)} MB, ${describeGrowth(before, appBytes())}`,
      );
      if (!made) {
        return;
      }
      if (save) {
        const key = randomUUID();
        const video = { key, uri: made.uri, takenMs: Date.now(), holder: HOLDER };
        const one = await timed(say, 'Saved to the library', () => library.save(video));
        const again = one && (await timed(say, 'Saved again', () => library.save(video)));
        if (one && again) {
          say(one.link === again.link ? 'Still one video' : 'TWO VIDEOS');
          linked([again, ...videos]);
        }
        await library.saved(key).catch(() => undefined);
      }
      new File(made.uri).delete();
    });

  const lookAgain = () =>
    run(async (library) => {
      await timed(
        say,
        `Looked at ${videos.length} links`,
        () => library.look(videos.map(({ link }) => link)),
        (looks) => compareWithBefore(videos, looks),
      );
      const room = await library.room();
      if (room) {
        say(`Room: ${room.used} of ${room.most} links`);
      }
    });

  const copySharedIds = () =>
    run(async (library) => {
      const links = videos.slice(0, 100).map(({ link }) => link);
      const ids = await timed(
        say,
        `Shared ids of ${links.length}`,
        () => library.sharedIds(links),
        (found) => `${found.filter((id) => id !== null).length} have one`,
      );
      const known = ids?.filter((id) => id !== null) ?? [];
      if (known.length > 0) {
        await Clipboard.setStringAsync(SHARED_PREFIX + JSON.stringify(known));
        say('Copied. Tap "Find copied ids" on the other device');
      }
    });

  const findSharedIds = () =>
    run(async (library) => {
      const text = await Clipboard.getStringAsync();
      if (!text.startsWith(SHARED_PREFIX)) {
        say('No shared ids on the clipboard');
        return;
      }
      const ids = JSON.parse(text.slice(SHARED_PREFIX.length)) as string[];
      await timed(
        say,
        `Find ${ids.length} shared ids`,
        () => library.fromSharedIds(ids),
        (links) => (links ? `${links.filter((link) => link !== null).length} are here` : 'this phone has no way back'),
      );
    });

  const forget = () =>
    run(async (library) => {
      letGo();
      await library.forget(
        HOLDER,
        videos.map(({ link }) => link),
      );
      setVideos([]);
      keepLinks([]);
      setLines([]);
    });

  return {
    lines,
    videos,
    opened,
    isBusy,
    isAvailable: videoLibrary !== null,
    say,
    ask,
    pick,
    open,
    stop,
    checkFacts,
    cut,
    lookAgain,
    copySharedIds,
    findSharedIds,
    forget,
  };
}
