import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { VideoLibraryError, type LibraryErrorCode } from '../../../modules/video-intake/src/library-contract';
import { openLatest } from '../../lib/attempts/open-latest';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import { followEdits } from '../../lib/video-compare/borrowed';
import type { ComparedVideo } from '../../lib/video-compare/comparison';
import { updateComparison, videoUri } from '../../lib/video-compare/comparison-store';
import { AttemptStill } from '../attempts/AttemptStill';
import { CantPlay } from '../attempts/CantPlay';
import { useMayFetch } from '../attempts/use-may-fetch';
import { CompareGetting, ComparePage, ComparePageText } from './ComparePage';
import { SavedCompare, type OpenedComparison } from './SavedCompare';
import { useCompareTriesOn } from './use-compare-tries-on';
import type { ComponentProps } from 'react';

type Props = Omit<ComponentProps<typeof SavedCompare>, 'sources' | 'stuck' | 'lacksOther'>;
/** The one of the two that stays in the climber's photos and didn't open. */
type Stuck = { attempt: Attempt; code: LibraryErrorCode };

/** Resolve library IDs only while this account has an open archive, including after a cold start. */
export default function BorrowedCompare(props: Props) {
  const { t } = useTranslation('video');
  const archive = useArchive();
  const enabled = useCompareTriesOn();
  const { comparison, onClose } = props;
  const [loaded, setLoaded] = useState<
    ({ archive: Archive; stuck?: Stuck; lacksOther: boolean } & OpenedComparison) | null
  >(null);
  const [tries, setTries] = useState(0);
  const mayFetch = useMayFetch();
  const [fraction, setFraction] = useState<number | null>(null);
  const allowed = enabled && archive?.owner === comparison.owner && archive.current();
  useEffect(() => {
    if (!archive || !allowed) {
      return;
    }
    let here = true;
    let stuck: Stuck | undefined;
    let lacksOther = false;
    const openings: { release: () => void }[] = [];
    // One answer for both videos.
    let answer: Promise<boolean> | undefined;
    const askOnce = () => (answer ??= mayFetch());
    const source = async (clip: ComparedVideo) => {
      if (!clip.attempt) {
        return { uri: videoUri(clip), now: undefined };
      }
      const opening = openLatest(archive, clip.attempt, (done) => here && setFraction(done < 1 ? done : null), askOnce);
      openings.push(opening);
      try {
        return await opening.opened;
      } catch (failure) {
        if (failure instanceof VideoLibraryError) {
          const { code } = failure;
          const attempt = await archive.links.latest(clip.attempt.id).catch(() => undefined);
          stuck = attempt?.link ? { attempt, code: code === 'cancelled' ? 'cloud' : code } : undefined;
        }
        throw failure;
      }
    };
    const open = async (): Promise<OpenedComparison> => {
      const { a: first, b: second } = comparison.videos;
      const a = await source(first);
      const b = a.uri && here && archive.current() ? await source(second) : null;
      if (!a.uri || !b?.uri) {
        lacksOther = a.uri !== null && b !== null;
        return { comparison, sources: null };
      }
      const followed = followEdits(comparison, { a: a.now, b: b.now });
      if (followed !== comparison && here && archive.current()) {
        await updateComparison(followed).catch(() => {});
      }
      return { comparison: followed, sources: { a: a.uri, b: b.uri } };
    };
    void open()
      .catch(() => ({ comparison, sources: null }))
      .then((opened) => {
        if (here && archive.current()) {
          setLoaded({ archive, stuck, lacksOther, ...opened });
        }
      });
    return () => {
      here = false;
      openings.forEach((opening) => opening.release());
    };
  }, [archive, allowed, comparison, mayFetch, tries]);
  const again = useCallback(() => {
    setLoaded(null);
    setTries((count) => count + 1);
  }, []);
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
  const { stuck } = loaded;
  return (
    <SavedCompare
      {...props}
      comparison={loaded.comparison}
      sources={loaded.sources}
      lacksOther={loaded.lacksOther}
      stuck={
        stuck ? (
          <>
            <AttemptStill archive={archive} attempt={stuck.attempt} />
            <CantPlay archive={archive} {...stuck} again={again} />
          </>
        ) : undefined
      }
    />
  );
}
