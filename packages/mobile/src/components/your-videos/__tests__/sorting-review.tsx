import { render } from '@testing-library/react';
import { useState } from 'react';
import { vi } from 'vitest';
import { fakeArchive, settled, startOver } from './sorting-harness';

import type { ReviewClip } from '../../../lib/attempts/review';
import type { ReadClip } from '../../../lib/attempts/review-groups';
import type { AttemptProject } from '../../../lib/attempts/types';
import type { VideoReview } from '../../attempts/use-video-review';
import { becomes, newest, reports } from '../../video-compare/__tests__/fake-video';
import { SortingPlayer } from '../SortingPlayer';
import { useSortingHabits } from '../use-sorting-habits';

// A review around the player of an import. Import `sorting-harness` or this before anything of the app.

const project: AttemptProject = {
  boardName: 'kilter',
  climbUuid: 'ridge',
  climbName: 'The ridge',
  layoutId: 1,
  angle: 40,
  isMirror: false,
  sessionId: null,
  tickUuid: null,
};
export const read = (id: string, clip: Partial<ReviewClip> = {}, reading: Partial<ReadClip> = {}): ReadClip => ({
  clip: {
    id,
    addedAt: 1,
    filmedMs: null,
    durationMs: 20_000,
    bytes: 1000,
    width: 720,
    height: 1280,
    project: null,
    outcome: null,
    ...clip,
  },
  project,
  outcome: null,
  hint: null,
  evidence: null,
  isReady: false,
  ...reading,
});
export const remember = vi.fn<(seconds: number, clip?: ReviewClip) => void>();
export const answered = vi.fn();
export const calls = {
  remove: vi.fn(),
  chooseFor: vi.fn(),
  undo: vi.fn(),
  skip: vi.fn(),
  add: vi.fn(),
  back: vi.fn(),
  stop: vi.fn(),
};
export let phoneLibrary: ReturnType<typeof fakeArchive>;
/** Before each test. */
export function startSorting() {
  startOver();
  vi.clearAllMocks();
  phoneLibrary = fakeArchive();
}

type Patch = Partial<VideoReview> & { focused?: boolean };

/** An answer goes on with the next video, as `useVideoReview` does. */
function Sorting({ readings, focused = true, ...review }: { readings: ReadClip[] } & Patch) {
  const [index, setIndex] = useState(0);
  const watch = (id: string) => setIndex(readings.findIndex(({ clip }) => clip.id === id));
  const mark = (outcome: 'try' | 'send') => {
    answered(readings[index].clip.id, outcome);
    setIndex(Math.min(index + 1, readings.length - 1));
  };
  const all = {
    ordered: readings,
    groups: [],
    index,
    initialTime: 0,
    busy: false,
    canAdd: true,
    canUndo: false,
    loading: false,
    isAlone: false,
    trimmed: false,
    job: null,
    watch,
    mark,
    remember,
    ...calls,
    ...review,
  } as unknown as VideoReview;
  const { archive } = phoneLibrary;
  return (
    <SortingPlayer
      archive={archive}
      review={all}
      reading={readings[index]}
      focused={focused}
      habits={useSortingHabits()}
    />
  );
}
/** Answers with a way to show it again with something else. */
export const show = async (readings = [read('one')], patch: Patch = {}) => {
  const view = render(<Sorting readings={readings} {...patch} />);
  await settled();
  return async (next: Patch, others = readings) => {
    view.rerender(<Sorting readings={others} {...next} />);
    await settled();
  };
};
export const video = (id = 'one') => newest(`${id}.mp4`);
/** The video with this id has loaded and moves. */
export const plays = async (id: string) => {
  becomes(`${id}.mp4`, 'readyToPlay');
  await settled();
  reports(`${id}.mp4`, video(id).currentTime);
};
