import type { TFunction } from 'i18next';
import {
  splitCompGrade,
  type CompCall,
  type CompClimbView,
  type CompDivisionStart,
  type CompNextCategory,
} from '@boardsesh/kiosk';
import { formatCompTime, ordinalPlace } from './comp-climber-text';

// The wall display's words for the kiosk screen model (#8971). Pure, so the
// tests read them from the real catalogs.

type CompsT = TFunction<'comps'>;

/** "V5" from "6c/V5": the short grade beside a name. A V-grade always keeps its number. */
export function shortGrade(label: string | null): string | null {
  return splitCompGrade(label)?.primary ?? null;
}

/** "Climb 4 · 6c/V5", or "Climb 4" when the rung has no grade. */
export function wallClimbLine(climb: CompClimbView, t: CompsT): string {
  return climb.gradeLabel
    ? t('climber.climbWithGrade', { position: climb.position, grade: climb.gradeLabel })
    : t('climber.climb', { position: climb.position });
}

/** Where a division comes in: the first climb starts, later divisions join. */
export function divisionStartLine(division: CompDivisionStart, firstClimb: number, t: CompsT): string {
  const values = { division: division.name, position: division.startClimb };
  return division.startClimb === firstClimb ? t('climber.wall.startsAt', values) : t('climber.wall.joinsAt', values);
}

/** After a category: what comes next and when, or that it was the last one. */
export function wallNextCategoryLine(
  next: CompNextCategory | null,
  t: CompsT,
  locale: string,
  timeZone?: string,
): string {
  if (next === null) {
    return t('climber.wall.lastCategory');
  }
  const time = formatCompTime(next.startAt, locale, timeZone);
  return time
    ? t('climber.screen.nextUp', { category: next.name, time })
    : t('climber.wall.nextNoTime', { category: next.name });
}

/** "3rd", or "=3rd" when the place is shared. */
function placeInSentence(place: number | null, sharedPlace: boolean, t: CompsT): string | null {
  if (place === null) {
    return null;
  }
  return `${sharedPlace ? '=' : ''}${ordinalPlace(place, t)}`;
}

function reached(gradeLabel: string | null, t: CompsT): string | null {
  const grade = shortGrade(gradeLabel);
  return grade ? t('climber.screen.reached', { grade }) : null;
}

/** The line under a call: where it leaves the climber. Null when the call says it all. */
export function wallCallDetail(call: CompCall, t: CompsT): string | null {
  switch (call.kind) {
    case 'sent':
      return call.nextClimbNumber === null ? null : t('climber.wall.throughTo', { position: call.nextClimbNumber });
    case 'through_all':
      return reached(call.gradeLabel, t);
    case 'life_lost':
      return t('climber.livesA11y', { left: call.lives.left, total: call.lives.total });
    case 'out': {
      const place = placeInSentence(call.place, call.sharedPlace, t);
      const grade = shortGrade(call.gradeReached);
      if (place !== null && grade !== null) {
        return t('climber.wall.placeReached', { place, grade });
      }
      return place ?? reached(call.gradeReached, t);
    }
    case 'winner': {
      const parts = [call.divisionName, reached(call.gradeReached, t)].filter((part): part is string => Boolean(part));
      return parts.length > 0 ? parts.join(' · ') : null;
    }
    default:
      return null;
  }
}
