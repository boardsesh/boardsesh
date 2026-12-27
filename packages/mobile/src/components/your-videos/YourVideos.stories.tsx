import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LEFT_HAND_FIRST, yourVideos } from '../../dev/fixtures/your-videos';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryFootage, storyPhotoOf } from '../../dev/stories/StoryFootage';
import { useStoryArtReadiness } from '../../dev/stories/StoryPage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import type { Attempt } from '../../lib/attempts/types';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { ClimbGrade } from './ClimbGrade';
import { EVERYTHING, fitsFilter, isFiltered, type LibraryFilter } from './library-filter';
import { LibraryMessages } from './LibraryMessages';
import type { PostedElsewhere } from './PostedElsewhereRow';
import { leftOut, selectionActions, selectionNote, sendsToPost, type SelectionFacts } from './selection-actions';
import { selectionMenu } from './selection-menu';
import type { SortedVideo } from './your-video';
import { YourVideosView } from './YourVideosView';

// The real screen without a library behind it. Spray wall photos stand in for the stills of the videos.

const noop = () => {};
const SHOTS = ['missing', 'older', 'oldest', 'send', 'try', 'try-2', 'long', 'posted'];
const shotOf = (id: string) => Math.max(0, SHOTS.indexOf(id));
const isPosted = ({ postId }: Attempt) => postId !== null;
const FACTS: SelectionFacts = { canCompare: true, canWatch: true, canDraw: true, isSyncing: false, isPosted };
const NO_EXTENT = { count: 0, angles: [] };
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
  /** The last pages had nothing to show, and there are others. */
  hasMore?: boolean;
  /** Nothing on the log they came from, but there is on its climb. */
  isAnyOnClimb?: boolean;
};

/** The saved video behind a row, so that the menu and Post follow the real rules. */
const clipOf = ({ id, climb, outcome, seconds, state }: SortedVideo, index: number): Attempt => ({
  id,
  boardName: climb.boardName,
  climbUuid: climb.name,
  climbName: climb.name,
  layoutId: 1,
  angle: climb.angle ?? 40,
  isMirror: false,
  sessionId: null,
  tickUuid: null,
  outcome,
  // Newest first, as they are listed.
  recordedAt: -index,
  attemptNumber: 1,
  durationMs: seconds * 1000,
  startMs: 0,
  endMs: seconds * 1000,
  coverMs: 0,
  bytes: 1,
  width: 720,
  height: 1280,
  postId: state === 'posted' ? id : null,
  link: state === 'missing' ? 'unmatched' : 'here',
  local: state !== 'missing',
  cloud: false,
});
const gradeOf = ({ climb }: SortedVideo) => <ClimbGrade climb={climb} />;

function Page({
  isOneClimb = false,
  selecting = null,
  toSort = 0,
  isShort = false,
  filtered,
  hasMessages = false,
  isEmpty = false,
  hasMore = false,
  isAnyOnClimb = false,
  onReady,
  onError,
}: PageProps) {
  const { t, i18n } = useTranslation('video');
  const photos = useStoryPhotos(onError);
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
  // The first day is always on the screen, so its photos are the ones to wait for.
  const [stills] = useState(() => (days[0]?.videos ?? []).map(({ id }) => String(storyPhotoOf(shotOf(id)))));
  const onStill = useStoryArtReadiness(stills, onReady);
  const stillOf = useCallback(
    ({ id }: SortedVideo) => (
      <StoryFootage photos={photos ?? []} shot={shotOf(id)} isRounded onDisplay={onStill} onError={onError} />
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
  const chosen = every
    .flatMap(({ videos }) => videos)
    .map(clipOf)
    .filter(({ id }) => selected?.has(id));
  const { sends, isNewestOnly } = sendsToPost(
    chosen,
    (clip) => clip.outcome === 'send' && !isPosted(clip) && clip.local,
  );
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
      extent={isEmpty ? NO_EXTENT : { count, angles: isShort || isOneClimb ? [40] : [40, 45] }}
      filter={filter}
      hasLog={!!filtered?.isThisLog}
      isAnyOnClimb={!isEmpty || isAnyOnClimb}
      onFilter={setFilter}
      selected={selected}
      selection={
        selected && {
          number: selected.size,
          posts: sends.length,
          note: selectionNote(t, leftOut(chosen, isPosted), isNewestOnly),
          menu: selectionMenu(t, selectionActions(chosen, FACTS), noop),
        }
      }
      onPost={noop}
      add={[
        ...(isOneClimb ? [item(t('attempts.record'), 'video')] : []),
        item(t('attempts.import'), 'photo.on.rectangle'),
      ]}
      isBusy={false}
      rest={hasMore ? 'more' : 'all'}
      onEndReached={noop}
      onShowMore={noop}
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
    filteredMore: page('A filter with nothing so far', { filtered: { show: 'posted', angle: 45 }, hasMore: true }),
    listMore: page('A list that goes on when they ask', { isShort: true, hasMore: true }),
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
    fromLog: page('One climb, from a log', { isOneClimb: true, isShort: true, filtered: { isThisLog: true } }),
    logEmpty: page('A log without videos', {
      isOneClimb: true,
      isEmpty: true,
      isAnyOnClimb: true,
      filtered: { isThisLog: true },
    }),
    selectTwice: page('Select, two videos of one send', { selecting: ['send', 'send-2'] }),
    narrow: narrow('All climbs at 375 points', { toSort: 5 }),
    narrowSelect: narrow('Select at 375 points', { selecting: ['send', 'try', 'long', 'posted'] }),
  },
};
export default stories;
