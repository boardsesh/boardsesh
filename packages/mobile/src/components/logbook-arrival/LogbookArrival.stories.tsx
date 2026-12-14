import { useCallback, useMemo } from 'react';
import type { LogbookArrival } from '@boardsesh/graphql/operations';
import {
  ARRIVAL_STORY,
  ARRIVAL_STORY_HARDEST,
  ARRIVAL_STORY_NO_GO_TO,
  ARRIVAL_STORY_NOW,
} from '../../dev/fixtures/logbook-arrival';
import { STORY_BOARD } from '../../dev/fixtures/climbs';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { nowMs } from '../../lib/clock';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { buildArrivalReplay, type ArrivalReplayPage } from '../../lib/logbook-import/arrival-replay-model';
import { HomeLogbookImportCardView } from './HomeLogbookImportCardView';
import { LogbookArrivalView, type LogbookArrivalStatus } from './LogbookArrivalView';

const noop = () => {};
const MINUTE_MS = 60 * 1000;
const THUMB_BOARD = {
  boardType: STORY_BOARD.boardType,
  layoutId: STORY_BOARD.layoutId,
  sizeId: STORY_BOARD.sizeId,
  setIds: STORY_BOARD.setIds,
};

function useArtReady({ onReady, onError }: StoryRenderControls) {
  return useCallback(
    (readiness: BoardArtReadiness) => {
      if (readiness === 'ready') {
        onReady();
      }
      if (readiness === 'failed') {
        onError(new Error('Story board art failed to render'));
      }
    },
    [onReady, onError],
  );
}

function CopyingStory({ controls, minutesAgo }: { controls: StoryRenderControls; minutesAgo: number }) {
  const onArtReadinessChange = useArtReady(controls);
  return (
    <HomeLogbookImportCardView
      kind="copying"
      brand="Kilter"
      board={THUMB_BOARD}
      ago={formatRelativeTime(new Date(nowMs() - minutesAgo * MINUTE_MS).toISOString())}
      stale={minutesAgo >= 24 * 60}
      animate={false}
      onArtReadinessChange={onArtReadinessChange}
    />
  );
}

function ReplayStory({
  controls,
  arrival = ARRIVAL_STORY,
  kind,
  status = 'ready',
}: {
  controls: StoryRenderControls;
  arrival?: LogbookArrival;
  kind?: ArrivalReplayPage['kind'];
  status?: LogbookArrivalStatus;
}) {
  const onArtReadinessChange = useArtReady(controls);
  const pages = useMemo(
    () => buildArrivalReplay({ arrival, boardName: 'kilter', gradeFormat: 'v-grade', nowMs: ARRIVAL_STORY_NOW }),
    [arrival],
  );
  const pageIndex = Math.max(
    0,
    pages.findIndex((page) => page.kind === kind),
  );
  return (
    <LogbookArrivalView
      status={status}
      boardType="kilter"
      brand="Kilter"
      pages={pages}
      pageIndex={pageIndex}
      animate={false}
      onClose={noop}
      onNext={noop}
      onRetry={noop}
      onArtReadinessChange={onArtReadinessChange}
    />
  );
}

const stories: StoryModule = {
  title: 'Logbook arrival',
  stories: {
    homeCopying: {
      name: 'Home card: copying',
      readiness: 'explicit',
      render: (controls) => <CopyingStory controls={controls} minutesAgo={4} />,
    },
    homeQueuedLong: {
      name: 'Home card: queued over a day',
      readiness: 'explicit',
      render: (controls) => <CopyingStory controls={controls} minutesAgo={26 * 60} />,
    },
    homeLanded: {
      name: 'Home card: landed',
      render: () => (
        <HomeLogbookImportCardView
          kind="done"
          brand="Kilter"
          boardType="kilter"
          frostClimb={ARRIVAL_STORY_HARDEST}
          count={238}
          unit="sends"
          since={ARRIVAL_STORY.firstClimbedAt ?? null}
          onPress={noop}
        />
      ),
    },
    replayCount: {
      name: 'Replay 1: the count',
      layout: 'fullscreen',
      render: (controls) => <ReplayStory controls={controls} kind="count" />,
    },
    replayHardest: {
      name: 'Replay 2: hardest send',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ReplayStory controls={controls} kind="hardest" />,
    },
    replayPyramid: {
      name: 'Replay 3: pyramid',
      layout: 'fullscreen',
      render: (controls) => <ReplayStory controls={controls} kind="pyramid" />,
    },
    replayGoTo: {
      name: 'Replay 4: go-to climb',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ReplayStory controls={controls} kind="goTo" />,
    },
    replayFlashes: {
      name: 'Replay 4: flashes (no go-to climb)',
      layout: 'fullscreen',
      render: (controls) => <ReplayStory controls={controls} arrival={ARRIVAL_STORY_NO_GO_TO} kind="flashes" />,
    },
    replayLoadFailed: {
      name: 'Replay: could not load',
      layout: 'fullscreen',
      render: (controls) => <ReplayStory controls={controls} status="error" />,
    },
  },
};

export default stories;
