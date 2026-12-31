'use client';

import React from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useTranslation } from 'react-i18next';
import type { WatchableVideo } from '@/app/lib/climb-videos/climb-video-requests';
import { themeTokens } from '@/app/theme/theme-config';
import ClimbVideoPlayer, { type PlayOrder } from './climb-video-player';
import type { VideoViewer } from './use-video-viewer';
import { useVideoWords } from './use-video-words';

/** One video in a climb page's list: the cover that plays in place, who posted it, at which angle and when. */
type ClimbVideoCardProps = { video: WatchableVideo; viewer: VideoViewer; playOrder: PlayOrder };

export default function ClimbVideoCard({ video, viewer, playOrder }: ClimbVideoCardProps) {
  const { t } = useTranslation('climbs');
  const words = useVideoWords(video);
  return (
    <Box component="li" sx={cardSx}>
      <ClimbVideoPlayer
        video={video}
        viewer={viewer}
        playLabel={words.playLabel}
        videoLabel={words.videoLabel}
        playOrder={playOrder}
      />
      <Typography variant="body2" component="p" sx={nameSx}>
        {words.climber}
      </Typography>
      <Typography variant="body2" component="p" sx={metaSx}>
        {words.postedOn
          ? t('videos.cardMeta', { angle: video.angle, date: words.postedOn })
          : t('videos.angle', { angle: video.angle })}
      </Typography>
    </Box>
  );
}

const cardSx = { display: 'flex', flexDirection: 'column', gap: `${themeTokens.spacing[1]}px`, minWidth: 0 };

const nameSx = {
  m: 0,
  mt: `${themeTokens.spacing[1]}px`,
  fontWeight: themeTokens.typography.fontWeight.semibold,
  overflowWrap: 'anywhere',
};

const metaSx = { m: 0, color: 'var(--neutral-500)' };
