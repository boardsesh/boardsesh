import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import type { ReviewClip } from '../../lib/attempts/review';
import { turnKey, type TurnBreak } from '../../lib/attempts/turns';
import type { Archive } from '../../lib/attempts/use-archive';
import { turnCopyTask, turnScanTask } from '../../lib/long-tasks/adapters/find-tries';
import { screenTaskRecord } from '../../lib/long-tasks/screen-task';
import { AlwaysDark } from '../../providers/theme-provider';
import { FeedPage } from '../video-player/FeedPage';
import { useIdlePlayback } from '../video-player/use-idle-playback';
import type { UnderFinger } from '../video-player/use-study';
import FindTriesPage from './FindTriesPage';
import { useTurnParts } from './TurnTools';
import { useTurnCuts } from './use-turn-cuts';

// Find tries, without a video and without the phone looking for breaks: a spray wall photo and three tries.

const noop = () => {};
const PORTRAIT = { width: 1080, height: 1920 };
const SECONDS = 90;
const TWO_BREAKS: readonly TurnBreak[] = [
  { before: 24_000, at: 29_000, after: 34_000 },
  { before: 55_000, at: 60_000, after: 65_000 },
];
const NONE: readonly TurnBreak[] = [];
const FIRST: ReadonlySet<string> = new Set([turnKey({ startMs: 0, endMs: 29_000 })]);
const NOT_YET: ReadonlySet<string> = new Set();

const CLIP = { id: 'story', durationMs: SECONDS * 1000, link: 'story' } as unknown as ReviewClip;

type TurnsProps = StoryRenderControls & {
  suggestions: readonly TurnBreak[];
  added?: ReadonlySet<string>;
  error?: 'cooling' | 'failed';
};

function Turns({ suggestions, added = NOT_YET, error, onReady, onError }: TurnsProps) {
  const photos = useStoryPhotos(onError);
  const cuts = useTurnCuts({ durationMs: SECONDS * 1000, suggestions, added });
  const { kept } = cuts;
  const opening = useMemo(() => ({ at: cuts.openingAt, rate: 1 }), [cuts.openingAt]);
  const idle = useIdlePlayback(kept ? kept.end - kept.start : SECONDS, opening);
  const playback = useMemo(() => ({ ...idle, ready: true }), [idle]);
  const finger = useRef<UnderFinger | null>(null);
  const page = useTurnParts({
    cuts,
    error,
    hasAdded: added.size > 0,
    hasFailed: false,
    canSplit: true,
    onSplit: () => cuts.split(12),
    onRetry: noop,
    onCopy: noop,
    onBack: noop,
    onReview: noop,
  });
  if (!photos) {
    return null;
  }
  return (
    <AlwaysDark>
      <FeedPage
        {...page}
        size={PORTRAIT}
        still={null}
        playback={playback}
        finger={finger}
        notice={null}
        hasControls
        isActive
      >
        <StoryFootage photos={photos} shot={1} onDisplay={onReady} onError={onError} />
      </FeedPage>
    </AlwaysDark>
  );
}

/** The page with the `long-tasks` flag on: a video that is looked through, or its clips on their way. */
function Wait({ added, onReady, onError }: StoryRenderControls & { added?: number }) {
  const { t } = useTranslation('common');
  const photos = useStoryPhotos(onError);
  const archive = useMemo(
    () => photos && ({ current: () => true, links: { stills: { get: async () => photos[1] } } } as unknown as Archive),
    [photos],
  );
  const isCopying = added !== undefined;
  const record = useMemo(() => {
    const clip = { owner: 'story', clipId: CLIP.id };
    const task = isCopying
      ? turnCopyTask({ ...clip, added, total: 3 })
      : turnScanTask({ ...clip, now: 'reading', stop: noop, retry: noop });
    return screenTaskRecord(task, 'story', { createdAt: 0, updatedAt: 0 });
  }, [added, isCopying]);
  useEffect(() => {
    if (archive) {
      onReady();
    }
  }, [archive, onReady]);
  const heading = isCopying ? t('longTasks.addingClips') : t('longTasks.findingTries');
  return archive ? (
    <FindTriesPage archive={archive} clip={CLIP} record={record} heading={heading} onCancel={noop} />
  ) : null;
}

const turns = (name: string, props: Omit<TurnsProps, 'onReady' | 'onError'>): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <Turns {...controls} {...props} />,
});

const stories: StoryModule = {
  title: 'Beta videos / Find tries',
  stories: {
    found: turns('Two breaks found', { suggestions: TWO_BREAKS }),
    added: turns('The first clip is in review', { suggestions: TWO_BREAKS, added: FIRST }),
    none: turns('No break found', { suggestions: NONE }),
    looking: {
      name: 'Looking for breaks',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Wait {...controls} />,
    },
    adding: {
      name: 'Adding the clips',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Wait {...controls} added={1} />,
    },
    failed: turns('Could not look', { suggestions: NONE, error: 'failed' }),
  },
};
export default stories;
