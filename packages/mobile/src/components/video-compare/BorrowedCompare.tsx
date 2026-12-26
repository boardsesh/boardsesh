import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useArchive } from '../../lib/attempts/use-archive';
import type { ComparedVideo } from '../../lib/video-compare/comparison';
import { videoUri } from '../../lib/video-compare/comparison-store';
import { CompareGetting, ComparePage, ComparePageText } from './ComparePage';
import { SavedCompare } from './SavedCompare';
import { useCompareTriesOn } from './use-compare-tries-on';
import type { ComponentProps } from 'react';

type Props = Omit<ComponentProps<typeof SavedCompare>, 'sources'>;

/** Resolve library IDs only while this account has an open archive, including after a cold start. */
export default function BorrowedCompare(props: Props) {
  const { t } = useTranslation('video');
  const archive = useArchive();
  const enabled = useCompareTriesOn();
  const { comparison, onClose } = props;
  const [loaded, setLoaded] = useState<{
    archive: typeof archive;
    sources: ComponentProps<typeof SavedCompare>['sources'];
  } | null>(null);
  const allowed = enabled && archive?.owner === comparison.owner && archive.current();
  useEffect(() => {
    if (!archive || !allowed) {
      return;
    }
    let here = true;
    const source = async (clip: ComparedVideo) => {
      if (!clip.attempt) {
        return videoUri(clip);
      }
      return archive.uri(clip.attempt.id) ?? archive.download(clip.attempt.id);
    };
    const open = async () => {
      const a = await source(comparison.videos.a);
      const b = a && here && archive.current() ? await source(comparison.videos.b) : null;
      return a && b ? { a, b } : null;
    };
    void open()
      .catch(() => null)
      .then((sources) => {
        if (here && archive.current()) {
          setLoaded({ archive, sources });
        }
      });
    return () => {
      here = false;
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
    return <CompareGetting {...bar} words={t('offer.getting')} />;
  }
  return <SavedCompare {...props} sources={loaded.sources} />;
}
