// The measuring behind Settings › Developer › Video links. It answers whether a link to a video in the phone's
// library is good enough to replace a copy, on the tester's own phone. Lines hold times, sizes and codes, and
// never a name, a date or an id. Nothing is sent anywhere.
import { Directory, File, Paths } from 'expo-file-system';
import {
  isSameVersion,
  type LinkedVideo,
  type LinkLook,
  type VideoLibrary,
  type VideoVersion,
} from '../../../modules/video-intake/src/library';

const STILL_EDGE = 240;
const STILLS_AT_ONCE = 4;

export type Say = (line: string) => void;

const codeOf = (failure: unknown) => {
  const { code } = (failure ?? {}) as { code?: unknown };
  return typeof code === 'string' ? code : 'failed';
};
const mb = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

/** Says how long it took, or with which code it ended. null when it failed. */
export async function timed<Answer>(
  say: Say,
  name: string,
  work: () => Promise<Answer>,
  tell: (answer: Answer) => string = () => '',
): Promise<Answer | null> {
  const startedAt = performance.now();
  const took = () => `${Math.round(performance.now() - startedAt)} ms`;
  try {
    const answer = await work();
    const more = tell(answer);
    say(`${name}: ${took()}${more && `, ${more}`}`);
    return answer;
  } catch (failure) {
    say(`${name}: ${codeOf(failure)} after ${took()}`);
    return null;
  }
}

/** What the app takes up. A link that quietly copies its video shows here. */
export function appBytes(): number {
  return [Paths.document, Paths.cache].reduce((sum, folder) => sum + (new Directory(folder).size ?? 0), 0);
}

export function describeGrowth(before: number, after: number): string {
  return `app ${after >= before ? '+' : '-'}${mb(Math.abs(after - before))}`;
}

export function describeVersion({ durationMs, width, height, edited, editedAtMs, bytes }: VideoVersion): string {
  const facts = [`${(durationMs / 1000).toFixed(1)} s`, `${width}x${height}`, edited ? 'edited' : 'as filmed'];
  if (editedAtMs !== null) {
    facts.push('has an edit time');
  }
  if (bytes !== null) {
    facts.push(mb(bytes));
  }
  return facts.join(', ');
}

/** What became of videos that were linked earlier: before a restart, an update of the app, or an edit in Photos. */
export function compareWithBefore(before: readonly LinkedVideo[], looks: readonly LinkLook[]): string {
  const counts = { same: 0, changed: 0, gone: 0, access: 0, unreadable: 0 };
  before.forEach(({ version }, index) => {
    const look = looks[index];
    if (look?.state === 'here') {
      counts[isSameVersion(version, look.video.version) ? 'same' : 'changed'] += 1;
    } else {
      counts[look?.state ?? 'gone'] += 1;
    }
  });
  return Object.entries(counts)
    .map(([state, count]) => `${count} ${state}`)
    .join(', ');
}

/** The pictures of a list, a few at a time, as the review screen would ask for them. */
export async function timeStills(library: VideoLibrary, videos: readonly LinkedVideo[], say: Say): Promise<void> {
  const waiting = [...videos];
  const failed = new Map<string, number>();
  let bytes = 0;
  const work = async () => {
    for (let video = waiting.shift(); video; video = waiting.shift()) {
      try {
        const still = new File((await library.still(video.link, { atMs: null, edge: STILL_EDGE })).uri);
        bytes += still.size;
        still.delete();
      } catch (failure) {
        failed.set(codeOf(failure), (failed.get(codeOf(failure)) ?? 0) + 1);
      }
    }
  };
  const failures = () => [...failed].map(([code, count]) => `, ${count} ${code}`).join('');
  await timed(
    say,
    `${videos.length} stills`,
    () => Promise.all(Array.from({ length: STILLS_AT_ONCE }, work)),
    () => `${mb(bytes)} together${failures()}`,
  );
}

const keptFile = () => new File(Paths.document, 'video-link-timings.json');

/** On this phone only, to see whether links outlive the app. */
export function keepLinks(videos: readonly LinkedVideo[]): void {
  const file = keptFile();
  if (videos.length === 0) {
    if (file.exists) {
      file.delete();
    }
    return;
  }
  void file.write(JSON.stringify(videos)).catch(() => undefined);
}

export function keptLinks(): LinkedVideo[] {
  try {
    const file = keptFile();
    return file.exists ? (JSON.parse(file.textSync()) as LinkedVideo[]) : [];
  } catch {
    return [];
  }
}
