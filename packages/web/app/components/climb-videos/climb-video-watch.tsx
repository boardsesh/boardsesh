'use client';

import React, { useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import { useTranslation } from 'react-i18next';
import LocaleLink from '@/app/components/i18n/locale-link';
import {
  fetchClimbVideo,
  isLeavingForAnotherAccount,
  type WatchableVideo,
} from '@/app/lib/climb-videos/climb-video-requests';
import { videoIdFromSearch } from '@/app/lib/climb-videos/share-link-id';
import { getDefaultClimbViewPath } from '@/app/lib/default-board-configs';
import { climbGradeForSearch } from '@/app/lib/seo/climb-display';
import { resolveClimbDisplayName } from '@/app/lib/string-utils';
import type { BoardName } from '@/app/lib/types';
import { themeTokens } from '@/app/theme/theme-config';
import ClimbVideoPlayer, { videoAspectRatio } from './climb-video-player';
import { useVideoViewer } from './use-video-viewer';
import { useVideoWords } from './use-video-words';

type WatchState =
  /** Before the browser has read the address: what the server renders, the same for every link. */
  | { kind: 'reading' }
  | { kind: 'asking' }
  | { kind: 'loaded'; video: WatchableVideo }
  /** Malformed, missing, refused, withdrawn or never there: one state, so no answer tells them apart. */
  | { kind: 'unavailable' }
  | { kind: 'failed' };

/** The climb's page on www, or null where the video alone can't name its board (a spray wall). */
export function videoClimbHref(video: WatchableVideo): string | null {
  if (video.boardName === 'spray' || video.layoutId === null || video.layoutId === undefined || !video.climbUuid) {
    return null;
  }
  return getDefaultClimbViewPath(
    video.boardName as BoardName,
    video.layoutId,
    video.angle,
    video.climbUuid,
    video.climbName ?? undefined,
  );
}

/**
 * The island of `/video?id=<uuid>`. The server never sees which video: it renders the same "getting the video" box
 * for every link and visitor, and this reads the id from the address, asks for the video as this visitor, and plays
 * it when they press play.
 */
export default function ClimbVideoWatch() {
  const { t } = useTranslation('climbs');
  const viewer = useVideoViewer();
  const viewerKey = viewer.ready ? viewer.key : null;
  const token = useRef<string | null>(null);
  const currentToken = viewer.ready ? viewer.token : null;
  useEffect(() => {
    token.current = currentToken;
  }, [currentToken]);
  const [videoId, setVideoId] = useState<string | null | undefined>(undefined);
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; state: WatchState } | null>(null);
  useEffect(() => {
    setVideoId(videoIdFromSearch(window.location.search));
  }, []);
  useEffect(() => {
    if (!videoId || viewerKey === null) {
      return;
    }
    let isCurrent = true;
    fetchClimbVideo(videoId, token.current).then(
      (video) => {
        if (isCurrent) {
          setAnswer({ key: viewerKey, state: video ? { kind: 'loaded', video } : { kind: 'unavailable' } });
        }
      },
      (error: unknown) => {
        // A discarded reply too (the session guard can drop one while the account stays the same): kept under this
        // account's key, so another account signing in never sees it and asks afresh. While the page is moving to that
        // account it reloads, so it keeps saying it is getting the video instead.
        if (isCurrent && !isLeavingForAnotherAccount(error)) {
          setAnswer({ key: viewerKey, state: { kind: 'failed' } });
        }
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [videoId, viewerKey, round]);

  // A signed-in visitor whose token didn't come asks for it again; the video follows once it does.
  const retryViewer = !viewer.ready && viewer.failed ? viewer.retry : null;
  const tryAgain = () => (retryViewer ? retryViewer() : setRound((before) => before + 1));
  const resolveState = (): WatchState => {
    if (videoId === undefined) {
      return { kind: 'reading' };
    }
    if (videoId === null) {
      return { kind: 'unavailable' };
    }
    if (retryViewer) {
      return { kind: 'failed' };
    }
    return answer && answer.key === viewerKey ? answer.state : { kind: 'asking' };
  };
  const state = resolveState();
  if (state.kind === 'loaded') {
    return <WatchedVideo video={state.video} viewer={viewer} />;
  }
  if (state.kind === 'unavailable') {
    return (
      <Box sx={columnSx}>
        <Typography variant="h5" component="h2" sx={headingSx}>
          {t('videos.watchPage.unavailable')}
        </Typography>
        <Typography variant="body1" component="p" sx={mutedSx}>
          {t('videos.watchPage.unavailableBody')}
        </Typography>
        <MuiLink component={LocaleLink} href="/boards" sx={linkSx}>
          {t('videos.watchPage.findBoards')}
        </MuiLink>
      </Box>
    );
  }
  return (
    <Box sx={columnSx} aria-busy={state.kind !== 'failed'}>
      <Box sx={{ ...stageWidthSx(videoAspectRatio({ width: null, height: null })), ...placeholderSx }}>
        <Typography variant="body2" component="p" role="status" sx={mutedSx}>
          {state.kind === 'failed' ? t('videos.watchPage.failed') : t('videos.watchPage.loading')}
        </Typography>
        {state.kind === 'failed' ? (
          <Button variant="outlined" onClick={tryAgain} sx={retrySx}>
            {t('videos.retry')}
          </Button>
        ) : null}
      </Box>
    </Box>
  );
}

function WatchedVideo({ video, viewer }: { video: WatchableVideo; viewer: ReturnType<typeof useVideoViewer> }) {
  const { t } = useTranslation('climbs');
  const words = useVideoWords(video);
  const climbHref = videoClimbHref(video);
  const climbName = video.climbName ? resolveClimbDisplayName(video.climbName, video.boardName) : null;
  const grade = video.difficulty ? climbGradeForSearch(video.difficulty) : null;
  return (
    <Box sx={columnSx}>
      <Box>
        <Typography variant="h5" component="h2" sx={headingSx}>
          {climbName ?? t('videos.watchPage.someClimb')}
        </Typography>
        <Typography variant="body1" component="p" sx={mutedSx}>
          {grade
            ? t('videos.watchPage.gradeAtAngle', { grade, angle: video.angle })
            : t('videos.angle', { angle: video.angle })}
        </Typography>
        <Typography variant="body1" component="p" sx={mutedSx}>
          {words.videoLabel}
        </Typography>
      </Box>
      <Box sx={stageWidthSx(videoAspectRatio(video))}>
        <ClimbVideoPlayer video={video} viewer={viewer} playLabel={words.playLabel} videoLabel={words.videoLabel} />
      </Box>
      {climbHref ? (
        <MuiLink component={LocaleLink} href={climbHref} sx={linkSx}>
          {t('videos.watchPage.seeClimb')}
        </MuiLink>
      ) : null}
    </Box>
  );
}

/** As wide as the column, and short enough that a portrait video fits a laptop's window with its words. */
const stageWidthSx = (ratio: number) => ({ width: `min(100%, calc(70svh * ${ratio}))`, mx: 'auto' });

const columnSx = { display: 'flex', flexDirection: 'column', gap: `${themeTokens.spacing[4]}px` };

const headingSx = { m: 0, fontWeight: themeTokens.typography.fontWeight.semibold, overflowWrap: 'anywhere' };

const mutedSx = { m: 0, color: 'var(--neutral-500)' };

const linkSx = {
  display: 'inline-flex',
  alignItems: 'center',
  alignSelf: 'flex-start',
  minHeight: 44,
  fontWeight: themeTokens.typography.fontWeight.semibold,
};

const placeholderSx = {
  aspectRatio: '9 / 16',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: `${themeTokens.spacing[3]}px`,
  padding: `${themeTokens.spacing[4]}px`,
  textAlign: 'center',
  borderRadius: `${themeTokens.borderRadius.lg}px`,
  backgroundColor: themeTokens.neutral[100],
};

const retrySx = {
  minHeight: 44,
  color: themeTokens.text.brandPrimary,
  borderColor: themeTokens.semantic.controlBorder,
};
