import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LEFT_HAND_FIRST, yourVideos } from '../../dev/fixtures/your-videos';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { AlwaysDark } from '../../providers/theme-provider';
import { useIdlePlayback } from '../video-player/use-idle-playback';
import { PrivatePlayerView } from './PrivatePlayerView';
import type { Outcome } from './your-video';

// The one player for a climber's own videos (3.0): mock-ups. A spray wall photo stands in for the footage.

const noop = () => {};
const PORTRAIT = { width: 1080, height: 1920 };

type PlayerProps = StoryRenderControls & {
  isSorting?: boolean;
  /** Undefined for one that nobody answered yet. */
  answer?: Outcome;
  hasClimb?: boolean;
  isPaused?: boolean;
};

function Player({
  isSorting = false,
  answer: given,
  hasClimb = true,
  isPaused = false,
  onReady,
  onError,
}: PlayerProps) {
  const { t, i18n } = useTranslation('video');
  const photos = useStoryPhotos(onError);
  const [fixture] = useState(() => yourVideos(t, i18n.language));
  const [answer, setAnswer] = useState<Outcome | null>(given ?? null);
  const [opening] = useState({ at: 7, rate: 1 });
  const idle = useIdlePlayback(13, opening);
  const playback = useMemo(
    () => ({
      ...idle,
      ready: true,
      view: { ...idle.view, phase: isPaused ? ('paused' as const) : ('running' as const) },
    }),
    [idle, isPaused],
  );
  const [isOn, setOn] = useState(false);
  const undo = useCallback(() => setAnswer(null), []);
  const sorting = useMemo(
    () => ({
      step: { index: 4, total: 16 },
      answer,
      guess: hasClimb ? ('send' as const) : null,
      onAnswer: setAnswer,
      onUndo: undo,
    }),
    [answer, hasClimb, undo],
  );
  if (!photos) {
    return null;
  }
  const sortingLine = hasClimb ? fixture.lines.sorting : fixture.lines.noClimb;
  const item = (label: string, more = {}) => ({ label, onSelect: noop, ...more });
  const remove = item(t('bulk.removeAction'), { destructive: true, dividerBefore: true });
  const menu = isSorting
    ? [item(hasClimb ? t('yours.change') : t('share.title')), remove]
    : [
        item(t('yours.shareInstagram')),
        item(t('compare.title')),
        item(t('yours.trimCrop')),
        item(t('yours.change')),
        item(t('yours.markAttempt')),
        item(t('copy.keep')),
        remove,
      ];
  return (
    <AlwaysDark>
      <PrivatePlayerView
        climb={hasClimb ? LEFT_HAND_FIRST : null}
        line={isSorting ? sortingLine : fixture.lines.own}
        note={isSorting ? null : t('post.onlyYou')}
        size={PORTRAIT}
        playback={playback}
        sound={{ isOn, onToggle: () => setOn((was) => !was) }}
        menu={menu}
        sorting={isSorting ? sorting : null}
        onPost={isSorting ? null : noop}
        onClimb={noop}
        onClose={noop}
      >
        <StoryFootage photos={photos} shot={1} onDisplay={onReady} onError={onError} />
      </PrivatePlayerView>
    </AlwaysDark>
  );
}

const player = (name: string, props: Omit<PlayerProps, 'onReady' | 'onError'> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <Player {...controls} {...props} />,
});

const stories: StoryModule = {
  title: 'Beta videos / Your own video',
  stories: {
    sorting: player('Sorting: the logbook has a guess', { isSorting: true }),
    answered: player('Sorting: answered', { isSorting: true, answer: 'send' }),
    noClimb: player('Sorting: no climb yet', { isSorting: true, hasClimb: false }),
    own: player('A send that isn’t posted'),
    ownPaused: player('A send, paused', { isPaused: true }),
  },
};
export default stories;
