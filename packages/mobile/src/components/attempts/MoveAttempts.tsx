import { useIsFocused } from 'expo-router';
import { PostHogMaskView } from 'posthog-react-native';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ReadClip } from '../../lib/attempts/review-groups';
import { filmedMsOf, readProject, type Attempt, type AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { useReviewMatches } from '../../lib/attempts/use-review-matches';
import { AlwaysDark } from '../../providers/theme-provider';
import { ReadableColumn } from '../ReadableColumn';
import { storyColors as colors } from '../story-player/story-palette';
import { ClimbOfRecordings } from './ClimbOfRecordings';

type Props = {
  archive: Archive;
  /** In the order they were filmed, those that nobody knows the time of last. */
  clips: readonly Attempt[];
  busy: boolean;
  onMove: (project: AttemptProject) => void;
  onClose: () => void;
};

/** "Which climb?" for videos that were saved under the wrong one. */
export function MoveAttempts({ archive, clips, busy, onMove, onClose }: Props) {
  const { t } = useTranslation('video');
  const { top } = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const chosen = useMemo(
    () =>
      clips.map((attempt): ReadClip => {
        const { id, recordedAt, durationMs, width, height, bytes, outcome, local, link, version } = attempt;
        const project = readProject(attempt);
        const media = { durationMs, width, height, bytes, link, version };
        const clip = {
          id,
          filmedMs: filmedMsOf(attempt),
          addedAt: recordedAt,
          ...media,
          missing: !local,
          outcome,
          project,
        };
        return { clip, project, outcome, hint: null, evidence: 'chosen', isReady: true };
      }),
    [clips],
  );
  const recordings = useMemo(() => chosen.map(({ clip }) => clip), [chosen]);
  const { matches, logs, recent, loading } = useReviewMatches(archive, recordings);
  return (
    <AlwaysDark>
      <PostHogMaskView style={[styles.stage, { paddingTop: top }]}>
        <ReadableColumn style={styles.column}>
          <ClimbOfRecordings
            title={t('attempts.move')}
            archive={archive}
            chosen={chosen}
            match={matches.get(chosen[0].clip.id)}
            logs={logs}
            recent={recent}
            isMatching={loading}
            isFocused={isFocused}
            isBusy={busy}
            onLeave={onClose}
            onChoose={onMove}
          />
        </ReadableColumn>
      </PostHogMaskView>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({ stage: { flex: 1, backgroundColor: colors.ground }, column: { flex: 1 } });
