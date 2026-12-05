import { useCallback, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button } from '../Button';
import { Text } from '../Text';
import { ActivityIndicator } from '../ActivityIndicator';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { useIntegrationSessionPreview } from '../../lib/graphql/hooks/use-integrations';
import { shareSessionCard } from '../../lib/integrations/share-session-card';
import { spacing, borderRadius } from '../../theme/tokens';

export function SessionShareCard({ sessionId, disabled }: { sessionId: string; disabled: boolean }) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const preview = useIntegrationSessionPreview(sessionId, open && !disabled);
  const handleClose = useCallback(() => setOpen(false), []);
  const handleOpen = useCallback(() => setOpen(true), []);
  const handleShare = useCallback(async () => {
    if (!preview.data || sharing || disabled) return;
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
          {preview.isPending ? <ActivityIndicator /> : null}
          {preview.data && !disabled ? (
            <>
              <Image
                source={{ uri: preview.data.imageDataUrl }}
                style={styles.image}
                resizeMode="contain"
                accessibilityLabel={t('summary.stravaCard.imageDescription')}
              />
              <Text variant="headline">{preview.data.name}</Text>
              <Text variant="body">{preview.data.description}</Text>
            </>
          ) : null}
          {preview.isError ? (
            <>
              <Text variant="body">{t('summary.stravaCard.loadFailed')}</Text>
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
  image: { width: '100%', aspectRatio: 1, borderRadius: borderRadius.lg },
});
