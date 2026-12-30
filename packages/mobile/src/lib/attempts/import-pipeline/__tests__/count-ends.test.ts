import { beforeEach, expect, it, vi } from 'vitest';
import type { ImportRun, RunPhase } from '../state';

const track = vi.hoisted(() => vi.fn<(event: { properties: object }) => void>());
vi.mock('../../../track-video-import', () => ({ trackVideoImport: track }));

import { countImportEnds } from '../count-ends';

let run: ImportRun | null = null;
let tell = () => {};
const runs = {
  snapshot: () => run,
  subscribe: (listener: () => void) => {
    tell = listener;
    return () => {};
  },
};
const move = (phase: RunPhase, id = 'run') => {
  run = { id, phase, filing: { autoFiled: 9, undone: 0, needsLook: 3, beingRead: 0 } } as ImportRun;
  tell();
};

beforeEach(() => {
  track.mockClear();
  run = null;
});

it('counts a run once, when it is seen to end', () => {
  countImportEnds(runs);
  move('matching');
  expect(track).not.toHaveBeenCalled();
  move('needs-look');
  move('ready');
  expect(track).toHaveBeenCalledOnce();
  expect(track.mock.calls[0][0].properties).toEqual({
    step: 'ended',
    result: 'needs-look',
    filed_bucket: '6-20',
    needs_look_bucket: '2-5',
  });
});

it('leaves one alone that was over before', () => {
  countImportEnds(runs);
  move('ready', 'old');
  expect(track).not.toHaveBeenCalled();
});
