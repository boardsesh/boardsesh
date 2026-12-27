import { expect, it, vi } from 'vitest';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import { sendSlot } from '../../../lib/video-post/posted-sends';
import { sendOf } from '../use-sends-to-check';

vi.mock('../../../lib/video-post/climb-video-requests', () => ({}));

it('has the send of a climb that was filmed last, and never one that only came in last', () => {
  const early = saved('early', { recordedAt: 10 });
  const late = saved('late', { recordedAt: 20 });
  const undated = saved('undated', { recordedAt: 90, undated: { sessionId: null } });
  const those = [undated, early, late];
  const isNone = () => false;
  expect(sendOf(sendSlot(early), those, isNone)).toBe(late);
  expect(sendOf(sendSlot(early), those, (id) => id === 'undated')).toBe(undated);
  expect(sendOf(sendSlot(early), [undated], isNone)).toBe(undated);
  expect(sendOf('another climb', those, isNone)).toBeUndefined();
});
