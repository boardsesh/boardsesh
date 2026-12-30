import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AccessibilityInfo, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LibraryAccess } from '../../../modules/video-intake/src/library-contract';
import { openAppSettings } from '../../lib/open-app-settings';
import { AlwaysDark, useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { ImportGateState } from '../attempts/use-import-gate';
import { usePhotoAccess } from '../attempts/use-photo-access';

type ViewProps = {
  /** The phone doesn't let Boardsesh open Photos, so what they pick takes room here. */
  isOff: boolean;
  isBusy: boolean;
  problem: string | null;
  /** Null when there is nothing to change there. */
  onSettings: (() => void) | null;
  onPick: () => void;
  onClose: () => void;
};

/** Before the first import: what it does, and who sees the videos. */
export function PickIntroView({ isOff, isBusy, problem, onSettings, onPick, onClose }: ViewProps) {
  const { t } = useTranslation('video');
  const { systemColors, brandColors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const lead = t('wizard.pick.lead');
  useEffect(() => AccessibilityInfo.announceForAccessibility(lead), [lead]);
  return (
    <>
      <SheetTopBar
        title={t('attempts.import')}
        leading={{ kind: 'close', onPress: onClose, disabled: isBusy }}
        trailing={{
          label: t('wizard.pick.start'),
          kind: 'forward',
          prominent: true,
          onPress: onPick,
          loading: isBusy,
          testID: 'import-continue',
        }}
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: bottom + spacing[12] }]}
        alwaysBounceVertical={false}
      >
        <Icon name="video" size={56} color={brandColors.primary} />
        <Text variant="title3" emphasized accessibilityRole="header" style={styles.centred}>
          {lead}
        </Text>
        <Text variant="body" color={systemColors.secondaryLabel} style={styles.centred}>
          {isOff ? t('wizard.pick.accessOff') : t('wizard.pick.private')}
        </Text>
        {problem ? (
          <Text variant="body" accessibilityRole="alert" style={styles.centred}>
            {problem}
          </Text>
        ) : null}
        {onSettings ? (
          <View style={styles.settings}>
            <InsetGroupedList separatorInset="gutter">
              <InsetGroupedActionRow label={t('linked.openSettings')} onPress={onSettings} disabled={isBusy} />
            </InsetGroupedList>
          </View>
        ) : null}
      </ScrollView>
    </>
  );
}

export function PickIntro({ gate, step }: { gate: ImportGateState; step: NonNullable<ImportGateState['step']> }) {
  const { t } = useTranslation('video');
  const { access: now } = usePhotoAccess();
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isWorking = useRef(false);
  const access: LibraryAccess = now ?? step.access;
  const start = async () => {
    if (isWorking.current) {
      return;
    }
    isWorking.current = true;
    setBusy(true);
    setProblem(null);
    const words = await gate.start().then(
      () => null,
      () => t('bulk.arriving.noPicker'),
    );
    isWorking.current = false;
    setBusy(false);
    setProblem(words);
  };
  return (
    <PickIntroView
      isOff={access === 'denied' || access === 'blocked'}
      isBusy={isBusy}
      problem={problem}
      onSettings={access === 'denied' ? () => void openAppSettings() : null}
      onPick={() => void start()}
      onClose={gate.leave}
    />
  );
}

/** The same page over a screen that isn't the import's own, such as a climb's videos. */
export function PickIntroScreen({ gate, step }: { gate: ImportGateState; step: NonNullable<ImportGateState['step']> }) {
  const { top } = useSafeAreaInsets();
  return (
    <AlwaysDark>
      <View style={[styles.stage, { paddingTop: top }]}>
        <ReadableColumn style={styles.stage}>
          <PickIntro gate={gate} step={step} />
        </ReadableColumn>
      </View>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: colors.ground },
  content: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[5],
    paddingHorizontal: spacing[8],
  },
  centred: { textAlign: 'center' },
  settings: { alignSelf: 'stretch' },
});
