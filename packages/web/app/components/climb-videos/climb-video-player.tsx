'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Typography from '@mui/material/Typography';
import PlayArrowRounded from '@mui/icons-material/PlayArrowRounded';
import { useTranslation } from 'react-i18next';
import type { ClimbVideoPlayback, WatchableVideo } from '@/app/lib/climb-videos/climb-video-requests';
import { themeTokens } from '@/app/theme/theme-config';
import { useVideoPlayback } from './use-video-playback';
import type { VideoViewer } from './use-video-viewer';

/** A climb video is full-screen portrait (hosted-beta.md), so a box without sizes is 9:16. */
const PORTRAIT = 9 / 16;

export function videoAspectRatio(video: Pick<WatchableVideo, 'width' | 'height'>): number {
  const { width, height } = video;
  const hasSize = (width ?? 0) > 0 && (height ?? 0) > 0;
  return hasSize ? (width ?? 0) / (height ?? 1) : PORTRAIT;
}

/**
 * Points the element at the MP4 of `links`, and keeps where it was and whether it played when a fresh link replaces
 * an old one. The first link starts playing, because the visitor just pressed play; a browser that refuses leaves its
 * own controls to them. Ported from the browser app's `BrowserVideoPlayer`.
 *
 * A refresh while playing calls `play()` straight after `load()`: that fetches the new source whatever `preload`
 * says, so `loadedmetadata` comes and the position is put back. Waiting for `loadedmetadata` alone would wait for
 * ever on a browser that preloads nothing after `load()`.
 */
function useSource(links: ClimbVideoPlayback | null, video: HTMLVideoElement | null, mayStart: () => boolean) {
  const isFirst = useRef(true);
  useEffect(() => {
    const src = links?.mp4Url;
    if (!video || !src || (video.getAttribute('src') === src && video.error === null)) {
      return;
    }
    const at = video.currentTime;
    const wasPlaying = !video.paused;
    video.src = src;
    video.load();
    if (isFirst.current) {
      isFirst.current = false;
      if (mayStart()) {
        video.play().catch(() => {});
      }
      return;
    }
    const restore = () => {
      video.currentTime = at;
    };
    if (at > 0) {
      video.addEventListener('loadedmetadata', restore, { once: true });
    }
    if (wasPlaying) {
      video.play().catch(() => {});
    }
    return () => video.removeEventListener('loadedmetadata', restore);
  }, [links, video, mayStart]);
}

/**
 * Which of several players on one page started last. Only that one starts playing and takes focus when its link
 * arrives, so a slow answer for an earlier press never pauses the video the visitor picked after it.
 */
export type PlayOrder = { press: (videoId: string) => void; isLatest: (videoId: string) => boolean };

type ClimbVideoPlayerProps = {
  video: WatchableVideo;
  viewer: VideoViewer;
  /** The play button's name, already translated: "Play the video by Sam". */
  playLabel: string;
  /** The video element's name: "Video by Sam". */
  videoLabel: string;
  /** Several players on a page: only the one pressed last starts by itself. Alone, it always does. */
  playOrder?: PlayOrder;
};

/**
 * One climb video: its cover first, then the browser's own player on the MP4 after the visitor presses play. No link is
 * asked for before that press, and none is ever rendered on the server: the island has no video until the browser
 * fetched one. The box takes the video's shape from the start, so nothing around it moves. No captions exist for
 * these videos, so none are offered. Motion: nothing here animates beyond the site-wide transitions, which
 * `prefers-reduced-motion` already collapses (`index.css`).
 *
 * www's analytics (posthog-js-lite) records no session replay, so no element here needs a replay mask.
 */
export default function ClimbVideoPlayer({ video, viewer, playLabel, videoLabel, playOrder }: ClimbVideoPlayerProps) {
  const { t } = useTranslation('climbs');
  const [isStarted, setIsStarted] = useState(false);
  const { playback, askAgain } = useVideoPlayback(video.id, isStarted, viewer);
  const links = playback.kind === 'ready' ? playback.playback : null;
  // State, not a ref: a player that comes back after Try again is a new element that needs its source again.
  const [videoNode, setVideoNode] = useState<HTMLVideoElement | null>(null);
  const mayStart = useCallback(() => playOrder?.isLatest(video.id) ?? true, [playOrder, video.id]);
  useSource(links, videoNode, mayStart);
  // One new link for a source that failed, as when it ran out while the tab slept. A second failure is the video.
  const [hasRetried, setHasRetried] = useState(false);
  const [isBrokenHere, setIsBrokenHere] = useState(false);
  // Focus follows the press: to the status while asking, then to the player, so a keyboard is never dropped on <body>.
  // Only the latest press: a card pressed earlier whose answer comes later takes nothing from the one chosen since.
  const takesFocus = useRef(false);
  const focusOnMount = useCallback(
    (node: HTMLElement | null) => {
      if (node && takesFocus.current && mayStart()) {
        node.focus({ preventScroll: true });
      }
    },
    [mayStart],
  );
  const attachVideo = useCallback(
    (node: HTMLVideoElement | null) => {
      setVideoNode(node);
      if (node && takesFocus.current) {
        takesFocus.current = false;
        if (mayStart()) {
          node.focus({ preventScroll: true });
        }
      }
    },
    [mayStart],
  );
  const start = useCallback(() => {
    takesFocus.current = true;
    playOrder?.press(video.id);
    setIsStarted(true);
  }, [playOrder, video.id]);
  const onError = useCallback(() => {
    if (hasRetried) {
      setIsBrokenHere(true);
    } else {
      setHasRetried(true);
      askAgain();
    }
  }, [hasRetried, askAgain]);
  // A signed-in visitor whose token didn't come: Try again asks for the token, and the link follows.
  const retryViewer = !viewer.ready && viewer.failed ? viewer.retry : null;
  const tryAgain = useCallback(() => {
    takesFocus.current = true;
    playOrder?.press(video.id);
    setIsBrokenHere(false);
    setHasRetried(false);
    if (retryViewer) {
      retryViewer();
      return;
    }
    askAgain();
  }, [askAgain, retryViewer, playOrder, video.id]);

  const ratio = videoAspectRatio(video);
  const isBroken = playback.kind === 'failed' || isBrokenHere || (isStarted && retryViewer !== null);
  const poster = video.posterUrl ? (
    <Box component="img" src={video.posterUrl} alt="" loading="lazy" decoding="async" sx={coverSx} />
  ) : null;
  const renderStage = () => {
    if (!isStarted) {
      return (
        <ButtonBase onClick={start} aria-label={playLabel} sx={playButtonSx}>
          {poster}
          <Box component="span" aria-hidden sx={playMarkSx}>
            <PlayArrowRounded fontSize="inherit" />
          </Box>
        </ButtonBase>
      );
    }
    if (links && !isBroken) {
      return (
        <Box
          component="video"
          ref={attachVideo}
          controls
          // Safari leaves a video with controls out of the tab order without it.
          tabIndex={0}
          playsInline
          // Only rendered after the press, so nothing comes from the video's host before it; then the browser may
          // read the new source's size and length, which a link refresh needs to put the position back.
          preload="metadata"
          poster={links.posterUrl || video.posterUrl || undefined}
          aria-label={videoLabel}
          // The list reads it when this starts with its own controls: the visitor chose it, so a link still coming
          // for another card doesn't start that one over it.
          data-video-id={video.id}
          onError={onError}
          onPlaying={() => setHasRetried(false)}
          sx={videoSx}
        />
      );
    }
    const renderNotice = () => {
      if (playback.kind === 'unavailable') {
        return t('videos.player.unavailable');
      }
      return isBroken ? t('videos.player.failed') : t('videos.player.loading');
    };
    return (
      <>
        {poster}
        <Box sx={noticeSx}>
          <Typography ref={focusOnMount} tabIndex={-1} role="status" variant="body2" sx={noticeTextSx}>
            {renderNotice()}
          </Typography>
          {isBroken && playback.kind !== 'unavailable' ? (
            <Button ref={focusOnMount} variant="outlined" onClick={tryAgain} sx={retrySx}>
              {t('videos.retry')}
            </Button>
          ) : null}
        </Box>
      </>
    );
  };
  return (
    <Box sx={{ ...stageSx, aspectRatio: String(ratio) }} data-climb-video-stage="">
      {renderStage()}
    </Box>
  );
}

const fill = { position: 'absolute', inset: 0, width: '100%', height: '100%' } as const;

const stageSx = {
  position: 'relative',
  width: '100%',
  overflow: 'hidden',
  borderRadius: `${themeTokens.borderRadius.lg}px`,
  backgroundColor: themeTokens.neutral[50],
  border: `1px solid ${themeTokens.semantic.captureFrame}`,
};

const coverSx = { ...fill, objectFit: 'cover', display: 'block' };

const videoSx = { ...fill, objectFit: 'contain', backgroundColor: themeTokens.neutral[50], display: 'block' };

const playButtonSx = {
  ...fill,
  display: 'block',
  '&:focus-visible': { outline: `2px solid ${themeTokens.colors.primary}`, outlineOffset: '-3px' },
};

const playMarkSx = {
  position: 'absolute',
  left: '50%',
  top: '50%',
  transform: 'translate(-50%, -50%)',
  width: 56,
  height: 56,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: `${themeTokens.borderRadius.full}px`,
  backgroundColor: themeTokens.semantic.overlayDark,
  color: themeTokens.text.brandPrimary,
  fontSize: 36,
};

const noticeSx = {
  ...fill,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: `${themeTokens.spacing[3]}px`,
  padding: `${themeTokens.spacing[4]}px`,
  backgroundColor: themeTokens.semantic.overlayDark,
  textAlign: 'center',
};

const noticeTextSx = { color: themeTokens.text.brandPrimary, '&:focus': { outline: 'none' } };

const retrySx = {
  minHeight: 44,
  color: themeTokens.text.brandPrimary,
  borderColor: themeTokens.semantic.controlBorder,
};
