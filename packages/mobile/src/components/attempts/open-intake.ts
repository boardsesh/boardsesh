import { Platform } from 'react-native';
import { videoImportPicked, type VideoImportAccess } from '@boardsesh/analytics';
import { videoIntake, type VideoIntake } from '../../../modules/video-intake/src';
import { videoLibrary } from '../../../modules/video-intake/src/library';
import type { Intake } from '../../lib/attempts/import-job-state';
import { linkPicked, mostCopies, type LinkAnswer, type LinkQuestion } from '../../lib/attempts/link-picked';
import type { Archive } from '../../lib/attempts/use-archive';
import { markVideosPicked } from '../../lib/picked-videos';
import { trackVideoImport } from '../../lib/track-video-import';
import { pickVideos } from '../video-compare/pick-videos';
import { discardCachedVideo } from './attempt-import';
import type { ImportWay } from './import-way';
import { pickJob } from './pick-job';

/** A link takes no room, so a whole trip can come in at once. */
const mostLinks = 300;
/** An iPhone reports about this much before anything has moved. */
const notMoving = 0.02;

/** The picker closed with something in hand. */
function countPicked(count: number, access: VideoImportAccess) {
  if (count > 0) {
    trackVideoImport(videoImportPicked({ count, access }));
  }
}

/** The picker of an app without the newer one. It copies the whole batch before it answers. */
export async function openBatch(
  wanted: () => boolean,
  limit: 10 | typeof mostCopies = mostCopies,
): Promise<Intake | null> {
  const picked = await pickVideos(limit, { isWanted: wanted });
  countPicked(picked.length, 'copied');
  const waiting = new Set(picked.map(({ uri }) => uri));
  const discard = (uri: string) => {
    waiting.delete(uri);
    discardCachedVideo(uri);
  };
  return {
    items: picked.map(({ fileSize }) => ({ bytes: fileSize })),
    parallel: 1,
    isCopied: true,
    load: async (index) => ({ uri: picked[index].uri }),
    onProgress: () => () => {},
    discard,
    release: () => [...waiting].forEach(discard),
  };
}

type Opening = {
  archive: Pick<Archive, 'key' | 'links'>;
  way: ImportWay;
  /** False once the climber stopped it or the account changed. */
  wanted: () => boolean;
  /** Whoever left before the picker opened gets none. After it the videos come in on any screen. */
  isHere?: () => boolean;
  /** The picker closed with this many videos. */
  onPicked?: (count: number) => void;
  /** What to do with videos that can't be linked. */
  ask: (question: LinkQuestion) => Promise<LinkAnswer>;
  limit?: 10;
  /** Takes what was chosen before Android ended the app behind its picker. */
  recovers?: boolean;
};

/** Answers as soon as the picker closes. Every video that is copied is then asked for on its own. */
async function openOneByOne(native: VideoIntake, opening: Opening): Promise<Intake | null> {
  const { archive, way, wanted, ask, onPicked, isHere = () => true, recovers = true } = opening;
  const isLinking = way.kind === 'link' && videoLibrary !== null;
  const { limit = isLinking ? mostLinks : mostCopies } = opening;
  // First, so the clean-up after launch leaves the new files alone.
  markVideosPicked();
  // The archive's key, so a pick that outlived the app never reaches another login. One that nobody takes back gets
  // an owner of its own, or a review would find videos in it that were meant for a climb.
  const owner = recovers ? archive.key : `${archive.key}/climb`;
  const picked = await pickJob(native, { owner, limit, wanted: () => wanted() && isHere(), recovers });
  if (!picked) {
    return null;
  }
  const { job, isRecovered } = picked;
  onPicked?.(picked.items.length);
  const release = () => void native.release(job).catch(() => {});
  const isLimited = isLinking && (await videoLibrary?.access().catch(() => null)) === 'limited';
  const linkedAccess = isLimited ? 'limited' : 'all';
  countPicked(picked.items.length, isLinking ? linkedAccess : 'copied');
  const sizes = new Map(picked.items.map(({ index, bytes }) => [index, bytes]));
  const linking = isLinking
    ? await linkPicked({
        links: archive.links,
        job,
        indexes: picked.items.map(({ index }) => index),
        sizeOf: (index) => sizes.get(index),
        ask,
        wanted,
        giveAccess: isLimited && videoLibrary ? videoLibrary.extend : null,
      }).catch((failure: unknown) => {
        release();
        throw failure;
      })
    : null;
  const toCopy = linking && new Set(linking.toCopy);
  const causes = new Map(linking?.toCopy.map((index, place) => [index, linking.causes?.[place]]));
  const items = toCopy ? picked.items.filter(({ index }) => toCopy.has(index)) : picked.items;
  const reason = way.kind === 'copy' ? way.reason : linking?.copyReason;
  return {
    isRecovered,
    ...(linking ? { linked: { landed: linking.landed, repeats: linking.repeats } } : {}),
    ...(reason ? { copyReason: reason } : {}),
    items: items.map(({ index, bytes, takenMs, durationMs }) => ({
      bytes,
      takenMs,
      durationMs,
      cause: causes.get(index),
    })),
    // Android copies through one provider, where a second copy only slows the first one down.
    parallel: Platform.OS === 'ios' ? 2 : 1,
    load: (index) => native.load(job, items[index].index),
    // An iPhone says itself when a video doesn't come. Android's providers can stay silent for ever.
    ...(Platform.OS === 'android'
      ? { cancel: (index: number) => void native.cancel(job, items[index].index).catch(() => {}) }
      : {}),
    onProgress: (listener) => {
      const places = new Map(items.map(({ index }, place) => [index, place]));
      const listening = native.addProgressListener(({ job: from, index, fraction, bytes }) => {
        const place = places.get(index);
        if (from === job && place !== undefined) {
          listener({ index: place, fraction: fraction !== null && fraction < notMoving ? null : fraction, bytes });
        }
      });
      return () => listening.remove();
    },
    discard: discardCachedVideo,
    release,
  };
}

/** Videos the climber gave us access to a moment ago. */
async function openChosen({ links }: Opening['archive'], videos: Extract<ImportWay, { kind: 'chosen' }>['videos']) {
  const saved = await links.add(videos);
  const idsOf = (isRepeat: boolean) => saved.flatMap((one) => (one?.isRepeat === isRepeat ? [one.id] : []));
  return {
    linked: { landed: idsOf(false), repeats: idsOf(true) },
    items: saved.flatMap((one) => (one ? [] : [{ problem: 'damaged' as const }])),
    parallel: 1,
    load: () => Promise.reject(new Error('Nothing to copy')),
    onProgress: () => () => {},
    discard: () => {},
    release: () => {},
  } satisfies Intake;
}

export { hadNoPicker, hadNoRoom } from './pick-job';

export function openIntake(opening: Opening): Promise<Intake | null> {
  const { archive, way, wanted, onPicked, isHere = () => true, limit } = opening;
  if (way.kind === 'chosen') {
    onPicked?.(way.videos.length);
    // Only a climber who shares some of their videos is handed them without the picker.
    countPicked(way.videos.length, 'limited');
    return openChosen(archive, way.videos);
  }
  return videoIntake ? openOneByOne(videoIntake, opening) : openBatch(() => wanted() && isHere(), limit);
}
