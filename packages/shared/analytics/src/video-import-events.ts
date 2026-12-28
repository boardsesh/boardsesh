// The steps of a video import (mobile, docs/product/attempt-archive.md): import, pick,
// sort and save, post, share. The videos are private, so these only say that a step
// happened. Every property is a closed union or a bucket. Never a climb, a board, a file,
// an id, a length or anything about what a video shows.
//
// Kept out of SHARED_EVENTS: www imports no videos.

export const VIDEO_IMPORT_EVENTS = {
  // They asked for the phone's videos: the tap that leads to the picker.
  Started: 'Video Import Started',
  // The picker came back with at least one.
  Picked: 'Video Import Picked',
  // The sorting list was saved.
  SortSaved: 'Video Sort Saved',
  // A yes to "Post N videos?", or the Post button on the page of one video.
  PostConfirmed: 'Video Post Confirmed',
  // A video file was handed to the phone or to Instagram. Only they know what came of it.
  SharedOut: 'Video Shared Out',
  // They looked for the climb of a video by the holds in it, and picked one or went on without.
  HoldSearchUsed: 'Video Hold Search Used',
} as const;

export type VideoImportSurface = 'logbook' | 'session' | 'library' | 'climb';
/** `copied`: the videos are copied into the app, so no access to their photos is used. */
export type VideoImportAccess = 'all' | 'limited' | 'copied';
export type VideoPostSurface = 'saved' | 'library' | 'climb';
export type VideoShareTarget = 'reels' | 'photos' | 'more';

export type VideoCountBucket = '0' | '1' | '2-5' | '6-20' | '21+';
export type VideoShareBucket = '0' | '<50' | '>=50' | '100';

function countBucket(count: number): VideoCountBucket {
  if (!(count >= 1)) {
    return '0';
  }
  if (count === 1) {
    return '1';
  }
  if (count <= 5) {
    return '2-5';
  }
  return count <= 20 ? '6-20' : '21+';
}

function shareBucket(part: number, whole: number): VideoShareBucket {
  if (!(part > 0 && whole > 0)) {
    return '0';
  }
  if (part >= whole) {
    return '100';
  }
  return part * 2 >= whole ? '>=50' : '<50';
}

const videoImportEvent = <Name extends string, Properties>(name: Name, properties: Properties) => ({
  name,
  properties,
});

export const videoImportStarted = (surface: VideoImportSurface) =>
  videoImportEvent(VIDEO_IMPORT_EVENTS.Started, { surface });

export const videoImportPicked = ({ count, access }: { count: number; access: VideoImportAccess }) =>
  videoImportEvent(VIDEO_IMPORT_EVENTS.Picked, { count_bucket: countBucket(count), access });

/** `matched`: how many of the saved ones went on a log. */
export const videoSortSaved = ({ saved, left, matched }: { saved: number; left: number; matched: number }) =>
  videoImportEvent(VIDEO_IMPORT_EVENTS.SortSaved, {
    saved_bucket: countBucket(saved),
    left_bucket: countBucket(left),
    matched_share_bucket: shareBucket(matched, saved),
  });

export const videoPostConfirmed = ({ count, surface }: { count: number; surface: VideoPostSurface }) =>
  videoImportEvent(VIDEO_IMPORT_EVENTS.PostConfirmed, { count_bucket: countBucket(count), surface });

export const videoSharedOut = (target: VideoShareTarget) => videoImportEvent(VIDEO_IMPORT_EVENTS.SharedOut, { target });

/** `results`: how many climbs had those holds. */
export const videoHoldSearchUsed = ({
  holds,
  results,
  isPicked,
}: {
  holds: number;
  results: number;
  isPicked: boolean;
}) =>
  videoImportEvent(VIDEO_IMPORT_EVENTS.HoldSearchUsed, {
    hold_bucket: countBucket(holds),
    result_bucket: countBucket(results),
    climb_picked: isPicked,
  });

export type VideoImportEvent = ReturnType<
  | typeof videoImportStarted
  | typeof videoImportPicked
  | typeof videoSortSaved
  | typeof videoPostConfirmed
  | typeof videoSharedOut
  | typeof videoHoldSearchUsed
>;
