'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { useTranslation } from 'react-i18next';
import {
  fetchClimbVideos,
  isLeavingForAnotherAccount,
  type WatchableVideo,
} from '@/app/lib/climb-videos/climb-video-requests';
import { themeTokens } from '@/app/theme/theme-config';
import ClimbVideoCard from './climb-video-card';
import type { PlayOrder } from './climb-video-player';
import { useVideoViewer } from './use-video-viewer';

type ListState =
  | { kind: 'asking' }
  /** `reachedCap`: the server stopped at its cap, so the list may be shorter than the page's count. */
  | { kind: 'loaded'; videos: WatchableVideo[]; reachedCap: boolean }
  /** No answer: no signal, or the server is down. */
  | { kind: 'failed' };

type ClimbVideosDisclosureProps = {
  boardName: string;
  climbUuid: string;
  /** How many the page said there are: the button's wording, the space kept while they load, the note on a cut list. */
  count: number;
};

/** `climbVideos` gives 50 at most, so no more space than that is kept while they load. */
const MOST_PLACEHOLDERS = 50;

/**
 * "Watch the videos" on a climb page. The server renders the button only, the same for everybody, so
 * the page stays safe to share between visitors. Nothing is asked until the press: then the list
 * for this visitor (signed in as themselves, or signed out), each video a cover that plays inline.
 * Starting one pauses the others.
 */
export default function ClimbVideosDisclosure({ boardName, climbUuid, count }: ClimbVideosDisclosureProps) {
  const { t } = useTranslation('climbs');
  const panelId = useId();
  const viewer = useVideoViewer();
  const viewerKey = viewer.ready ? viewer.key : null;
  const token = useRef<string | null>(null);
  const currentToken = viewer.ready ? viewer.token : null;
  useEffect(() => {
    token.current = currentToken;
  }, [currentToken]);
  const [isOpen, setIsOpen] = useState(false);
  const [round, setRound] = useState(0);
  const [list, setList] = useState<{ key: string; state: ListState } | null>(null);
  useEffect(() => {
    if (!isOpen || viewerKey === null) {
      return;
    }
    let isCurrent = true;
    fetchClimbVideos(boardName, climbUuid, token.current).then(
      ({ videos, reachedCap }) => {
        if (isCurrent) {
          setList({ key: viewerKey, state: { kind: 'loaded', videos, reachedCap } });
        }
      },
      (error: unknown) => {
        // Any reply this request still owns shows the failure, a discarded one too: the session guard can drop a reply
        // while the account stays the same, and nothing else would ask again. It is kept under this account's key, so
        // when another account signs in it is never shown, and that account asks afresh. While the page is moving to
        // that account it reloads, so it keeps saying it is getting the videos instead.
        if (isCurrent && !isLeavingForAnotherAccount(error)) {
          setList({ key: viewerKey, state: { kind: 'failed' } });
        }
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [isOpen, viewerKey, boardName, climbUuid, round]);
  // The video chosen last, by its cover or by playing it: only it starts and takes focus when its link comes,
  // whichever answer is first.
  const latestPress = useRef<string | null>(null);
  const playOrder = useMemo<PlayOrder>(
    () => ({
      press: (videoId) => {
        latestPress.current = videoId;
      },
      isLatest: (videoId) => latestPress.current === videoId,
    }),
    [],
  );
  const panel = useRef<HTMLDivElement>(null);
  // Native media events don't bubble, so the panel listens in the capture phase.
  useEffect(() => {
    const element = panel.current;
    if (!isOpen || !element) {
      return;
    }
    const pauseOthers = (event: Event) => {
      const playing = event.target instanceof HTMLElement ? event.target.dataset.videoId : undefined;
      if (playing) {
        latestPress.current = playing;
      }
      element.querySelectorAll('video').forEach((video) => {
        if (video !== event.target) {
          video.pause();
        }
      });
    };
    element.addEventListener('play', pauseOthers, true);
    return () => element.removeEventListener('play', pauseOthers, true);
  }, [isOpen]);
  // Closing drops the list and its players, so nothing plays out of sight; opening asks afresh.
  const toggle = useCallback(() => {
    if (isOpen) {
      setList(null);
    }
    setIsOpen(!isOpen);
  }, [isOpen]);
  // A signed-in visitor whose token didn't come asks for it again; the list follows once it does.
  const retryViewer = !viewer.ready && viewer.failed ? viewer.retry : null;
  const tryAgain = useCallback(() => {
    if (retryViewer) {
      retryViewer();
      return;
    }
    setList(null);
    setRound((before) => before + 1);
  }, [retryViewer]);

  const resolveState = (): ListState => {
    if (retryViewer) {
      return { kind: 'failed' };
    }
    return list && list.key === viewerKey ? list.state : { kind: 'asking' };
  };
  const state = resolveState();
  const renderPanel = () => {
    if (state.kind === 'failed') {
      return (
        <Box sx={messageRowSx}>
          <Typography variant="body2" component="p" role="status" sx={mutedSx}>
            {t('videos.failed')}
          </Typography>
          <Button variant="outlined" onClick={tryAgain} sx={actionSx}>
            {t('videos.retry')}
          </Button>
        </Box>
      );
    }
    if (state.kind === 'loaded' && state.videos.length === 0) {
      return (
        <Typography variant="body2" component="p" role="status" sx={mutedSx}>
          {t('videos.empty')}
        </Typography>
      );
    }
    if (state.kind === 'loaded') {
      // Only a list the server cut short says so. One shorter for another reason (this visitor's blocks) does not.
      const isCut = state.reachedCap && state.videos.length < count;
      return (
        <>
          {isCut ? (
            <Typography variant="body2" component="p" sx={mutedSx}>
              {t('videos.shownOfTotal', { shown: state.videos.length, total: count })}
            </Typography>
          ) : null}
          <Box component="ul" sx={gridSx}>
            {state.videos.map((video) => (
              <ClimbVideoCard key={video.id} video={video} viewer={viewer} playOrder={playOrder} />
            ))}
          </Box>
        </>
      );
    }
    return (
      <>
        <Typography variant="body2" component="p" role="status" sx={mutedSx}>
          {t('videos.loading')}
        </Typography>
        <Box component="ul" sx={gridSx} aria-hidden>
          {Array.from({ length: Math.min(count, MOST_PLACEHOLDERS) }, (_, index) => (
            <Box component="li" key={index} sx={placeholderSx} />
          ))}
        </Box>
      </>
    );
  };
  return (
    <>
      <Button variant="outlined" aria-expanded={isOpen} aria-controls={panelId} onClick={toggle} sx={actionSx}>
        {isOpen ? t('videos.hide') : t('videos.watch', { count })}
      </Button>
      <Box id={panelId} ref={panel} hidden={!isOpen} aria-busy={isOpen && state.kind === 'asking'} sx={panelSx}>
        {isOpen ? renderPanel() : null}
      </Box>
    </>
  );
}

const actionSx = {
  minHeight: 44,
  alignSelf: 'flex-start',
  color: themeTokens.text.brandPrimary,
  borderColor: themeTokens.semantic.controlBorder,
};

const panelSx = {
  // The section lines its heading and buttons up at the start; the list takes the whole width for its columns.
  alignSelf: 'stretch',
  display: 'flex',
  flexDirection: 'column',
  gap: `${themeTokens.spacing[3]}px`,
  '&[hidden]': { display: 'none' },
};

const messageRowSx = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: `${themeTokens.spacing[3]}px`,
};

const mutedSx = { m: 0, color: 'var(--neutral-500)' };

const gridSx = {
  listStyle: 'none',
  m: 0,
  p: 0,
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
  gap: `${themeTokens.spacing[4]}px ${themeTokens.spacing[3]}px`,
};

const placeholderSx = {
  aspectRatio: '9 / 16',
  borderRadius: `${themeTokens.borderRadius.lg}px`,
  backgroundColor: themeTokens.neutral[100],
};
