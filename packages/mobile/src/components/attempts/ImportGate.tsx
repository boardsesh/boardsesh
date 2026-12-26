import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AccessibilityInfo, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LibraryAccess } from '../../../modules/video-intake/src/library-contract';
import { announceQueued } from '../../lib/announce-queued';
import { openAppSettings } from '../../lib/open-app-settings';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import type { ImportGateState } from './use-import-gate';
import { usePhotoAccess } from './use-photo-access';

type ViewProps = {
  screen: 'intro' | 'limited';
  access: LibraryAccess;
  busy: boolean;
  notice: string | null;
  onContinue: () => void;
  onChoose: () => void;
  onPick: () => void;
  onSettings: () => void;
  onClose: () => void;
};

/** What happens to their videos, and what the phone asks next. */
export function ImportGateView(props: ViewProps) {
  const { screen, access, busy, notice, onContinue, onChoose, onPick, onSettings, onClose } = props;
  const { t } = useTranslation('video');
  const { top, bottom } = useSafeAreaInsets();
  const isIntro = screen === 'intro';
  const isOff = access === 'denied' || access === 'blocked';
  const words = () => {
    if (!isIntro) {
      return [t('linking.limitedTitle'), t('linking.limitedBody'), t('linking.limitedWarning')];
    }
    if (isOff) {
      return [t('linking.introOffTitle'), t('linking.introOff'), t('linking.introPrivate')];
    }
    const asks = access === 'unasked' ? [t('linking.introAsks')] : [];
    return [t('linking.introTitle'), t('linking.introLinks'), t('linking.introPrivate'), ...asks];
  };
  const [title, ...lines] = words();
  // Only an iPhone gets here, and that reads no live region.
  useEffect(() => AccessibilityInfo.announceForAccessibility(title), [title]);
  useEffect(() => {
    if (notice) {
      announceQueued(notice);
    }
  }, [notice]);
  return (
    <AlwaysDark>
      <View style={[styles.stage, { paddingTop: top }]}>
        <ReadableColumn style={styles.fill}>
          <SheetTopBar
            title={t('attempts.import')}
            leading={{ kind: 'close', onPress: onClose, disabled: busy }}
            trailing={
              isIntro
                ? {
                    label: t('linked.continue'),
                    kind: 'forward',
                    prominent: true,
                    onPress: onContinue,
                    disabled: busy,
                    testID: 'import-continue',
                  }
                : undefined
            }
          />
          <ScrollView
            contentContainerStyle={[styles.content, { paddingBottom: bottom + spacing[4] }]}
            alwaysBounceVertical={false}
          >
            <Text variant="title1" emphasized accessibilityRole="header" color={colors.label}>
              {title}
            </Text>
            {lines.map((line) => (
              <Text key={line} variant="body" color={colors.secondaryLabel}>
                {line}
              </Text>
            ))}
            {notice ? (
              <Text variant="body" color={colors.label} accessibilityRole="alert">
                {notice}
              </Text>
            ) : null}
            {isIntro ? null : (
              <InsetGroupedList separatorInset="gutter">
                <InsetGroupedActionRow
                  label={t('linking.chooseNew')}
                  onPress={onChoose}
                  loading={busy}
                  testID="import-choose-new"
                />
                <InsetGroupedActionRow
                  label={t('linking.pick')}
                  onPress={onPick}
                  disabled={busy}
                  testID="import-pick"
                />
                <InsetGroupedActionRow label={t('linking.giveAll')} onPress={onSettings} disabled={busy} />
              </InsetGroupedList>
            )}
            {isIntro && access === 'denied' ? (
              <InsetGroupedList separatorInset="gutter">
                <InsetGroupedActionRow label={t('linked.openSettings')} onPress={onSettings} disabled={busy} />
              </InsetGroupedList>
            ) : null}
          </ScrollView>
        </ReadableColumn>
      </View>
    </AlwaysDark>
  );
}

export function ImportGate({ gate, step }: { gate: ImportGateState; step: NonNullable<ImportGateState['step']> }) {
  const { t } = useTranslation('video');
  const { access: now } = usePhotoAccess();
  const access = now ?? step.access;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const working = useRef(false);
  const { pick } = gate;
  const mayPick = step.screen === 'limited' && access === 'all';
  useEffect(() => {
    // They gave access to everything in Settings, so this screen has nothing left to say.
    if (mayPick) {
      pick();
    }
  }, [mayPick, pick]);
  const run = async (work: () => Promise<string | null>) => {
    if (working.current) {
      return;
    }
    working.current = true;
    setBusy(true);
    setNotice(null);
    // The phone's own screen didn't open.
    const words = await work().catch(() => t('bulk.arriving.noPicker'));
    working.current = false;
    setBusy(false);
    setNotice(words);
  };
  return (
    <ImportGateView
      screen={step.screen}
      access={access}
      busy={busy}
      notice={notice}
      onContinue={() => void run(() => gate.start().then(() => null))}
      onChoose={() => void run(async () => ((await gate.chooseNew()) ? null : t('linking.noneNew')))}
      onPick={pick}
      onSettings={() => void openAppSettings()}
      onClose={gate.leave}
    />
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: colors.ground },
  fill: { flex: 1 },
  content: { flexGrow: 1, gap: spacing[4], padding: spacing[4], paddingTop: spacing[6] },
});
