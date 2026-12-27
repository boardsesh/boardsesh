import { useSyncExternalStore } from 'react';
import { notifyArchive, subscribeArchive } from '../../../lib/attempts/changes';
import type { Status } from '../../../lib/attempts/personal-folder';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { SettingsTranslate } from '../root/settings-pages';

const TROUBLES = ['permission', 'space', 'unavailable', 'failed'] as const satisfies readonly Status[];
/** What only the climber can put right. */
export type PersonalTrouble = (typeof TROUBLES)[number];

/** The last thing they asked for here broke off. Kept until the next one, so every page about videos can say so. */
const failures = new WeakSet<Archive>();

export function setPersonalFailure(archive: Archive, hasFailed: boolean) {
  if (failures.has(archive) === hasFailed) {
    return;
  }
  if (hasFailed) {
    failures.add(archive);
  } else {
    failures.delete(archive);
  }
  notifyArchive();
}

function statusOf(archive: Archive | null): Status | null {
  const status = archive?.sync?.status ?? null;
  const looksFine = status === 'off' || status === 'current';
  return archive && looksFine && failures.has(archive) ? 'failed' : status;
}

/** How personal storage does. Null without it. The archive changes in place, so this listens to it. */
export const usePersonalStatus = (archive: Archive | null): Status | null =>
  useSyncExternalStore(
    subscribeArchive,
    () => statusOf(archive),
    () => null,
  );

export function usePersonalTrouble(archive: Archive | null): PersonalTrouble | null {
  const status = usePersonalStatus(archive);
  return TROUBLES.find((trouble) => trouble === status) ?? null;
}

/** Our own fixed words, also for an error of the provider. */
export const personalWords = (t: SettingsTranslate, status: Status): string =>
  ({
    off: t('video:personal.off'),
    active: t('video:personal.active'),
    current: t('video:personal.current'),
    pending: t('video:personal.pending'),
    permission: t('video:personal.permission'),
    space: t('video:personal.space'),
    unavailable: t('video:personal.unavailable'),
    failed: t('video:personal.failed'),
  })[status];
