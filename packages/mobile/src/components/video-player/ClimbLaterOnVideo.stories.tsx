import { useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { NAMED_BOARD, theirVideo } from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { AlwaysDark } from '../../providers/theme-provider';
import { FollowClimberButtonView } from '../play-drawer/climbers/FollowClimberButtonView';
import { climbLine } from '../video-compare/climb-line';
import ClimbSheet from './ClimbSheet';
import { FeedPage } from './FeedPage';
import { RailClimb } from './RailClimb';
import { climbLaterButton, climbLaterLine, sheetWords, type ClimbLaterNews } from './use-climb-later-on-video';
import { useIdlePlayback } from './use-idle-playback';
import { VideoNames } from './VideoNames';
import { VideoRail, type RailButton } from './VideoRail';

// Climb later in the player (#6002). A flat colour stands in for the footage, as bright as a white wall in the sun,
// because that is where the words and the button are hardest to see.

const noop = () => {};
const PLACE = `${NAMED_BOARD.name} · ${NAMED_BOARD.gymName}`;
const GYM = { name: NAMED_BOARD.gymName ?? '', onOpen: noop };
const VIDEO = theirVideo();
const { board, climbs } = STORY_BOARDS.kilter;
const [CLIMB] = climbs;
const AT = { at: 7, rate: 1 };

type LaterStoryProps = StoryRenderControls & {
  isSaved?: boolean;
  /** The line under the climb, for as long as it is there. */
  news?: ClimbLaterNews;
  hasCompare?: boolean;
  /** Footage of a violet board in a dark room, where the button has the least around it. */
  isViolet?: boolean;
  isSheetOpen?: boolean;
};

function LaterStory({
  isSaved = false,
  news,
  hasCompare = true,
  isViolet = false,
  isSheetOpen = false,
  onReady,
  onError,
}: LaterStoryProps) {
  const missing = useRef(new Set(isSheetOpen ? ['picture', 'sheet', 'sheet picture'] : ['picture']));
  const isThere = useCallback(
    (part: string) => {
      if (missing.current.delete(part) && missing.current.size === 0) {
        onReady();
      }
    },
    [onReady],
  );
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { formatGrade } = useGradeFormat();
  const idle = useIdlePlayback(VIDEO.seconds ?? 0, AT);
  const playback = useMemo(() => ({ ...idle, ready: true, view: { ...idle.view, phase: 'running' as const } }), [idle]);
  const finger = useRef(null);
  const [isOn, setOn] = useState(false);
  const { climb, climber, size } = VIDEO;
  const name = climber?.displayName ?? '';
  const line = climbLine(climb, formatGrade, t);
  const buttons: RailButton[] = [
    ...(hasCompare ? [{ key: 'compare', icon: 'compare', label: t('compare.title'), onPress: noop } as const] : []),
    climbLaterButton(common, isSaved, noop),
  ];
  return (
    <>
      <FeedPage
        label={t('card.by', { name })}
        size={size}
        still={null}
        notice={null}
        menu={[]}
        onClose={noop}
        sound={{ isOn, onToggle: () => setOn((was) => !was) }}
        playback={playback}
        finger={finger}
        hasControls
        names={
          <VideoNames
            name={name}
            face={{ name, avatarUrl: null }}
            climbName={climb.name}
            climbLine={line}
            onOpenClimb={noop}
            place={PLACE}
            gym={GYM}
            saved={news ? climbLaterLine(common, news, noop) : null}
            follow={<FollowClimberButtonView name={name} requested={false} loading={false} onPress={noop} />}
          />
        }
        rail={
          <VideoRail buttons={buttons}>
            <RailClimb
              climb={CLIMB}
              board={board}
              onPress={noop}
              onArtDisplayed={() => isThere('picture')}
              onArtError={onError}
            />
          </VideoRail>
        }
      >
        <View style={[styles.footage, isViolet && styles.violet]} />
      </FeedPage>
      {isSheetOpen ? (
        <ClimbSheet
          climb={CLIMB}
          board={board}
          name={climb.name ?? ''}
          line={line}
          place={PLACE}
          visible
          isAdded={false}
          later={{ isSaved, problem: news && news !== 'saved' ? sheetWords(common, news) : null, onPress: noop }}
          onPutOnBoard={noop}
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

const styles = StyleSheet.create({
  footage: { flex: 1, backgroundColor: '#F1EFEA' },
  violet: { backgroundColor: '#4B2FA8' },
});

const later = (name: string, shown: Omit<LaterStoryProps, keyof StoryRenderControls>): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => (
    <AlwaysDark>
      <LaterStory {...controls} {...shown} />
    </AlwaysDark>
  ),
});

const stories: StoryModule = {
  title: 'Beta videos / Climb later',
  stories: {
    notSaved: later('Not saved, over a bright wall', {}),
    justSaved: later('Just saved, with See list', { isSaved: true, news: 'saved' }),
    saved: later('Saved, after five seconds', { isSaved: true }),
    failed: later('Did not save', { news: 'notSaved' }),
    notRemoved: later('Did not come off', { isSaved: true, news: 'notRemoved' }),
    full: later('The list is full', { news: 'full' }),
    notSavedAlone: later('Not saved, without Compare', { hasCompare: false }),
    justSavedAlone: later('Just saved, without Compare', { hasCompare: false, isSaved: true, news: 'saved' }),
    notSavedViolet: later('Not saved, over violet', { isViolet: true }),
    savedViolet: later('Saved, over violet', { isViolet: true, isSaved: true }),
    sheet: later('The sheet of the climb, not saved', { isSheetOpen: true }),
    sheetSaved: later('The sheet of the climb, saved', { isSheetOpen: true, isSaved: true }),
    sheetFailed: later('The sheet of the climb, did not save', { isSheetOpen: true, news: 'notSaved' }),
    sheetFull: later('The sheet of the climb, the list is full', { isSheetOpen: true, news: 'full' }),
  },
};
export default stories;
