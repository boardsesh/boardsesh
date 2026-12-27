import type { Attempt } from '../../lib/attempts/types';
import { nowDate } from '../../lib/clock';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import type { SortedVideo, VideoDay } from './your-video';

/** The saved video behind each row, for its picture and its grade. */
const sources = new WeakMap<SortedVideo, Attempt>();
export const attemptOf = (video: SortedVideo) => sources.get(video);

function stateOf(clip: Attempt, isPosted: boolean): SortedVideo['state'] {
  if (isPosted) {
    return 'posted';
  }
  if (clip.local) {
    return null;
  }
  return clip.cloud && !clip.link ? 'cloud' : 'missing';
}

type Drawn = { isPosted: boolean; locale: string; video: SortedVideo };
/** The same clip gives the same row, so the rows on the screen don't draw again when the next page comes in. */
const drawn = new WeakMap<Attempt, Drawn>();

function sortedVideo(clip: Attempt, isPosted: boolean, locale: string): SortedVideo {
  const before = drawn.get(clip);
  if (before && before.isPosted === isPosted && before.locale === locale) {
    return before.video;
  }
  const { id, boardName, climbName, angle, isMirror, outcome, startMs, endMs, recordedAt, undated } = clip;
  const video: SortedVideo = {
    id,
    climb: { name: climbName, boardName, angle, difficulty: null },
    isMirror,
    outcome,
    when: undated ? '' : getCachedDateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(recordedAt),
    seconds: (endMs - startMs) / 1000,
    state: stateOf(clip, isPosted),
    canFind: clip.link !== undefined,
  };
  sources.set(video, clip);
  drawn.set(clip, { isPosted, locale, video });
  return video;
}

function dayTitle(filmed: Date, locale: string) {
  const isThisYear = filmed.getFullYear() === nowDate().getFullYear();
  return getCachedDateTimeFormat(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(isThisYear ? {} : { year: 'numeric' }),
  }).format(filmed);
}

/** The videos in the order they came, under the day they were filmed on, or under `unknown` when nobody knows it. */
export function videoDays(
  clips: readonly Attempt[],
  posted: ReadonlySet<string>,
  locale: string,
  unknown: string,
): VideoDay[] {
  const days: { key: string; title: string; videos: SortedVideo[] }[] = [];
  for (const clip of clips) {
    const filmed = new Date(clip.recordedAt);
    const key = clip.undated ? 'unknown' : [filmed.getFullYear(), filmed.getMonth() + 1, filmed.getDate()].join('-');
    let day = days.at(-1);
    if (day?.key !== key) {
      day = { key, title: clip.undated ? unknown : dayTitle(filmed, locale), videos: [] };
      days.push(day);
    }
    day.videos.push(sortedVideo(clip, posted.has(clip.id), locale));
  }
  return days;
}
