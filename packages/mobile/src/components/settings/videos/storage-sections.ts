import { realClimbName } from '../../../lib/climb-name';
import type { ProjectUsage } from '../../../lib/attempts/types';
import { formatStorageSize } from '../../../lib/format-storage-size';
import { KEPT_WITH_VIDEOS } from '../../../lib/video-compare/comparison-store';
import type { MoreFormModel, MoreNavRow, MoreRow, MoreSection } from '../../MoreForm.types';
import type { SettingsTranslate } from '../root/settings-pages';
import { toSortWords } from './to-sort-words';
import type { ComparedVideos } from './use-compared-videos';

export type StoredClimb = Pick<
  ProjectUsage,
  'boardName' | 'climbUuid' | 'climbName' | 'count' | 'localBytes' | 'cloudBytes'
>;

export type StoredClimbs = {
  /** The ones that take up room, biggest first. */
  climbs: readonly StoredClimb[];
  /** How many of them to draw. A phone can have hundreds, and Android draws a whole section at once. */
  listed: number;
  onShowMore: () => void;
  onOpen: (climb: StoredClimb) => void;
  /** With their provider. Null while personal storage is off and nothing is there. */
  cloudBytes: number | null;
  toSort: { count: number; bytes: number; onOpen: () => void };
};

export type VideoStorageState = {
  /** All of it on this phone. Null until it is known. */
  bytes: number | null;
  /** Their iCloud Drive. A folder of their choice on Android. */
  isICloud: boolean;
  /** Null without a private library on this phone. */
  library: { kind: 'reading' } | { kind: 'failed'; onRetry: () => void } | ({ kind: 'known' } & StoredClimbs) | null;
  personal: MoreSection | null;
  /** Something is wrong with it, so it goes above the climbs instead of under twenty of them. */
  isPersonalFirst: boolean;
  /** Null without Compare tries, and until they are read. */
  compared: ComparedVideos | null;
};

/** Which climbs to list. A video that stays in their photos takes no room, so many climbs have none to free. */
export const climbsWithSize = (projects: readonly StoredClimb[]): StoredClimb[] =>
  projects
    .filter(({ localBytes, cloudBytes }) => localBytes > 0 || cloudBytes > 0)
    .sort((one, other) => other.localBytes - one.localBytes || other.cloudBytes - one.cloudBytes);

function climbsSection(t: SettingsTranslate, isICloud: boolean, known: StoredClimbs): MoreSection | null {
  const { climbs, listed, toSort } = known;
  if (climbs.length === 0) {
    const label = t('video:storage.nothing');
    const body = t('video:storage.nothingBody');
    return toSort.bytes > 0 ? null : { key: 'climbs', rows: [{ kind: 'info', key: 'nothing', label, body }] };
  }
  const rows: MoreRow[] = climbs.slice(0, listed).map((climb): MoreNavRow => {
    const { boardName, climbUuid, climbName, count, localBytes, cloudBytes } = climb;
    const size = formatStorageSize(cloudBytes);
    const elsewhere = isICloud ? t('video:storage.sizeICloud', { size }) : t('video:storage.sizeFolder', { size });
    return {
      kind: 'nav',
      key: `${boardName}:${climbUuid}`,
      label: realClimbName(climbName) || t('session:detail.unknownClimb'),
      subtitle: [t('video:bulk.videos', { count }), ...(cloudBytes > 0 ? [elsewhere] : [])].join(' · '),
      value: localBytes > 0 ? formatStorageSize(localBytes) : undefined,
      onPress: () => known.onOpen(climb),
    };
  });
  if (climbs.length > listed) {
    const label = t('video:settings.showMore');
    rows.push({ kind: 'button', key: 'showMore', label, emphasis: 'subtle', onPress: known.onShowMore });
  }
  return { key: 'climbs', title: t('video:storage.byClimb'), rows };
}

function comparedSection(t: SettingsTranslate, { bytes, isDeleting, onDeleteAll }: ComparedVideos): MoreSection {
  return {
    key: 'compared',
    title: t('video:settings.saved'),
    footer: t('video:settings.savedFooter', { kept: KEPT_WITH_VIDEOS }),
    rows: [
      { kind: 'value', key: 'comparedSize', label: t('video:settings.size'), value: formatStorageSize(bytes) },
      {
        kind: 'button',
        key: 'deleteAll',
        label: t('video:settings.deleteAll'),
        role: 'destructive',
        emphasis: 'subtle',
        loading: isDeleting,
        onPress: onDeleteAll,
      },
    ],
  };
}

/** Settings › Videos › Storage: what videos take up, climb by climb, and everything that frees some of it. */
export function buildVideoStorage(t: SettingsTranslate, state: VideoStorageState): MoreFormModel {
  const { bytes, isICloud, library, personal, isPersonalFirst, compared } = state;
  const known = library?.kind === 'known' ? library : null;
  const total: MoreRow[] = [
    {
      kind: 'value',
      key: 'onPhone',
      label: t('video:attempts.device'),
      value: bytes === null ? undefined : formatStorageSize(bytes),
      subtitle: library?.kind === 'failed' ? t('video:settings.watchedFailed') : undefined,
      busy: library?.kind === 'reading',
    },
  ];
  if (library?.kind === 'failed') {
    total.push({ kind: 'button', key: 'retry', label: t('common:actions.retry'), onPress: library.onRetry });
  }
  if (known && known.cloudBytes !== null) {
    const label = isICloud ? t('video:storage.inICloud') : t('video:storage.inFolder');
    total.push({ kind: 'value', key: 'provider', label, value: formatStorageSize(known.cloudBytes) });
  }
  if (known && known.toSort.bytes > 0) {
    const { count, bytes: size, onOpen } = known.toSort;
    const label = toSortWords(t, count);
    total.push({ kind: 'nav', key: 'toSort', label, value: formatStorageSize(size), onPress: onOpen });
  }
  const climbs = known && climbsSection(t, isICloud, known);
  const sections: (MoreSection | null)[] = [
    { key: 'total', footer: library ? t('video:storage.localLinked') : undefined, rows: total },
    ...(isPersonalFirst ? [personal, climbs] : [climbs, personal]),
    compared && compared.count > 0 ? comparedSection(t, compared) : null,
  ];
  return { sections: sections.filter((section) => section !== null) };
}
