// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';

const { server } = vi.hoisted(() => ({
  server: { climb: undefined as Partial<Climb> | null | undefined, asked: [] as unknown[] },
}));
vi.mock('react-native', () => ({ Image: {}, Platform: { OS: 'ios' } }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useClimb: (variables: unknown) => {
    server.asked.push(variables);
    return { data: variables === null ? undefined : server.climb };
  },
}));

import { STORY_ASCENTS } from '../../../dev/fixtures/ascents';
import { projectOf } from '../../../lib/which-climb/which-climb-list';
import { targetOf } from '../../share-video/chosen-target';
import { audienceOf } from '../audience';
import { useIsHidden } from '../use-is-hidden';
import type { VideoPostTarget } from '../video-post-target';

const [ascent] = STORY_ASCENTS;
const logged = targetOf({ project: projectOf({ kind: 'log', key: 'log', log: ascent }), log: ascent });
const OPEN = { enabled: true, isPrivate: false };
const watchers = (target: VideoPostTarget) => {
  const { result } = renderHook(() => useIsHidden(target));
  return audienceOf({ climb: target.climb, isHidden: result.current }, OPEN, 'public');
};

beforeEach(() => {
  Object.assign(server, { climb: undefined, asked: [] });
});
afterEach(cleanup);

describe('who can watch a video on a climb from the log', () => {
  it('asks for the climb, at the board and angle of the log', () => {
    watchers(logged);
    expect(server.asked).toEqual([
      expect.objectContaining({ boardName: ascent.boardType, angle: ascent.angle, climbUuid: ascent.climbUuid }),
    ]);
  });

  it.each([
    ['their own draft', { is_draft: true, is_hidden: false }, 'owner'],
    ['a hidden climb', { is_draft: false, is_hidden: true }, 'owner'],
    ['any other climb', { is_draft: false, is_hidden: false }, 'everyone'],
    ['a climb that is not there', null, 'unknown'],
    ['a climb without an answer yet', undefined, 'unknown'],
  ] as const)('%s', (_what, climb, audience) => {
    server.climb = climb;
    expect(watchers(logged)).toBe(audience);
  });

  it('asks for nothing when the climb came with the answer, or is only a name', () => {
    server.climb = { is_draft: true };
    expect(watchers({ ...logged, isHidden: false })).toBe('everyone');
    expect(watchers({ ...logged, board: undefined })).toBe('unknown');
    expect(server.asked).toEqual([null, null]);
  });
});
