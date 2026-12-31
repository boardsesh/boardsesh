import { formatStorageSize } from '../../../lib/format-storage-size';
import type { MoreFormModel, MoreRow, MoreSection } from '../../MoreForm.types';
import type { SettingsTranslate } from '../root/settings-pages';
import { personalWords, type PersonalTrouble } from './personal-status';
import { buildNoticesSection, type NoticesState } from './notices-section';
import { toSortWords } from './to-sort-words';
import { buildWatchingSection, type WatchingState } from './watching-section';

export type VideosHomeState = {
  /** Null without a private library on this phone. `count` is null until it is known, and the row is there already. */
  library: { count: number | null; toSort: number; onOpen: () => void } | null;
  /** Null when nothing of theirs can take up room here. `trouble` is with personal storage. */
  storage: { bytes: number | null; trouble: PersonalTrouble | null; onOpen: () => void } | null;
  album: MoreSection | null;
  /** The page about the buttons beside a video. Null for somebody who can't watch one. */
  onOpenButtons: (() => void) | null;
  /** The Logbook's last row. `compares` and `adds` are the buttons it has: Compare tries, Add video. Null without either. */
  offer: { shown: boolean; compares: boolean; adds: boolean; onChange: (shown: boolean) => void } | null;
  watching: WatchingState | null;
  notices: NoticesState | null;
};

function offerLabel(t: SettingsTranslate, compares: boolean, adds: boolean): string {
  if (!compares) {
    return t('video:settings.offerAddVideo');
  }
  return adds ? t('video:settings.offerVideos') : t('video:settings.offer');
}

/** Settings › Videos. Notices come last, because the server has to answer first and nothing may move for them. */
export function buildVideosHome(t: SettingsTranslate, state: VideosHomeState): MoreFormModel {
  const { library, storage, album, onOpenButtons, offer, watching, notices } = state;
  const videos: MoreRow[] = [];
  if (library) {
    videos.push({
      kind: 'nav',
      key: 'library',
      label: t('video:yours.title'),
      value: library.count === null ? undefined : String(library.count),
      subtitle: library.toSort > 0 ? toSortWords(t, library.toSort) : undefined,
      onPress: library.onOpen,
    });
  }
  if (storage) {
    videos.push({
      kind: 'nav',
      key: 'storage',
      label: t('common:mobile.settings.storage.title'),
      value: storage.bytes === null ? undefined : formatStorageSize(storage.bytes),
      subtitle: storage.trouble ? personalWords(t, storage.trouble) : undefined,
      onPress: storage.onOpen,
    });
  }
  const buttons: MoreRow[] = [];
  if (onOpenButtons) {
    buttons.push({ kind: 'nav', key: 'rail', label: t('video:settings.rail'), onPress: onOpenButtons });
  }
  if (offer) {
    buttons.push({
      kind: 'toggle',
      key: 'logbookCompareOfferShown',
      label: offerLabel(t, offer.compares, offer.adds),
      value: offer.shown,
      onValueChange: offer.onChange,
    });
  }
  const offerFooter = offer?.compares ? t('video:settings.offerFooter') : t('video:settings.offerAddVideoFooter');
  const sections: (MoreSection | null)[] = [
    videos.length > 0 ? { key: 'videos', rows: videos, footer: t('video:settings.publicNotice') } : null,
    album,
    buttons.length > 0 ? { key: 'buttons', footer: offer ? offerFooter : undefined, rows: buttons } : null,
    watching && buildWatchingSection(t, watching),
    notices && buildNoticesSection(t, notices),
  ];
  return { sections: sections.filter((section) => section !== null) };
}
