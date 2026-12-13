// The session card sheet as a pure view: the real card render, Square/Story,
// and the three steps that put the card on a Strava activity (Strava's API
// cannot attach photos, so the climber does it by hand).
//
// Two modes over one host. `preview` is the "Preview session card" sheet every
// connected climber can open. `justConnected` opens once, straight after a
// connect from the session summary: it adds who they connected as, the
// automatic-upload switch (on) and this session's upload, above the same card.

import { memo, useMemo } from 'react';
import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { SessionCardFormat } from '@boardsesh/shared-schema';
import { Button } from '../Button';
import { Text } from '../Text';
import { ListRow } from '../ListRow';
import { SwitchRow } from '../SwitchRow';
import { TextAction } from '../TextAction';
import { ActivityIndicator } from '../ActivityIndicator';
import { ModalSheet } from '../ModalSheet';
import { LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SegmentedControl } from '../SegmentedControl';
import type { SegmentOption } from '../SegmentedControl.types';
import { SheetTopBar } from '../SheetTopBar';
import { useTheme } from '../../providers/theme-provider';
import { spacing, borderRadius } from '../../theme/tokens';

/** This session's Strava upload, as the sheet and the summary card say it. */
// `off`: the climber turned automatic upload off before this session went up.
export type SessionUploadStatus = 'uploading' | 'done' | 'failed' | 'waiting' | 'uncertain' | 'off';

export type SessionShareCardSheetMode = 'preview' | 'justConnected';

/** A literal key per status so the orphan check can see each one. */
export function sessionUploadStatusLabel(status: SessionUploadStatus, t: TFunction<'session'>): string {
  switch (status) {
    case 'uploading':
      return t('summary.stravaCard.statusUploading');
    case 'done':
      return t('summary.stravaCard.statusDone');
    case 'failed':
      return t('summary.stravaCard.statusFailed');
    case 'waiting':
      return t('summary.stravaCard.statusWaiting');
    case 'uncertain':
      return t('summary.stravaCard.statusUncertain');
    case 'off':
      return t('summary.stravaCard.statusOff');
  }
}

export type JustConnectedDetails = {
  accountName: string | null;
  autoSyncEnabled: boolean;
  autoSyncDisabled: boolean;
  onAutoSyncChange: (enabled: boolean) => void;
  uploadStatus: SessionUploadStatus;
  /** Set once the activity exists on Strava. */
  onViewActivity?: () => void;
};

export type SessionShareCardSheetViewProps = {
  visible: boolean;
  onClose: () => void;
  mode: SessionShareCardSheetMode;
  format: SessionCardFormat;
  onFormatChange: (format: SessionCardFormat) => void;
  /** The rendered card; null while it renders or when it failed. */
  image: ImageSourcePropType | null;
  imageName?: string;
  imageDescription?: string;
  pending: boolean;
  /** Already-translated; null when there is no error. */
  errorMessage: string | null;
  onRetry?: () => void;
  /** The session cannot be carded yet (unsaved ticks, offline). */
  disabled: boolean;
  saving: boolean;
  onSave: () => void;
  justConnected?: JustConnectedDetails;
  onImageLoad?: () => void;
  onPresented?: () => void;
};

function SessionShareCardSheetViewComponent({
  visible,
  onClose,
  mode,
  format,
  onFormatChange,
  image,
  imageName,
  imageDescription,
  pending,
  errorMessage,
  onRetry,
  disabled,
  saving,
  onSave,
  justConnected,
  onImageLoad,
  onPresented,
}: SessionShareCardSheetViewProps) {
  const { t } = useTranslation('session');
  const { t: tSettings } = useTranslation('settings');
  const { systemColors } = useTheme();
  const formatOptions = useMemo<SegmentOption<SessionCardFormat>[]>(
    () => [
      { key: 'SQUARE', label: t('summary.stravaCard.formatSquare') },
      { key: 'STORY', label: t('summary.stravaCard.formatStory') },
    ],
    [t],
  );
  const steps = [t('summary.stravaCard.step1'), t('summary.stravaCard.step2'), t('summary.stravaCard.step3')];
  const connected = mode === 'justConnected' ? justConnected : undefined;

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      onPresented={onPresented}
      // Just connected: open large so the switch, the status and the steps all show at once.
      snapPoints={mode === 'justConnected' ? LARGE_SNAP_POINTS : undefined}
      scrollable
      header={
        <SheetTopBar
          title={t('summary.stravaCard.title')}
          leading={{ kind: 'close', onPress: onClose }}
          trailing={{
            kind: 'send',
            label: t('summary.stravaCard.save'),
            onPress: onSave,
            disabled: !image || disabled || saving,
            loading: saving,
          }}
        />
      }
    >
      <View style={styles.content}>
        {connected ? (
          <>
            <Text variant="title2">
              {connected.accountName
                ? t('summary.stravaCard.justConnectedTitle', { name: connected.accountName })
                : t('summary.stravaCard.justConnectedTitleNoName')}
            </Text>
            <View style={[styles.group, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
              <SwitchRow
                label={tSettings('integrations.strava.autoSync')}
                value={connected.autoSyncEnabled}
                onValueChange={connected.onAutoSyncChange}
                disabled={connected.autoSyncDisabled}
              />
              <ListRow
                title={t('summary.stravaCard.thisSession')}
                trailing={
                  <Text variant="body" color={systemColors.secondaryLabel}>
                    {sessionUploadStatusLabel(connected.uploadStatus, t)}
                  </Text>
                }
              />
            </View>
            {connected.onViewActivity ? (
              <TextAction label={t('summary.viewOnStrava')} onPress={connected.onViewActivity} />
            ) : null}
          </>
        ) : null}
        <View style={styles.explainer}>
          <Text variant="headline">{t('summary.stravaCard.addHeading')}</Text>
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {t('summary.stravaCard.addWhy')}
          </Text>
        </View>
        {/* The steps lead: they are why this sheet exists, so they sit above the fold. */}
        <View style={styles.steps} accessibilityRole="list">
          {steps.map((step, index) => (
            <View key={step} style={styles.step}>
              <View style={[styles.stepNumber, { backgroundColor: systemColors.tertiaryFill }]}>
                <Text variant="footnote" style={styles.stepNumberText}>
                  {index + 1}
                </Text>
              </View>
              <Text variant="body" style={styles.stepText}>
                {step}
              </Text>
            </View>
          ))}
        </View>
        <SegmentedControl
          options={formatOptions}
          selectedKey={format}
          onSelect={onFormatChange}
          accessibilityLabel={t('summary.stravaCard.format')}
        />
        {pending ? <ActivityIndicator /> : null}
        {image && !disabled ? (
          <>
            {/* The frame sets the size; the image only fills it, so its intrinsic
                pixel size can never push it past the padded column. */}
            <View style={format === 'STORY' ? styles.storyFrame : styles.squareFrame}>
              <Image
                source={image}
                style={styles.cardImage}
                resizeMode="contain"
                accessibilityLabel={t('summary.stravaCard.imageDescription')}
                onLoad={onImageLoad}
              />
            </View>
            {imageName ? <Text variant="headline">{imageName}</Text> : null}
            {imageDescription ? <Text variant="body">{imageDescription}</Text> : null}
          </>
        ) : null}
        {errorMessage ? (
          <>
            <Text variant="body">{errorMessage}</Text>
            {onRetry ? (
              <Button title={t('summary.retry')} variant="text" onPress={onRetry} disabled={disabled} />
            ) : null}
          </>
        ) : null}
      </View>
    </ModalSheet>
  );
}

export const SessionShareCardSheetView = memo(SessionShareCardSheetViewComponent);

const STEP_NUMBER_SIZE = 24;

const styles = StyleSheet.create({
  content: { padding: spacing[4], gap: spacing[3] },
  group: { borderRadius: borderRadius.lg, overflow: 'hidden' },
  explainer: { gap: spacing[1] },
  squareFrame: { alignSelf: 'stretch', aspectRatio: 1, borderRadius: borderRadius.lg, overflow: 'hidden' },
  // 1080x1920; narrower so the whole Story fits the sheet without scrolling past it.
  storyFrame: {
    width: '62%',
    alignSelf: 'center',
    aspectRatio: 9 / 16,
    borderRadius: borderRadius.lg,
    overflow: 'hidden',
  },
  cardImage: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  steps: { gap: spacing[2] },
  step: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  stepNumber: {
    width: STEP_NUMBER_SIZE,
    height: STEP_NUMBER_SIZE,
    borderRadius: STEP_NUMBER_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumberText: { fontWeight: '600' },
  stepText: { flex: 1 },
});
