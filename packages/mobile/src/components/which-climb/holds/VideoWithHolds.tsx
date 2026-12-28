import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useVideoPlayer } from 'expo-video';
import { PostHogMaskView } from 'posthog-react-native';
import { useSharedValue } from 'react-native-reanimated';
import { fitFrame } from '../../../lib/which-climb/board-line-up';
import { CompareScrubber } from '../../video-compare/CompareScrubber';
import { lastFrameOf } from '../../video-compare/frames';
import { PlainVideo } from '../../video-compare/PlainVideo';
import { preparePlayer } from '../../video-compare/use-deck';
import { BoardOverVideo, type BoardOverVideoProps } from './BoardOverVideo';
import { useEditorInput } from './EditorLayer';
import { GridStill } from './GridStill';
import type { useAutoGrid } from './use-auto-grid';

const NO_STOPS: readonly number[] = [];

type VideoWithHoldsProps = Omit<BoardOverVideoProps, 'fit' | 'children'> & {
  uri: string;
  seconds: number;
  /** The phone can't play it after all. */
  onBroke: () => void;
  onMoment: (seconds: number) => void;
  selection: ReturnType<typeof useAutoGrid>;
};

/** One still moment of the video with the board over it, and a scrubber to find a moment where nobody is in the way. */
export function VideoWithHolds({ uri, seconds, onBroke, onMoment, selection, ...board }: VideoWithHoldsProps) {
  const { t } = useTranslation('video');
  const { canEdit } = useEditorInput();
  const { selected, pinned, acceptedAt, searching, onGrab, onSeek, onRelease, takeOver } = selection;
  const player = useVideoPlayer(uri, (made) => preparePlayer(made, uri));
  const playhead = useSharedValue(0);
  const [moment, setMoment] = useState(0);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const measure = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    setStage(({ width, height }) =>
      width === layout.width && height === layout.height
        ? { width, height }
        : { width: layout.width, height: layout.height },
    );
  }, []);
  const { frameHeight } = board;
  const fit = useMemo(() => fitFrame(stage.width, stage.height, frameHeight), [stage, frameHeight]);

  useEffect(() => {
    const look = (status: string) => {
      if (status === 'error') {
        onBroke();
      }
    };
    const listener = player.addListener('statusChange', ({ status }) => look(status));
    look(player.status);
    return () => listener.remove();
  }, [player, onBroke]);

  const show = useCallback(
    (to: number) => {
      playhead.value = to;
      setMoment(to);
      const at = Math.min(to, lastFrameOf(seconds));
      player.currentTime = at;
      onMoment(at);
    },
    [player, playhead, seconds, onMoment],
  );
  useLayoutEffect(() => {
    const at = selected?.atSeconds ?? acceptedAt?.current;
    if (at !== undefined && !pinned) {
      show(at);
    }
  }, [pinned, selected, acceptedAt, show]);
  const seek = useCallback(
    (to: number) => {
      if (canEdit()) {
        onSeek(Math.min(to, lastFrameOf(seconds)));
        show(to);
      }
    },
    [canEdit, seconds, onSeek, show],
  );
  const grab = useCallback(() => {
    if (canEdit()) {
      onGrab();
    }
  }, [canEdit, onGrab]);
  const release = useCallback(() => {
    if (canEdit()) {
      onRelease();
    }
  }, [canEdit, onRelease]);
  return (
    <>
      <PostHogMaskView style={styles.room}>
        <View
          style={styles.room}
          onLayout={measure}
          testID="holds-stage"
          onTouchStart={searching ? takeOver : undefined}
        >
          {fit.scale > 0 ? (
            <BoardOverVideo {...board} fit={fit}>
              <PlainVideo player={player} />
              {selected && <GridStill frame={selected.frame} fit={fit} />}
            </BoardOverVideo>
          ) : null}
        </View>
      </PostHogMaskView>
      <CompareScrubber
        playhead={playhead}
        total={seconds}
        dots={NO_STOPS}
        loop={null}
        elapsed={moment}
        onGrab={grab}
        onSeek={seek}
        onRelease={release}
        accessibilityLabel={t('holds.moment')}
      />
    </>
  );
}

const styles = StyleSheet.create({ room: { flex: 1 } });
