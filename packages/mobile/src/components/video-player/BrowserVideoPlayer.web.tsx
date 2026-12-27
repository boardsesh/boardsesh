// WEB ONLY — one climb video in the browser app.
//
// A plain `<video controls playsInline>` on the fast-start MP4, not expo-video.
// expo-video 58 does ship a web player (`VideoView.web.js`), but it is built for
// the phone's model: a player object to create, release and drive, and an
// AudioContext it wires up for muting. This screen needs none of that, only the
// browser's own controls, so the element is used directly. Its source is set by
// hand, so a fresh link can take over at the same place without a remount.
//
// No pager, comments, likes, Compare tries, posting or report here yet.

import { router } from 'expo-router';
import { PostHogMaskView } from 'posthog-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { realClimbName } from '../../lib/climb-name';
import { videoClimbPath } from '../../lib/climb-videos/video-climb-path';
import type { ClimbVideo, ClimbVideoPlayback } from '../../lib/video-post/climb-video-requests';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { ChromeIconButton } from '../ChromeIconButton';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { climbLine } from '../video-compare/climb-line';
import { useBrowserPlayback } from './use-browser-playback';
import { VideoUnavailable } from './VideoUnavailable';

/** As wide as a phone held upright, so a 9:16 video fills it on a laptop too. */
const MOST_WIDTH = 480;

/**
 * Points the element at the MP4 of `links`, and keeps where it was and whether it played when a fresh link replaces
 * an old one. The browser starts over from nothing on a new source, so the place is put back once the new one knows
 * its length. Within the hour the server hands out the same link again: that one only loads again after an error.
 */
function useSource(links: ClimbVideoPlayback | null) {
  const element = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = element.current;
    const src = links?.mp4Url;
    if (!video || !src || (video.getAttribute('src') === src && video.error === null)) {
      return;
    }
    const at = video.currentTime;
    const wasPlaying = !video.paused;
    video.src = src;
    video.load();
    if (at <= 0) {
      return;
    }
    const resume = () => {
      video.currentTime = at;
      if (wasPlaying) {
        // A browser that blocks it leaves the controls to the climber.
        video.play().catch(() => {});
      }
    };
    video.addEventListener('loadedmetadata', resume, { once: true });
    return () => video.removeEventListener('loadedmetadata', resume);
  }, [links]);
  return element;
}

export function BrowserVideoPlayer({ video, onClose }: { video: ClimbVideo; onClose: () => void }) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { formatGrade } = useGradeFormat();
  const insets = useSafeAreaInsets();
  const { playback, askAgain } = useBrowserPlayback(video.id);
  const links = playback.kind === 'ready' ? playback.playback : null;
  const element = useSource(links);
  // One new link for a source that failed, as when it ran out while the tab slept. A second failure is the video.
  const [hasRetried, setHasRetried] = useState(false);
  const [isBrokenHere, setIsBrokenHere] = useState(false);
  const onError = useCallback(() => {
    if (hasRetried) {
      setIsBrokenHere(true);
    } else {
      setHasRetried(true);
      askAgain();
    }
  }, [hasRetried, askAgain]);
  const tryAgain = useCallback(() => {
    setIsBrokenHere(false);
    askAgain();
  }, [askAgain]);

  if (playback.kind === 'unavailable') {
    return <VideoUnavailable />;
  }
  const climbPath = videoClimbPath(video);
  const name = realClimbName(video.climbName);
  const line = climbLine(video, formatGrade, t);
  const isBroken = playback.kind === 'failed' || isBrokenHere;
  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom + spacing[4] }]}>
      <View style={styles.top}>
        <ChromeIconButton icon="close" onPress={onClose} accessibilityLabel={common('actions.close')} />
      </View>
      <View style={styles.column}>
        <PostHogMaskView style={styles.stage}>
          <video
            ref={element}
            controls
            playsInline
            preload="metadata"
            poster={links?.posterUrl ?? video.posterUrl ?? undefined}
            aria-label={t('card.by', { name: video.climber.displayName })}
            onError={onError}
            onPlaying={() => setHasRetried(false)}
            style={htmlVideoStyle}
          />
        </PostHogMaskView>
        {isBroken ? (
          <View style={styles.problem}>
            <Text variant="subheadline" color={storyColors.label}>
              {t('player.notHere')}
            </Text>
            <Button title={common('actions.retry')} variant="text" onPress={tryAgain} />
          </View>
        ) : null}
        <View style={styles.names}>
          <Text variant="headline" color={storyColors.label} numberOfLines={2}>
            {[name, line].filter(Boolean).join(', ')}
          </Text>
          <Text variant="subheadline" color={storyColors.secondaryLabel}>
            {t('card.by', { name: video.climber.displayName })}
          </Text>
        </View>
        {climbPath ? (
          <Button title={t('fromLink.openClimb')} variant="tonal" onPress={() => router.push(climbPath)} />
        ) : null}
      </View>
    </View>
  );
}

/** The element is not a React Native view, so it takes a DOM style object. Letterboxed inside the stage. */
const htmlVideoStyle = {
  width: '100%',
  height: '100%',
  objectFit: 'contain',
  backgroundColor: storyColors.ground,
} as const;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: storyColors.ground },
  top: { flexDirection: 'row', paddingHorizontal: spacing[2], paddingVertical: spacing[1] },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: MOST_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: spacing[4],
    gap: spacing[3],
  },
  stage: { flex: 1, minHeight: 0, borderRadius: spacing[3], overflow: 'hidden' },
  problem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2] },
  names: { gap: spacing[1] },
});
