import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useSharedValue, withTiming } from 'react-native-reanimated';
import { useVideoPlayer } from 'expo-video';
import type { VideoEdit } from '@boardsesh/video-edit';
import { FRAME_SECONDS } from '../video-compare/frames';
import { GLIDE, preparePlayer } from '../video-compare/use-deck';
import { SEEK_EVERY_MS } from '../video-compare/use-scrub';

/**
 * The picked video, playing only the part that is kept, over and over. It stays still and silent until
 * the climber taps play, and then it sounds the way it will be posted.
 */
export function usePostPreview(uri: string, clipMs: number, readEdit: () => VideoEdit, muted: boolean) {
  const player = useVideoPlayer(uri, (made) => preparePlayer(made, uri));
  const [isReady, setReady] = useState(false);
  const [hasFailed, setFailed] = useState(false);
  const [isPlaying, setPlaying] = useState(false);
  /** What the climber asked for. The player itself also stops at the end, and when the app goes away. */
  const wantsToPlay = useRef(false);
  const playhead = useSharedValue(0);
  const soughtAt = useRef(0);

  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);

  const show = useCallback(
    (atMs: number, isDone = true) => {
      playhead.value = atMs;
      const now = Date.now();
      if (isDone || now - soughtAt.current >= SEEK_EVERY_MS) {
        soughtAt.current = now;
        const at = Math.min(atMs, clipMs - FRAME_SECONDS * 1000);
        player.currentTime = Math.max(0, at) / 1000;
      }
    },
    [player, clipMs, playhead],
  );
  const pause = useCallback(() => {
    wantsToPlay.current = false;
    setPlaying(false);
    player.pause();
  }, [player]);
  /** Stops, and shows this moment. Not every one on the way there while a finger still moves. */
  const showAt = useCallback(
    (atMs: number, isDone: boolean) => {
      if (wantsToPlay.current) {
        pause();
      }
      show(atMs, isDone);
    },
    [pause, show],
  );
  const toggle = useCallback(() => {
    if (wantsToPlay.current) {
      pause();
      return;
    }
    const { startMs, endMs } = readEdit().trim;
    const now = player.currentTime * 1000;
    if (now < startMs || now >= endMs - FRAME_SECONDS * 2000) {
      show(startMs);
    }
    wantsToPlay.current = true;
    setPlaying(true);
    player.play();
  }, [player, readEdit, pause, show]);

  useEffect(() => {
    const again = () => {
      if (wantsToPlay.current) {
        show(readEdit().trim.startMs);
        player.play();
      }
    };
    const check = () => {
      setFailed(player.status === 'error');
      setReady(player.status === 'readyToPlay');
    };
    const listeners = [
      player.addListener('statusChange', ({ status }) => {
        setFailed(status === 'error');
        if (status === 'readyToPlay') {
          setReady(true);
        } else if (status === 'error') {
          setReady(false);
          pause();
        }
      }),
      player.addListener('timeUpdate', ({ currentTime }) => {
        if (!wantsToPlay.current) {
          return;
        }
        const at = currentTime * 1000;
        if (at >= readEdit().trim.endMs) {
          again();
        } else {
          playhead.value = withTiming(at, GLIDE);
        }
      }),
      player.addListener('playToEnd', again),
    ];
    const appState = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && wantsToPlay.current) {
        pause();
      }
    });
    check();
    // The part that is kept can start far into a long video.
    show(readEdit().trim.startMs);
    return () => {
      listeners.forEach((listener) => listener.remove());
      appState.remove();
    };
  }, [player, readEdit, pause, show, playhead]);

  return { player, isReady, hasFailed, isPlaying, playhead, toggle, pause, showAt };
}

export type PostPreview = ReturnType<typeof usePostPreview>;
