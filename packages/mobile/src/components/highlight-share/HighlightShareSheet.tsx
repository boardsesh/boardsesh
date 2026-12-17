import type { InstagramArtworkStyle } from '@boardsesh/graphql/operations';
import { materialSurfaces } from '@boardsesh/velvet-tokens';
import { setStringAsync } from 'expo-clipboard';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { HighlightOutcome, HighlightRequest } from '../../hooks/use-highlight-share';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { cardCorners, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { ModalSheet } from '../ModalSheet';
import { SegmentedControl } from '../SegmentedControl';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { ScrollableTabs } from '../navigation/ScrollableTabs';
import { LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { useHighlightArtwork } from './use-highlight-artwork';

type Props = {
  request: HighlightRequest;
  generation: number;
  onFinish: (outcome: HighlightOutcome) => void;
};

export default function HighlightShareSheet({ request: { target, url }, generation, onFinish }: Props) {
  const { t } = useTranslation('common');
  const { height } = useWindowDimensions();
  const outcome = useRef<HighlightOutcome>('dismissed');
  const [visible, setVisible] = useState(true);
  const [style, setStyle] = useState<InstagramArtworkStyle>('card');
  const [crew, setCrew] = useState(false);
  const [copied, setCopied] = useState<boolean>();
  const artwork = useHighlightArtwork(target, generation, style, crew, () => close('opened'));
  const { available, image, busy, feedback } = artwork;
  const previewHeight = Math.max(206, Math.min(384, height * 0.35));
  const disabled = !image || !!busy;
  function close(result: HighlightOutcome) {
    artwork.cancel();
    outcome.current = result;
    setVisible(false);
  }

  async function copy() {
    if (url && isAuthCredentialGenerationCurrent(generation)) {
      setCopied(await setStringAsync(url).catch(() => false));
    }
  }

  const FormatPicker = target.kind === 'climb' ? ScrollableTabs : SegmentedControl;
  const cardHint = target.kind === 'climb' ? t('mobile.highlightShare.betaHint') : t('mobile.highlightShare.reelHint');
  const message = {
    copiedSticker: t('mobile.highlightShare.copiedSticker'),
    copyStickerFailed: t('mobile.highlightShare.copyStickerFailed'),
    saved: t('mobile.highlightShare.saved'),
    invalidClip: t('mobile.highlightShare.clip'),
    failed: t('mobile.highlightShare.failed'),
    saveFailed: t('mobile.highlightShare.saveFailed'),
  };

  return (
    <ModalSheet
      visible={visible}
      snapPoints={LARGE_SNAP_POINTS}
      scrollable
      onClose={() => {
        artwork.cancel();
        setVisible(false);
      }}
      onFullyDismissed={() => onFinish(outcome.current)}
      header={
        <SheetTopBar
          title={t('mobile.highlightShare.title')}
          leading={{ kind: 'close', onPress: () => close('dismissed') }}
          trailing={
            image === null
              ? {
                  kind: 'forward',
                  label: t('mobile.highlightShare.retry'),
                  onPress: artwork.retry,
                }
              : {
                  kind: 'forward',
                  label: t('mobile.highlightShare.save'),
                  accessibilityLabel:
                    style === 'card' ? t('mobile.highlightShare.saveCard') : t('mobile.highlightShare.saveSticker'),
                  onPress: () => void artwork.send('save'),
                  disabled,
                  loading: busy === 'save',
                }
          }
        />
      }
    >
      <View style={styles.body}>
        {target.kind === 'session' && target.scope === 'both' && (
          <SegmentedControl
            options={[
              { key: 'personal', label: t('mobile.highlightShare.personal') },
              { key: 'crew', label: t('mobile.highlightShare.crew') },
            ]}
            selectedKey={crew ? 'crew' : 'personal'}
            onSelect={(key) => {
              if (!busy) {
                setCrew(key === 'crew');
              }
            }}
            accessibilityLabel={t('mobile.highlightShare.results')}
          />
        )}
        <FormatPicker<InstagramArtworkStyle>
          options={[
            { key: 'card', label: t('mobile.highlightShare.card') },
            ...(target.kind === 'climb'
              ? [
                  { key: 'beta' as const, label: t('mobile.highlightShare.beta') },
                  { key: 'text' as const, label: t('mobile.highlightShare.text') },
                ]
              : []),
            { key: 'minimal', label: t('mobile.highlightShare.minimal') },
            { key: 'visual', label: t('mobile.highlightShare.visual') },
          ]}
          selectedKey={style}
          onSelect={(key) => {
            if (!busy) {
              setStyle(key);
            }
          }}
          accessibilityLabel={t('mobile.highlightShare.format')}
        />
        <View style={[styles.stage, { height: previewHeight }]}>
          {image === undefined && (
            <ActivityIndicator
              color={materialSurfaces.dark.accent}
              accessibilityLabel={t('mobile.highlightShare.loading')}
            />
          )}
          {image && (
            <Image
              accessible
              accessibilityLabel={
                style === 'card' ? t('mobile.highlightShare.cardPreview') : t('mobile.highlightShare.stickerPreview')
              }
              source={{ uri: image }}
              style={styles.preview}
              resizeMode="contain"
            />
          )}
          {image === null && (
            <View style={styles.retry}>
              <Text color={materialSurfaces.dark.label} style={styles.center}>
                {t('mobile.highlightShare.unavailable')}
              </Text>
            </View>
          )}
        </View>
        {feedback && (
          <Text accessibilityLiveRegion="polite" style={styles.center}>
            {message[feedback]}
          </Text>
        )}
        {available && !available.story && !available.reel ? (
          <Text variant="footnote" style={styles.center} tone="secondary">
            {t('mobile.highlightShare.install')}
          </Text>
        ) : (
          <>
            <View style={styles.row}>
              {available?.story !== false && (
                <Button
                  style={styles.flex}
                  title={t('mobile.highlightShare.story')}
                  icon="instagram"
                  variant="filled"
                  disabled={disabled || !available}
                  loading={busy === 'story'}
                  onPress={() => void artwork.send('story')}
                />
              )}
              {style !== 'card' && available?.reel && (
                <Button
                  style={styles.flex}
                  title={t('mobile.highlightShare.reel')}
                  icon="video"
                  variant="tonal"
                  disabled={disabled || !available}
                  loading={busy === 'reel'}
                  onPress={() => void artwork.send('reel')}
                />
              )}
            </View>
            {available?.reel && (
              <Text variant="footnote" tone="secondary" style={styles.center}>
                {style === 'card' ? cardHint : t('mobile.highlightShare.stickerHint')}
              </Text>
            )}
          </>
        )}
        {artwork.canCopySticker && (
          <Button
            icon="copy"
            title={t('mobile.highlightShare.copySticker')}
            variant="tonal"
            disabled={disabled}
            loading={busy === 'copySticker'}
            onPress={() => void artwork.send('copySticker')}
          />
        )}
        <View style={styles.row}>
          <Button
            style={styles.flex}
            title={url ? t('mobile.highlightShare.link') : t('mobile.highlightShare.more')}
            icon="share"
            variant="text"
            disabled={!!busy}
            onPress={() => close('more')}
          />
          {url && (
            <Button
              style={styles.flex}
              title={copied ? t('mobile.highlightShare.copied') : t('mobile.highlightShare.copy')}
              variant="text"
              icon="copy"
              disabled={!!busy}
              onPress={() => void copy()}
            />
          )}
        </View>
        {copied === false && <Text accessibilityLiveRegion="polite">{t('mobile.highlightShare.copyFailed')}</Text>}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing[3], paddingHorizontal: spacing[4], paddingVertical: spacing[2] },
  stage: {
    ...cardCorners,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: materialSurfaces.dark.secondaryBackground,
  },
  preview: { width: '100%', height: '100%' },
  center: { textAlign: 'center' },
  retry: { padding: spacing[5], gap: spacing[3] },
  row: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
});
