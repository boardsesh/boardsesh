// The review of imported videos without an archive: a still is the empty tile, and a climb comes from the
// story fixtures. For large text set the simulator's content size and shoot `list` again.
import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { I18nextProvider } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cloudArchive } from '../../dev/fixtures/cloud-archive';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryClimbThumbnail } from '../../dev/stories/StoryClimbRow';
import type { StoryModule } from '../../dev/stories/types';
import type { ArrivalMoment } from '../../lib/attempts/arrival';
import { cloudDownloads } from '../../lib/attempts/cloud-downloads';
import type { ImportJob } from '../../lib/attempts/import-job-state';
import type { ReviewClip } from '../../lib/attempts/review';
import { groupReadings, readClips, type ReadClip } from '../../lib/attempts/review-groups';
import { savedPiles } from '../../lib/attempts/saved-piles';
import type { OutcomeSuggestion } from '../../lib/attempts/suggest-outcome';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { Ending, EndingScan } from '../../lib/attempts/use-ending-scan';
import { i18n } from '../../lib/i18n';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { SavedVideoActions } from '../video-post/SavedVideoActions';
import { storyColors } from '../story-player/story-palette';
import { ClimbHeadingView, type ClimbHeadingProps } from './ClimbHeading';
import { FilmGateView } from './FilmGate';
import { ImportGateView } from './ImportGate';
import { example, ImportPreviewView } from './ImportPreview';
import { ImportStatus } from './ImportStatus';
import { ReviewArrival } from './ReviewArrival';
import { untouchedScan } from './ReviewEndings';
import { ReviewList } from './ReviewList';
import { ReviewSavedView } from './ReviewSavedView';
import { ReviewTopBar } from './ReviewTopBar';
import type { VideoReview } from './use-video-review';

const noop = () => {};
const archive = { uri: () => null, current: () => true } as unknown as Archive;
const evening = new Date(2026, 11, 21, 18, 0).getTime();
const picture = { width: 44, height: 56 };

const climbAt = (index: number, tickUuid: string): AttemptProject => ({
  boardName: STORY_BOARD.boardName,
  layoutId: STORY_BOARD.layoutId,
  angle: STORY_BOARD.angle,
  isMirror: false,
  climbUuid: STORY_CLIMBS[index].uuid,
  climbName: STORY_CLIMBS[index].name,
  tickUuid,
  sessionId: 'session',
});
const film = (id: string, minutes: number, patch: Partial<ReviewClip> = {}): ReviewClip => ({
  id,
  addedAt: evening,
  filmedMs: evening + minutes * 60_000,
  durationMs: 23_000,
  width: 1080,
  height: 1920,
  bytes: 1,
  project: null,
  outcome: null,
  ...patch,
});
const clips: readonly ReviewClip[] = [
  film('one', 0, { project: climbAt(0, 'a'), outcome: 'try' }),
  film('two', 6, { project: climbAt(0, 'a'), outcome: 'send' }),
  film('three', 21, { project: climbAt(1, 'b'), outcome: 'try' }),
  film('four', 24, { project: climbAt(1, 'b') }),
  film('five', 40),
  film('six', 42),
  film('gone', 55, { missing: true }),
];
/** Nobody logged these, and nobody said what they show. */
const bare = clips.map((clip) => ({ ...clip, project: null, outcome: null }));
/** Two more are still being copied. */
const importing = {
  phase: 'importing',
  total: 9,
  landed: [],
  repeats: 0,
  slots: [7, 8].map((index) => ({ index, state: 'waiting', fraction: null, received: null, slow: false })),
} as unknown as ImportJob;

const filed = (id: string, minutes: number, project: AttemptProject, outcome: Attempt['outcome']): Attempt => ({
  ...project,
  id,
  outcome,
  recordedAt: evening + minutes * 60_000,
  attemptNumber: 1,
  durationMs: 23_000,
  width: 1080,
  height: 1920,
  bytes: 1,
  startMs: 0,
  endMs: 23_000,
  coverMs: 0,
  local: true,
  cloud: false,
  postId: null,
});
const unlogged = { ...climbAt(2, ''), tickUuid: null };
const piles = savedPiles(
  [
    filed('one', 0, climbAt(0, 'a'), 'try'),
    filed('two', 6, climbAt(0, 'a'), 'send'),
    filed('three', 21, climbAt(1, 'b'), 'try'),
    filed('four', 30, unlogged, 'try'),
    filed('five', 34, unlogged, 'send'),
    // Another log of the second climb, which stays one row.
    filed('six', 50, climbAt(1, 'c'), 'send'),
  ],
  () => false,
);

function StoryHeading({ project, detail, note, isLarge }: ClimbHeadingProps) {
  const climb = STORY_CLIMBS.find(({ uuid }) => uuid === project.climbUuid);
  return (
    <ClimbHeadingView
      name={project.climbName}
      grade={{ label: 'V4', color: storyColors.accent }}
      detail={detail}
      note={note}
      isLarge={isLarge}
      picture={
        climb ? (
          <StoryClimbThumbnail
            climbUuid={climb.uuid}
            frames={climb.frames}
            boardName={STORY_BOARD.boardName}
            layoutId={STORY_BOARD.layoutId}
            sizeId={STORY_BOARD.sizeId}
            setIds={STORY_BOARD.setIds}
            size={picture}
          />
        ) : null
      }
    />
  );
}

const says = (outcome: Attempt['outcome']): OutcomeSuggestion => ({ outcome, source: 'log' });
const hinted: readonly ReviewClip[] = [
  film('logged-try', 0, { project: climbAt(0, 'a') }),
  film('logged-send', 6, { project: climbAt(0, 'a') }),
  film('unlogged-try', 21, { project: unlogged }),
  film('unlogged-send', 24, { project: unlogged }),
  film('no-climb', 40),
];
const logged = new Map([
  ['logged-try', says('try')],
  ['logged-send', says('send')],
]);
const endings = new Map<string, Ending>([
  ['logged-send', { priority: 'check', loop: [15, 20] }],
  ['unlogged-try', { priority: 'check', loop: [15, 20] }],
  ['unlogged-send', { priority: 'possible', loop: [15, 20] }],
  ['no-climb', { priority: 'possible', loop: [15, 20] }],
]);
const scanOf = (hints: ReadonlyMap<string, Ending>, total: number, checked: number): EndingScan => ({
  ...untouchedScan,
  hints: new Map(hints),
  likely: hinted.filter(({ id }) => hints.get(id)?.priority === 'possible'),
  checked,
  total,
});

/** The longest words, with trims behind them, on the narrowest phone. */
function NarrowHints({ lng }: { lng: 'fr' | 'de' }) {
  const instance = useMemo(() => i18n.cloneInstance({ lng }), [lng]);
  const trim = { startMs: 2000, endMs: 20_000 };
  const offered = new Map(hinted.map(({ id }) => [id, trim]));
  const trims = { offered, selected: new Map([['logged-send', trim]]), remaining: 4 };
  const scan = { ...scanOf(endings, 5, 5), trims: { ...trims, choose: noop, apply: noop, clear: noop } };
  return (
    <I18nextProvider i18n={instance}>
      <NarrowPhone>
        <Review>
          <List start={hinted} outcomes={logged} scan={scan} />
        </Review>
      </NarrowPhone>
    </I18nextProvider>
  );
}

type ListProps = {
  start?: readonly ReviewClip[];
  isReading?: boolean;
  job?: ImportJob;
  outcomes?: ReadonlyMap<string, OutcomeSuggestion>;
  scan?: EndingScan;
  from?: Archive;
  isCloudPutAway?: boolean;
  batchTurns?: ComponentProps<typeof ReviewList>['batchTurns'];
};
const none = new Map<string, OutcomeSuggestion>();

function List({
  start = clips,
  isReading = false,
  job,
  outcomes = none,
  scan = untouchedScan,
  from = archive,
  isCloudPutAway,
  batchTurns,
}: ListProps) {
  const [videos, setVideos] = useState(start);
  const groups = useMemo(
    () => groupReadings(readClips(videos, new Map(), outcomes, scan.hints), new Map(), () => evening + 7 * 60_000),
    [videos, outcomes, scan],
  );
  const flip = ({ clip }: ReadClip, outcome: Attempt['outcome']) =>
    setVideos((before) => before.map((video) => (video.id === clip.id ? { ...video, outcome } : video)));
  return (
    <ReviewList
      archive={from}
      groups={groups}
      isReading={isReading}
      job={job}
      busy={false}
      onOpen={noop}
      onFlip={flip}
      onChange={noop}
      endings={scan}
      batchTurns={batchTurns}
      onWatchEnding={noop}
      Heading={StoryHeading}
      isCloudPutAway={isCloudPutAway}
    />
  );
}

const linked = clips.map((clip) => ({ ...clip, link: clip.missing ? ('gone' as const) : ('here' as const) }));
/** With the real queue. It waits for Wi-Fi whatever the phone itself is on. */
function InCloud({ stage }: { stage: 'found' | 'put-away' | 'coming' | 'paused' }) {
  const [from] = useState(() => cloudArchive());
  useEffect(() => {
    if (stage === 'found' || stage === 'put-away') {
      return undefined;
    }
    const downloads = cloudDownloads(from);
    const { queue } = downloads;
    const wait = stage === 'paused' ? queue.subscribe(() => queue.setNetwork('data')) : noop;
    downloads.gather(
      'review',
      linked.map(({ id }) => id),
      stage === 'coming',
    );
    return () => {
      wait();
      downloads.close();
    };
  }, [from, stage]);
  return (
    <Review>
      <List start={linked} from={from} isCloudPutAway={stage === 'put-away'} />
    </Review>
  );
}
const inCloud = (name: string, stage: ComponentProps<typeof InCloud>['stage']) => ({
  name,
  layout: 'fullscreen' as const,
  render: () => <InCloud stage={stage} />,
});

function Stage({ children }: { children: React.ReactNode }) {
  const { top } = useSafeAreaInsets();
  return (
    <AlwaysDark>
      <View style={[styles.stage, { paddingTop: top }]}>{children}</View>
    </AlwaysDark>
  );
}

/** What the real bar reads of a review. */
const listed = {
  place: { screen: 'list' },
  busy: false,
  count: 3,
  clips,
  index: 0,
  ordered: [],
  arrival: null,
  isReading: false,
  canAdd: true,
  canUndo: false,
  back: noop,
  add: noop,
  finish: noop,
  showList: noop,
} as unknown as VideoReview;

type ReviewProps = { state?: Partial<VideoReview>; children: React.ReactNode };

function Review({ state, children }: ReviewProps) {
  return (
    <Stage>
      <ReviewTopBar review={{ ...listed, ...state }} />
      <View style={styles.fill}>{children}</View>
    </Stage>
  );
}

const arrival = (name: string, moment: Exclude<ArrivalMoment, { step: 'starting' }>, job?: ImportJob) => ({
  name,
  layout: 'fullscreen' as const,
  render: () => (
    <Review state={{ clips: [], arrival: moment }}>
      {job ? <ImportStatus job={job} onStop={noop} /> : null}
      <ReviewArrival moment={moment} hasRow={!!job} hasCheck />
    </Review>
  ),
});

function Saved({ linked }: { linked: number }) {
  const left = 4;
  return (
    <Review state={{ place: { screen: 'saved' } as VideoReview['place'], clips: clips.slice(0, left) }}>
      <ReviewSavedView
        postAction={<SavedVideoActions climbs={3} reels={3} onPost={noop} onReview={noop} />}
        archive={archive}
        count={6}
        left={left}
        linked={linked}
        covers={clips.slice(0, 3)}
        piles={piles}
        logged={new Set()}
        waiting={new Set()}
        isBackedUp={false}
        onOpen={noop}
        onLog={noop}
        Heading={StoryHeading}
      />
    </Review>
  );
}

function Gate({ access }: { access: 'unasked' | 'denied' }) {
  return (
    <ImportGateView
      access={access}
      busy={false}
      notice={null}
      preview={<ImportPreviewView shown={example} />}
      onContinue={noop}
      onSettings={noop}
      onClose={noop}
    />
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: storyColors.ground },
  fill: { flex: 1, paddingBottom: spacing[2] },
});

const listStory = (name: string, props: ListProps = {}) => ({
  name,
  layout: 'fullscreen' as const,
  render: () => (
    <Review state={{ count: props.start?.filter((clip) => props.outcomes?.has(clip.id)).length ?? listed.count }}>
      <List {...props} />
    </Review>
  ),
});

const longVideos = hinted.map((clip, index) => (index < 2 ? { ...clip, durationMs: 93000 + index * 30000 } : clip));

const stories: StoryModule = {
  title: 'Your videos / Review videos',
  stories: {
    list: listStory('A session, piled per climb, with some of it ready'),
    'before-scan': listStory('Three without a log, and Find the sends', {
      start: longVideos,
      outcomes: logged,
      scan: scanOf(new Map(), 5, 0),
    }),
    'long-videos': listStory('Two long videos with an optional check for breaks', {
      start: longVideos,
      outcomes: logged,
      scan: scanOf(new Map(), 5, 0),
      batchTurns: {
        pending: 2,
        found: 0,
        reviewed: 0,
        mismatched: 0,
        failed: 0,
        cooling: false,
        disabled: false,
        progress: undefined,
        start: noop,
        stop: noop,
        review: noop,
      },
    }),
    hints: listStory('The finish check beside logged and unlogged videos', {
      start: hinted,
      outcomes: logged,
      scan: scanOf(endings, 5, 5),
    }),
    'hints-fr': {
      name: 'Hints and trims in French, 375 wide',
      layout: 'fullscreen',
      render: () => <NarrowHints lng="fr" />,
    },
    'hints-de': {
      name: 'Hints and trims in German, 375 wide',
      layout: 'fullscreen',
      render: () => <NarrowHints lng="de" />,
    },
    'suggest-trims': listStory('Every video labelled, and Suggest trims', {
      start: hinted.slice(0, 2),
      outcomes: logged,
      scan: scanOf(new Map(), 2, 0),
    }),
    'logged-send': listStory('One logged send, with an unsure finish check', {
      start: hinted.slice(1, 2),
      outcomes: logged,
      scan: scanOf(endings, 1, 1),
    }),
    'nothing-ready': {
      name: 'Nothing to save yet',
      layout: 'fullscreen',
      render: () => (
        <Review state={{ count: 0 }}>
          <List start={bare} />
        </Review>
      ),
    },
    'icloud-found': inCloud('Most of them are in iCloud', 'found'),
    'icloud-put-away': inCloud('In iCloud, and they said Not now', 'put-away'),
    'icloud-coming': inCloud('On their way from iCloud', 'coming'),
    'icloud-paused': inCloud('Waiting for Wi-Fi', 'paused'),
    'arrival-opening': arrival('The picker is opening', { step: 'opening' }),
    'arrival-getting': arrival('The picker closed with eight videos', { step: 'getting', count: 8 }),
    'arrival-long': arrival(
      'One long video from iCloud',
      { step: 'getting', count: 1 },
      {
        ...importing,
        total: 1,
        slots: [{ index: 0, state: 'loading', fraction: 0.4, received: null, slow: false }],
      },
    ),
    'arrival-copying': arrival(
      'Copies the climber asked for',
      { step: 'getting', count: 9 },
      { ...importing, slots: Array.from({ length: 9 }, (_, index) => ({ ...importing.slots[0], index })) },
    ),
    'arrival-matching': arrival('They are here, and the logbook is being read', { step: 'matching', count: 8 }),
    matching: {
      name: 'The logbook takes longer than two seconds',
      layout: 'fullscreen',
      render: () => (
        <Review state={{ isReading: true }}>
          <List isReading />
        </Review>
      ),
    },
    'more-coming': {
      name: 'Two more on their way',
      layout: 'fullscreen',
      render: () => (
        <Review>
          <ImportStatus job={importing} onStop={noop} />
          <List job={importing} />
        </Review>
      ),
    },
    saved: {
      name: 'Saved',
      layout: 'fullscreen',
      render: () => <Saved linked={0} />,
    },
    'saved-linked': {
      name: 'Saved, and still in their photos',
      layout: 'fullscreen',
      render: () => <Saved linked={6} />,
    },
    'import-intro': {
      name: 'Before the first import',
      layout: 'fullscreen',
      render: () => <Gate access="unasked" />,
    },
    'import-denied': {
      name: 'Before the first import, with Photos off',
      layout: 'fullscreen',
      render: () => <Gate access="denied" />,
    },
    'film-intro': {
      name: 'After the first video filmed here',
      layout: 'fullscreen',
      render: () => <FilmGateView busy={false} onContinue={noop} onClose={noop} />,
    },
  },
};
export default stories;
