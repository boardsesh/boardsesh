import { useCallback, useMemo, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button } from '../Button';
import { Text } from '../Text';
import { ActivityIndicator } from '../ActivityIndicator';
import { ModalSheet } from '../ModalSheet';
import { SegmentedControl } from '../SegmentedControl';
import type { SegmentOption } from '../SegmentedControl.types';
import { SheetTopBar } from '../SheetTopBar';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { useIntegrationSessionPreview } from '../../lib/graphql/hooks/use-integrations';
import { sessionCardLoadErrorMessage } from '../../lib/integrations/session-card-error';
import { shareSessionCard } from '../../lib/integrations/share-session-card';
import { spacing, borderRadius } from '../../theme/tokens';
import type { SessionCardFormat } from '@boardsesh/shared-schema';

export function SessionShareCard({ sessionId, disabled }: { sessionId: string; disabled: boolean }) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [format, setFormat] = useState<SessionCardFormat>('SQUARE');
  const preview = useIntegrationSessionPreview(sessionId, format, open && !disabled);
  const formatOptions = useMemo<SegmentOption<SessionCardFormat>[]>(
    () => [
      { key: 'SQUARE', label: t('summary.stravaCard.formatSquare') },
      { key: 'STORY', label: t('summary.stravaCard.formatStory') },
    ],
    [t],
  );
  const handleClose = useCallback(() => setOpen(false), []);
  const handleOpen = useCallback(() => setOpen(true), []);
  const handleShare = useCallback(async () => {
    if (!preview.data || sharing || disabled) {
      return;
    }
    setSharing(true);
    try {
      await shareSessionCard(
        preview.data.imageDataUrl,
        t('summary.stravaCard.save'),
        preview.data.credentialGeneration,
      );
    } catch {
      showToast(t('summary.stravaCard.saveFailed'), 'error');
    } finally {
      setSharing(false);
    }
  }, [disabled, preview.data, sharing, showToast, t]);

  return (
    <>
      <Button title={t('summary.stravaCard.preview')} variant="text" onPress={handleOpen} disabled={disabled} />
      <ModalSheet
        visible={open}
        onClose={handleClose}
        scrollable
        header={
          <SheetTopBar
            title={t('summary.stravaCard.title')}
            leading={{ kind: 'close', onPress: handleClose }}
            trailing={{
              kind: 'send',
              label: t('summary.stravaCard.save'),
              onPress: handleShare,
              disabled: !preview.data || disabled || sharing,
              loading: sharing,
            }}
          />
        }
      >
        <View style={styles.content}>
          <SegmentedControl
            options={formatOptions}
            selectedKey={format}
            onSelect={setFormat}
            accessibilityLabel={t('summary.stravaCard.format')}
          />
          {preview.isPending ? <ActivityIndicator /> : null}
          {preview.data && !disabled ? (
            <>
              <Image
                source={{ uri: preview.data.imageDataUrl }}
                style={format === 'STORY' ? styles.storyImage : styles.squareImage}
                resizeMode="contain"
                accessibilityLabel={t('summary.stravaCard.imageDescription')}
              />
              <Text variant="headline">{preview.data.name}</Text>
              <Text variant="body">{preview.data.description}</Text>
            </>
          ) : null}
          {preview.isError ? (
            <>
              <Text variant="body">{sessionCardLoadErrorMessage(preview.error, t)}</Text>
              <Button
                title={t('summary.retry')}
                variant="text"
                onPress={() => void preview.refetch()}
                disabled={disabled}
              />
            </>
          ) : null}
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {t('summary.stravaCard.attachHelp')}
          </Text>
        </View>
      </ModalSheet>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[4], gap: spacing[3] },
  squareImage: { width: '100%', aspectRatio: 1, borderRadius: borderRadius.lg },
  // 1080x1920; narrower so the whole Story fits the sheet without scrolling past it.
  storyImage: { width: '62%', alignSelf: 'center', aspectRatio: 9 / 16, borderRadius: borderRadius.lg },
});
