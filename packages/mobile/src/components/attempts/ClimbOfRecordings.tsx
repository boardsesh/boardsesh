import { lazy, Suspense, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import type { ReadClip } from '../../lib/attempts/review-groups';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { formatClock } from '../video-compare/format-clock';
import type { ClimbPick } from '../which-climb/climb-pick';
import { VideoCard } from '../which-climb/VideoCard';
import type { HoldSteps } from '../which-climb/use-hold-search';
import { WhichClimb, type WhichClimbProps } from '../which-climb/WhichClimb';
import { AttemptStill } from './AttemptStill';
import { useReviewText } from './review-text';
import { reviewStill } from './review-still';

// Only this part has the video player, which an app from before it can't load.
const HoldsOfRecording = lazy(() => import('./HoldsOfRecording'));

type Props = Pick<WhichClimbProps, 'title' | 'onLeave' | 'isFocused' | 'logs' | 'isBusy' | 'notice'> &
  Pick<WhichClimbProps['known'], 'match' | 'previous' | 'recent' | 'isMatching'> & {
    archive: Archive;
    /** Every video that gets this climb, in the order they were filmed. */
    chosen: readonly ReadClip[];
    onChoose: (project: AttemptProject) => void;
  };

/** Which climb is on one or more of the climber's own videos on this phone. */
export function ClimbOfRecordings({ archive, chosen, match, previous, recent, isMatching, onChoose, ...rest }: Props) {
  const { t } = useTranslation('video');
  const { join, span, dateOf, timeOf } = useReviewText();
  const [{ clip, project, evidence }] = chosen;
  // Never use one clip's lights to label an entire selection.
  const lightSource = useMemo(
    () =>
      chosen.length === 1 && !clip.missing
        ? {
            archive,
            id: clip.id,
            key: JSON.stringify([clip.id, clip.version, clip.sourceRevision]),
          }
        : undefined,
    [archive, chosen.length, clip.id, clip.missing, clip.sourceRevision, clip.version],
  );
  const current = evidence === 'chosen' ? project : null;
  const known = useMemo(
    () => ({ current, match, previous, recent, isMatching, filmedMs: clip.filmedMs }),
    [current, match, previous, recent, isMatching, clip.filmedMs],
  );
  const still = <AttemptStill archive={archive} attempt={reviewStill(clip)} style={styles.still} />;
  const renderHolds = useCallback(
    (steps: HoldSteps) => (
      <Suspense fallback={null}>
        <HoldsOfRecording archive={archive} clip={clip} {...steps} />
      </Suspense>
    ),
    [archive, clip],
  );
  // Nothing of it is on this phone or in its photos any more.
  const isGone = !!clip.missing && clip.link === undefined;
  const length = formatClock(clip.durationMs / 1000);
  return (
    <WhichClimb
      {...rest}
      leading="back"
      lightSource={lightSource}
      video={
        <VideoCard
          still={still}
          title={join(dateOf(clip), span(chosen.map((reading) => reading.clip)))}
          line={chosen.length === 1 ? length : t('bulk.videos', { count: chosen.length })}
        />
      }
      picture={still}
      when={timeOf(clip)}
      known={known}
      renderHolds={isGone ? undefined : renderHolds}
      onChoose={useCallback(({ project: picked }: ClimbPick) => onChoose(picked), [onChoose])}
    />
  );
}

const styles = StyleSheet.create({ still: { width: '100%', height: '100%' } });
