import { useCallback, useState } from 'react';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import { CLIMB_LOGS, MANY_CLIMB_LOGS } from '../../dev/fixtures/climb-logs';
import { CREW_BOARD, HOME_WALL, NAMED_BOARD } from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { AlwaysDark } from '../../providers/theme-provider';
import VideoLogSheet, { type VideoLogSheetProps } from '../climb-videos/VideoLogSheet';
import { GettingVideo } from './GettingVideo';
import PlaceSheet from './PlaceSheet';
import { ReelLinkSheetView } from './ReelLinkSheet';
import { targetWithoutClimb } from './video-post-target';

// What is around the Post screen (#9073): waiting for the video, and the sheets for its log and its board.

const noop = () => {};
const ON_KILTER = targetWithoutClimb(
  { boardName: 'kilter', uuid: 'story', name: 'Left Hand First', angle: 40, isMirror: false },
  '7a/V6',
);

const GettingStory = ({ isLastOne = false }) => (
  <AlwaysDark>
    <GettingVideo target={ON_KILTER} isLastOne={isLastOne} onCancel={noop} />
  </AlwaysDark>
);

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

type PlaceStoryProps = Pick<VideoLogSheetProps, 'logs' | 'list'> & {
  /** It goes on a log that Post will make, which asks who can see it. */
  isNewLog?: boolean;
  boards?: 'ready' | 'failed' | null;
};

function PlaceStory({
  logs,
  list,
  isNewLog = false,
  boards = 'ready',
  onReady,
}: PlaceStoryProps & Pick<StoryRenderControls, 'onReady'>) {
  const [visible, setVisible] = useState(true);
  const [logUuid, setLogUuid] = useState<string | null>(isNewLog ? null : 'story-send');
  const [boardUuid, setBoardUuid] = useState<string | null>(NAMED_BOARD.uuid);
  const [audience, setAudience] = useState<PrivacyAudience>('public');
  const close = useCallback(() => setVisible(false), []);
  const privacy = {
    enabled: true,
    isPrivate: false,
    revisionChanged: false,
    audience,
    chooseAudience: setAudience,
    publication: undefined,
  };
  return (
    <PlaceSheet
      log={{ choices: { logs, list, chosenUuid: logUuid, newAngle: 40, onPick: setLogUuid, onAskAgain: noop } }}
      picker={logUuid === null ? { kind: 'new', privacy } : null}
      board={{
        boardName: 'kilter',
        choices: boards && {
          boards: boards === 'ready' ? [NAMED_BOARD, CREW_BOARD, HOME_WALL] : [NAMED_BOARD],
          chosenUuid: boardUuid,
          list: boards,
          onPick: setBoardUuid,
          onPickSize: noop,
          answer: null,
          onAnswer: noop,
          onAskAgain: noop,
        },
      }}
      visible={visible}
      onClose={close}
      onFullyDismissed={noop}
      onPresented={onReady}
    />
  );
}

function ChangeLogStory({ onReady }: Pick<StoryRenderControls, 'onReady'>) {
  const [visible, setVisible] = useState(true);
  const [chosen, setChosen] = useState<string | null>('story-send');
  const close = useCallback(() => setVisible(false), []);
  return (
    <VideoLogSheet
      logs={CLIMB_LOGS}
      list="ready"
      chosenUuid={chosen}
      newAngle={null}
      visible={visible}
      onPick={setChosen}
      onAskAgain={noop}
      onClose={close}
      onFullyDismissed={noop}
      onPresented={onReady}
    />
  );
}

const place = (name: string, props: PlaceStoryProps): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: ({ onReady }) => <PlaceStory {...props} onReady={onReady} />,
});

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
    place: place('Log and board', { logs: CLIMB_LOGS.slice(0, 1), list: 'ready' }),
    newLog: place('Log and board: a new log', { logs: [], list: 'ready', isNewLog: true }),
    manyLogs: place('Log and board: a long project', { logs: MANY_CLIMB_LOGS, list: 'ready' }),
    offline: place('Log and board: without a signal', {
      logs: CLIMB_LOGS.slice(0, 1),
      list: 'failed',
      boards: 'failed',
    }),
    noBoards: place('Log and board: no board has the climb', { logs: CLIMB_LOGS, list: 'ready', boards: null }),
    changeLog: {
      name: 'Change log, for a video that is up',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => <ChangeLogStory onReady={onReady} />,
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
