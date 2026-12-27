import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LEFT_HAND_FIRST, yourVideos } from '../../dev/fixtures/your-videos';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import { useStoryArtReadiness } from '../../dev/stories/StoryPage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { ClimbGrade } from './ClimbGrade';
import { EVERYTHING, fitsFilter, isFiltered, type LibraryFilter } from './library-filter';
import { LibraryMessages } from './LibraryMessages';
import type { PostedElsewhere } from './PostedElsewhereRow';
import type { SortedVideo } from './your-video';
import { YourVideosView } from './YourVideosView';

// The real screen without a library behind it. Spray wall photos stand in for the stills of the videos.

const noop = () => {};
const STILLS = ['0', '1', '2'];
const SHOTS = ['missing', 'older', 'oldest', 'send', 'try', 'try-2', 'long', 'posted'];
const NO_POSTS: readonly PostedElsewhere[] = [];

type PageProps = StoryRenderControls & {
  isOneClimb?: boolean;
  /** What is selected, or null while nothing is being selected. */
  selecting?: readonly string[] | null;
  toSort?: number;
  /** A short list on one angle has no filter. */
  isShort?: boolean;
  filtered?: Partial<LibraryFilter>;
  hasMessages?: boolean;
  isEmpty?: boolean;
};

const gradeOf = ({ climb }: SortedVideo) => <ClimbGrade climb={climb} />;

function Page({
  isOneClimb = false,
  selecting = null,
  toSort = 0,
  isShort = false,
  filtered,
  hasMessages = false,
  isEmpty = false,
  onReady,
  onError,
}: PageProps) {
  const { t, i18n } = useTranslation('video');
  const photos = useStoryPhotos(onError);
  const onStill = useStoryArtReadiness(STILLS, onReady);
  const fixture = useMemo(() => yourVideos(t, i18n.language), [t, i18n.language]);
  const [selected, setSelected] = useState(selecting && new Set(selecting));
  const [filter, setFilter] = useState<LibraryFilter>({ ...EVERYTHING, ...filtered });
  const every = useMemo(() => {
    const ofScope = isOneClimb ? fixture.ofOneClimb : fixture.days;
    return isEmpty ? [] : ofScope.slice(0, isShort ? 1 : undefined);
  }, [fixture, isOneClimb, isEmpty, isShort]);
  const days = useMemo(
    () =>
      every
        .map((day) => ({
          ...day,
          videos: day.videos.filter(
            (video) =>
              fitsFilter(filter, video) &&
              (filter.show !== 'posted' || video.state === 'posted') &&
              (filter.angle === null || video.climb.angle === filter.angle),
          ),
        }))
        .filter(({ videos }) => videos.length > 0),
    [every, filter],
  );
  const stillOf = useCallback(
    ({ id }: SortedVideo) => (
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
  const onSelect = useCallback(
    (id: string) =>
      setSelected((now) => {
        const next = new Set(now);
        if (!next.delete(id)) {
          next.add(id);
        }
        return next;
      }),
    [],
  );
  if (!photos) {
    return null;
  }
  const item = (label: string, systemIcon: string, more: Partial<CompareMenuAction> = {}): CompareMenuAction => ({
    label,
    systemIcon,
    onSelect: noop,
    ...more,
  });
  const chosen = every.flatMap(({ videos }) => videos.filter(({ id }) => selected?.has(id)));
  const sends = chosen.filter(({ outcome }) => outcome === 'send');
  const posted = sends.filter(({ state }) => state === 'posted').length;
  const attempts = chosen.length - sends.length;
  const note =
    sends.length === 0
      ? undefined
      : [
          attempts > 0 && t('yours.staysPrivate', { count: attempts }),
          posted > 0 && t('yours.isPosted', { count: posted }),
        ]
          .filter(Boolean)
          .join(' · ') || undefined;
  const count = isShort ? 3 : 24;
  return (
    <YourVideosView
      climb={
        isOneClimb
          ? { name: LEFT_HAND_FIRST.name, grade: <ClimbGrade climb={LEFT_HAND_FIRST} variant="title2" /> }
          : null
      }
      toSort={toSort}
      onSort={noop}
      days={days}
      postedElsewhere={NO_POSTS}
      onOpenPosted={noop}
      extent={{ count: isEmpty ? 0 : count, angles: isShort || isOneClimb ? [40] : [40, 45] }}
      filter={filter}
      hasLog={isOneClimb}
      onFilter={setFilter}
      selected={selected}
      selection={
        selected && {
          number: selected.size,
          posts: sends.length - posted,
          note,
          menu:
            chosen.length === 0
              ? []
              : [
                  item(t('log.change'), 'book'),
                  item(t('attempts.move'), 'arrow.triangle.2.circlepath'),
                  item(t('copy.keep'), 'square.and.arrow.down', { dividerBefore: true }),
                  item(t('storage.remove'), 'trash', { destructive: true, dividerBefore: true }),
                ],
        }
      }
      onPost={noop}
      add={[
        ...(isOneClimb ? [item(t('attempts.record'), 'video')] : []),
        item(t('attempts.import'), 'photo.on.rectangle'),
      ]}
      isBusy={false}
      rest="all"
      onEndReached={noop}
      onRetry={noop}
      onImport={noop}
      messages={
        hasMessages ? (
          <LibraryMessages
            problem={t('attempts.importPartial', { saved: 3, total: 4 })}
            notice={t('linking.copied', { count: 2 })}
            cloud={{ fraction: 0.4, stop: noop }}
            getting={null}
            isBusy
          />
        ) : null
      }
      stillOf={stillOf}
      gradeOf={gradeOf}
      onOpen={noop}
      onSelect={onSelect}
      onClose={noop}
      onStartSelecting={() => setSelected(new Set())}
      onStopSelecting={() => setSelected(null)}
    />
  );
}

type Shown = Omit<PageProps, 'onReady' | 'onError'>;
/** Without a row there is no still to wait for. */
const hasStills = ({ isEmpty, filtered }: Shown) => !isEmpty && !isFiltered({ ...EVERYTHING, ...filtered });
const page = (name: string, props: Shown = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  ...(hasStills(props) ? { readiness: 'explicit' as const } : {}),
  render: (controls) => <Page {...controls} {...props} />,
});
const narrow = (name: string, props: Shown = {}): ComponentStory => ({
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
    all: page('All climbs'),
    toSort: page('All climbs, with videos to sort', { toSort: 5 }),
    short: page('All climbs, too few for a filter', { isShort: true }),
    filtered: page('All climbs, sends only', { filtered: { show: 'sends' } }),
    filteredEmpty: page('A filter that nothing passes', { filtered: { show: 'posted', angle: 45 } }),
    messages: page('What came of an import', { hasMessages: true }),
    climb: page('One climb', { isOneClimb: true }),
    climbShort: page('One climb, too few for a filter', { isOneClimb: true, isShort: true }),
    selectNone: page('Select, nothing yet', { selecting: [] }),
    selectSend: page('Select, one send', { selecting: ['send'] }),
    selectTries: page('Select, two attempts', { selecting: ['try', 'older'] }),
    selectMixed: page('Select, sends, an attempt and a posted one', { selecting: ['send', 'try', 'long', 'posted'] }),
    selectPosted: page('Select, nothing to post', { selecting: ['posted'] }),
    climbSelectSend: page('One climb, one send selected', { isOneClimb: true, selecting: ['send'] }),
    climbSelectTries: page('One climb, two attempts selected', { isOneClimb: true, selecting: ['try', 'try-2'] }),
    climbSelectMixed: page('One climb, a send and an attempt', { isOneClimb: true, selecting: ['send', 'try'] }),
    empty: page('No videos yet', { isEmpty: true }),
    emptyToSort: page('Only videos to sort', { isEmpty: true, toSort: 5 }),
    climbEmpty: page('One climb without videos', { isOneClimb: true, isEmpty: true }),
    narrow: narrow('All climbs at 375 points', { toSort: 5 }),
    narrowSelect: narrow('Select at 375 points', { selecting: ['send', 'try', 'long', 'posted'] }),
  },
};
export default stories;
