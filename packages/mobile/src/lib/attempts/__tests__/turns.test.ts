import { describe, expect, it } from 'vitest';
import { splitAt, turnBreaks, turnLoop, turnPreviewStart, turnRanges } from '../turns';

const reading = {
  count: 2,
  durationMs: 90000,
  before0: 10000,
  split0: 20000,
  after0: 30000,
  before1: 45000,
  split1: 50000,
  after1: 54000,
};

describe('private split suggestions', () => {
  it('keeps every millisecond between the beginning and end, including a long rest', () => {
    const marks = turnBreaks(reading, 90001);
    if (typeof marks === 'string') {
      throw new Error(marks);
    }
    expect(turnRanges(marks, 90001)).toEqual([
      { startMs: 0, endMs: 20000 },
      { startMs: 20000, endMs: 50000 },
      { startMs: 50000, endMs: 90001 },
    ]);
  });

  it.each([
    { count: -1 },
    { count: 0 },
    { count: 4 },
    { durationMs: 90002 },
    { split1: NaN },
    { after0: 46000 },
    { split1: 49000.5 },
    { before0: 17777 },
    { after1: 100000 },
    { unavailable: 1 },
    { rank: 0.81 },
  ])('rejects an incomplete, reordered or mixed result %j', (patch) => {
    expect(turnBreaks(Object.assign({}, reading, patch), 90000)).toBe('failed');
  });

  it('distinguishes cooling, failure and a scan without breaks', () => {
    expect(turnBreaks({ unavailable: 1, cooling: 1 }, 90000)).toBe('cooling');
    expect(turnBreaks(undefined, 90000)).toBe('failed');
    expect(turnBreaks({}, 90000)).toBe('failed');
    const incomplete: Record<string, number> = { ...reading };
    delete incomplete.before1;
    expect(turnBreaks(incomplete, 90000)).toBe('failed');
    expect(turnBreaks({ count: 0, durationMs: 90000 }, 90000)).toEqual([]);
  });

  it('uses the scrubbed time on the original and refuses tiny fragments', () => {
    const breaks = [{ at: 3000 }, { at: 6000 }];
    expect(splitAt(breaks, 10000, 5)).toEqual({ breaks: [{ at: 3000 }, { at: 5000 }, { at: 6000 }], index: 1 });
    for (const time of [0, 0.99, 2.01, 3, 3.999, 9.01, Infinity, NaN]) {
      expect(splitAt(breaks, 10000, time)).toBeUndefined();
    }
  });

  it('opens before the first late reach, then at the return into each following part', () => {
    const breaks = [
      { before: 13000, at: 20000, after: 28050 },
      { before: 46000, at: 50000, after: 59111 },
    ];
    const ranges = turnRanges(breaks, 60000);
    expect(ranges.map((part, index) => turnPreviewStart(part, breaks, index))).toEqual([8, 6.55, 5]);
  });

  it('starts at zero for short clips, early reaches and missing or out-of-range cues', () => {
    const part = { startMs: 10000, endMs: 20000 };
    for (const after of [undefined, 9000, 10500, 20000, NaN]) {
      expect(turnPreviewStart(part, [{ at: 10000, after }], 1)).toBe(0);
    }
    expect(turnPreviewStart({ startMs: 0, endMs: 10000 }, [{ at: 10000, before: 3000 }], 0)).toBe(0);
    expect(turnPreviewStart({ startMs: 10000, endMs: 13999 }, [{ at: 10000, after: 13000 }], 1)).toBe(0);
    expect(turnPreviewStart(part, [], 1)).toBe(0);
  });

  it('plays the cue only in its own part even after a manual split', () => {
    const range = { startMs: 10000, endMs: 16000 };
    expect(turnLoop(range, 13000)).toEqual([11.75, 14.25]);
    expect(turnLoop(range, 15900)).toEqual([13.5, 16]);
    expect(turnLoop(range, 9000)).toEqual([10, 16]);
    expect(turnLoop({ startMs: 0, endMs: 1200 }, 1200)).toEqual([0, 1.2]);
  });
});
