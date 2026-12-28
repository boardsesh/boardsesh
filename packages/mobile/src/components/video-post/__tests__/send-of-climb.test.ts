import { expect, it } from 'vitest';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import { sendsByClimb, sendSlot } from '../../../lib/video-post/send-selection';

it('has the send of a climb that was filmed last, and never one that only came in last', () => {
  const early = saved('early', { recordedAt: 10 });
  const late = saved('late', { recordedAt: 20 });
  const undated = saved('undated', { recordedAt: 90, undated: { sessionId: null } });
  const those = [undated, early, late];
  const slot = sendSlot(early);
  expect(sendsByClimb(those).get(slot)).toBe(late);
  expect(sendsByClimb(those, (id) => id === 'undated').get(slot)).toBe(undated);
  expect(sendsByClimb([undated]).get(slot)).toBe(undated);
  expect(sendsByClimb(those).get('another climb')).toBeUndefined();
});
