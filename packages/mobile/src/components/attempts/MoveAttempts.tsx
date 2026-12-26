import { PostHogMaskView } from 'posthog-react-native';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ReadClip } from '../../lib/attempts/review-groups';
import { readProject, type Attempt, type AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { useReviewMatches } from '../../lib/attempts/use-review-matches';
import { AlwaysDark } from '../../providers/theme-provider';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors as colors } from '../story-player/story-palette';
import { ReviewAngle } from './ReviewAngle';
import { ReviewChoice } from './ReviewChoice';

type Props = {
  archive: Archive;
  /** In the order they were filmed. */
  clips: readonly Attempt[];
  busy: boolean;
  onMove: (project: AttemptProject) => void;
  onClose: () => void;
};

/** The climb chooser of the review, for videos that were saved under the wrong climb. */
export function MoveAttempts({ archive, clips, busy, onMove, onClose }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { top, bottom } = useSafeAreaInsets();
  const [manual, setManual] = useState<AttemptProject>();
  const chosen = useMemo(
    () =>
      clips.map((attempt): ReadClip => {
        const { id, recordedAt, durationMs, width, height, bytes, outcome, local } = attempt;
        const project = readProject(attempt);
        const media = { durationMs, width, height, bytes };
        const clip = { id, filmedMs: recordedAt, addedAt: recordedAt, ...media, missing: !local, outcome, project };
        return { clip, project, outcome, evidence: 'chosen', isReady: true };
      }),
    [clips],
  );
  const recordings = useMemo(() => chosen.map(({ clip }) => clip), [chosen]);
  const { matches, logs, recent } = useReviewMatches(archive, recordings);
  const [{ clip }] = chosen;

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (busy) {
        return true;
      }
      if (manual) {
        setManual(undefined);
      } else {
        onClose();
      }
      return true;
    });
    return () => back.remove();
  }, [busy, manual, onClose]);

  return (
    <AlwaysDark>
      <PostHogMaskView style={[styles.stage, { paddingTop: top, paddingBottom: manual ? bottom : 0 }]}>
        <ReadableColumn style={styles.column}>
          <SheetTopBar
            title={t('attempts.move')}
            leading={{ kind: 'back', onPress: manual ? () => setManual(undefined) : onClose, disabled: busy }}
            trailing={
              manual && {
                label: common('actions.done'),
                kind: 'confirm',
                prominent: true,
                onPress: () => onMove(manual),
                disabled: busy,
                testID: 'move-angle-done',
              }
            }
          />
          {manual ? (
            <ReviewAngle archive={archive} clip={clip} project={manual} onChange={setManual} disabled={busy} />
          ) : (
            <ReviewChoice
              archive={archive}
              chosen={chosen}
              match={matches.get(clip.id)}
              logs={logs}
              recent={recent}
              disabled={busy}
              onChoose={onMove}
              onAskAngle={setManual}
            />
          )}
        </ReadableColumn>
      </PostHogMaskView>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({ stage: { flex: 1, backgroundColor: colors.ground }, column: { flex: 1 } });
