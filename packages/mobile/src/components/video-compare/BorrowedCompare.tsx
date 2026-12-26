import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { VideoOpening } from '../../../modules/video-intake/src/library-contract';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import { followEdits } from '../../lib/video-compare/borrowed';
import type { ComparedVideo } from '../../lib/video-compare/comparison';
import { updateComparison, videoUri } from '../../lib/video-compare/comparison-store';
import { CompareGetting, ComparePage, ComparePageText } from './ComparePage';
import { SavedCompare, type OpenedComparison } from './SavedCompare';
import { useCompareTriesOn } from './use-compare-tries-on';
import type { ComponentProps } from 'react';

type Props = Omit<ComponentProps<typeof SavedCompare>, 'sources'>;

/** How a linked video is now that it is open. Any other can't have changed. */
const latest = async (archive: Archive, { attempt }: ComparedVideo) =>
  attempt?.version === undefined ? undefined : archive.links.latest(attempt.id);

/** Resolve library IDs only while this account has an open archive, including after a cold start. */
export default function BorrowedCompare(props: Props) {
  const { t } = useTranslation('video');
  const archive = useArchive();
  const enabled = useCompareTriesOn();
  const { comparison, onClose } = props;
  const [loaded, setLoaded] = useState<({ archive: Archive } & OpenedComparison) | null>(null);
  const [fraction, setFraction] = useState<number | null>(null);
  const allowed = enabled && archive?.owner === comparison.owner && archive.current();
  useEffect(() => {
    if (!archive || !allowed) {
      return;
    }
    let here = true;
    const openings: VideoOpening[] = [];
    const source = async (clip: ComparedVideo) => {
      if (!clip.attempt) {
        return videoUri(clip);
      }
      const opening = archive.openVideo(clip.attempt.id, { network: true });
      openings.push(opening);
      opening.onProgress((done) => here && setFraction(done < 1 ? done : null));
      const { uri } = await opening.opened;
      return uri;
    };
    const open = async (): Promise<OpenedComparison> => {
      const { a: first, b: second } = comparison.videos;
      const a = await source(first);
      const b = a && here && archive.current() ? await source(second) : null;
      if (!a || !b) {
        return { comparison, sources: null };
      }
      const followed = followEdits(comparison, { a: await latest(archive, first), b: await latest(archive, second) });
      if (followed !== comparison && here && archive.current()) {
        await updateComparison(followed).catch(() => {});
      }
      return { comparison: followed, sources: { a, b } };
    };
    void open()
      .catch(() => ({ comparison, sources: null }))
      .then((opened) => {
        if (here && archive.current()) {
          setLoaded({ archive, ...opened });
        }
      });
    return () => {
      here = false;
      openings.forEach((opening) => opening.release());
    };
  }, [archive, allowed, comparison]);
  const bar = { title: t('compare.title'), subtitle: null, onClose };
  if (!allowed) {
    return (
      <ComparePage {...bar} menu={[]}>
        <ComparePageText alert>{t('compare.missing')}</ComparePageText>
      </ComparePage>
    );
  }
  if (loaded?.archive !== archive) {
    return fraction === null ? (
      <CompareGetting {...bar} words={t('offer.getting')} />
    ) : (
      <CompareGetting
        {...bar}
        words={t('linked.fetching', { percent: Math.floor(fraction * 100) })}
        onCancel={onClose}
      />
    );
  }
  return <SavedCompare {...props} comparison={loaded.comparison} sources={loaded.sources} />;
}
