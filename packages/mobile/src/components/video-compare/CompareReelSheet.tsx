import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isBetaVideoUrl } from '@boardsesh/shared-schema';
import type { Side } from '@boardsesh/video-compare';
import { openValidatedUrl } from '../../lib/open-external-link';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { InsetGroupedList } from '../InsetGroupedList';
import { ModalSheet } from '../ModalSheet';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { formatClock } from './format-clock';
import { ReelStep } from './ReelStep';
import { useReelPair, type KeptPair, type ReelToCompare } from './use-reel-pair';

type CompareReelSheetProps = {
  reel: ReelToCompare;
  owner: string;
  visible: boolean;
  onClose: () => void;
  onKept: (kept: KeptPair) => void;
  onFullyDismissed: () => void;
};

/**
 * Three steps: save the reel in Instagram, pick it, pick your own try. Instagram
 * does the saving. We never fetch a reel ourselves, and it stays on this phone.
 * The sheet stays up while the climber is over there, so they come back to it.
 */
export default function CompareReelSheet({
  reel,
  owner,
  visible,
  onClose,
  onKept,
  onFullyDismissed,
}: CompareReelSheetProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const { picked, busy, failure, pick, compare } = useReelPair(reel, owner, onKept);
  const [unopened, setUnopened] = useState<ReelToCompare | null>(null);
  const openReel = useCallback(async () => {
    setUnopened(null);
    if (!(await openValidatedUrl(reel.link, isBetaVideoUrl))) {
      setUnopened(reel);
    }
  }, [reel]);
  const pickReel = useCallback(() => void pick('b'), [pick]);
  const pickOwn = useCallback(() => void pick('a'), [pick]);

  const video = (side: Side, how: string) => {
    // A pair that could not be saved is gone, so both have to be picked again.
    const failed = failure !== null && (failure.at === side || failure.at === 'both');
    const kept = picked[side];
    const outcome = () => {
      if (failed) {
        return failure.reason === 'unreadable' ? t('reel.unreadable') : t('reel.failed');
      }
      return kept && busy !== side ? t('reel.picked', { length: formatClock(kept.seconds) }) : null;
    };
    return {
      line: busy === side ? t('reel.getting') : how,
      news: outcome(),
      failed,
      quiet: failure?.at === 'both' && side === 'b',
      done: kept !== null,
      busy: busy === side,
      disabled: busy !== null,
    };
  };
  const saving = busy === 'both';
  return (
    <ModalSheet
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      // Half an Android screen cuts the note off.
      androidContentSized
      onClose={onClose}
      onFullyDismissed={onFullyDismissed}
      enablePanDownToClose={!saving}
      scrollable
      header={
        <SheetTopBar
          title={reel.name ? t('reel.title', { name: reel.name }) : t('reel.compare')}
          leading={{ kind: 'cancel', onPress: onClose, disabled: saving }}
          trailing={{
            kind: 'confirm',
            label: t('compare.title'),
            onPress: () => void compare(),
            disabled: !picked.a || !picked.b || busy !== null,
            loading: saving,
            prominent: true,
          }}
        />
      }
    >
      <View style={styles.body}>
        <InsetGroupedList>
          <ReelStep
            number={1}
            title={t('reel.save')}
            line={t('reel.saveHow')}
            news={unopened === reel ? t('reel.unopened') : null}
            failed={unopened === reel}
            icon="open.external"
            done={picked.b !== null}
            onPress={() => void openReel()}
            testID="compare-reel-save"
          />
          <ReelStep
            number={2}
            title={t('reel.theirs')}
            {...video('b', t('reel.theirsHow'))}
            icon="chevron.right"
            onPress={pickReel}
            testID="compare-reel-theirs"
          />
          <ReelStep
            number={3}
            title={t('reel.yours')}
            {...video('a', t('reel.yoursHow', { climb: reel.climb.name }))}
            icon="chevron.right"
            onPress={pickOwn}
            testID="compare-reel-yours"
          />
        </InsetGroupedList>
        <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.note}>
          {t('reel.note')}
        </Text>
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[3] },
  note: { paddingHorizontal: spacing[4] },
});
