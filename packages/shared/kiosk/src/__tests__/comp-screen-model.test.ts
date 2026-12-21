import { describe, expect, it } from 'vitest';
import { buildCompLeadUpModel, buildCompScreenModel, type CompScreenModel } from '../comp-screen';
import { buildCompScreenFixture, compDayTime, type CompScreenFixtureName } from '../comp-screen/fixtures';
import type { CompLiveSnapshot } from '../comp-screen/snapshot-types';

function modelFor(name: CompScreenFixtureName, offsetMs = 0): CompScreenModel {
  const fixture = buildCompScreenFixture(name);
  const model = buildCompScreenModel(fixture.snapshot, fixture.now + offsetMs);
  if (model === null) {
    throw new Error(`No model for ${name}`);
  }
  return model;
}

function narrow<Kind extends CompScreenModel['kind']>(
  model: CompScreenModel,
  kind: Kind,
): Extract<CompScreenModel, { kind: Kind }> {
  expect(model.kind).toBe(kind);
  return model as Extract<CompScreenModel, { kind: Kind }>;
}

const displayName = (label: { screenName: string | null; runningOrder: number }) =>
  label.screenName ?? `#${label.runningOrder}`;

describe('buildCompScreenModel over the Sandbox fixtures', () => {
  it.each<[CompScreenFixtureName, CompScreenModel['kind']]>([
    ['lead-up', 'lead_up'],
    ['doors-open', 'doors_open'],
    ['category-starting', 'category_starting'],
    ['climb-live', 'climb_live'],
    ['climb-live-call', 'climb_live'],
    ['climb-live-final-four', 'climb_live'],
    ['break', 'break'],
    ['category-finished', 'category_finished'],
    ['comp-finished', 'comp_finished'],
  ])('%s shows %s', (name, kind) => {
    expect(modelFor(name).kind).toBe(kind);
  });

  it('lists the schedule with check-ins for doors open', () => {
    const model = narrow(modelFor('doors-open'), 'doors_open');
    expect(model.schedule.map((row) => [row.name, row.angle, row.checkedInCount, row.entrantCount])).toEqual([
      ['Open C', 35, 13, 15],
      ['Open B', 40, 6, 12],
      ['Open A', 50, 2, 10],
    ]);
    expect(model.nextCategory?.name).toBe('Open C');
    expect(model.call).toBeNull();
  });

  it('names who climbs first and leaves no-shows out of the running order', () => {
    const model = narrow(modelFor('category-starting'), 'category_starting');
    expect(model.firstUp?.screenName).toBe('Mia R.');
    expect(model.runningOrder).toHaveLength(15);
    expect(model.runningOrder.map(displayName)).not.toContain('Pat Q.');
    expect(model.runningOrder[6]).toMatchObject({ screenName: null, runningOrder: 7 });
    expect(model.divisions.map((division) => [division.name, division.startClimb])).toEqual([
      ['Women', 1],
      ['Open', 3],
    ]);
  });

  it.each([
    [15, 15, 0],
    [18, 18, 0],
    [19, 17, 2],
    [30, 17, 13],
  ])('fits a roster of %i into 18 running-order cells: %i names, %i more', (rosterSize, shown, hidden) => {
    const fixture = buildCompScreenFixture('category-starting');
    const [first, ...others] = fixture.snapshot.comp.categories;
    const roster = Array.from({ length: rosterSize }, (_, index) => ({
      ...first.entrants[0],
      uuid: `roster-${index + 1}`,
      screenName: `Climber ${index + 1}`,
      runningOrder: index + 1,
      status: 'checked_in' as const,
    }));
    const snapshot: CompLiveSnapshot = {
      ...fixture.snapshot,
      comp: { ...fixture.snapshot.comp, categories: [{ ...first, entrants: roster }, ...others] },
    };
    const model = narrow(buildCompScreenModel(snapshot, fixture.now) as CompScreenModel, 'category_starting');
    expect([model.runningOrder.length, model.hiddenRunningOrderCount]).toEqual([shown, hidden]);
  });

  it('shows the live climb, the field and who is up', () => {
    const model = narrow(modelFor('climb-live'), 'climb_live');
    expect(model.climb).toMatchObject({ position: 5, gradeLabel: '6c/V5', climbName: 'Crimp Theory', mirrored: false });
    expect(model.climb.frames.length).toBeGreaterThan(0);
    expect(model.climbIsLive).toBe(true);
    expect(model.upNow).toMatchObject({ attempt: 2, lives: { left: 2, total: 3 } });
    expect(model.upNow?.entrant.screenName).toBe('Mia R.');
    expect(model.upNow?.next.map(displayName)).toEqual(['Bea N.', '#7']);

    const [women, open] = model.field.columns;
    expect(model.field).toMatchObject({ layout: 'columns', nameSizeVh: 5 });
    expect(women.rows.map((row) => [displayName(row.entrant), row.lives.left, row.onMat, row.through])).toEqual([
      ['Mia R.', 2, true, false],
      ['Ana P.', 1, false, true],
      ['Jo W.', 1, false, true],
      ['Bea N.', 1, false, false],
    ]);
    expect(women.out.map((row) => [displayName(row.entrant), row.place, row.gradeReached])).toEqual([
      ['Tia M.', 5, '6a/V3'],
      ['Una Castellanos', 6, '5c/V2'],
    ]);
    expect(open.stillInCount).toBe(6);
    expect(open.out.map((row) => [displayName(row.entrant), row.place, row.sharedPlace])).toEqual([
      ['Ola F.', 5, true],
      ['Kai P.', 8, false],
    ]);
    expect(open.hiddenOutCount).toBe(1);
  });

  it('puts the OUT call in the band and marks that climber for the entrance once', () => {
    const model = narrow(modelFor('climb-live-call'), 'climb_live');
    expect(model.call).toMatchObject({ kind: 'out', place: 5, sharedPlace: true, gradeReached: '6b/V4' });
    expect(model.call?.entrant.screenName).toBe('Ola F.');
    const justOut = model.field.columns.flatMap((column) => column.out).filter((row) => row.justOut);
    expect(justOut.map((row) => row.entrant.screenName)).toEqual(['Ola F.']);
  });

  it('drops the call six seconds after it was made', () => {
    const fixture = buildCompScreenFixture('climb-live-call');
    const calledAt = Date.parse(fixture.snapshot.lastCall?.at ?? '');
    const justBefore = narrow(buildCompScreenModel(fixture.snapshot, calledAt + 5_999)!, 'climb_live');
    const after = narrow(buildCompScreenModel(fixture.snapshot, calledAt + 6_000)!, 'climb_live');
    expect(justBefore.call?.kind).toBe('out');
    expect(after.call).toBeNull();
    expect(after.field.columns.flatMap((column) => column.out).some((row) => row.justOut)).toBe(false);
  });

  it('goes to one wide column at crowd size for the final four', () => {
    const model = narrow(modelFor('climb-live-final-four'), 'climb_live');
    expect(model.field).toMatchObject({ layout: 'final', nameSizeVh: 10 });
    expect(model.field.columns.map((column) => column.rows.map((row) => displayName(row.entrant)))).toEqual([
      ['Mia R.'],
      ['Sam K.', 'Ned O.'],
    ]);
    expect(model.call).toMatchObject({ kind: 'through_all', gradeLabel: '7b/V8' });
  });

  it('keeps the field but marks nobody on the mat during a break', () => {
    const model = narrow(modelFor('break'), 'break');
    expect(model.resumeClimbNumber).toBe(5);
    expect(model.field.columns.flatMap((column) => column.rows).some((row) => row.onMat)).toBe(false);
  });

  it('builds one podium per division with shared places', () => {
    const model = narrow(modelFor('category-finished'), 'category_finished');
    expect(model.category.name).toBe('Open C');
    const [women, open] = model.podiums;
    expect(women.top.map((place) => [displayName(place.entrant), place.place, place.gradeReached])).toEqual([
      ['Mia R.', 1, '7b/V8'],
      ['Jo W.', 2, '7a+/V7'],
      ['Ana P.', 3, '6c/V5'],
    ]);
    expect(open.rest.map((place) => [displayName(place.entrant), place.place, place.sharedPlace])).toEqual([
      ['#7', 4, false],
      ['Leo T.', 5, true],
      ['Ola F.', 5, true],
    ]);
    expect(model.nextCategory?.name).toBe('Open B');
  });

  it('lists every category last first when the comp is over', () => {
    const model = narrow(modelFor('comp-finished'), 'comp_finished');
    expect(model.results.map((result) => result.category.name)).toEqual(['Open A', 'Open B', 'Open C']);
    expect(model.results[0].podiums[1].top[0]).toMatchObject({ place: 1, gradeReached: '7c+/V10' });
  });

  it('keeps the three latest categories on the results screen', () => {
    const fixture = buildCompScreenFixture('comp-finished');
    const [firstCategory] = [...fixture.snapshot.comp.categories].sort((left, right) => left.position - right.position);
    const firstLive = fixture.snapshot.categories.find((live) => live.categoryUuid === firstCategory.uuid);
    if (!firstLive) {
      throw new Error('Fixture lost its first category');
    }
    // A fourth finished category, run after the others.
    const encore = { ...firstCategory, uuid: 'encore', name: 'Encore', position: 99 };
    const snapshot: CompLiveSnapshot = {
      ...fixture.snapshot,
      comp: { ...fixture.snapshot.comp, categories: [...fixture.snapshot.comp.categories, encore] },
      categories: [...fixture.snapshot.categories, { ...firstLive, categoryUuid: 'encore' }],
    };
    const model = narrow(buildCompScreenModel(snapshot, fixture.now) as CompScreenModel, 'comp_finished');
    expect(model.results.map((result) => result.category.name)).toEqual(['Encore', 'Open A', 'Open B']);
  });
});

describe('buildCompScreenModel edges', () => {
  const upcoming = () => buildCompScreenFixture('lead-up').snapshot;
  const doorsMs = Date.parse(compDayTime(14));

  it.each<[string, (snapshot: CompLiveSnapshot) => CompLiveSnapshot, number, CompScreenModel['kind'] | null]>([
    ['before doors: lead-up', (snapshot) => snapshot, doorsMs - 1, 'lead_up'],
    ['at doors: doors open', (snapshot) => snapshot, doorsMs, 'doors_open'],
    [
      'comp marked live early: doors open',
      (snapshot) => ({ ...snapshot, comp: { ...snapshot.comp, status: 'live' } }),
      doorsMs - 60_000,
      'doors_open',
    ],
    [
      'cancelled: nothing',
      (snapshot) => ({ ...snapshot, comp: { ...snapshot.comp, status: 'cancelled' } }),
      doorsMs,
      null,
    ],
    [
      'live phase with no live category: last finished or doors',
      (snapshot) => ({ ...snapshot, phase: 'live' }),
      doorsMs,
      'doors_open',
    ],
    [
      'a phase a newer server added: nothing',
      (snapshot) => ({ ...snapshot, phase: 'overtime' as CompLiveSnapshot['phase'] }),
      doorsMs,
      null,
    ],
  ])('%s', (_label, change, now, kind) => {
    expect(buildCompScreenModel(change(upcoming()), now)?.kind ?? null).toBe(kind);
  });

  it('returns null without a snapshot', () => {
    expect(buildCompScreenModel(null, doorsMs)).toBeNull();
  });

  it('builds the lead-up card from the comp alone', () => {
    const comp = upcoming().comp;
    const model = buildCompLeadUpModel(comp);
    expect(model?.kind).toBe('lead_up');
    expect(model && model.kind === 'lead_up' ? model.schedule.map((row) => row.startAt) : []).toEqual(
      comp.categories.map((category) => category.plannedStartAt),
    );
    expect(buildCompLeadUpModel({ ...comp, status: 'live' })).toBeNull();
    expect(buildCompLeadUpModel(null)).toBeNull();
  });

  it('shows "between climbs" when the live category has no live climb but has climbed one', () => {
    const snapshot = buildCompScreenFixture('climb-live').snapshot;
    const [liveCategory, ...rest] = snapshot.categories;
    const between = { ...snapshot, categories: [{ ...liveCategory, liveRung: null, upNow: null }, ...rest] };
    const model = narrow(buildCompScreenModel(between, Date.parse(snapshot.serverTime))!, 'climb_live');
    expect(model.climbIsLive).toBe(false);
    expect(model.upNow).toBeNull();
  });
});
