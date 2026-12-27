// Both the play drawer and standalone sheets keep this form mounted while
// Instagram opens, so the posted link can be attached on return.
import { InlineSheetError } from './InlineSheetError';
import { useUnsavedSheetGuard } from '../hooks/use-unsaved-sheet-guard';
import { lazy, Suspense, useCallback, useMemo } from 'react';
import { ActivityIndicator, View, StyleSheet } from 'react-native';

import { useTranslation } from 'react-i18next';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import type { BoardName, Climb } from '@boardsesh/shared-schema';
import { buildInstagramCaption } from '@boardsesh/climb-actions';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { ModalSheet } from './ModalSheet';
import { Text } from './Text';
import { Button } from './Button';
import { SheetTopBar } from './SheetTopBar';
import { BetaUrlField } from './beta-link/BetaUrlField';
import { fromTheirLogs } from './beta-link/link-log';
import { useBetaLinkForm } from './beta-link/use-beta-link-form';
import { openInstagram } from '../lib/instagram';
import { climbShareTarget } from '../lib/climb-share-target';
import { useHighlightShare } from '../hooks/use-highlight-share';
import { track } from '../lib/analytics';
import { useToast } from '../providers/toast-provider';
import { useTheme } from '../providers/theme-provider';
import { spacing, borderRadius } from '../theme/tokens';
import { LARGE_SNAP_POINTS } from './sheet-snap-points';

const BetaReelLauncher = lazy(() => import('./highlight-share/BetaReelLauncher'));

type AddBetaVideoSheetProps = {
  visible: boolean;
  climb: Climb | null;
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  /** Their own logs it was opened from. */
  logUuids?: readonly string[];
  /** Request an animated close (pan-down, after submit). */
  onClose: () => void;
  /** Fired once the dismiss animation has settled — safe to unmount/clear.
   * Optional: always-mounted hosts (PlayDrawer) don't unmount, so they omit it. */
  onFullyDismissed?: () => void;
};

export function AddBetaVideoSheet({
  visible,
  climb,
  boardName,
  layoutId,
  sizeId,
  setIds,
  angle,
  logUuids,
  onClose,
  onFullyDismissed,
}: AddBetaVideoSheetProps) {
  const { t } = useTranslation('session');
  const { showToast } = useToast();
  const { systemColors } = useTheme();
  const shareHighlights = useHighlightShare();
  const target = useMemo(
    () =>
      visible && climb && shareHighlights
        ? climbShareTarget(climb, { boardName, layoutId, sizeId, setIds, angle })?.highlight
        : null,
    [visible, climb, shareHighlights, boardName, layoutId, sizeId, setIds, angle],
  );

  const climbUuid = climb?.uuid;
  const linkTarget = useMemo(
    () => (climbUuid === undefined ? null : { boardName, climbUuid, angle, ...fromTheirLogs(logUuids) }),
    [boardName, climbUuid, angle, logUuids],
  );
  const handleAttached = useCallback(() => {
    showToast(t('mobile.betaVideos.attachSuccess'), 'success');
    onClose();
  }, [showToast, t, onClose]);
  const { url, change, reset, invalid, canSubmit, isPending, submit, submitError, setSubmitError } = useBetaLinkForm({
    target: linkTarget,
    visible,
    onAttached: handleAttached,
  });
  const guard = useUnsavedSheetGuard({
    visible: visible && !!climb,
    dirty: url.length > 0,
    busy: isPending,
    onClose,
    scope: climb?.uuid,
  });

  const caption = useMemo(() => {
    if (!climb) {
      return '';
    }
    return buildInstagramCaption({
      climbName: climb.name,
      angle,
      boardType: boardName,
      grade: climb.difficulty,
      setter: climb.setter_username,
      layoutId,
    });
  }, [climb, angle, boardName, layoutId]);

  const handleFullyDismissed = useCallback(() => {
    reset();
    onFullyDismissed?.();
  }, [onFullyDismissed, reset]);

  const handleCopyCaption = useCallback(async () => {
    if (!caption || !climb) {
      return;
    }
    await Clipboard.setStringAsync(caption);
    // The success toast below plays the success haptic; don't double it.
    track(SHARED_EVENTS.BetaCaptionCopied, { boardType: boardName, climbUuid: climb.uuid });
    showToast(t('mobile.betaVideos.captionCopied'), 'success');
  }, [caption, climb, boardName, showToast, t]);

  const handleOpenInstagram = useCallback(async () => {
    if (!climb) {
      return;
    }
    void Haptics.selectionAsync();
    // Copy the caption first so anyone who taps "Open Instagram" without hitting
    // "Copy caption" still lands in the camera with it on the clipboard. The old
    // web flow copied + opened atomically; keep that guarantee here.
    if (caption) {
      await Clipboard.setStringAsync(caption);
    }
    const { opened, usedFallback } = await openInstagram();
    track(SHARED_EVENTS.BetaInstagramOpened, { boardType: boardName, climbUuid: climb.uuid, opened, usedFallback });
    if (!opened) {
      setSubmitError(t('mobile.betaVideos.instagramOpenFailed'));
    } else if (usedFallback) {
      showToast(t('mobile.betaVideos.instagramNotInstalled'), 'info');
    }
  }, [caption, climb, boardName, showToast, t, setSubmitError]);

  // A form: large, so the field and its keyboard both fit (HIG Sheets).
  const snapPoints = LARGE_SNAP_POINTS;

  // Once a link is being entered, Attach is the primary action.
  const instagramVariant = url.trim() ? 'outlined' : 'filled';
  const captionCard = (
    <View style={[styles.captionBox, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
      <Text variant="subheadline" style={styles.caption}>
        {caption}
      </Text>
      <View style={[styles.divider, { backgroundColor: systemColors.separator }]} />
      <Button
        title={t('mobile.betaVideos.copyCaption')}
        variant="text"
        icon="copy"
        ignoreContainerSafeArea
        disabled={!caption}
        onPress={handleCopyCaption}
        style={styles.actionButton}
      />
    </View>
  );
  const cameraButton = (
    <Button
      title={t('mobile.betaVideos.openInstagram')}
      variant={instagramVariant}
      size="large"
      ignoreContainerSafeArea
      icon="instagram"
      onPress={handleOpenInstagram}
      style={styles.actionButton}
    />
  );

  const header = (
    <SheetTopBar
      title={t('mobile.betaVideos.shareTitle')}
      leading={{ kind: 'cancel', onPress: guard.requestClose }}
      trailing={{
        kind: 'confirm',
        label: t('mobile.betaVideos.submitButton'),
        onPress: submit,
        disabled: !canSubmit,
        loading: isPending,
        prominent: true,
      }}
    />
  );

  return (
    <ModalSheet
      visible={visible && !!climb}
      snapPoints={snapPoints}
      onDisplaced={onClose}
      onClose={guard.requestClose}
      onRequestClose={guard.requestClose}
      enablePanDownToClose={guard.enablePanDownToClose}
      onFullyDismissed={handleFullyDismissed}
      scrollable
      header={header}
    >
      <View style={styles.container}>
        <InlineSheetError message={submitError} visible={visible} scope={climb?.uuid ?? 'beta'} />
        <View style={styles.section}>
          <Text variant="headline" accessibilityRole="header">
            {t('mobile.betaVideos.pasteSectionLabel')}
          </Text>
          <BetaUrlField
            value={url}
            invalid={invalid}
            placeholder={t('mobile.betaVideos.urlPlaceholder')}
            onChangeText={change}
            onSubmit={submit}
          />
        </View>

        <View style={[styles.divider, { backgroundColor: systemColors.separator }]} />

        <View style={styles.section}>
          <Text variant="headline" accessibilityRole="header">
            {t('mobile.betaVideos.reelTitle')}
          </Text>
          {target ? (
            <Suspense
              fallback={
                <>
                  {captionCard}
                  <ActivityIndicator />
                </>
              }
            >
              <BetaReelLauncher
                target={target}
                caption={caption}
                captionCard={captionCard}
                cameraButton={cameraButton}
                actionVariant={instagramVariant}
              />
            </Suspense>
          ) : (
            <>
              {captionCard}
              {cameraButton}
            </>
          )}
          <Text variant="footnote">{t('mobile.betaVideos.shareBackInstructions')}</Text>
        </View>
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    paddingBottom: spacing[6],
    gap: spacing[3],
  },
  section: {
    gap: spacing[2],
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  captionBox: {
    borderRadius: borderRadius.lg,
    paddingHorizontal: spacing[3],
  },
  caption: {
    paddingVertical: spacing[2],
  },
  actionButton: {
    width: '100%',
  },
});
