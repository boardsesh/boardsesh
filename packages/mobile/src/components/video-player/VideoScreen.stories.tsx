import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import {
  CREW_BOARD,
  FLAT_STILL,
  HOME_WALL,
  NAMED_BOARD,
  ownVideo,
  takenDown,
  theirVideo,
} from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { posterOf } from '../../lib/climb-videos/poster';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { AlwaysDark } from '../../providers/theme-provider';
import { FollowClimberButtonView } from '../play-drawer/climbers/FollowClimberButtonView';
import VideoBoardSheet from '../climb-videos/VideoBoardSheet';
import { useBlockWords } from '../user-blocks/use-block-words';
import { useClimberReportWords } from '../user-reports/use-climber-report-words';
import { climbLine } from '../video-compare/climb-line';
import { CompareGetting } from '../video-compare/ComparePage';
import ClimbSheet from './ClimbSheet';
import { FeedPage } from './FeedPage';
import { RailClimb } from './RailClimb';
import { useIdlePlayback } from './use-idle-playback';
import { useOwnWords } from './use-own-words';
import { useVideoMenu } from './use-video-menu';
import { useVideoPlace } from './use-video-place';
import { VideoNames } from './VideoNames';
import { VideoRail } from './VideoRail';

// The player (#9143), without a video in it: one flat colour stands in for the footage.

const noop = () => {};
const STILL = posterOf('story', FLAT_STILL);
const { board, climbs } = STORY_BOARDS.kilter;
const [CLIMB] = climbs;

/** What there is to show. `expired`: its link ran out while they watched, and the next one is on its way. */
type Moment = 'playing' | 'slow' | 'paused' | 'loading' | 'expired' | 'error' | 'gone' | 'getting';
/**
 * The sheet over the page. The climb: with everything, on another kind of board, or just after adding.
 * `board-failed`: Change board, when the new one did not save.
 */
type Sheet = 'fits' | 'other-board' | 'added' | 'board-failed';

type PlayerStoryProps = StoryRenderControls & {
  video: ShownVideo;
  moment: Moment;
  /** Seconds in. */
  at?: number;
  /** False from a profile, when this phone doesn't know the climb's board. */
  isKnown?: boolean;
  sheet?: Sheet;
};

/** Says it is ready once everything in `parts` has. */
function useAllThere(parts: readonly string[], onReady: () => void) {
  const missing = useRef(new Set(parts));
  return useCallback(
    (part: string) => {
      if (missing.current.delete(part) && missing.current.size === 0) {
        onReady();
      }
    },
    [onReady],
  );
}

function PlayerStory({ video, moment, at = 0, isKnown = true, sheet, onReady, onError }: PlayerStoryProps) {
  const hasPicture = isKnown && moment !== 'getting';
  const isOnClimb = sheet !== undefined && sheet !== 'board-failed';
  const isThere = useAllThere(
    ['still', ...(hasPicture ? ['picture'] : []), ...(sheet ? ['sheet'] : []), ...(isOnClimb ? ['sheet picture'] : [])],
    onReady,
  );
  useEffect(() => Image.getSize(FLAT_STILL, () => isThere('still'), onError), [isThere, onError]);
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { formatGrade } = useGradeFormat();
  const { climb, climber, isMine, stage } = video;
  const seconds = video.seconds ?? 0;
  const climberName = climber?.displayName ?? '';
  const [opening] = useState({ at, rate: moment === 'slow' ? 0.25 : 1 });
  const idle = useIdlePlayback(seconds, opening);
  const finger = useRef(null);
  const isGoing = moment === 'playing' || moment === 'slow';
  const hasFootage = isGoing || moment === 'paused';
  const { view } = idle;
  const playback = useMemo(
    () => ({ ...idle, ready: hasFootage, view: { ...view, phase: isGoing ? ('running' as const) : view.phase } }),
    [idle, hasFootage, view, isGoing],
  );
  const [isOn, setOn] = useState(false);
  const sound = { isOn, onToggle: () => setOn((was) => !was) };

  const canPlay = moment !== 'gone';
  const isLive = stage.kind === 'live';
  const blockWords = useBlockWords(climberName);
  const reportWords = useClimberReportWords();
  const menu = useVideoMenu({
    isMine,
    climberName,
    shareToReels: canPlay && stage.kind !== 'taken-down' ? noop : null,
    save: canPlay && isLive ? noop : null,
    shareLink: canPlay && isLive ? noop : null,
    changeBoard: isMine && isLive ? noop : null,
    openProfile: noop,
    report: noop,
    reportClimber: { label: reportWords.action(climberName), run: noop },
    block: { label: blockWords.block, run: noop },
    takeOffWall: null,
    remove: { label: common('actions.delete'), run: noop },
  });
  const where = useVideoPlace(video, video);
  const own = useOwnWords(video, { follow: noop, seeRules: noop, seeWhy: noop });
  const line = climbLine(climb, formatGrade, t);
  if (moment === 'getting') {
    return (
      <CompareGetting
        title={climb.name ?? ''}
        subtitle={line}
        onClose={noop}
        words={t('player.getting')}
        onCancel={noop}
      />
    );
  }

  const isSaidOnStage = moment === 'gone' && own !== null;
  const note = own ? own.note : where?.note;
  // A story opens on its words, so none of them are news.
  const notices = {
    playing: null,
    slow: null,
    paused: null,
    loading: 'loading',
    expired: 'loading',
    error: { words: t('player.notHere'), tryAgain: noop, isReadOut: true },
    gone: { words: own?.line ?? t('player.gone'), isReadOut: true },
  } as const;
  return (
    <>
      <FeedPage
        label={isMine ? t('card.yours') : t('card.by', { name: climberName })}
        size={video.size}
        still={hasFootage ? null : STILL}
        notice={notices[moment]}
        menu={menu}
        onClose={noop}
        sound={sound}
        playback={playback}
        finger={finger}
        hasControls={canPlay}
        names={
          <VideoNames
            name={isMine ? t('compare.you') : climberName}
            face={{ name: climberName, avatarUrl: null }}
            climbName={climb.name}
            climbLine={line}
            onOpenClimb={isKnown ? noop : null}
            place={where?.place ?? null}
            gym={where?.gym ? { name: where.gym.name, onOpen: noop } : null}
            line={isSaidOnStage ? null : own?.line}
            note={isSaidOnStage ? null : note}
            isWrong={own?.isWrong}
            action={own?.action}
            follow={
              isMine ? null : (
                <FollowClimberButtonView name={climberName} requested={false} loading={false} onPress={noop} />
              )
            }
          />
        }
        rail={
          <VideoRail
            buttons={
              canPlay && isLive ? [{ key: 'compare', icon: 'compare', label: t('compare.title'), onPress: noop }] : []
            }
          >
            {isKnown ? (
              <RailClimb
                climb={CLIMB}
                board={board}
                onPress={noop}
                onArtDisplayed={() => isThere('picture')}
                onArtError={onError}
              />
            ) : null}
          </VideoRail>
        }
      >
        {hasFootage ? <View style={styles.footage} /> : null}
      </FeedPage>
      {sheet === 'board-failed' ? (
        <VideoBoardSheet
          boardName={climb.boardName}
          boards={[NAMED_BOARD, CREW_BOARD, HOME_WALL]}
          chosenUuid={video.board?.uuid ?? null}
          list="ready"
          problem={t('place.notSaved')}
          visible
          onPick={noop}
          onAskAgain={noop}
          onClose={noop}
          onFullyDismissed={noop}
          onPresented={() => isThere('sheet')}
        />
      ) : null}
      {isOnClimb ? (
        <ClimbSheet
          climb={CLIMB}
          board={board}
          name={climb.name ?? ''}
          line={line}
          place={where?.place ?? null}
          visible
          isAdded={sheet === 'added'}
          later={null}
          onPutOnBoard={sheet === 'other-board' ? null : noop}
          onAddToQueue={noop}
          onOpenClimb={noop}
          onClose={noop}
          onFullyDismissed={noop}
          onPresented={() => isThere('sheet')}
          onArtDisplayed={() => isThere('sheet picture')}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ footage: { flex: 1, backgroundColor: '#4A6A73' } });

const player = (
  name: string,
  video: ShownVideo,
  moment: Moment,
  more: Pick<PlayerStoryProps, 'at' | 'isKnown' | 'sheet'> = {},
): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      <PlayerStory {...controls} {...more} video={video} moment={moment} />
    </AlwaysDark>
  ),
});
const theirs = theirVideo();
const longNames = theirVideo({
  climb: { ...theirs.climb, name: 'The Long Way Round the Left Side of the Prow', difficulty: '8b/V13' },
  climber: { id: 'story-long', displayName: 'Maximiliana Featherstonehaugh-Montgomery', avatarUrl: null },
});
const longGym = theirVideo({
  board: {
    ...NAMED_BOARD,
    name: 'Kilter Fullride',
    gymName: 'Boulderhalle am alten Güterbahnhof Berlin-Friedrichshain',
  },
});
const posting = ownVideo({ kind: 'uploading', safeToLeave: true, pausedWhileAway: false }, 43);
const failed = ownVideo({ kind: 'failed', reason: 'kept-dropping', canTryAgain: true }, 43);
const needsRules = ownVideo({ kind: 'failed', reason: 'rules', canTryAgain: true });
const at = 7;

const stories: StoryModule = {
  title: 'Beta videos / Player',
  stories: {
    playing: player('Playing', theirs, 'playing', { at }),
    slow: player('Slower than 1×: nothing in front', theirs, 'slow', { at }),
    paused: player('Paused', theirs, 'paused', { at }),
    longNames: player('Long names', longNames, 'playing', { at }),
    boardNotKnown: player('From a profile, board not on this phone', theirs, 'playing', { at, isKnown: false }),
    loading: player('Loading', theirs, 'loading'),
    error: player('Can not be reached', theirs, 'error'),
    expired: player('Its link ran out', theirs, 'expired', { at }),
    gone: player('Deleted meanwhile', theirs, 'gone'),
    getting: player('Getting it for Compare', theirs, 'getting'),
    climb: player('The climb', theirs, 'playing', { at, sheet: 'fits' }),
    climbOtherBoard: player('The climb, on another kind of board', theirs, 'playing', { at, sheet: 'other-board' }),
    climbAdded: player('The climb, just added', theirs, 'playing', { at, sheet: 'added' }),
    atGym: player('On a named board in a gym', theirs, 'playing', { at }),
    atLongGym: player('In a gym with a long name', longGym, 'playing', { at }),
    unnamed: player('On a board without a name', theirVideo({ board: null }), 'playing', { at }),
    yours: player('Yours', ownVideo({ kind: 'live' }), 'playing', { at }),
    yoursNoBoard: player('Yours: without a board', { ...ownVideo({ kind: 'live' }), board: null }, 'playing', { at }),
    yoursBoardFailed: player('Yours: the new board did not save', ownVideo({ kind: 'live' }), 'paused', {
      at,
      sheet: 'board-failed',
    }),
    yoursAtHome: player(
      'Yours: on a board others don’t see',
      { ...ownVideo({ kind: 'live' }), board: HOME_WALL },
      'playing',
      { at },
    ),
    yoursWithCrew: player(
      'Yours: on a board that not everyone can open',
      { ...ownVideo({ kind: 'live' }), board: CREW_BOARD },
      'playing',
      { at },
    ),
    yoursLost: player(
      'Yours: on a board you can’t open anymore',
      { ...ownVideo({ kind: 'live' }), board: null, namesLostBoard: true },
      'playing',
      { at },
    ),
    posting: player('Yours: posting, 43%', posting, 'playing', { at }),
    failed: player('Yours: did not post', failed, 'paused'),
    hidden: player('Yours: hidden while we check', ownVideo(takenDown('CHECKING')), 'paused', { at }),
    takenDown: player('Yours: taken down', ownVideo(takenDown('DID_NOT_AGREE')), 'paused', { at }),
    needsRules: player('Yours: the rules come first', needsRules, 'paused'),
  },
};
export default stories;
