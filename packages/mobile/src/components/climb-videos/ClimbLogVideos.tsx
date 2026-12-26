import { memo } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import type { AttemptProject } from '../../lib/attempts/types';
import { useTheme } from '../../providers/theme-provider';
import { LogVideoThumb } from './LogVideoThumb';
import { openLogVideos } from './open-log-videos';
import { useClimbLogVideos, type VideosByLog } from './use-log-videos';
import { useLogVideoWords } from './use-log-video-words';

type ClimbLogVideosProps = {
  logUuid: string;
  /** Whose log it is. */
  climberId: string;
  source: VideosByLog;
  /** Only on the viewer's own log: what My attempts opens for. */
  project?: AttemptProject;
  /** Closes the climb's own player. The video player's way out of it. */
  leaveClimb?: (push: () => void) => void;
  /** Closes the sheet this is in, and only then opens. A page pushed over a sheet lands under it. */
  leaveSheet?: (open: () => void) => void;
  /** Which log this is, for a screen reader: several of these can be on one page. */
  about?: string;
  style?: StyleProp<ViewStyle>;
};

/** The picture of one log on the page of a climb. A button of its own, beside the row and never inside it. */
export const ClimbLogVideos = memo(function ClimbLogVideos({
  logUuid,
  climberId,
  source,
  project,
  leaveClimb,
  leaveSheet,
  about,
  style,
}: ClimbLogVideosProps) {
  const { systemColors } = useTheme();
  const videos = useClimbLogVideos({ uuid: logUuid, userId: climberId }, source, project !== undefined);
  const words = useLogVideoWords();
  if (!videos) {
    return null;
  }
  const open = () => openLogVideos(videos, { climberId, project, leaveClimb });
  return (
    <LogVideoThumb
      videos={videos}
      edgeColor={systemColors.background}
      onOpen={() => (leaveSheet ? leaveSheet(open) : open())}
      label={[words(videos).button, about].filter(Boolean).join(', ')}
      style={style}
    />
  );
});
