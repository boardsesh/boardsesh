// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { WizardStep } from '../../../lib/attempts/import-wizard/wizard-step';

const track = vi.hoisted(() => vi.fn<(event: { properties: object }) => void>());
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: track }));

import { useCountSteps } from '../use-count-steps';

const counted = () => track.mock.calls.map(([event]) => event.properties);
const visit = (step: WizardStep, left = 0) =>
  renderHook((props: { step: WizardStep; left: number }) => useCountSteps(props.step, props.left), {
    initialProps: { step, left },
  });

afterEach(() => {
  cleanup();
  track.mockClear();
});

it('counts each step once a visit', () => {
  const { rerender, unmount } = visit('working');
  rerender({ step: 'check', left: 4 });
  rerender({ step: 'working', left: 0 });
  rerender({ step: 'done', left: 0 });
  unmount();
  expect(counted()).toEqual([{ step: 'working' }, { step: 'check' }, { step: 'done' }]);
});

it('counts the questions they left open', () => {
  visit('check', 3).unmount();
  expect(counted()).toEqual([{ step: 'check' }, { step: 'abandoned', left_bucket: '2-5' }]);
});
