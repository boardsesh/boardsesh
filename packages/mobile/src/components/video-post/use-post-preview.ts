import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useSharedValue, withTiming } from 'react-native-reanimated';
import { useVideoPlayer } from 'expo-video';
import { cardOf, type VideoEdit } from '@boardsesh/video-edit';
import { FRAME_SECONDS } from '../video-compare/frames';
import { GLIDE, preparePlayer } from '../video-compare/use-deck';
import { SEEK_EVERY_MS } from '../video-compare/use-scrub';
import { useCardClock } from './use-card-clock';

/**
 * The picked video, playing only the part that is kept, over and over. It stays still and silent until
 * the climber taps play, and then it sounds the way it will be posted. With `showCard` on, a board that goes before
 * the video plays first. The playhead is in front of the trim meanwhile, and the video waits at its first frame.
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
  const clock = useCardClock(playhead);
  const withCard = useRef(false);
  /** Where on the board it stands still, or null anywhere on the video. */
  const cardAt = useRef<number | null>(null);
  const cardStart = useCallback((): number => {
    const edit = readEdit();
    return edit.trim.startMs - (withCard.current ? (cardOf(edit)?.ms ?? 0) : 0);
  }, [readEdit]);

  useEffect(() => {
    player.muted = muted;
  }, [player, muted]);

  const show = useCallback(
    (atMs: number, isDone = true) => {
      clock.stop();
      const { startMs } = readEdit().trim;
      const from = cardStart();
      if (atMs < startMs && from < startMs) {
        cardAt.current = Math.max(from, atMs);
        playhead.value = cardAt.current;
        player.currentTime = startMs / 1000;
        return;
      }
      cardAt.current = null;
      playhead.value = atMs;
      const now = Date.now();
      if (isDone || now - soughtAt.current >= SEEK_EVERY_MS) {
        soughtAt.current = now;
        const at = Math.min(atMs, clipMs - FRAME_SECONDS * 1000);
        player.currentTime = Math.max(0, at) / 1000;
      }
    },
    [player, clipMs, playhead, readEdit, cardStart, clock],
  );
  const pause = useCallback(() => {
    wantsToPlay.current = false;
    setPlaying(false);
    player.pause();
    const stoppedAt = clock.stop();
    if (stoppedAt !== null) {
      cardAt.current = stoppedAt;
      playhead.value = stoppedAt;
    }
  }, [player, clock, playhead]);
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
  /** From somewhere on the board, and on into the video. */
  const playCard = useCallback(
    (fromMs: number) => {
      cardAt.current = null;
      clock.start(fromMs, readEdit().trim.startMs, () => player.play());
    },
    [player, clock, readEdit],
  );
  /** Whether the board plays before the video, which is only where the copy for Instagram shows. */
  const showCard = useCallback(
    (isOn: boolean) => {
      withCard.current = isOn;
      if (!isOn && (clock.isRunning() || cardAt.current !== null)) {
        showAt(readEdit().trim.startMs, true);
      }
    },
    [clock, readEdit, showAt],
  );
  const toggle = useCallback(() => {
    if (wantsToPlay.current) {
      pause();
      return;
    }
    const { startMs, endMs } = readEdit().trim;
    const frameMs = FRAME_SECONDS * 1000;
    const onCard = cardAt.current;
    const now = player.currentTime * 1000;
    const startsOver = onCard === null && (now < startMs || now >= endMs - 2 * frameMs);
    if (startsOver) {
      show(startMs);
    }
    wantsToPlay.current = true;
    setPlaying(true);
    const from = cardStart();
    if (onCard !== null) {
      playCard(onCard);
    } else if (from < startMs && (startsOver || now < startMs + frameMs)) {
      playCard(from);
    } else {
      player.play();
    }
  }, [player, readEdit, pause, show, cardStart, playCard]);

  useEffect(() => {
    const again = () => {
      if (!wantsToPlay.current || clock.isRunning()) {
        return;
      }
      const { startMs } = readEdit().trim;
      const from = cardStart();
      show(startMs);
      if (from < startMs) {
        player.pause();
        playCard(from);
      } else {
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
        if (!wantsToPlay.current || clock.isRunning()) {
          return;
        }
        const { startMs, endMs } = readEdit().trim;
        // A player can be a hair in front of where it was sent, and the board would flash up again there.
        const at = Math.max(startMs, currentTime * 1000);
        if (at >= endMs) {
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
  }, [player, readEdit, pause, show, playhead, clock, cardStart, playCard]);

  return { player, isReady, hasFailed, isPlaying, playhead, toggle, pause, showAt, showCard };
}

export type PostPreview = ReturnType<typeof usePostPreview>;
