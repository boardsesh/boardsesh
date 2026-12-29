import { formatTickAbsoluteTime } from '@boardsesh/profile-stats';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LEFT_HAND_FIRST, yourVideos } from '../../dev/fixtures/your-videos';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryFootage, storyPhotoOf } from '../../dev/stories/StoryFootage';
import { useStoryArtReadiness } from '../../dev/stories/StoryPage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import type { Attempt } from '../../lib/attempts/types';
import type { PostingNow } from '../../lib/video-post/posting-now';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { CloudLineView } from '../attempts/CloudLine';
import type { CloudLineStage } from '../attempts/use-cloud-line';
import { ClimbGrade } from './ClimbGrade';
import type { RowOfVideo } from './CloudVideoRow';
import { EVERYTHING, fitsFilter, isFiltered, type LibraryFilter } from './library-filter';
import { LibraryMessages } from './LibraryMessages';
import type { PostedElsewhere } from './PostedElsewhereRow';
import { PostingRowView } from './PostingRow';
import { leftOut, selectionActions, selectionNote, sendsToPost, type SelectionFacts } from './selection-actions';
import { selectionMenu } from './selection-menu';
import type { SortedVideo } from './your-video';
import { VideoRow } from './VideoRow';
import { YourVideosView } from './YourVideosView';

// The real screen without a library behind it. Spray wall photos stand in for the stills of the videos.

const noop = () => {};
const SHOTS = ['missing', 'older', 'oldest', 'send', 'try', 'try-2', 'long', 'posted'];
const shotOf = (id: string) => Math.max(0, SHOTS.indexOf(id));
const isPosted = ({ postId }: Attempt) => postId !== null;
const FACTS: SelectionFacts = { canCompare: true, canDraw: true, isSyncing: false, isPosted };
const NO_EXTENT = { count: 0, angles: [] };
const POSTING: PostingNow = {
  line: 'posting',
  number: 2,
  total: 3,
  onTheirWay: 2,
  failed: 0,
  preparing: 0,
  waiting: 0,
  percent: 51,
};
/** As the session screens say it without a name. The fixture has its videos on that day. */
const sessionDay = () => formatTickAbsoluteTime('2026-11-17T12:00:00Z', 'MMM D, YYYY');
const NO_POSTS: readonly PostedElsewhere[] = [];

type CloudWord = 'inCloud' | 'next' | 'paused' | 'notHere' | number;
type CloudScene = { stage: CloudLineStage; rows: Readonly<Record<string, CloudWord>> };
const ONLY_THERE: CloudScene = {
  stage: { kind: 'idle', count: 4 },
  rows: { send: 'inCloud', long: 'inCloud', older: 'inCloud', oldest: 'inCloud' },
};
const SOME: CloudScene = { ...ONLY_THERE, stage: { kind: 'idle', count: null } };
const LOOKING: CloudScene = {
  stage: { kind: 'running', hold: null, count: null },
  rows: { try: 42, long: 8, older: 'next' },
};
const COMING: CloudScene = {
  stage: { kind: 'running', hold: null, count: { number: 2, total: 4 } },
  rows: { try: 42, long: 8, older: 'next' },
};
const PAUSED: CloudScene = {
  stage: { kind: 'running', hold: 'data', count: { number: 2, total: 4 } },
  rows: { try: 'paused', long: 'paused', older: 'paused' },
};
const NO_SIGNAL: CloudScene = {
  ...PAUSED,
  stage: { kind: 'running', hold: 'offline', count: { number: 2, total: 4 } },
};
const FULL: CloudScene = {
  stage: { kind: 'failed', count: 3, isFull: true },
  rows: { try: 'notHere', long: 'notHere', older: 'notHere' },
};
/** Posted, and then only in iCloud. The long name leaves the least room for its grade. */
const POSTED: CloudScene = {
  stage: { kind: 'running', hold: 'data', count: { number: 1, total: 3 } },
  rows: { send: 'inCloud', try: 42, long: 'paused' },
};

type PageProps = StoryRenderControls & {
  isOneClimb?: boolean;
  /** The videos of one evening. Without a name its day is the heading. */
  session?: { name?: string };
  /** What is selected, or null while nothing is being selected. */
  selecting?: readonly string[] | null;
  toSort?: number;
  /** How their posts are doing, while there are any. */
  posting?: PostingNow;
  /** A short list on one angle has no filter. */
  isShort?: boolean;
  filtered?: Partial<LibraryFilter>;
  hasMessages?: boolean;
  /** How the videos stand with iCloud. */
  cloud?: CloudScene;
  /** Videos that are posted too, besides the one that always is. */
  posted?: readonly string[];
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
  session,
  selecting = null,
  toSort = 0,
  posting,
  isShort = false,
  filtered,
  hasMessages = false,
  cloud,
  posted,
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
    return isEmpty ? [] : ofScope.slice(0, isShort || session ? 1 : undefined);
  }, [fixture, isOneClimb, session, isEmpty, isShort]);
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
  const rowOf = useCallback(
    (row: RowOfVideo) => {
      const word = cloud?.rows[row.video.id];
      const words = {
        inCloud: t('cloud.inCloud'),
        next: t('cloud.next'),
        paused: t('cloud.paused'),
        notHere: t('cloud.notHere'),
      };
      const said = typeof word === 'number' ? t('cloud.percent', { percent: word }) : word && words[word];
      const video = posted?.includes(row.video.id) ? { ...row.video, state: 'posted' as const } : row.video;
      return <VideoRow {...row} video={video} cloud={said ?? null} />;
    },
    [cloud, posted, t],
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
  const count = isShort || session ? 4 : 24;
  return (
    <YourVideosView
      climb={
        isOneClimb
          ? { name: LEFT_HAND_FIRST.name, grade: <ClimbGrade climb={LEFT_HAND_FIRST} variant="title2" /> }
          : null
      }
      session={session ? (session.name ?? sessionDay()) : null}
      toSort={toSort}
      onSort={noop}
      posting={posting && <PostingRowView posting={posting} onOpen={selected ? null : noop} />}
      cloudLine={cloud ? <CloudLineView stage={cloud.stage} onGet={noop} onCancel={noop} /> : null}
      days={days}
      rowOf={rowOf}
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
      importLabel={t('attempts.import')}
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
    posting: page('All climbs, while three are posting', { toSort: 5, posting: POSTING }),
    climbPosting: page('One climb, while three are posting', { isOneClimb: true, posting: POSTING }),
    short: page('All climbs, too few for a filter', { isShort: true }),
    filtered: page('All climbs, sends only', { filtered: { show: 'sends' } }),
    filteredEmpty: page('A filter that nothing passes', { filtered: { show: 'posted', angle: 45 } }),
    filteredMore: page('A filter with nothing so far', { filtered: { show: 'posted', angle: 45 }, hasMore: true }),
    listMore: page('A list that goes on when they ask', { isShort: true, hasMore: true }),
    messages: page('What came of an import', { hasMessages: true }),
    cloud: page('Some videos in iCloud', { cloud: ONLY_THERE }),
    cloudToSort: page('Some videos in iCloud, and some to sort', { cloud: ONLY_THERE, toSort: 5 }),
    cloudSome: page('Some videos in iCloud, not all counted', { cloud: SOME }),
    cloudLooking: page('Videos on their way, and still looking for more', { cloud: LOOKING }),
    cloudComing: page('Videos on their way from iCloud', { cloud: COMING }),
    cloudPaused: page('Paused on mobile data', { cloud: PAUSED }),
    cloudNoSignal: page('Paused without signal', { cloud: NO_SIGNAL }),
    cloudFull: page('Phone full', { cloud: FULL }),
    cloudAllIn: page('All videos in from iCloud'),
    cloudSelect: page('Select, while videos come in', { cloud: COMING, selecting: ['send', 'try'] }),
    cloudNarrow: narrow('Paused on mobile data at 375 points', { cloud: PAUSED }),
    cloudPosted: narrow('Posted and in iCloud at 375 points', { cloud: POSTED, posted: ['send', 'try', 'long'] }),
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
    session: narrow('One session', { session: {} }),
    sessionNamed: narrow('One session with a name, and videos to sort', {
      session: { name: 'Tuesday crew' },
      toSort: 5,
    }),
    sessionSelect: narrow('One session, two sends selected', { session: {}, selecting: ['send', 'long'] }),
    sessionEmpty: narrow('One session without videos', { session: {}, isEmpty: true }),
    narrow: narrow('All climbs at 375 points', { toSort: 5 }),
    narrowSelect: narrow('Select at 375 points', { selecting: ['send', 'try', 'long', 'posted'] }),
  },
};
export default stories;
