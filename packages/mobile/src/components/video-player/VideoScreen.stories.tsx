import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FLAT_STILL, ownVideo, takenDown, theirVideo } from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { posterOf } from '../../lib/climb-videos/poster';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { AlwaysDark } from '../../providers/theme-provider';
import { useBlockWords } from '../user-blocks/use-block-words';
import { climbLine } from '../video-compare/climb-line';
import { CompareControls } from '../video-compare/CompareControls';
import { CompareGetting } from '../video-compare/ComparePage';
import { IdlePlayer } from './IdlePlayer';
import { useIdlePlayback } from './use-idle-playback';
import { useOwnWords } from './use-own-words';
import { useVideoMenu } from './use-video-menu';
import { WatchPage } from './WatchPage';
import type { ReadPlace } from './WatchPlayer';
import { WatchStage } from './WatchStage';
import { WhoseVideo } from './WhoseVideo';

// The player (#9074), without a video in it: one flat colour stands in for the footage.

const noop = () => {};
const STILL = posterOf('story', FLAT_STILL);

/** What there is to show. `expired`: its link ran out while they watched, and the next one is on its way. */
type Moment = 'paused' | 'loading' | 'expired' | 'error' | 'gone' | 'getting';

type PlayerStoryProps = Pick<StoryRenderControls, 'onReady' | 'onError'> & {
  video: ShownVideo;
  moment: Moment;
  /** Seconds in. */
  at?: number;
};

function PlayerStory({ video, moment, at = 0, onReady, onError }: PlayerStoryProps) {
  useEffect(() => Image.getSize(FLAT_STILL, onReady, onError), [onReady, onError]);
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { formatGrade } = useGradeFormat();
  const { climb, climber, isMine, stage } = video;
  const seconds = video.seconds ?? 0;
  const climberName = climber?.displayName ?? '';
  const [opening] = useState({ at, rate: 1 });
  const place = useRef<ReadPlace>(() => ({ opening, runs: false }));
  const playback = useIdlePlayback(seconds, opening);
  const [isOn, setOn] = useState(false);
  const sound = { isOn, onToggle: () => setOn((was) => !was) };

  const canPlay = moment !== 'gone';
  const isLive = stage.kind === 'live';
  const blockWords = useBlockWords(climberName);
  const menu = useVideoMenu({
    isMine,
    climberName,
    shareToReels: canPlay ? noop : null,
    save: canPlay && isLive ? noop : null,
    shareLink: canPlay && isLive ? noop : null,
    openProfile: noop,
    report: noop,
    block: { label: blockWords.block, run: noop },
    takeOffWall: null,
    remove: { label: common('actions.delete'), run: noop },
  });
  const own = useOwnWords(video, { follow: noop, seeRules: noop, seeWhy: noop });
  const bar = { title: climb.name ?? '', subtitle: climbLine(climb, formatGrade, t), menu, onClose: noop };
  if (moment === 'getting') {
    return <CompareGetting {...bar} words={t('player.getting')} onCancel={noop} />;
  }

  const isSaidOnStage = moment === 'gone' && own !== null;
  const whose = (
    <WhoseVideo
      name={isMine ? t('compare.you') : climberName}
      face={{ name: climberName, avatarUrl: null }}
      line={isSaidOnStage ? null : own?.line}
      note={isSaidOnStage ? null : own?.note}
      isWrong={own?.isWrong}
      action={own?.action ?? (canPlay && isLive ? { title: t('compare.title'), icon: 'compare', onPress: noop } : null)}
    />
  );
  const label = isMine ? t('card.yours') : t('card.by', { name: climberName });
  // A story opens on its words, so none of them are news.
  const notices = {
    loading: 'loading',
    expired: 'loading',
    error: { words: t('player.notHere'), tryAgain: noop, isReadOut: true },
    gone: { words: own?.line ?? t('player.gone'), isReadOut: true },
  } as const;
  return (
    <WatchPage {...bar}>
      {moment === 'paused' ? (
        <>
          <WatchStage label={label} still={null} notice={null} onToggle={noop}>
            <View style={styles.footage} />
          </WatchStage>
          {whose}
          <CompareControls {...playback} ready sound={sound} />
        </>
      ) : (
        <IdlePlayer
          label={label}
          still={STILL}
          notice={notices[moment]}
          seconds={seconds}
          sound={sound}
          place={place}
          hasControls={canPlay}
        >
          {whose}
        </IdlePlayer>
      )}
    </WatchPage>
  );
}

const styles = StyleSheet.create({ footage: { flex: 1, backgroundColor: '#4A6A73' } });

const player = (name: string, video: ShownVideo, moment: Moment, at?: number): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      <PlayerStory {...controls} video={video} moment={moment} at={at} />
    </AlwaysDark>
  ),
});
const theirs = theirVideo();
const posting = ownVideo({ kind: 'uploading', safeToLeave: true, pausedWhileAway: false }, 43);
const failed = ownVideo({ kind: 'failed', reason: 'kept-dropping', canTryAgain: true }, 43);
const needsRules = ownVideo({ kind: 'failed', reason: 'rules', canTryAgain: true });

const stories: StoryModule = {
  title: 'Beta videos / Player',
  stories: {
    paused: player('Paused', theirs, 'paused', 7),
    loading: player('Loading', theirs, 'loading'),
    error: player('Can not be reached', theirs, 'error'),
    expired: player('Its link ran out', theirs, 'expired', 7),
    gone: player('Deleted meanwhile', theirs, 'gone'),
    getting: player('Getting it for Compare', theirs, 'getting'),
    yours: player('Yours', ownVideo({ kind: 'live' }), 'paused', 7),
    posting: player('Yours: posting, 43%', posting, 'paused', 7),
    failed: player('Yours: did not post', failed, 'paused'),
    hidden: player('Yours: hidden while we check', ownVideo(takenDown('CHECKING')), 'paused', 7),
    takenDown: player('Yours: taken down', ownVideo(takenDown('DID_NOT_AGREE')), 'paused', 7),
    needsRules: player('Yours: the rules come first', needsRules, 'paused'),
  },
};
export default stories;
