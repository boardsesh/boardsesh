import { useCallback, useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { buildInstagramCaption } from '@boardsesh/climb-actions';
import { defaultEdit } from '@boardsesh/video-edit';
import { CLIMB_LOGS, MANY_CLIMB_LOGS } from '../../dev/fixtures/climb-logs';
import { CREW_BOARD, HOME_WALL, NAMED_BOARD } from '../../dev/fixtures/videos';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { ClimbVideoBoard } from '../../lib/video-post/climb-video-requests';
import type { PostStatus } from '../../lib/video-post/post-queue';
import { reelPlan } from '../../lib/video-post/reel-plan';
import { AlwaysDark } from '../../providers/theme-provider';
import VideoLogSheet, { type VideoLogSheetProps } from '../climb-videos/VideoLogSheet';
import VideoBoardSheet, { type VideoBoardSheetProps } from '../climb-videos/VideoBoardSheet';
import type { Audience } from './audience';
import { GettingVideo } from './GettingVideo';
import { OnItsWay } from './OnItsWay';
import { PostForm, type PostFormProps } from './PostForm';
import { ReelLinkSheetView } from './ReelLinkSheet';
import type { ReelShare } from './use-reel-share';
import { useSentWords } from './use-sent-words';
import type { MakingCopy } from './use-smaller-copy';
import { useVideoEdit } from './use-video-edit';
import { VideoFrame } from './VideoFrame';
import type { VideoPostTarget } from './video-post-target';

// Posting a video (#9073). One flat colour stands in for the footage and for the sticker the server draws.

const FLAT =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAAECAIAAADETxJQAAAAEElEQVR42mOY3vIfghjwsgDztxk5SUaN/wAAAABJRU5ErkJggg==';
const PORTRAIT = 9 / 16;
const noop = () => {};

const target = (boardName: string, name: string): VideoPostTarget => ({
  climb: { boardName, uuid: 'story', name, angle: 40, isMirror: false },
  difficulty: '7a/V6',
  isHidden: false,
  sticker: null,
  caption: buildInstagramCaption({ climbName: name, angle: 40, boardType: boardName, grade: '7a/V6', setter: 'maya' }),
});
const ON_KILTER = target('kilter', 'Left Hand First');
const ON_A_WALL = target('spray', 'Past the door');

const styles = StyleSheet.create({ footage: { width: '100%', height: '100%', backgroundColor: '#4A6A73' } });
const flat = () => <View style={styles.footage} />;
const footage = <VideoFrame aspect={PORTRAIT}>{flat()}</VideoFrame>;

type PostStoryProps = {
  /** Undefined for a climber without any board. */
  board?: ClimbVideoBoard | null;
  on?: VideoPostTarget;
  audience?: Audience;
  clipMs?: number;
  longSend?: boolean;
  isDrawn?: boolean;
  making?: MakingCopy;
  log?: Partial<PostFormProps['log']>;
};

/** The log that the video fits, with others to pick. */
const ON_A_LOG: PostFormProps['log'] = {
  audience: 'public',
  picker: null,
  row: { on: { kind: 'log', log: CLIMB_LOGS[0] }, onPress: noop },
  form: null,
  isWaiting: false,
  needsGrade: false,
  pin: noop,
};
const ON_A_NEW_LOG: PostFormProps['log'] = {
  ...ON_A_LOG,
  row: { on: { kind: 'new', angle: 40, climbedAt: CLIMB_LOGS[0].climbed_at }, onPress: null },
  form: { form: { status: 'send', tries: 1 }, onChange: noop },
};

function PostStory({
  board,
  on = ON_KILTER,
  audience = 'everyone',
  clipMs = 24_000,
  longSend = false,
  isDrawn = false,
  making,
  log,
}: PostStoryProps) {
  // A two-minute recording with the climb saved from 0:24 to 1:38.
  const savedTrim = longSend ? { startMs: 24_000, endMs: 98_000 } : undefined;
  const initial = savedTrim ? { ...defaultEdit(savedTrim.endMs), muted: true } : undefined;
  const editor = useVideoEdit(clipMs, noop, undefined, initial);
  const playhead = useSharedValue(editor.edit.trim.startMs);
  return (
    <AlwaysDark>
      <PostForm
        target={on}
        audience={audience}
        log={{ ...ON_A_LOG, ...log }}
        board={board === undefined ? null : { board, boardName: on.climb.boardName, onPress: noop }}
        clipMs={clipMs}
        savedTrim={savedTrim}
        editor={editor}
        playback={{ isPlaying: false, canPlay: true, playhead, toggle: noop, look: noop, showCard: noop }}
        reel={{
          state: 'ready',
          plan: reelPlan({ edit: editor.edit, clipMs, bytes: 1, isDrawn }, { canCut: true, isIphone: true }),
          hasStickers: isDrawn,
        }}
        video={footage}
        stills={flat}
        isPosting={making !== undefined}
        making={making ?? null}
        problem={null}
        onCancel={noop}
        onEdit={noop}
        onPost={noop}
      />
    </AlwaysDark>
  );
}

const GettingStory = ({ isLastOne = false }) => (
  <AlwaysDark>
    <GettingVideo target={ON_KILTER} audience="everyone" isLastOne={isLastOne} onCancel={noop} />
  </AlwaysDark>
);

type SentStoryProps = Pick<StoryRenderControls, 'onReady' | 'onError'> & {
  status: PostStatus;
  percent?: number;
  hasOpened?: boolean;
  /** How far the copy for Instagram is. */
  making?: number;
  /** That copy has their stickers in it, or it should have had. */
  drawn?: 'fine' | 'failed';
};

function SentStory({ status, percent = 100, hasOpened = false, making, drawn, onReady, onError }: SentStoryProps) {
  // The sticker is an image, so it has to be there before the picture is taken.
  useEffect(() => Image.getSize(FLAT, onReady, onError), [onReady, onError]);
  const [choice, choose] = useState<ReelShare['choice']>(drawn === undefined ? 'beta' : 'none');
  const reel: ReelShare = {
    state: 'ready',
    // What is drawn into it can't be moved or swapped any more.
    choices: drawn === undefined ? ['beta', 'text', 'none'] : ['none'],
    choice,
    choose,
    stickerImage: FLAT,
    plan: { cut: true, extra: 'none', fit: 'ok' },
    isSharing: making !== undefined,
    failure: drawn === 'failed' ? 'drawing' : null,
    hasOpened,
    share: noop,
    making: making === undefined ? null : { percent: making, stop: noop },
    drawn: drawn && { sharePlain: noop },
  };
  return (
    <AlwaysDark>
      <OnItsWay
        target={ON_KILTER}
        words={useSentWords({ status, percent, audience: 'everyone', wasInInstagram: hasOpened })}
        still={footage}
        mobileData={status.kind === 'waiting-for-wifi' ? { size: '140 MB', waits: true } : null}
        failed={status.kind === 'failed' ? status : null}
        onUseMobileData={noop}
        onWaitForWifi={noop}
        onTryAgain={noop}
        onRemove={noop}
        onClose={noop}
        reel={reel}
        caption={ON_KILTER.caption}
        isCaptionCopied={false}
        isLinkAdded={false}
        onCopyCaption={noop}
        onAddLink={noop}
      />
    </AlwaysDark>
  );
}

function LinkStory({ onReady }: Pick<StoryRenderControls, 'onReady'>) {
  const [visible, setVisible] = useState(true);
  const [url, setUrl] = useState('');
  const close = useCallback(() => setVisible(false), []);
  const form = {
    url,
    change: setUrl,
    reset: useCallback(() => setUrl(''), []),
    invalid: false,
    canSubmit: url.length > 0,
    isPending: false,
    submit: close,
    submitError: null,
    setSubmitError: noop,
  };
  return (
    <ReelLinkSheetView
      form={form}
      scope="story"
      visible={visible}
      onClose={close}
      onFullyDismissed={noop}
      onPresented={onReady}
    />
  );
}

function BoardsStory({ list, onReady }: Pick<VideoBoardSheetProps, 'list'> & Pick<StoryRenderControls, 'onReady'>) {
  const [visible, setVisible] = useState(true);
  const [chosen, setChosen] = useState<string | null>(NAMED_BOARD.uuid);
  const close = useCallback(() => setVisible(false), []);
  return (
    <VideoBoardSheet
      boardName="kilter"
      boards={list === 'ready' ? [NAMED_BOARD, CREW_BOARD, HOME_WALL] : [NAMED_BOARD]}
      chosenUuid={chosen}
      list={list}
      visible={visible}
      onPick={setChosen}
      onAskAgain={noop}
      onClose={close}
      onFullyDismissed={noop}
      onPresented={onReady}
    />
  );
}

type LogsStoryProps = Pick<VideoLogSheetProps, 'logs' | 'list' | 'newAngle'> & Pick<StoryRenderControls, 'onReady'>;

function LogsStory({ logs, list, newAngle, onReady }: LogsStoryProps) {
  const [visible, setVisible] = useState(true);
  const [chosen, setChosen] = useState<string | null>('story-send');
  const close = useCallback(() => setVisible(false), []);
  return (
    <VideoLogSheet
      logs={logs}
      list={list}
      chosenUuid={chosen}
      newAngle={newAngle}
      visible={visible}
      onPick={setChosen}
      onAskAgain={noop}
      onClose={close}
      onFullyDismissed={noop}
      onPresented={onReady}
    />
  );
}

const stories: StoryModule = {
  title: 'Beta videos / Post a video',
  stories: {
    getting: {
      name: 'Getting the video from the phone',
      layout: 'fullscreen',
      render: () => <GettingStory />,
    },
    'last-one': {
      name: 'Waiting for the last video',
      layout: 'fullscreen',
      render: () => <GettingStory isLastOne />,
    },
    post: { name: 'Post', layout: 'fullscreen', render: () => <PostStory board={NAMED_BOARD} /> },
    newLog: {
      name: 'Post: a new log',
      layout: 'fullscreen',
      render: () => <PostStory board={NAMED_BOARD} log={ON_A_NEW_LOG} />,
    },
    onlyMeLog: {
      name: 'Post: a log only they see',
      layout: 'fullscreen',
      render: () => <PostStory board={NAMED_BOARD} audience="only-you" log={{ audience: 'only_me' }} />,
    },
    followersLog: {
      name: 'Post: a log for followers',
      layout: 'fullscreen',
      render: () => <PostStory board={NAMED_BOARD} audience="followers" log={{ audience: 'followers' }} />,
    },
    noLogbookYet: {
      name: 'Post: before the logbook is there',
      layout: 'fullscreen',
      render: () => (
        <PostStory
          board={NAMED_BOARD}
          audience="like-log"
          log={{ audience: 'unknown', row: { on: { kind: 'waiting' }, onPress: null } }}
        />
      ),
    },
    logs: {
      name: 'Which log?',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <LogsStory logs={CLIMB_LOGS} list="ready" newAngle={40} onReady={onReady} />,
    },
    manyLogs: {
      name: 'Which log? A long project',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <LogsStory logs={MANY_CLIMB_LOGS} list="ready" newAngle={40} onReady={onReady} />,
    },
    logsOffline: {
      name: 'Which log? Without a signal',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => (
        <LogsStory logs={CLIMB_LOGS.slice(0, 1)} list="failed" newAngle={40} onReady={onReady} />
      ),
    },
    changeLog: {
      name: 'Change log, for a video that is up',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <LogsStory logs={CLIMB_LOGS} list="ready" newAngle={null} onReady={onReady} />,
    },
    long: { name: 'Post: a video of 1:30', layout: 'fullscreen', render: () => <PostStory clipMs={90_000} /> },
    longSend: {
      name: 'Review a saved 74-second send',
      layout: 'fullscreen',
      render: () => <PostStory clipMs={120_000} longSend />,
    },
    homeWall: {
      name: 'Post: a board others don’t see',
      layout: 'fullscreen',
      render: () => <PostStory board={HOME_WALL} />,
    },
    crewBoard: {
      name: 'Post: a board that not everyone can open',
      layout: 'fullscreen',
      render: () => <PostStory board={CREW_BOARD} />,
    },
    noBoard: {
      name: 'Post: no board picked',
      layout: 'fullscreen',
      render: () => <PostStory board={null} />,
    },
    boards: {
      name: 'Which board?',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <BoardsStory list="ready" onReady={onReady} />,
    },
    boardsOffline: {
      name: 'Which board? Without a signal',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <BoardsStory list="failed" onReady={onReady} />,
    },
    private: {
      name: 'Post: a private account',
      layout: 'fullscreen',
      render: () => <PostStory audience="followers" />,
    },
    spray: {
      name: 'Post: a spray wall',
      layout: 'fullscreen',
      render: () => <PostStory on={ON_A_WALL} audience="wall" />,
    },
    stickers: {
      name: 'Post: with stickers for Instagram',
      layout: 'fullscreen',
      render: () => <PostStory isDrawn />,
    },
    smaller: {
      name: 'Post: making a smaller copy',
      layout: 'fullscreen',
      render: () => <PostStory making={{ percent: 43, canStop: true }} />,
    },
    uploading: {
      name: 'On its way: 62%',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => (
        <SentStory
          {...controls}
          status={{ kind: 'uploading', safeToLeave: true, pausedWhileAway: false }}
          percent={62}
        />
      ),
    },
    wifi: {
      name: 'On its way: waiting for Wi-Fi',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <SentStory {...controls} status={{ kind: 'waiting-for-wifi' }} />,
    },
    live: {
      name: 'Live, and back from Instagram',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <SentStory {...controls} status={{ kind: 'live' }} hasOpened />,
    },
    failed: {
      name: 'Did not make it',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => (
        <SentStory {...controls} status={{ kind: 'failed', reason: 'kept-dropping', canTryAgain: true }} percent={62} />
      ),
    },
    making: {
      name: 'On its way: making the copy with stickers',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <SentStory {...controls} status={{ kind: 'live' }} making={42} drawn="fine" />,
    },
    cutting: {
      name: 'On its way: making the copy without stickers',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <SentStory {...controls} status={{ kind: 'live' }} making={42} />,
    },
    stuck: {
      name: 'On its way: the stickers could not be added',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <SentStory {...controls} status={{ kind: 'live' }} drawn="failed" />,
    },
    link: {
      name: 'Add a reel link',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <LinkStory onReady={onReady} />,
    },
  },
};
export default stories;
