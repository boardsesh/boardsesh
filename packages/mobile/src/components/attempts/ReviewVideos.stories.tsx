// The review of imported videos without an archive: a still is the empty tile, and a climb comes from the
// story fixtures. For large text set the simulator's content size and shoot `list` again.
import { useMemo, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { STORY_BOARD, STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { NarrowPhone } from '../../dev/stories/NarrowPhone';
import { StoryClimbThumbnail } from '../../dev/stories/StoryClimbRow';
import type { StoryModule } from '../../dev/stories/types';
import type { ReviewClip } from '../../lib/attempts/review';
import { groupReadings, readClips, type ReadClip } from '../../lib/attempts/review-groups';
import { savedPiles } from '../../lib/attempts/saved-piles';
import type { OutcomeSuggestion } from '../../lib/attempts/suggest-outcome';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { Ending, EndingScan } from '../../lib/attempts/use-ending-scan';
import { i18n } from '../../lib/i18n';
import { AlwaysDark } from '../../providers/theme-provider';
import { storyColors } from '../story-player/story-palette';
import { ClimbHeadingView, type ClimbHeadingProps } from './ClimbHeading';
import { FilmGateView } from './FilmGate';
import { ImportGateView } from './ImportGate';
import { ReviewList } from './ReviewList';
import { ReviewSavedView } from './ReviewSavedView';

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
  running: false,
  isRunning: () => false,
  start: async () => {},
  stop: noop,
  enabled: true,
  interrupted: false,
  cooling: false,
  trims: undefined,
  hints: new Map(hints),
  defaults: new Map(),
  likely: hinted.filter(({ id }) => hints.get(id)?.priority === 'possible'),
  uncertain: undefined,
  checked,
  total,
  skipped: 0,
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
        <Stage>
          <List start={hinted} outcomes={logged} scan={scan} />
        </Stage>
      </NarrowPhone>
    </I18nextProvider>
  );
}

type ListProps = {
  loading?: boolean;
  start?: readonly ReviewClip[];
  outcomes?: ReadonlyMap<string, OutcomeSuggestion>;
  scan?: EndingScan;
};
const none = new Map<string, OutcomeSuggestion>();

function List({ loading = false, start = clips, outcomes = none, scan }: ListProps) {
  const [videos, setVideos] = useState(start);
  const groups = useMemo(
    () => groupReadings(readClips(videos, new Map(), outcomes, scan?.hints), new Map(), () => evening + 7 * 60_000),
    [videos, outcomes, scan],
  );
  const flip = ({ clip }: ReadClip, outcome: Attempt['outcome']) =>
    setVideos((before) => before.map((video) => (video.id === clip.id ? { ...video, outcome } : video)));
  return (
    <ReviewList
      archive={archive}
      groups={groups}
      loading={loading}
      busy={false}
      onOpen={noop}
      onFlip={flip}
      onChange={noop}
      endings={scan}
      onWatchEnding={noop}
      Heading={StoryHeading}
    />
  );
}

function Stage({ children }: { children: React.ReactNode }) {
  const { top } = useSafeAreaInsets();
  return (
    <AlwaysDark>
      <View style={[styles.stage, { paddingTop: top }]}>{children}</View>
    </AlwaysDark>
  );
}

function Saved({ linked }: { linked: number }) {
  return (
    <Stage>
      <ReviewSavedView
        archive={archive}
        count={5}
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
    </Stage>
  );
}

function Gate({ screen, access }: { screen: 'intro' | 'limited'; access: 'unasked' | 'denied' | 'limited' }) {
  return (
    <ImportGateView
      screen={screen}
      access={access}
      busy={false}
      notice={null}
      onContinue={noop}
      onChoose={noop}
      onPick={noop}
      onSettings={noop}
      onClose={noop}
    />
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: storyColors.ground },
  narrow: { flex: 1, width: 375 },
});

const stories: StoryModule = {
  title: 'Your videos / Review videos',
  stories: {
    list: {
      name: 'A session, piled per climb',
      layout: 'fullscreen',
      render: () => (
        <Stage>
          <List />
        </Stage>
      ),
    },
    'before-scan': {
      name: 'Three without a log, and Find the sends',
      layout: 'fullscreen',
      render: () => (
        <Stage>
          <List start={hinted} outcomes={logged} scan={scanOf(new Map(), 5, 0)} />
        </Stage>
      ),
    },
    hints: {
      name: 'The finish check beside logged and unlogged videos',
      layout: 'fullscreen',
      render: () => (
        <Stage>
          <List start={hinted} outcomes={logged} scan={scanOf(endings, 5, 5)} />
        </Stage>
      ),
    },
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
    'suggest-trims': {
      name: 'Every video labelled, and Suggest trims',
      layout: 'fullscreen',
      render: () => (
        <Stage>
          <List start={hinted.slice(0, 2)} outcomes={logged} scan={scanOf(new Map(), 2, 0)} />
        </Stage>
      ),
    },
    'logged-send': {
      name: 'One logged send, with an unsure finish check',
      layout: 'fullscreen',
      render: () => (
        <Stage>
          <List start={hinted.slice(1, 2)} outcomes={logged} scan={scanOf(endings, 1, 1)} />
        </Stage>
      ),
    },
    matching: {
      name: 'Still reading the logbook',
      layout: 'fullscreen',
      render: () => (
        <Stage>
          <List loading />
        </Stage>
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
      render: () => <Saved linked={5} />,
    },
    'import-intro': {
      name: 'Before the first import',
      layout: 'fullscreen',
      render: () => <Gate screen="intro" access="unasked" />,
    },
    'import-denied': {
      name: 'Before the first import, with Photos off',
      layout: 'fullscreen',
      render: () => <Gate screen="intro" access="denied" />,
    },
    'film-intro': {
      name: 'After the first video filmed here',
      layout: 'fullscreen',
      render: () => <FilmGateView busy={false} onContinue={noop} onClose={noop} />,
    },
    'import-limited': {
      name: 'Import with access to some photos',
      layout: 'fullscreen',
      render: () => <Gate screen="limited" access="limited" />,
    },
  },
};
export default stories;
