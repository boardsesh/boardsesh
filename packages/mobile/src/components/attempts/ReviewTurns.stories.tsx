import { useMemo, useRef } from 'react';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { turnKey, type TurnBreak } from '../../lib/attempts/turns';
import { AlwaysDark } from '../../providers/theme-provider';
import { FeedPage } from '../video-player/FeedPage';
import { useIdlePlayback } from '../video-player/use-idle-playback';
import type { UnderFinger } from '../video-player/use-study';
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
    failed: turns('Could not look', { suggestions: NONE, error: 'failed' }),
  },
};
export default stories;
