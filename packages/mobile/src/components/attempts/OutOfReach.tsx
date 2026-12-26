import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { LibraryErrorCode } from '../../../modules/video-intake/src/library-contract';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { AlwaysDark } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { storyColors } from '../story-player/story-palette';
import { AttemptStill } from './AttemptStill';
import { attemptDate } from './attempt-view';
import { CantPlay } from './CantPlay';
import { FromCloud, type CloudProgress } from './FromCloud';

type Props = {
  archive: Archive;
  attempt: Attempt;
  code: LibraryErrorCode;
  /** Its way out of iCloud, after they asked for it here. */
  cloud: CloudProgress | null;
  busy: boolean;
  problem?: string;
  again: () => void;
  onRemove: () => void;
  onClose: () => void;
};

/** In place of the player. The picture, the climb and the result are ours, so they are always here. */
export function OutOfReach({ archive, attempt, code, cloud, busy, problem, again, onRemove, onClose }: Props) {
  const { t, i18n } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const { climbName, outcome, attemptNumber, angle, recordedAt, width, height } = attempt;
  const result = outcome === 'send' ? t('attempts.sent') : t('attempts.try', { number: attemptNumber });
  return (
    <AlwaysDark>
      <View style={styles.stage}>
        <SheetTopBar
          title={climbName || session('detail.unknownClimb')}
          leading={{ kind: 'back', onPress: onClose, disabled: busy && !cloud }}
        />
        <ScrollView contentContainerStyle={styles.content} alwaysBounceVertical={false}>
          <AttemptStill
            archive={archive}
            attempt={attempt}
            style={[styles.still, width > height ? styles.wide : styles.tall, { aspectRatio: width / height }]}
          />
          <View style={styles.words}>
            <Text variant="headline" color={storyColors.label}>
              {[result, t('compare.angle', { angle })].join(' · ')}
            </Text>
            <Text variant="subheadline" color={storyColors.secondaryLabel}>
              {attemptDate(recordedAt, i18n.language)}
            </Text>
          </View>
          {problem ? (
            <Text variant="body" color={storyColors.error} accessibilityRole="alert">
              {problem}
            </Text>
          ) : null}
          {cloud ? (
            <FromCloud {...cloud} color={storyColors.label} />
          ) : (
            <CantPlay
              archive={archive}
              attempt={attempt}
              code={code}
              again={again}
              onRemove={onRemove}
              disabled={busy}
            />
          )}
        </ScrollView>
      </View>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, padding: spacing[3], backgroundColor: storyColors.ground },
  content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[4], padding: spacing[4] },
  still: { borderRadius: borderRadius.xl },
  // Never so tall that the words end up under the fold.
  tall: { width: undefined, height: 240 },
  wide: { width: '100%', height: undefined },
  words: { alignItems: 'center', gap: spacing[1] },
});
