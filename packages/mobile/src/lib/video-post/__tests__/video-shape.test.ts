import { beforeEach, expect, it, vi } from 'vitest';

const build = vi.hoisted(() => ({ canCrop: true, canZoom: true }));
vi.mock('../../video-edit/exporter', () => ({ cropTools: () => ({ ...build }) }));

import { shapeProblem } from '../video-shape';

const SIDEWAYS = { width: 1920, height: 1080 };
const SQUARE = { width: 1080, height: 1080 };
const THREE_BY_FOUR = { width: 1512, height: 2016 };
const UPRIGHT = { width: 1080, height: 1920 };

beforeEach(() => Object.assign(build, { canCrop: true, canZoom: true }));

it('takes any shape on a build that can crop, with the zoom or without', () => {
  const all = [SIDEWAYS, SQUARE, THREE_BY_FOUR, UPRIGHT];
  expect(all.map(shapeProblem)).toEqual([null, null, null, null]);
  build.canZoom = false;
  expect(all.map(shapeProblem)).toEqual([null, null, null, null]);
});

it('only takes a full-screen portrait video on an older build', () => {
  Object.assign(build, { canCrop: false, canZoom: false });
  expect([SIDEWAYS, SQUARE, THREE_BY_FOUR, UPRIGHT].map(shapeProblem)).toEqual([
    'sideways',
    'not-portrait',
    'not-portrait',
    null,
  ]);
});
