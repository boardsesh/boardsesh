// The steps of a video import (mobile, docs/product/attempt-archive.md): import, pick,
// the wizard's steps, post, share. The videos are private, so these only say that a step
// happened. Every property is a closed union or a bucket. Never a climb, a board, a file,
// an id, a length or anything about what a video shows.
//
// Kept out of SHARED_EVENTS: www imports no videos.

export const VIDEO_IMPORT_EVENTS = {
  // They asked for the phone's videos: the tap that leads to the picker.
  Started: 'Video Import Started',
  // The picker came back with at least one.
  Picked: 'Video Import Picked',
  // The import's own screens: a step was reached, the run ended, Undo, or they left questions open.
  Step: 'Video Import Step',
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

const videoImportEvent = <Name extends string, Properties>(name: Name, properties: Properties) => ({
  name,
  properties,
});

export const videoImportStarted = (surface: VideoImportSurface) =>
  videoImportEvent(VIDEO_IMPORT_EVENTS.Started, { surface });

export const videoImportPicked = ({ count, access }: { count: number; access: VideoImportAccess }) =>
  videoImportEvent(VIDEO_IMPORT_EVENTS.Picked, { count_bucket: countBucket(count), access });

export type VideoImportStep = 'pick' | 'working' | 'check' | 'done';
export type VideoImportResult = 'ready' | 'needs-look' | 'failed' | 'stopped';
/** Why Undo left a video where it is. */
export type VideoUndoRefusal = 'posted' | 'posting' | 'edited' | 'deleted' | 'stored' | 'notFiled' | 'failed';

/** A screen of the import showed. Once each per visit. */
export const videoImportStepReached = (step: VideoImportStep) => videoImportEvent(VIDEO_IMPORT_EVENTS.Step, { step });

/** The run is over. `filed`: put on a climb without a tap. */
export const videoImportEnded = ({
  result,
  filed,
  needsLook,
}: {
  result: VideoImportResult;
  filed: number;
  needsLook: number;
}) =>
  videoImportEvent(VIDEO_IMPORT_EVENTS.Step, {
    step: 'ended' as const,
    result,
    filed_bucket: countBucket(filed),
    needs_look_bucket: countBucket(needsLook),
  });

/** Undo, or Undo all. `refused`: the first reason why one stayed. */
export const videoImportUndone = ({
  scope,
  undone,
  refused,
}: {
  scope: 'one' | 'all';
  undone: number;
  refused: VideoUndoRefusal | null;
}) =>
  videoImportEvent(VIDEO_IMPORT_EVENTS.Step, {
    step: 'undo' as const,
    scope,
    count_bucket: countBucket(undone),
    refused: refused ?? ('none' as const),
  });

/** They left the questions with some still to answer. */
export const videoImportAbandoned = (left: number) =>
  videoImportEvent(VIDEO_IMPORT_EVENTS.Step, { step: 'abandoned' as const, left_bucket: countBucket(left) });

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
  | typeof videoImportStepReached
  | typeof videoImportEnded
  | typeof videoImportUndone
  | typeof videoImportAbandoned
  | typeof videoPostConfirmed
  | typeof videoSharedOut
  | typeof videoHoldSearchUsed
>;
