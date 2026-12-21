import { describe, expect, it } from 'vitest';
import type { CompLiveSnapshot } from '@boardsesh/graphql/operations';
import { STORY_COMP_STARTS_AT, STORY_GYM_COMPS } from '../../../dev/fixtures/comps';
import {
  STORY_COMP_LIVE,
  STORY_COMP_TIME_ZONE,
  STORY_COMP_UPCOMING,
  STORY_SERVER_NOW_MS,
  storyUpcomingComp,
} from '../../../dev/fixtures/comp-live';
import { buildCompViewerModel } from '../../../lib/comps/comp-viewer-model';
import { formatCompStart } from '../../comp-setup/comp-setup-format';
import { compLeadUpLabel, formatCompDay, formatCompTime } from '../comp-climber-text';
import { compsT } from './comps-catalog-t';

// Winter ladder starts at one time in every comp story (epic #8916, slice 7),
// and the stories show it in one zone, so a shot reads the same on any machine.

function focusStart(snapshot: CompLiveSnapshot): string | null | undefined {
  return buildCompViewerModel({ comp: snapshot.comp, snapshot, myEntries: [], nowMs: STORY_SERVER_NOW_MS })?.focus
    ?.startAt;
}

describe('the comp stories’ times', () => {
  it('give Winter ladder one start: the comp, its category, the gym list and the capsule', () => {
    expect(STORY_COMP_UPCOMING.comp.startsAt).toBe(STORY_COMP_STARTS_AT);
    expect(focusStart(STORY_COMP_UPCOMING)).toBe(STORY_COMP_STARTS_AT);
    expect(focusStart(STORY_COMP_LIVE)).toBe(STORY_COMP_STARTS_AT);
    expect(STORY_GYM_COMPS.find((comp) => comp.name === 'Winter ladder')?.startsAt).toBe(STORY_COMP_STARTS_AT);
    expect(storyUpcomingComp(STORY_COMP_STARTS_AT).name).toBe('Winter ladder');
  });

  it('read the same whatever the machine’s zone, once the stories pin theirs', () => {
    const t = compsT('en-US');
    const zone = STORY_COMP_TIME_ZONE;
    expect(compLeadUpLabel({ stage: 'week', startsAt: STORY_COMP_STARTS_AT }, t, 'en-US', zone)).toBe('Comp Sat 6 PM');
    expect(formatCompDay(STORY_COMP_STARTS_AT, 'en-US', zone)).toMatch(/^Sat, Jan 16.* 6 PM$/);
    expect(formatCompStart(STORY_COMP_STARTS_AT, 'en-US', zone)).toMatch(/^Sat, Jan 16.* 6:00 PM$/);
  });

  it('take a pinned zone’s own minutes: 18:00 UTC is 11:30 PM in Kolkata', () => {
    expect(formatCompTime(STORY_COMP_STARTS_AT, 'en-US', 'Asia/Kolkata')).toBe('11:30 PM');
    expect(formatCompTime(STORY_COMP_STARTS_AT, 'en-US', 'UTC')).toBe('6 PM');
  });
});
