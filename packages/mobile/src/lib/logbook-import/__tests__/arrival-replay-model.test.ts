import { describe, expect, it } from 'vitest';
import { arrivalHeadline, buildArrivalReplay, GO_TO_MIN_SENDS } from '../arrival-replay-model';
import {
  ARRIVAL_STORY,
  ARRIVAL_STORY_GO_TO,
  ARRIVAL_STORY_HARDEST,
  ARRIVAL_STORY_NOW,
} from '../../../dev/fixtures/logbook-arrival';

const input = { boardName: 'kilter', gradeFormat: 'v-grade' as const, nowMs: ARRIVAL_STORY_NOW };

describe('arrivalHeadline', () => {
  it('counts sends, or ticks for a logbook of attempts only', () => {
    expect(arrivalHeadline({ sendCount: 12, tickCount: 40 })).toEqual({ count: 12, unit: 'sends' });
    expect(arrivalHeadline({ sendCount: 0, tickCount: 40 })).toEqual({ count: 40, unit: 'ticks' });
  });
});

describe('buildArrivalReplay', () => {
  it('runs count, hardest, pyramid, then the go-to climb', () => {
    const pages = buildArrivalReplay({ ...input, arrival: ARRIVAL_STORY });
    expect(pages.map((page) => page.kind)).toEqual(['count', 'hardest', 'pyramid', 'goTo']);
    expect(pages[0]).toEqual({
      kind: 'count',
      count: 238,
      unit: 'sends',
      since: ARRIVAL_STORY.firstClimbedAt,
      years: 7,
      frostClimb: ARRIVAL_STORY_HARDEST,
    });
    expect(pages[1]).toMatchObject({ kind: 'hardest', climb: ARRIVAL_STORY_HARDEST, grade: { label: 'V8' } });
    expect(pages[2]).toMatchObject({ kind: 'pyramid', total: 238, peak: ['V4', 'V5'] });
    expect(pages[3]).toMatchObject({ kind: 'goTo', climb: ARRIVAL_STORY_GO_TO, sendCount: 23, grade: { label: 'V5' } });
  });

  it('ends on the flashes when no climb was sent three times', () => {
    const arrival = { ...ARRIVAL_STORY, goToSendCount: GO_TO_MIN_SENDS - 1 };
    const pages = buildArrivalReplay({ ...input, arrival });
    expect(pages.at(-1)).toEqual({ kind: 'flashes', count: 41, sendCount: 238 });
  });

  it('leaves out pages with nothing to say', () => {
    const arrival = {
      ...ARRIVAL_STORY,
      sendCount: 0,
      flashCount: 0,
      hardestSend: null,
      goToClimb: null,
      goToSendCount: null,
      gradeCounts: [],
      firstClimbedAt: null,
    };
    expect(buildArrivalReplay({ ...input, arrival })).toEqual([
      { kind: 'count', count: 412, unit: 'ticks', since: null, years: 0, frostClimb: null },
    ]);
  });

  it('draws the frost from the go-to climb when there is no hardest send', () => {
    const arrival = { ...ARRIVAL_STORY, hardestSend: null };
    const [count] = buildArrivalReplay({ ...input, arrival });
    expect(count).toMatchObject({ kind: 'count', frostClimb: ARRIVAL_STORY_GO_TO });
  });
});
