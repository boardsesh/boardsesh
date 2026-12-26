// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../CommentSheet', () => ({ CommentSheet: () => null }));
const phone = vi.hoisted(() => ({ userId: 'me' as string | undefined }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => phone }));

import { useFeedThread } from '../use-feed-thread';

afterEach(() => {
  cleanup();
  phone.userId = 'me';
});

function open(entityType: 'tick' | 'session', owner?: string | null, climberId?: string) {
  const { result } = renderHook(() => useFeedThread(climberId));
  expect(result.current.threadSheet.props).toMatchObject({ entityId: null, isOwnLog: false });
  act(() => result.current.openThread('day', entityType, owner));
  return result;
}

// Home is a feed of many climbers, so there it goes by whose card it is. A profile is of one.
it.each([
  ['their own log on Home', 'tick', 'me', undefined, true],
  ['somebody else’s log on Home', 'tick', 'robin', undefined, false],
  ['a log without a name on Home', 'tick', null, undefined, false],
  ['their own session on Home', 'session', 'me', undefined, false],
  ['their own log on their profile', 'tick', undefined, 'me', true],
  ['a log on somebody else’s profile', 'tick', undefined, 'robin', false],
] as const)('opens %s, theirs to keep tidy or not', (_what, entityType, owner, climberId, isOwnLog) => {
  const thread = open(entityType, owner, climberId);
  expect(thread.current.threadSheet.props).toMatchObject({ entityId: 'day', entityType, isOwnLog });
  act(() => void thread.current.threadSheet.props.onClose());
  expect(thread.current.threadSheet.props).toMatchObject({ entityId: null, isOwnLog: false });
});

it('is nobody’s own while the phone does not know who is signed in', () => {
  phone.userId = undefined;
  expect(open('tick').current.threadSheet.props.isOwnLog).toBe(false);
});
