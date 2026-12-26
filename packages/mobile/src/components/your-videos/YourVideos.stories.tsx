import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LEFT_HAND_FIRST, yourVideos } from '../../dev/fixtures/your-videos';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import { useStoryArtReadiness } from '../../dev/stories/StoryPage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { InsetGroupedList } from '../InsetGroupedList';
import { NoticeRow } from './NoticeRow';
import type { Outcome, SortedVideo, VideoFilter } from './your-video';
import { YourVideosView, type YourVideosViewProps } from './YourVideosView';

// Your videos (3.0): mock-ups to pick from. Spray wall photos stand in for the stills of the videos.

const noop = () => {};
const STILLS = ['0', '1', '2'];
const SHOTS = ['sort-unknown', 'sort-guess', 'sort-try', 'sort-lit', 'send', 'try', 'try-2', 'long', 'posted', 'older'];

type PageProps = StoryRenderControls & {
  answers?: YourVideosViewProps['answers'];
  isOneClimb?: boolean;
  /** What the climber tapped before the picture. */
  answered?: Readonly<Record<string, Outcome>>;
  selecting?: readonly string[] | null;
  hasNotices?: boolean;
  isEmpty?: boolean;
};

const NOTHING: Readonly<Record<string, Outcome>> = {};
const passes = (filter: VideoFilter, { outcome, state }: SortedVideo) =>
  ({ all: true, sends: outcome === 'send', attempts: outcome === 'try', posted: state === 'posted' })[filter];

function Page({
  answers = 'round',
  isOneClimb = false,
  answered = NOTHING,
  selecting = null,
  hasNotices = false,
  isEmpty = false,
  onReady,
  onError,
}: PageProps) {
  const { t, i18n } = useTranslation('video');
  const photos = useStoryPhotos(onError);
  const onStill = useStoryArtReadiness(STILLS, onReady);
  const fixture = useMemo(() => yourVideos(t, i18n.language), [t, i18n.language]);
  const [given, setGiven] = useState(answered);
  const [selected, setSelected] = useState(selecting);
  const [filter, setFilter] = useState<VideoFilter>('all');
  const toSort = useMemo(
    () => fixture.toSort.map((video) => ({ ...video, answer: given[video.id] ?? null })),
    [fixture, given],
  );
  const days = useMemo(() => {
    const shown = isOneClimb ? fixture.ofOneClimb : fixture.days;
    return shown
      .map((day) => ({ ...day, videos: day.videos.filter((video) => passes(filter, video)) }))
      .filter(({ videos }) => videos.length > 0);
  }, [fixture, isOneClimb, filter]);

  const stillOf = useCallback(
    (id: string) => (
      <StoryFootage
        photos={photos ?? []}
        shot={Math.max(0, SHOTS.indexOf(id))}
        isRounded
        onDisplay={onStill}
        onError={onError}
      />
    ),
    [photos, onStill, onError],
  );
  const menuOf = useCallback(
    ({ outcome, state }: SortedVideo) => {
      const isSend = outcome === 'send';
      const item = (label: string, systemIcon: string, more = {}) => ({ label, systemIcon, onSelect: noop, ...more });
      return [
        ...(isSend && state !== 'posted' ? [item(t('post.post'), 'arrow.up.circle')] : []),
        item(t('yours.shareInstagram'), 'square.and.arrow.up'),
        item(t('compare.title'), 'square.split.2x1', { dividerBefore: true }),
        item(t('yours.trimCrop'), 'crop'),
        item(t('yours.change'), 'arrow.triangle.2.circlepath'),
        item(isSend ? t('yours.markAttempt') : t('yours.markSend'), isSend ? 'xmark.circle' : 'checkmark.circle'),
        item(t('copy.keep'), 'square.and.arrow.down'),
        item(t('bulk.removeAction'), 'trash', { destructive: true, dividerBefore: true }),
      ];
    },
    [t],
  );
  const onSelect = useCallback(
    (id: string) =>
      setSelected((now) => (now?.includes(id) ? now.filter((other) => other !== id) : [...(now ?? []), id])),
    [],
  );
  if (!photos) {
    return null;
  }
  const notices = (
    <InsetGroupedList>
      <NoticeRow
        icon={null}
        title={t('bulk.importing', { index: 3, total: 12 })}
        detail={t('bulk.arriving.keepsGoing')}
        action={{ label: t('bulk.arriving.stop'), onPress: noop }}
      />
      <NoticeRow
        icon="photo"
        title={t('linked.missing', { count: 48 })}
        action={{ label: t('linked.findMany'), onPress: noop }}
      />
    </InsetGroupedList>
  );
  return (
    <YourVideosView
      climb={isOneClimb ? LEFT_HAND_FIRST : null}
      toSort={isOneClimb || isEmpty ? [] : toSort}
      days={isEmpty ? [] : days}
      filter={filter}
      onFilter={setFilter}
      notices={hasNotices ? notices : null}
      selected={selected}
      selectionMenu={[
        { label: t('yours.change'), onSelect: noop },
        { label: t('copy.keep'), onSelect: noop },
        { label: t('bulk.removeAction'), destructive: true, onSelect: noop },
      ]}
      answers={answers}
      stillOf={stillOf}
      menuOf={menuOf}
      onOpen={noop}
      onPickClimb={noop}
      onConfirmClimb={noop}
      onAnswer={(id, outcome) => setGiven((now) => ({ ...now, [id]: outcome }))}
      onSelect={onSelect}
      onLog={noop}
      onFilm={noop}
      onImport={noop}
      onClose={noop}
      onStartSelecting={() => setSelected([])}
      onStopSelecting={() => setSelected(null)}
      onUndo={() => setGiven(NOTHING)}
      onSave={noop}
      onPost={noop}
    />
  );
}

const page = (name: string, props: Omit<PageProps, 'onReady' | 'onError'> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <Page {...controls} {...props} />,
});
const narrow = (name: string, props: Omit<PageProps, 'onReady' | 'onError'> = {}): ComponentStory => ({
  ...page(name, props),
  render: (controls) => (
    <NarrowPhone>
      <Page {...controls} {...props} />
    </NarrowPhone>
  ),
});

const stories: StoryModule = {
  title: 'Beta videos / Your videos',
  stories: {
    a: page('A: everything, two round answers on a row'),
    b: page('B: everything, answers with words under a row', { answers: 'labelled' }),
    answered: page('A: two answered, ready to save', { answered: { 'sort-guess': 'send', 'sort-try': 'try' } }),
    answeredB: page('B: two answered, ready to save', {
      answers: 'labelled',
      answered: { 'sort-guess': 'send', 'sort-try': 'try' },
    }),
    climb: page('One climb', { isOneClimb: true }),
    select: page('Select', { selecting: ['send', 'try', 'long', 'posted'] }),
    notices: page('An import and videos to find', { hasNotices: true }),
    empty: {
      name: 'No videos yet',
      layout: 'fullscreen',
      render: (controls) => <Page {...controls} isEmpty />,
    },
    narrowA: narrow('A at 375 points'),
    narrowB: narrow('B at 375 points', { answers: 'labelled' }),
    narrowSelect: narrow('Select at 375 points', { selecting: ['send', 'try', 'long', 'posted'] }),
  },
};
export default stories;
