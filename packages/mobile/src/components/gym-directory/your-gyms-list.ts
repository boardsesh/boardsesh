// Your gyms (`app/gyms/mine.tsx`): the gyms you run, then the gyms you follow,
// as one flat list for a single FlashList. Pure, so the sectioning and the
// one-row-per-gym rule are tested without rendering.

import type { Gym } from '@boardsesh/shared-schema';

export type YourGymsSection = 'run' | 'followed';

export type YourGymsItem =
  | { kind: 'header'; key: string; section: YourGymsSection }
  | { kind: 'gym'; key: string; section: YourGymsSection; gym: Gym }
  /** "Show more gyms" for a section whose read has another page. */
  | { kind: 'more'; key: string; section: YourGymsSection }
  /** The section's read failed before it held anything: Try again. */
  | { kind: 'error'; key: string; section: YourGymsSection };

/** A section's loaded pages and whether the server holds more. */
export type YourGymsSource = {
  pages: readonly { gyms: readonly Gym[] }[] | undefined;
  hasMore: boolean;
  /** The read failed and holds no pages. */
  failed?: boolean;
};

/**
 * Whether the viewer runs the gym: they own it, hold a member row on it (any
 * role, the way "Gyms you run" has always listed them), or a community role
 * lets them edit it. The same three ways the `myGyms` resolver admits a gym
 * into the managed list.
 */
export function runsGym(gym: Gym, viewerId: string | undefined): boolean {
  return (!!viewerId && gym.ownerId === viewerId) || gym.myRole != null || gym.canEdit === true;
}

function flattenUnique(pages: YourGymsSource['pages']): Gym[] {
  const byUuid = new Map<string, Gym>();
  for (const page of pages ?? []) {
    for (const gym of page.gyms) {
      if (!byUuid.has(gym.uuid)) {
        byUuid.set(gym.uuid, gym);
      }
    }
  }
  return [...byUuid.values()];
}

/** Gyms in each section, each gym once: a gym you run and follow sits under "run". */
export function yourGymsSections(
  run: YourGymsSource,
  followed: YourGymsSource,
  viewerId: string | undefined,
): { run: Gym[]; followed: Gym[] } {
  const runGyms = flattenUnique(run.pages);
  const runUuids = new Set(runGyms.map((gym) => gym.uuid));
  // The followed read also returns every gym the viewer owns or is a member of
  // (the server always ORs those in), and a gym can sit on a later page of the
  // run read that has not loaded yet: `runsGym` catches both. A followed gym
  // that went private would only open on not found; the server leaves those out
  // too, this covers a backend that does not yet.
  const followedGyms = flattenUnique(followed.pages).filter(
    (gym) =>
      gym.isFollowedByMe === true && gym.isPublic !== false && !runUuids.has(gym.uuid) && !runsGym(gym, viewerId),
  );
  return { run: runGyms, followed: followedGyms };
}

function sectionItems(
  section: YourGymsSection,
  gyms: readonly Gym[],
  { hasMore, failed = false }: Pick<YourGymsSource, 'hasMore' | 'failed'>,
): YourGymsItem[] {
  if (gyms.length === 0 && !hasMore && !failed) {
    return [];
  }
  const items: YourGymsItem[] = [{ kind: 'header', key: `header:${section}`, section }];
  for (const gym of gyms) {
    items.push({ kind: 'gym', key: `${section}:${gym.uuid}`, section, gym });
  }
  if (failed) {
    items.push({ kind: 'error', key: `error:${section}`, section });
  } else if (hasMore) {
    items.push({ kind: 'more', key: `more:${section}`, section });
  }
  return items;
}

/**
 * The rows of Your gyms: each section's heading, its gyms, and its own "Show
 * more gyms" while that read has another page, or Try again when it failed
 * before holding anything. A section with no gyms, no more pages and no failure
 * draws nothing, heading included. A followed read whose first page held only
 * gyms you run keeps its heading and next page, so a followed gym further on
 * stays reachable.
 */
export function buildYourGymsItems(
  run: YourGymsSource,
  followed: YourGymsSource,
  viewerId: string | undefined,
): YourGymsItem[] {
  const sections = yourGymsSections(run, followed, viewerId);
  return [...sectionItems('run', sections.run, run), ...sectionItems('followed', sections.followed, followed)];
}

/** Whether the list holds a gym at all; without one the screen shows its empty or error state. */
export function yourGymsHasGyms(items: readonly YourGymsItem[]): boolean {
  return items.some((item) => item.kind === 'gym');
}

export const yourGymsItemKey = (item: YourGymsItem) => item.key;
export const yourGymsItemType = (item: YourGymsItem) => item.kind;
