// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { WizardStep } from '../../../lib/attempts/import-wizard/wizard-step';

const track = vi.hoisted(() => vi.fn<(event: { name: string; properties: object }) => void>());
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: track }));

import { useCountSteps } from '../use-count-steps';

const none = { answered: 0, skipped: 0, removed: 0, takenBack: 0, untrimmed: 0 };
const counted = () => track.mock.calls.map(([event]) => event.properties);
type Visit = { step: WizardStep; left?: number; isAboutRun?: boolean; trimmed?: number };
function visit(first: Visit, counts = { current: { ...none } }) {
  return renderHook(
    ({ step, left = 0, isAboutRun = true, trimmed = 0 }: Visit) =>
      useCountSteps({ step, left, isAboutRun, trimmed, counts }),
    { initialProps: first },
  );
}

afterEach(() => {
  cleanup();
  track.mockClear();
});

it('counts each step once a visit', () => {
  const { rerender } = visit({ step: 'working' });
  rerender({ step: 'check', left: 4 });
  rerender({ step: 'working' });
  rerender({ step: 'done' });
  expect(counted()).toEqual([{ step: 'working' }, { step: 'check' }, { step: 'done' }]);
});

it('says what they did with the questions of videos from before, and what they left open', () => {
  const counts = { current: { ...none, answered: 3, skipped: 1, removed: 1 } };
  const { unmount } = visit({ step: 'check', left: 3, isAboutRun: false }, counts);
  track.mockClear();
  unmount();
  expect(counted()).toEqual([
    {
      step: 'checked',
      from: 'leftover',
      answered_bucket: '2-5',
      skipped_bucket: '1',
      removed_bucket: '1',
      taken_back_bucket: '0',
    },
    { step: 'abandoned', left_bucket: '2-5' },
  ]);
});

it('counts the cuts, also the ones that they took off again', () => {
  const counts = { current: { ...none } };
  const { rerender, unmount } = visit({ step: 'done', trimmed: 2 }, counts);
  counts.current.untrimmed = 1;
  rerender({ step: 'done', trimmed: 1 });
  track.mockClear();
  unmount();
  expect(counted()).toEqual([{ step: 'trims', applied_bucket: '2-5', undone_bucket: '1' }]);
});

it('says nothing about questions or cuts that never were', () => {
  const { unmount } = visit({ step: 'done' });
  track.mockClear();
  unmount();
  expect(counted()).toEqual([]);
});
