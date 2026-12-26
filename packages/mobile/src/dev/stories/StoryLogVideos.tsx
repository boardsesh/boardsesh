import { useCallback, type ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { LogVideoThumb } from '../../components/climb-videos/LogVideoThumb';
import { useLogVideoWords } from '../../components/climb-videos/use-log-video-words';
import type { RowVideos } from '../../components/climb-videos/use-row-videos';
import { useTheme } from '../../providers/theme-provider';
import type { LogVideos } from '../../lib/climb-videos/log-videos';

const noop = () => {};

/** The picture of a log's videos as the app draws it, with a tap that goes nowhere. */
export function StoryLogVideos({
  videos,
  isOnCard = false,
  style,
}: {
  videos: LogVideos;
  /** On a logbook row or a session card, which have another colour behind them than a sheet. */
  isOnCard?: boolean;
  style?: StyleProp<ViewStyle>;
}): ReactNode {
  const { systemColors } = useTheme();
  const words = useLogVideoWords();
  return (
    <LogVideoThumb
      videos={videos}
      edgeColor={isOnCard ? systemColors.secondaryBackground : systemColors.background}
      onOpen={noop}
      label={words(videos).button}
      style={style}
    />
  );
}

/** What a logbook row gets for a log with these videos. */
export function useStoryRowVideos(): (videos: LogVideos | undefined) => RowVideos | null {
  const words = useLogVideoWords();
  return useCallback((videos) => (videos ? { videos, ...words(videos), open: noop } : null), [words]);
}
