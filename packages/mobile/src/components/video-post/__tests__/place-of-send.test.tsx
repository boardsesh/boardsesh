// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import type { BatchChoice } from '../../../lib/video-post/batch-choice';

const { phone } = vi.hoisted(() => ({ phone: { place: {} as unknown } }));
vi.mock('../use-place-to-post', () => ({ usePlaceToPost: () => phone.place }));

import { PlaceOfSend } from '../PlaceOfSend';

const attempt = { id: 'one', climbUuid: 'abc', climbName: 'A', boardName: 'kilter', angle: 40 } as Attempt;
const send = (left: object = {}) =>
  ({ attempt, log: { uuid: 'log' }, board: null, wallSize: null, ...left }) as unknown as BatchChoice;
const place = (left: object = {}) => ({
  target: {},
  board: null,
  wallSize: null,
  isBoardOpen: false,
  isBoardLeftOpen: false,
  isAsApproved: true,
  isSettled: true,
  log: { choices: { chosenUuid: 'log' }, approve: () => ({ uuid: 'log' }) },
  ...left,
});
const OPEN = { isBoardOpen: true };
const LEFT = { isBoardOpen: true, isBoardLeftOpen: true };
const approve = vi.fn<(send: BatchChoice) => boolean>(() => true);
const takeBack = vi.fn();
const show = (had: object, now: object) => {
  phone.place = place(now);
  render(<PlaceOfSend send={send(had)} isAsking={false} onPlace={() => {}} approve={approve} takeBack={takeBack} />);
};
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it('writes down that a board was taken away, though there was none to begin with', () => {
  show(OPEN, LEFT);
  expect([approve.mock.lastCall?.[0], takeBack.mock.calls]).toMatchObject([LEFT, []]);
});

it('says nothing when that is what was written down', () => {
  show(LEFT, LEFT);
  expect(approve).not.toHaveBeenCalled();
});

it('forgets it once there is an answer', () => {
  show(LEFT, {});
  expect(approve.mock.lastCall?.[0]).toEqual({ ...send(), log: { uuid: 'log', target: {} } });
});
