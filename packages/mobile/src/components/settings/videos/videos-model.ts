import { KEPT_WITH_VIDEOS } from '../../../lib/video-compare/comparison-store';
import { formatStorageSize } from '../../../lib/format-storage-size';
import type { MoreFormModel, MoreNavRow, MoreSection } from '../../MoreForm.types';
import type { SettingsTranslate } from '../root/settings-pages';

export type SavedPair = {
  id: string;
  climbName: string;
  /** Grade and angle. */
  climbLine: string | null;
  moves: number;
  /** The phone keeps only the newest few pairs of videos, and may clear those when it runs out of room. */
  playable: boolean;
};

export type VideosModelInput = {
  t: SettingsTranslate;
  offer: { shown: boolean; onChange: (shown: boolean) => void };
  /** Newest first. Null until they are read from the phone. */
  pairs: readonly SavedPair[] | null;
  bytes: number;
  deleting: boolean;
  onOpen: (id: string) => void;
  onDeleteAll: () => void;
};

/** Settings › Videos: the Logbook's Compare tries row, and every pair of videos compared on this phone. */
export function buildVideosModel(input: VideosModelInput): MoreFormModel {
  const { t, offer, pairs, bytes, deleting, onOpen, onDeleteAll } = input;
  const pairRow = ({ id, climbName, climbLine, moves, playable }: SavedPair): MoreNavRow => {
    const linedUp = moves === 0 ? t('video:lineUp.atStart') : t('video:lineUp.onMoves', { count: moves });
    return {
      kind: 'nav',
      key: id,
      label: climbName,
      subtitle: [climbLine, playable ? linedUp : t('video:settings.gone')].filter((part) => part !== null).join(' · '),
      onPress: () => onOpen(id),
    };
  };
  const sections: MoreSection[] = [
    {
      key: 'offer',
      footer: t('video:settings.offerFooter'),
      rows: [
        {
          kind: 'toggle',
          key: 'logbookCompareOfferShown',
          label: t('video:settings.offer'),
          value: offer.shown,
          onValueChange: offer.onChange,
        },
      ],
    },
  ];
  if (pairs?.length === 0) {
    sections.push({
      key: 'pairs',
      rows: [{ kind: 'info', key: 'none', label: t('video:settings.none'), body: t('video:settings.noneBody') }],
    });
  } else if (pairs) {
    sections.push(
      {
        key: 'pairs',
        title: t('video:settings.saved'),
        footer: t('video:settings.savedFooter', { kept: KEPT_WITH_VIDEOS }),
        rows: pairs.map(pairRow),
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
