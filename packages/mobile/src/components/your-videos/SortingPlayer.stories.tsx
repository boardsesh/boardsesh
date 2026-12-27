import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cloudArchive } from '../../dev/fixtures/cloud-archive';
import { LEFT_HAND_FIRST, yourVideos } from '../../dev/fixtures/your-videos';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { cloudDownloads } from '../../lib/attempts/cloud-downloads';
import type { ImportJob } from '../../lib/attempts/import-job-state';
import type { ReviewClip } from '../../lib/attempts/review';
import { AlwaysDark } from '../../providers/theme-provider';
import { useDataQuestion } from '../attempts/use-may-fetch';
import { FeedPage } from '../video-player/FeedPage';
import { useIdlePlayback } from '../video-player/use-idle-playback';
import type { UnderFinger } from '../video-player/use-study';
import type { StageNotice, WatchStill } from '../video-player/WatchStage';
import { ImportNews, ONE_LINE } from './ImportNews';
import { useSortingParts } from './use-sorting-parts';
import { useSortingSource } from './use-sorting-source';
import type { Outcome } from './your-video';

// The page of a video that waits for its climb and its result. A spray wall photo stands in for the footage.

const noop = () => {};
const PORTRAIT = { width: 1080, height: 1920 };
const waiting = { state: 'waiting', fraction: null, received: null, slow: false } as const;
const COMING: ImportJob = {
  archive: { current: () => true } as unknown as ImportJob['archive'],
  phase: 'importing',
  total: 16,
  landed: [],
  repeats: 0,
  slots: [
    { ...waiting, index: 14 },
    { ...waiting, index: 15 },
  ],
};

type PlayerProps = StoryRenderControls & {
  /** Undefined for one that nobody answered yet. */
  answer?: Outcome;
  hasClimb?: boolean;
  isPaused?: boolean;
  /** What there is to say about the import. */
  job?: ImportJob;
  /** What the page says instead of playing. */
  notice?: StageNotice | null;
  still?: WatchStill | null;
};

function Player({
  answer: given,
  hasClimb = true,
  isPaused = false,
  job,
  notice = null,
  still = null,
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
      ready: notice === null,
      view: { ...idle.view, phase: isPaused ? ('paused' as const) : ('running' as const) },
    }),
    [idle, isPaused, notice],
  );
  const finger = useRef<UnderFinger | null>(null);
  const [isOn, setOn] = useState(false);
  const [newsHeight, setNewsHeight] = useState(ONE_LINE);
  const undo = useCallback(() => setAnswer(null), []);
  const page = useSortingParts({
    size: PORTRAIT,
    still,
    climb: hasClimb ? LEFT_HAND_FIRST : null,
    line: hasClimb ? fixture.lines.sorting : fixture.lines.noClimb,
    leading: 'back',
    step: { index: 4, total: 16 },
    sound: { isOn, onToggle: () => setOn((was) => !was) },
    menu: [
      { label: hasClimb ? t('yours.change') : t('share.title'), onSelect: noop },
      { label: t('bulk.skip'), onSelect: noop },
      { label: t('bulk.more'), onSelect: noop },
      { label: t('bulk.removeAction'), destructive: true, dividerBefore: true, onSelect: noop },
    ],
    answer,
    guess: hasClimb ? 'send' : null,
    onAnswer: setAnswer,
    onUndo: undo,
    onClimb: noop,
    onClose: noop,
    above: job ? newsHeight : 0,
  });
  if (!photos) {
    return null;
  }
  return (
    <AlwaysDark>
      <FeedPage {...page} playback={playback} finger={finger} notice={notice} hasControls={notice === null} isActive>
        {notice === null ? <StoryFootage photos={photos} shot={1} onDisplay={onReady} onError={onError} /> : null}
      </FeedPage>
      {job ? <ImportNews job={job} onStop={noop} onHeight={setNewsHeight} /> : null}
    </AlwaysDark>
  );
}

type CloudStage = 'found' | 'coming' | 'asks' | 'arrived';
type InCloudProps = StoryRenderControls & { stage: CloudStage };
const IN_CLOUD: ReviewClip = {
  id: 'two',
  addedAt: 0,
  filmedMs: null,
  durationMs: 13_000,
  ...PORTRAIT,
  bytes: 0,
  project: null,
  outcome: null,
  link: 'here',
};

/** The page of a video that is only in iCloud, with the real queue behind it. */
function InCloud({ stage, still, onReady, onError }: InCloudProps & { still: string }) {
  const [archive] = useState(() => cloudArchive({ arrives: stage === 'arrived', still }));
  const source = useSortingSource(archive, IN_CLOUD, { isWanted: true, kept: null });
  const question = useRef(useDataQuestion());
  useEffect(() => {
    if (stage === 'found') {
      return undefined;
    }
    const downloads = cloudDownloads(archive);
    // Whatever the phone itself is on, it is on mobile data here until they say yes.
    const stop = stage === 'asks' ? downloads.queue.subscribe(() => downloads.queue.setNetwork('data')) : noop;
    downloads.add([IN_CLOUD.id], { mayUseData: stage !== 'asks' });
    if (stage === 'asks') {
      void question.current(1);
    }
    return () => {
      stop();
      downloads.close();
    };
  }, [archive, stage]);
  const { notice, watchable } = source;
  const isSaid = notice !== null && notice !== 'loading' && !!notice.isReadOut === (stage === 'coming');
  const isThere = stage !== 'arrived' && isSaid && !!source.still;
  useEffect(() => {
    if (isThere) {
      onReady();
    }
  }, [isThere, onReady]);
  return (
    <Player
      notice={watchable ? null : (notice ?? 'loading')}
      still={watchable ? null : source.still}
      onReady={onReady}
      onError={onError}
    />
  );
}

function InCloudStory(props: InCloudProps) {
  const photos = useStoryPhotos(props.onError);
  return photos && <InCloud {...props} still={photos[1]} />;
}

const inCloud = (name: string, stage: CloudStage): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <InCloudStory {...controls} stage={stage} />,
});

const player = (name: string, props: Omit<PlayerProps, 'onReady' | 'onError'> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <Player {...controls} {...props} />,
});

const stories: StoryModule = {
  title: 'Beta videos / Sorting an import',
  stories: {
    sorting: player('The logbook has a guess'),
    paused: player('A guess, paused', { isPaused: true }),
    answered: player('Answered', { answer: 'send' }),
    noClimb: player('No climb yet', { hasClimb: false }),
    importing: player('More are coming in', { job: COMING }),
    copying: player('More are coming in, as copies', { job: { ...COMING, copies: { count: 1, reason: 'cloud' } } }),
    cloud: inCloud('In iCloud', 'found'),
    cloudComing: inCloud('On its way from iCloud', 'coming'),
    cloudAsks: inCloud('Waiting for a yes to mobile data', 'asks'),
    cloudArrived: inCloud('In from iCloud', 'arrived'),
    failed: player('One did not come through', {
      job: { ...COMING, phase: 'done', slots: [{ ...waiting, index: 15, state: 'failed', problem: 'offline' }] },
    }),
  },
};
export default stories;
