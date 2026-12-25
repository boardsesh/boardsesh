import { KEPT_WITH_VIDEOS } from '../../../lib/video-compare/comparison-store';
import { formatStorageSize } from '../../../lib/format-storage-size';
import type { MoreFormModel, MoreNavRow, MoreRow, MoreSection } from '../../MoreForm.types';
import type { SettingsTranslate } from '../root/settings-pages';

export type SavedPair = {
  id: string;
  climbName: string;
  /** Grade and angle. */
  climbLine: string | null;
  /** Whose reel it was compared with. Null for two tries of the climber's own. */
  other: string | null;
  moves: number;
  /** The phone keeps only the newest few pairs of videos, and may clear those when it runs out of room. */
  playable: boolean;
};

export type VideosModelInput = {
  t: SettingsTranslate;
  /** The Logbook's last row. `compares` and `adds` are the buttons it has: Compare tries, Add video. Null without either. */
  offer: { shown: boolean; compares: boolean; adds: boolean; onChange: (shown: boolean) => void } | null;
  /** Newest first. Null until they are read from the phone, and without Compare tries. */
  pairs: readonly SavedPair[] | null;
  /** How many of them to list. The phone never forgets one by itself, so there can be a lot. */
  listed: number;
  onShowMore: () => void;
  bytes: number;
  deleting: boolean;
  onOpen: (id: string) => void;
  onDeleteAll: () => void;
};

/** Settings › Videos: the Logbook's row for videos, and every pair of videos compared on this phone. */
export function buildVideosModel(input: VideosModelInput): MoreFormModel {
  const { t, offer, pairs, listed, onShowMore, bytes, deleting, onOpen, onDeleteAll } = input;
  const pairRow = ({ id, climbName, climbLine, other, moves, playable }: SavedPair): MoreNavRow => {
    const linedUp = moves === 0 ? t('video:lineUp.atStart') : t('video:lineUp.onMoves', { count: moves });
    return {
      kind: 'nav',
      key: id,
      label: climbName,
      subtitle: [climbLine, other, playable ? linedUp : t('video:settings.gone')]
        .filter((part) => part !== null)
        .join(' · '),
      onPress: () => onOpen(id),
    };
  };
  const offerLabel = (compares: boolean, adds: boolean) => {
    if (!compares) {
      return t('video:settings.offerAddVideo');
    }
    return adds ? t('video:settings.offerVideos') : t('video:settings.offer');
  };
  const sections: MoreSection[] = [];
  if (offer) {
    sections.push({
      key: 'offer',
      footer: offer.compares ? t('video:settings.offerFooter') : t('video:settings.offerAddVideoFooter'),
      rows: [
        {
          kind: 'toggle',
          key: 'logbookCompareOfferShown',
          label: offerLabel(offer.compares, offer.adds),
          value: offer.shown,
          onValueChange: offer.onChange,
        },
      ],
    });
  }
  if (pairs?.length === 0) {
    sections.push({
      key: 'pairs',
      rows: [{ kind: 'info', key: 'none', label: t('video:settings.none'), body: t('video:settings.noneBody') }],
    });
  } else if (pairs) {
    const rows: MoreRow[] = pairs.slice(0, listed).map(pairRow);
    if (pairs.length > listed) {
      const label = t('video:settings.showMore');
      rows.push({ kind: 'button', key: 'showMore', label, emphasis: 'subtle', onPress: onShowMore });
    }
    sections.push(
      {
        key: 'pairs',
        title: t('video:settings.saved'),
        footer: t('video:settings.savedFooter', { kept: KEPT_WITH_VIDEOS }),
        rows,
      },
      {
        key: 'room',
        rows: [
          { kind: 'value', key: 'size', label: t('video:settings.size'), value: formatStorageSize(bytes) },
          {
            kind: 'button',
            key: 'deleteAll',
            label: t('video:settings.deleteAll'),
            role: 'destructive',
            emphasis: 'subtle',
            loading: deleting,
            onPress: onDeleteAll,
          },
        ],
      },
    );
  }
  return { sections };
}
