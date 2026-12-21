import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { InstagramArtworkStyle } from '@boardsesh/graphql/operations';
import { materialSurfaces } from '@boardsesh/velvet-tokens';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, Platform, StyleSheet, View } from 'react-native';
import type { HighlightOutcome, HighlightRequest } from '../../hooks/use-highlight-share';
import { useSheetShareUrl } from '../../hooks/use-short-share-link';
import { track } from '../../lib/analytics';
import { canCopyReelCaption } from '../../lib/instagram-share';
import type { ManagedSheetHandle } from '../../providers/sheet-presentation-provider';
import { cardCorners, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { ModalSheet } from '../ModalSheet';
import { SegmentedControl } from '../SegmentedControl';
import { SheetTopBar, type SheetTopBarTrailing } from '../SheetTopBar';
import { Text } from '../Text';
import { useHighlightMenuSize } from './use-highlight-menu-size';
import { HighlightActions, type Destination } from './HighlightActions';
import { HighlightStyles, type HighlightStyle } from './HighlightStyles';
import { ReelCamera } from './ReelCamera';
import { useHighlightArtwork } from './use-highlight-artwork';

type Props = {
  request: HighlightRequest;
  generation: number;
  onFinish: (outcome: HighlightOutcome) => void;
  /** Add Beta opens directly on Reel and keeps the link form underneath. */
  betaParentId?: string;
};

type Editor = { destination: Destination; style: HighlightStyle };

const reelPoints = ['100%'];

export default function HighlightShareSheet({ request, generation, onFinish, betaParentId }: Props) {
  const { target } = request;
  const url = useSheetShareUrl(request.url ?? null);
  const { t } = useTranslation('common');
  const { t: session } = useTranslation('session');
  const { t: feed } = useTranslation('feed');
  const sheet = useRef<ManagedSheetHandle>(null);
  const showScope = target.kind === 'session' && target.scope === 'both';
  const { snapPoints, onMenuLayout, onPickerLayout, previewHeight } = useHighlightMenuSize(showScope);
  const outcome = useRef<HighlightOutcome>('dismissed');
  const [visible, setVisible] = useState(true);
  const [editor, setEditor] = useState<Editor | undefined>(
    betaParentId ? { destination: 'reel', style: 'beta' } : undefined,
  );
  const [crew, setCrew] = useState(false);
  const destination = editor?.destination;
  const climb = target.kind === 'climb';
  const reelCaption = climb && destination === 'reel' ? request.reelCaption : undefined;
  // The initial list only checks installed editors. Link sharing never needs artwork.
  const style = editor?.style === 'none' ? null : (editor?.style ?? null);
  const artwork = useHighlightArtwork(target, generation, style, crew, onOpened, {
    reelAvailable: !!betaParentId,
    story: destination === 'story',
    reelCaption,
  });
  const { available, image, busy, feedback } = artwork;
  const disabled = !image || !!busy;

  function onOpened() {
    if (!reelCaption || target.kind !== 'climb') {
      close('opened');
      return;
    }
    // Instagram may consume the iOS pasteboard on import. Keep Copy caption
    // reachable when the climber switches back from the Instagram editor.
    outcome.current = 'opened';
    track(SHARED_EVENTS.BetaInstagramOpened, {
      boardType: target.boardType,
      climbUuid: target.id,
      opened: true,
      usedFallback: false,
    });
  }

  function close(result: HighlightOutcome) {
    artwork.cancel();
    outcome.current = result;
    setVisible(false);
  }

  function choose(next: Destination) {
    if (busy) {
      return;
    }
    let style: InstagramArtworkStyle = 'card';
    if (climb && next !== 'story') {
      style = 'beta';
    } else if (next === 'reel') {
      style = 'minimal';
    }
    setEditor({ destination: next, style });
    if (Platform.OS !== 'android') {
      sheet.current?.snapToIndex(1);
    }
  }

  function back() {
    if (betaParentId) {
      close(outcome.current);
      return;
    }
    artwork.cancel();
    setEditor(undefined);
    if (Platform.OS !== 'android') {
      sheet.current?.snapToIndex(0);
    }
  }

  const message = {
    copiedLink: null,
    copyLinkFailed: t('mobile.highlightShare.copyFailed'),
    copiedCaption: session('mobile.betaVideos.captionCopied'),
    copyCaptionFailed: feed('betaVideos.instagramCopyFailed'),
    copiedSticker: t('mobile.highlightShare.copiedSticker'),
    copyStickerFailed: t('mobile.highlightShare.copyStickerFailed'),
    saved: t('mobile.highlightShare.saved'),
    invalidClip: t('mobile.highlightShare.clip'),
    failed: t('mobile.highlightShare.failed'),
    saveFailed: t('mobile.highlightShare.saveFailed'),
  };
  const titles = {
    story: t('mobile.highlightShare.story'),
    reel: t('mobile.highlightShare.reel'),
    save: t('mobile.highlightShare.export'),
  };
  const labels = {
    story: t('mobile.highlightShare.open'),
    reel: t('mobile.highlightShare.chooseVideo'),
    save: t('mobile.highlightShare.save'),
  };
  const accessibilityLabels = {
    story: t('mobile.highlightShare.openStory'),
    reel: labels.reel,
    save: editor?.style === 'card' ? t('mobile.highlightShare.saveCard') : t('mobile.highlightShare.saveSticker'),
  };

  function trailing(): SheetTopBarTrailing | undefined {
    if (!destination || editor?.style === 'none') {
      return undefined;
    }
    if (image === null) {
      return { kind: 'forward', label: t('mobile.highlightShare.retry'), onPress: artwork.retry };
    }
    const action = destination;
    return {
      kind: 'forward',
      prominent: true,
      label: labels[action],
      accessibilityLabel: accessibilityLabels[action],
      onPress: () => void artwork.send(action),
      disabled,
      loading: busy === action,
    };
  }

  const menuTitle = climb ? t('mobile.highlightShare.shareClimb') : t('mobile.highlightShare.title');
  return (
    <ModalSheet
      ref={sheet}
      visible={visible}
      snapPoints={betaParentId ? reelPoints : snapPoints}
      parentSheetId={betaParentId}
      presenterGroup={betaParentId ? `beta-reel:${betaParentId}` : undefined}
      stacked={!!betaParentId}
      androidContentSized
      scrollable
      onClose={() => {
        artwork.cancel();
        setVisible(false);
      }}
      onFullyDismissed={() => onFinish(outcome.current)}
      header={
        <>
          <SheetTopBar
            title={destination ? titles[destination] : menuTitle}
            leading={
              editor ? { kind: 'back', onPress: back } : { kind: 'close', onPress: () => close(outcome.current) }
            }
            trailing={trailing()}
          />
          {feedback && message[feedback] && (
            <Text accessibilityLiveRegion="polite" variant="footnote" style={styles.feedback}>
              {message[feedback]}
            </Text>
          )}
        </>
      }
    >
      <View
        key={editor ? 'editor' : 'actions'}
        style={editor ? styles.body : undefined}
        onLayout={editor ? undefined : onMenuLayout}
      >
        {!editor ? (
          <HighlightActions
            climb={climb}
            available={available}
            copied={feedback === 'copiedLink'}
            onCopy={url ? () => void artwork.copyText('copyLink', url) : undefined}
            onShare={() => {
              if (!busy) {
                close('more');
              }
            }}
            onChoose={choose}
          />
        ) : (
          <>
            {showScope && (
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
            {editor.style !== 'none' && (
              <View style={[styles.stage, { width: (previewHeight * 9) / 16 }]}>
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
                      editor.style === 'card'
                        ? t('mobile.highlightShare.cardPreview')
                        : t('mobile.highlightShare.stickerPreview')
                    }
                    source={{ uri: image }}
                    style={styles.preview}
                    resizeMode="contain"
                  />
                )}
                {image === null && (
                  <Text color={materialSurfaces.dark.label} style={styles.center}>
                    {t('mobile.highlightShare.unavailable')}
                  </Text>
                )}
              </View>
            )}
            <View style={styles.options} onLayout={onPickerLayout}>
              <HighlightStyles
                request={request}
                reel={destination === 'reel'}
                selected={editor.style}
                disabled={!!busy}
                onSelect={(style) => setEditor({ ...editor, style })}
              />
              {editor.style === 'none' && target.kind === 'climb' && reelCaption && (
                <ReelCamera
                  caption={reelCaption}
                  boardType={target.boardType}
                  climbUuid={target.id}
                  variant="filled"
                  onOpened={() => {
                    outcome.current = 'opened';
                  }}
                />
              )}
              {editor.style !== 'none' && reelCaption && (
                <View style={styles.caption}>
                  <Text variant="footnote" style={styles.center} selectable>
                    {reelCaption}
                  </Text>
                  <Button
                    title={session('mobile.betaVideos.copyCaption')}
                    icon="copy"
                    variant="tonal"
                    ignoreContainerSafeArea
                    disabled={!!busy}
                    loading={busy === 'copyCaption'}
                    onPress={() => void artwork.copyText('copyCaption', reelCaption)}
                  />
                  {(Platform.OS === 'ios' || canCopyReelCaption()) && (
                    <Text variant="footnote" tone="secondary" style={styles.center}>
                      {Platform.OS === 'ios'
                        ? session('mobile.betaVideos.stickerHintIos')
                        : session('mobile.betaVideos.stickerHint')}
                    </Text>
                  )}
                </View>
              )}
              {destination === 'save' && climb && (
                <View style={styles.copy}>
                  {artwork.canCopySticker ? (
                    <Button
                      title={t('mobile.highlightShare.copySticker')}
                      icon="copy"
                      variant="text"
                      disabled={disabled}
                      loading={busy === 'copySticker'}
                      onPress={() => void artwork.send('copySticker')}
                    />
                  ) : (
                    <Text variant="footnote" tone="secondary" style={styles.center}>
                      {t('mobile.highlightShare.copyHint')}
                    </Text>
                  )}
                </View>
              )}
            </View>
          </>
        )}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing[3], paddingHorizontal: spacing[4], paddingVertical: spacing[2] },
  options: { gap: spacing[3] },
  caption: { gap: spacing[2], alignItems: 'center' },
  stage: {
    maxWidth: '100%',
    aspectRatio: 9 / 16,
    ...cardCorners,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: materialSurfaces.dark.secondaryBackground,
  },
  preview: { width: '100%', height: '100%' },
  feedback: { textAlign: 'center', paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
  center: { textAlign: 'center' },
  copy: { minHeight: spacing[12], justifyContent: 'center', alignItems: 'center' },
});
