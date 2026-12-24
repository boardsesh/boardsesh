import { describe, expect, it } from 'vitest';
import { defaultEdit, moveTrim, spokenControl, spokenTime } from '..';

describe('spokenTime', () => {
  it('cuts a moment into minutes, seconds and tenths', () => {
    expect(spokenTime(65_340)).toEqual({ minutes: 1, seconds: 5, tenths: 3 });
    expect(spokenTime(-20)).toEqual({ minutes: 0, seconds: 0, tenths: 0 });
  });

  it('carries when it rounds up', () => {
    expect(spokenTime(59_960)).toEqual({ minutes: 1, seconds: 0, tenths: 0 });
  });
});

describe('spokenControl', () => {
  const edit = moveTrim(defaultEdit(30_000), 30_000, 'end', 20_000);

  it('says where a handle is, how far it goes and how much is kept', () => {
    expect(spokenControl(edit, 30_000, 'end')).toEqual({
      control: 'end',
      range: { min: 1_000, max: 30_000, now: 20_000 },
      at: { minutes: 0, seconds: 20, tenths: 0 },
      kept: { minutes: 0, seconds: 20, tenths: 0 },
    });
  });

  it('says the cover the climber would get before picking one', () => {
    expect(spokenControl(edit, 30_000, 'cover').range).toEqual({ min: 0, max: 20_000, now: 10_000 });
  });
});
