import { describe, expect, it } from 'vitest';
import { deriveCrewCounts } from '../crew-counts';

describe('deriveCrewCounts', () => {
  const summary = {
    climberCount: 5,
    senderCount: 4,
    byAngle: [
      { angle: 40, climberCount: 4, senderCount: 3 },
      { angle: 45, climberCount: 2, senderCount: 1 },
    ],
  };

  it('is null with no answer and when nobody followed has logged the climb', () => {
    expect(deriveCrewCounts(undefined, 40)).toBeNull();
    expect(deriveCrewCounts({ summary: { climberCount: 0, senderCount: 0, byAngle: [] } }, 40)).toBeNull();
  });

  it('reads the board angle from byAngle', () => {
    expect(deriveCrewCounts({ summary }, 40)).toEqual({
      climbers: 5,
      senders: 4,
      climbersAtAngle: 4,
      sendersAtAngle: 3,
    });
  });

  it('reads zero for an angle nobody logged at', () => {
    expect(deriveCrewCounts({ summary }, 20)).toMatchObject({ climbersAtAngle: 0, sendersAtAngle: 0 });
  });
});
