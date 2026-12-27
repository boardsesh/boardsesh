import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import { STORY_BOARDS } from '../fixtures/boards';
import { CREW_BOARD, FLAT_STILL, HOME_WALL, NAMED_BOARD } from '../fixtures/videos';
import type { StoryRenderControls } from './types';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { posterOf } from '../../lib/climb-videos/poster';
import type { Trouble } from '../../lib/attempts/cant-play';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { RAIL_BUTTONS, type RailLayout } from '../../lib/video-rail';
import { useTroubleWords } from '../../components/attempts/use-trouble-words';
import { audienceWord } from '../../components/climb-videos/audience-word';
import VideoBoardSheet from '../../components/climb-videos/VideoBoardSheet';
import { FollowClimberButtonView } from '../../components/play-drawer/climbers/FollowClimberButtonView';
import { useBlockWords } from '../../components/user-blocks/use-block-words';
import { useClimberReportWords } from '../../components/user-reports/use-climber-report-words';
import { commentsButton } from '../../components/video-comments/comments-button';
import type { OpenComments } from '../../components/video-comments/use-comments-stage';
import { climbLine } from '../../components/video-compare/climb-line';
import { CompareGetting } from '../../components/video-compare/ComparePage';
import { AttemptPill } from '../../components/video-player/AttemptPill';
import { AttemptRail } from '../../components/video-player/AttemptRail';
import { FeedPage } from '../../components/video-player/FeedPage';
import { likeButton } from '../../components/video-player/like-button';
import { LikeBurst } from '../../components/video-player/LikeBurst';
import { compareButton, railParts } from '../../components/video-player/rail-parts';
import { RailClimb } from '../../components/video-player/RailClimb';
import {
  climbLaterButton,
  climbLaterLine,
  type ClimbLaterNews,
} from '../../components/video-player/climb-later-button';
import { useAttemptMenu } from '../../components/video-player/use-attempt-menu';
import type { UnderFinger } from '../../components/video-player/use-study';
import { useIdlePlayback } from '../../components/video-player/use-idle-playback';
import { useOwnWords } from '../../components/video-player/use-own-words';
import { useVideoMenu } from '../../components/video-player/use-video-menu';
import { useVideoPlace } from '../../components/video-player/use-video-place';
import { VideoNames } from '../../components/video-player/VideoNames';

const noop = () => {};
const STILL = posterOf('story', FLAT_STILL);
const { board, climbs } = STORY_BOARDS.kilter;
const [CLIMB] = climbs;

/**
 * What there is to show. `fast` is 2×. `dragging` and `holding` have a finger on the footage. `expired`: its link
 * ran out while they watched, and the next one is on its way.
 */
export type VideoMoment =
  | 'playing'
  | 'slow'
  | 'fast'
  | 'paused'
  | 'dragging'
  | 'holding'
  | 'loading'
  | 'expired'
  | 'error'
  | 'gone'
  | 'getting';
/** The sheet over the page. `board-failed`: Change board, when the new one did not save. */
type Sheet = 'board-failed';

/** Climb later on a video of somebody else. `news` is the line of the last tap, for as long as it is there. */
export type SceneLater = { isSaved?: boolean; news?: ClimbLaterNews };
const RATES: Partial<Record<VideoMoment, number>> = { slow: 0.25, fast: 2, holding: 0.5 };
/** What the finger does, and how the video was before it. */
const FINGERS: Partial<Record<VideoMoment, UnderFinger>> = {
  dragging: { does: 'drag', rate: 1, ran: true },
  holding: { does: 'hold', rate: 1, ran: true },
};
const NOT_SAVED: SceneLater = {};

/** `trouble`: why it doesn't play, which goes with the moment `error`. */
export type SceneAttempt = { isSend?: boolean; trouble?: Trouble };

export type VideoPageSceneProps = StoryRenderControls & {
  video: ShownVideo;
  moment: VideoMoment;
  /** Seconds in. */
  at?: number;
  /** False from a profile, when this phone doesn't know the climb's board. */
  isKnown?: boolean;
  sheet?: Sheet;
  /** Why it is in the feed. Null for a reason this app doesn't know. */
  why?: string | null;
  /** Just after a double tap, with the heart as big as it gets. */
  hasBurst?: boolean;
  /** What is open over the video. */
  comments?: OpenComments;
  /** The buttons as a climber chose them. Never this phone's own choice, or two shots of a story differ. */
  railLayout?: RailLayout;
  /** Null for a climber without a list, such as one who is signed out. */
  later?: SceneLater | null;
  /** Who can watch it, on the climber's own. */
  audience?: PrivacyAudience | null;
  /** It is saved on this phone only. `video` then just has its climb and its length. */
  attempt?: SceneAttempt;
  /** The page that comes after Post. */
  isReceipt?: boolean;
  /** The colour that stands in for the footage. */
  footage?: string;
  /** All speeds at all times, as chosen in Settings › Videos. */
  hasAllSpeeds?: boolean;
  /** The first video they ever pause. */
  isFirstPause?: boolean;
};

/** Says it is ready once everything in `parts` has. */
export function useAllThere(parts: readonly string[], onReady: () => void) {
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

/** One page of the player (#9143), without a video in it: one flat colour stands in for the footage. */
export function VideoPageScene({
  video,
  moment,
  at = 0,
  isKnown = true,
  sheet,
  why = null,
  hasBurst = false,
  comments,
  railLayout = RAIL_BUTTONS.defaults,
  later = NOT_SAVED,
  audience = null,
  attempt,
  isReceipt = false,
  footage = '#4A6A73',
  hasAllSpeeds = false,
  isFirstPause = false,
  onReady,
  onError,
}: VideoPageSceneProps) {
  const hasPicture = isKnown && moment !== 'getting' && railLayout.visible.climb;
  const isThere = useAllThere(['still', ...(hasPicture ? ['picture'] : []), ...(sheet ? ['sheet'] : [])], onReady);
  useEffect(() => Image.getSize(FLAT_STILL, () => isThere('still'), onError), [isThere, onError]);
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { t: feedText } = useTranslation('feed');
  const { width, height } = useWindowDimensions();
  const { formatGrade } = useGradeFormat();
  const { climb, climber, isMine, stage } = video;
  const seconds = video.seconds ?? 0;
  const climberName = climber?.displayName ?? '';
  const [opening] = useState({ at, rate: RATES[moment] ?? 1 });
  const idle = useIdlePlayback(seconds, opening);
  const finger = useRef<UnderFinger | null>(FINGERS[moment] ?? null);
  const isGoing = moment === 'playing' || moment === 'slow' || moment === 'fast' || moment === 'holding';
  const hasFootage = isGoing || moment === 'paused' || moment === 'dragging';
  const { view } = idle;
  const playback = useMemo(
    () => ({ ...idle, ready: hasFootage, view: { ...view, phase: isGoing ? ('running' as const) : view.phase } }),
    [idle, hasFootage, view, isGoing],
  );
  const [isOn, setOn] = useState(false);
  const sound = { isOn, onToggle: () => setOn((was) => !was) };

  const canPlay = moment !== 'gone';
  const isLive = stage.kind === 'live';
  const hasButtons = canPlay && isLive;
  const blockWords = useBlockWords(climberName);
  const reportWords = useClimberReportWords();
  const menu = useVideoMenu({
    isMine,
    climberName,
    shareToInstagram: canPlay && stage.kind !== 'taken-down' ? noop : null,
    save: canPlay && isLive ? noop : null,
    shareLink: canPlay && isLive ? noop : null,
    changeLog: isMine && isLive ? noop : null,
    changeBoard: isMine && isLive ? noop : null,
    openProfile: noop,
    report: noop,
    reportClimber: { label: reportWords.action(climberName), run: noop },
    block: { label: blockWords.block, run: noop },
    takeOffWall: null,
    remove: { label: common('actions.delete'), run: noop },
  });
  const isStuck = attempt?.trouble !== undefined;
  const attemptMenu = useAttemptMenu({
    edit: isStuck ? null : noop,
    isSend: attempt?.isSend === true,
    mark: noop,
    shareToInstagram: noop,
    seeAttempts: noop,
    remove: noop,
  });
  const trouble = useTroubleWords(attempt?.trouble ?? null);
  const where = useVideoPlace(video, video);
  const own = useOwnWords(video, {
    follow: noop,
    seeRules: noop,
    seeWhy: noop,
    receipt: isReceipt ? { audience: 'everyone', wasInInstagram: false } : null,
  });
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
  const isSaved = later?.isSaved === true;
  const news = later?.news;
  const note = own ? own.note : (where?.note ?? why);
  // A story opens on its words, so none of them are news.
  const notices = {
    playing: null,
    slow: null,
    fast: null,
    paused: null,
    dragging: null,
    holding: null,
    loading: 'loading',
    expired: 'loading',
    error: { words: t('player.notHere'), tryAgain: noop, isReadOut: true },
    gone: { words: own?.line ?? t('player.gone'), isReadOut: true },
  } as const;
  const climbPicture = isKnown ? (
    <RailClimb
      climb={CLIMB}
      board={board}
      onPress={noop}
      onArtDisplayed={() => isThere('picture')}
      onArtError={onError}
    />
  ) : null;
  if (attempt) {
    const { message, action } = trouble;
    return (
      <>
        <FeedPage
          label={[t('card.yours'), t('attemptPage.notPosted')].join(', ')}
          size={video.size}
          still={hasFootage ? null : STILL}
          backdrop={STILL}
          notice={isStuck ? { words: message, action: action ?? undefined, tryAgain: noop, isReadOut: true } : null}
          onClose={noop}
          sound={sound}
          like={null}
          playback={playback}
          finger={finger}
          hasControls
          isActive
          menu={attemptMenu}
          names={
            <VideoNames
              name={t('compare.you')}
              face={{ name: climberName, avatarUrl: null }}
              climbName={climb.name}
              climbLine={line}
              onOpenClimb={noop}
              place={t('attemptPage.onlyYou')}
              action={attempt.isSend ? { title: t('post.post'), onPress: noop } : null}
            />
          }
          rail={<AttemptRail onEdit={isStuck ? null : noop} climb={climbPicture} />}
        >
          {hasFootage ? <View style={[styles.footage, { backgroundColor: footage }]} /> : null}
        </FeedPage>
        {video.size ? <AttemptPill size={video.size} isPosted={false} /> : null}
      </>
    );
  }
  return (
    <>
      <FeedPage
        label={isMine ? t('card.yours') : t('card.by', { name: climberName })}
        size={video.size}
        still={hasFootage ? null : STILL}
        backdrop={STILL}
        hasAllSpeeds={hasAllSpeeds}
        onDragHintSeen={isFirstPause ? noop : null}
        notice={notices[moment]}
        onClose={noop}
        sound={sound}
        like={null}
        comments={comments}
        playback={playback}
        finger={finger}
        hasControls={canPlay}
        isActive
        names={
          <VideoNames
            name={isMine ? t('compare.you') : climberName}
            face={{ name: climberName, avatarUrl: null }}
            climbName={climb.name}
            climbLine={line}
            audience={audienceWord(audience, t)}
            onOpenClimb={isKnown ? noop : null}
            place={where?.place ?? null}
            gym={where?.gym ? { name: where.gym.name, onOpen: noop } : null}
            line={isSaidOnStage ? null : own?.line}
            note={isSaidOnStage ? null : note}
            isWrong={own?.isWrong}
            action={own?.action}
            more={[
              ...(own?.other ? [own.other] : []),
              ...(isReceipt ? [{ title: t('yours.shareInstagram'), onPress: noop }] : []),
            ]}
            saved={news ? climbLaterLine(common, news, noop) : null}
            follow={
              isMine ? null : (
                <FollowClimberButtonView name={climberName} requested={false} loading={false} onPress={noop} />
              )
            }
          />
        }
        {...railParts(
          railLayout,
          { comments: true, compare: true, climbLater: later !== null },
          {
            like: hasButtons ? likeButton(video.like, noop, t, feedText) : null,
            comments: hasButtons ? commentsButton(video.commentCount, noop, t, common) : null,
            compare: hasButtons ? compareButton(noop, t) : null,
            climbLater: later && hasButtons && !isMine ? climbLaterButton(common, isSaved, noop) : null,
            climb: climbPicture,
          },
          menu,
        )}
      >
        {hasFootage ? <View style={[styles.footage, { backgroundColor: footage }]} /> : null}
      </FeedPage>
      {hasBurst ? <LikeBurst at={{ x: width * 0.45, y: height * 0.4 }} still={0.2} /> : null}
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
    </>
  );
}

const styles = StyleSheet.create({ footage: { flex: 1 } });
