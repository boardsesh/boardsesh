import type { TFunction } from 'i18next';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { Attempt, AttemptProject, AttemptQuery, LibraryExtent, LibraryScope } from '../../lib/attempts/types';

export type VideoFilter = 'all' | 'sends' | 'attempts' | 'posted';
export type LibraryFilter = {
  show: VideoFilter;
  angle: number | null;
  /** Only the log that the climber came from. */
  isThisLog: boolean;
};

export const EVERYTHING: LibraryFilter = { show: 'all', angle: null, isThisLog: false };
/** Opened from a log it starts with the videos of that log. The rest of the climb is one tap away. */
export const startingFilter = (project: AttemptProject | null): LibraryFilter => ({
  ...EVERYTHING,
  isThisLog: !!project?.tickUuid,
});
/** From here on a list is too long to find a video in by looking. */
export const FILTER_FROM = 8;

/** Whether it leaves out videos of what they opened: the climb, the session, all climbs, or the log they came from. */
export const isFiltered = ({ show, angle }: LibraryFilter) => show !== 'all' || angle !== null;

/**
 * A short list on one angle needs no filter. One that is on can always be taken off again, and after a log there is
 * always a way to the rest of its climb. `count` is of the whole climb, so there is none over nothing at all.
 */
export const isFilterShown = (
  { count, angles }: LibraryExtent,
  filter: LibraryFilter = EVERYTHING,
  hasLog: boolean = false,
) => count >= FILTER_FROM || angles.length >= 2 || isFiltered(filter) || (hasLog && count > 0);

/** Whether a video belongs in the list, as far as its result goes. */
export const fitsFilter = ({ show }: LibraryFilter, { outcome }: Pick<Attempt, 'outcome'>) =>
  show === 'sends' ? outcome === 'send' : show !== 'attempts' || outcome === 'try';

/** What the page is about, whatever the filter is: a climb, a session, or every video. */
export function scopeOf(project: AttemptProject | null, session?: ReviewSession): LibraryScope {
  if (project) {
    return { boardName: project.boardName, climbUuid: project.climbUuid };
  }
  return session ? { session } : {};
}

export function filterQuery(
  project: AttemptProject | null,
  filter: LibraryFilter,
  session?: ReviewSession,
): AttemptQuery {
  const { show, angle, isThisLog } = filter;
  const outcomes: Partial<Record<VideoFilter, Attempt['outcome']>> = { sends: 'send', attempts: 'try' };
  return {
    ...scopeOf(project, session),
    tickUuid: isThisLog ? (project?.tickUuid ?? undefined) : undefined,
    angle: angle ?? undefined,
    outcome: outcomes[show],
    hasPost: show === 'posted' || undefined,
  };
}

const namesOf = (t: TFunction<'video'>): Record<VideoFilter, string> => ({
  all: t('yours.filterAll'),
  sends: t('yours.sends'),
  attempts: t('yours.attempts'),
  posted: t('attempts.shared'),
});

/** What the control says: "All videos", or everything that is on, such as "Sends · 40°". */
export function filterLabel(t: TFunction<'video'>, filter: LibraryFilter): string {
  const { show, angle, isThisLog } = filter;
  const parts = [
    show !== 'all' && namesOf(t)[show],
    angle !== null && t('compare.angle', { angle }),
    isThisLog && t('yours.filterThisLog'),
  ].filter((part) => part !== false);
  return parts.length > 0 ? parts.join(' · ') : namesOf(t).all;
}

export type FilterChoice = { label: string; selected: boolean; dividerBefore?: boolean; next: LibraryFilter };

const SHOWN = ['all', 'sends', 'attempts', 'posted'] as const satisfies readonly VideoFilter[];

/** The rows of the menu: what to show, then the angles when there are at least two, then the log they came from. */
export function filterChoices(
  t: TFunction<'video'>,
  filter: LibraryFilter,
  angles: readonly number[],
  hasLog: boolean,
): FilterChoice[] {
  const names = namesOf(t);
  const shown = SHOWN.map((show): FilterChoice => {
    return { label: names[show], selected: filter.show === show, next: { ...filter, show } };
  });
  // The last video at the angle that is on can be gone. It has to stay in the menu to say what is on.
  const isKnown = filter.angle === null || angles.includes(filter.angle);
  const known = isKnown ? angles : [...angles, filter.angle as number];
  const byAngle = known.length < 2 && filter.angle === null ? [] : [null, ...known];
  const atAngles = byAngle.map((angle, index): FilterChoice => {
    const label = angle === null ? t('yours.filterAngles') : t('compare.angle', { angle });
    return { label, selected: filter.angle === angle, dividerBefore: index === 0, next: { ...filter, angle } };
  });
  const { isThisLog } = filter;
  const ofLog: FilterChoice = {
    label: t('yours.filterThisLog'),
    selected: isThisLog,
    dividerBefore: true,
    next: { ...filter, isThisLog: !isThisLog },
  };
  return [...shown, ...atAngles, ...(hasLog ? [ofLog] : [])];
}
