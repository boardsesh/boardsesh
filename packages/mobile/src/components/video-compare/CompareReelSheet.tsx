import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isBetaVideoUrl } from '@boardsesh/shared-schema';
import type { Side } from '@boardsesh/video-compare';
import { openValidatedUrl } from '../../lib/open-external-link';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { InlineSheetError } from '../InlineSheetError';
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
  const [unopened, setUnopened] = useState(false);
  const openReel = useCallback(async () => setUnopened(!(await openValidatedUrl(reel.link, isBetaVideoUrl))), [reel]);
  const pickReel = useCallback(() => void pick('b'), [pick]);
  const pickOwn = useCallback(() => void pick('a'), [pick]);

  const problem = () => {
    if (failure) {
      return failure === 'unreadable' ? t('reel.unreadable') : t('reel.failed');
    }
    return unopened ? t('reel.unopened') : null;
  };
  const line = (side: Side, before: string) => {
    if (busy === side) {
      return t('reel.getting');
    }
    const video = picked[side];
    return video ? t('reel.picked', { length: formatClock(video.seconds) }) : before;
  };
  const saving = busy === 'both';
  return (
    <ModalSheet
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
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
        <InlineSheetError message={problem()} visible={visible} scope={reel.link} />
        <InsetGroupedList>
          <ReelStep
            number={1}
            title={t('reel.save')}
            line={t('reel.saveHow')}
            icon="open.external"
            done={picked.b !== null}
            onPress={() => void openReel()}
            testID="compare-reel-save"
          />
          <ReelStep
            number={2}
            title={t('reel.theirs')}
            line={line('b', t('reel.theirsHow'))}
            icon="chevron.right"
            done={picked.b !== null}
            busy={busy === 'b'}
            onPress={pickReel}
            testID="compare-reel-theirs"
          />
          <ReelStep
            number={3}
            title={t('reel.yours')}
            line={line('a', t('reel.yoursHow', { climb: reel.climb.name }))}
            icon="chevron.right"
            done={picked.a !== null}
            busy={busy === 'a'}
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
