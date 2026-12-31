import { useSyncExternalStore } from 'react';
import { notifyArchive, subscribeArchive } from '../../../lib/attempts/changes';
import type { Status } from '../../../lib/attempts/personal-folder';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { SettingsTranslate } from '../root/settings-pages';

const TROUBLES = ['permission', 'space', 'unavailable', 'failed'] as const satisfies readonly Status[];
/** What only the climber can put right. */
export type PersonalTrouble = (typeof TROUBLES)[number];

/** The last thing they asked for here broke off. Kept until the next one, so every page about videos can say so. */
export type PersonalAction = 'retry' | 'connect' | 'disconnect';
const failures = new WeakMap<Archive, PersonalAction>();

export function setPersonalFailure(archive: Archive, action: PersonalAction | null) {
  if ((failures.get(archive) ?? null) === action) {
    return;
  }
  if (action) {
    failures.set(archive, action);
  } else {
    failures.delete(archive);
  }
  notifyArchive();
}

/** A failed settings action can leave the old sync status in place. Keep any more specific provider warning. */
export function usePersonalStatus(archive: Archive | null) {
  const status = useSyncExternalStore(
    subscribeArchive,
    () => archive?.sync?.status ?? null,
    () => null,
  );
  const failedAction = useSyncExternalStore(
    subscribeArchive,
    () => (archive && failures.get(archive)) ?? null,
    () => null,
  );
  const trouble: PersonalTrouble | null =
    TROUBLES.find((reason) => reason === status) ?? (status && failedAction ? 'failed' : null);
  return { status: trouble ?? status, trouble, failedAction };
}

export function usePersonalTrouble(archive: Archive | null): PersonalTrouble | null {
  return usePersonalStatus(archive).trouble;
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
