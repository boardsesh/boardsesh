/**
 * Maps a live comp snapshot to the one TV state it shows (A–G in the gym-comps
 * wall-display design). Pure: the same snapshot and `now` always give the same
 * model, so the TV, tests and the dev fixtures agree.
 */
import { resolveCompCall } from './comp-call';
import { buildCompField } from './comp-field';
import {
  categoryHeading,
  entrantLabel,
  indexCategories,
  indexCategory,
  parseTime,
  rungAtPosition,
  type CategoryIndex,
} from './comp-lookup';
import { buildCompPodiums, buildCompSchedule, isCategoryDone, isOnRoster, nextCompCategory } from './comp-podium';
import type { CompCall, CompClimbView, CompHeading, CompScreenModel, CompUpNow } from './screen-model-types';
import type { CompLiveSnapshot, CompPublic, CompPublicRung } from './snapshot-types';

/**
 * Running-order cells on the "about to start" screen: three columns of six.
 * A longer roster shows one name fewer and the last cell reads "+ N more".
 */
export const COMP_RUNNING_ORDER_SHOWN = 18;

/**
 * Category rows on the results screen. Three fit the main area at crowd
 * size; an older category drops off and the band's QR carries the rest.
 */
export const COMP_RESULTS_SHOWN = 3;

function heading(comp: CompPublic): CompHeading {
  return { compName: comp.name, boardName: comp.boardName };
}

function climbView(rung: CompPublicRung): CompClimbView {
  return {
    rungUuid: rung.uuid,
    position: rung.position,
    gradeLabel: rung.gradeLabel,
    climbName: rung.climbName,
    frames: rung.frames ?? '',
    mirrored: rung.mirrored,
  };
}

/** The category the snapshot names, else the one in the wanted state. */
function currentCategory(
  snapshot: CompLiveSnapshot,
  indices: readonly CategoryIndex[],
  status: 'live' | 'paused',
): CategoryIndex | null {
  return (
    indices.find((index) => index.category.uuid === snapshot.liveCategoryUuid) ??
    indices.find((index) => index.category.status === status) ??
    null
  );
}

function upNowView(index: CategoryIndex): CompUpNow | null {
  const upNowUuid = index.live?.upNow ?? null;
  const entrant = upNowUuid === null ? undefined : index.entrantsByUuid.get(upNowUuid);
  const live = upNowUuid === null ? undefined : index.liveEntrantsByUuid.get(upNowUuid);
  if (!entrant || !live) {
    return null;
  }
  const total = index.category.lives;
  const next = (index.live?.upNext ?? []).flatMap((uuid) => {
    const nextEntrant = index.entrantsByUuid.get(uuid);
    return nextEntrant ? [entrantLabel(nextEntrant)] : [];
  });
  return {
    entrant: entrantLabel(entrant),
    lives: { left: Math.max(0, Math.min(total, live.livesLeft)), total },
    attempt: live.goesOnLiveRung + 1,
    next: next.slice(0, 2),
  };
}

function startingScreen(comp: CompPublic, index: CategoryIndex, call: CompCall | null): CompScreenModel {
  const climbers = index.category.entrants
    .filter((entrant) => isOnRoster(entrant) && index.liveEntrantsByUuid.get(entrant.uuid)?.status !== 'no_show')
    .sort((left, right) => left.runningOrder - right.runningOrder);
  const firstDivision = [...index.divisions].sort(
    (left, right) => left.startRungPosition - right.startRungPosition || left.position - right.position,
  )[0];
  const upNow = index.live?.upNow ? index.entrantsByUuid.get(index.live.upNow) : undefined;
  const shownCount = climbers.length > COMP_RUNNING_ORDER_SHOWN ? COMP_RUNNING_ORDER_SHOWN - 1 : climbers.length;
  const firstUp = upNow ?? climbers.find((entrant) => entrant.divisionUuid === firstDivision?.uuid) ?? climbers[0];
  return {
    kind: 'category_starting',
    heading: heading(comp),
    category: categoryHeading(index.category),
    divisions: index.divisions.map((division) => ({
      divisionUuid: division.uuid,
      name: division.name,
      startClimb: division.startRungPosition,
    })),
    runningOrder: climbers.slice(0, shownCount).map(entrantLabel),
    hiddenRunningOrderCount: climbers.length - shownCount,
    firstUp: firstUp ? entrantLabel(firstUp) : null,
    call,
  };
}

function liveScreen(comp: CompPublic, index: CategoryIndex, call: CompCall | null): CompScreenModel {
  const liveRung = index.live?.liveRung ?? null;
  const liveRungRow = liveRung
    ? (index.category.revealedRungs.find((rung) => rung.uuid === liveRung.rungUuid) ??
      rungAtPosition(index.category, liveRung.position))
    : null;
  const lastClosed = [...index.category.revealedRungs]
    .filter((rung) => rung.state === 'done')
    .sort((left, right) => left.position - right.position)
    .pop();
  const shownRung = liveRungRow ?? lastClosed ?? null;
  if (shownRung === null) {
    return startingScreen(comp, index, call);
  }
  const climbIsLive = liveRungRow !== null;
  return {
    kind: 'climb_live',
    heading: heading(comp),
    category: categoryHeading(index.category),
    climb: climbView(shownRung),
    climbIsLive,
    field: buildCompField(index, { call, markOnMat: climbIsLive }),
    upNow: climbIsLive ? upNowView(index) : null,
    call,
  };
}

function upcomingScreen(comp: CompPublic, indices: readonly CategoryIndex[], now: number, call: CompCall | null) {
  const doorsAt = parseTime(comp.startsAt) === null ? null : comp.startsAt;
  const doorsMs = parseTime(comp.startsAt);
  const doorsOpen = comp.status === 'live' || (doorsMs !== null && now >= doorsMs);
  const schedule = buildCompSchedule(indices);
  if (!doorsOpen) {
    return { kind: 'lead_up', heading: heading(comp), doorsAt, schedule } satisfies CompScreenModel;
  }
  return {
    kind: 'doors_open',
    heading: heading(comp),
    doorsAt,
    schedule,
    nextCategory: nextCompCategory(indices),
    call,
  } satisfies CompScreenModel;
}

function finishedCategoryScreen(
  comp: CompPublic,
  indices: readonly CategoryIndex[],
  now: number,
  call: CompCall | null,
) {
  const lastDone = indices.filter(isCategoryDone).pop();
  if (!lastDone) {
    return upcomingScreen(comp, indices, now, call);
  }
  return {
    kind: 'category_finished',
    heading: heading(comp),
    category: categoryHeading(lastDone.category),
    podiums: buildCompPodiums(lastDone),
    nextCategory: nextCompCategory(indices),
    call,
  } satisfies CompScreenModel;
}

/**
 * The TV state for a snapshot at `now` (epoch ms on the server clock; see
 * `compServerClockOffset`). Null when there is nothing to show: no snapshot,
 * or a cancelled comp.
 */
export function buildCompScreenModel(snapshot: CompLiveSnapshot | null, now: number): CompScreenModel | null {
  if (snapshot === null || snapshot.comp.status === 'cancelled' || snapshot.comp.status === 'draft') {
    return null;
  }
  const { comp } = snapshot;
  const indices = indexCategories(snapshot);
  const call = resolveCompCall(snapshot.lastCall, indices, now);

  switch (snapshot.phase) {
    case 'upcoming':
      return upcomingScreen(comp, indices, now, call);
    case 'live': {
      const index = currentCategory(snapshot, indices, 'live');
      return index ? liveScreen(comp, index, call) : finishedCategoryScreen(comp, indices, now, call);
    }
    case 'break': {
      const index = currentCategory(snapshot, indices, 'paused');
      if (!index) {
        return finishedCategoryScreen(comp, indices, now, call);
      }
      return {
        kind: 'break',
        heading: heading(comp),
        category: categoryHeading(index.category),
        resumeClimbNumber: index.live?.liveRung?.position ?? null,
        field: buildCompField(index, { call, markOnMat: false }),
        call,
      };
    }
    case 'between_categories':
      return finishedCategoryScreen(comp, indices, now, call);
    case 'finished':
      return {
        kind: 'comp_finished',
        heading: heading(comp),
        results: indices
          .filter(isCategoryDone)
          .reverse()
          .slice(0, COMP_RESULTS_SHOWN)
          .map((index) => ({ category: categoryHeading(index.category), podiums: buildCompPodiums(index) })),
        call,
      };
    default:
      return null;
  }
}

/**
 * The kiosk's lead-up card for a comp that has not started: the comp, its
 * doors and the schedule with the server's current estimates. Unlike the full
 * screen it ignores the doors time, since the kiosk only takes over once a
 * category starts.
 */
export function buildCompLeadUpCard(snapshot: CompLiveSnapshot): Extract<CompScreenModel, { kind: 'lead_up' }> {
  const { comp } = snapshot;
  return {
    kind: 'lead_up',
    heading: heading(comp),
    doorsAt: parseTime(comp.startsAt) === null ? null : comp.startsAt,
    schedule: buildCompSchedule(indexCategories(snapshot)),
  };
}

/** The lead-up card from `boardUpcomingComp`, which carries the comp but no live state. */
export function buildCompLeadUpModel(comp: CompPublic | null): CompScreenModel | null {
  if (comp === null || comp.status !== 'scheduled') {
    return null;
  }
  const indices = [...comp.categories]
    .sort((left, right) => left.position - right.position)
    .map((category) => indexCategory(category, null));
  return {
    kind: 'lead_up',
    heading: heading(comp),
    doorsAt: parseTime(comp.startsAt) === null ? null : comp.startsAt,
    schedule: buildCompSchedule(indices),
  };
}
