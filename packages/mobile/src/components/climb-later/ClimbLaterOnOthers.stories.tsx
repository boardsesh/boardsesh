// The Climb later bookmark on other climbers' climbs, before and after: the
// Home session card, a new climb, a shared session, and the two kinds of row in
// someone's logbook. Long names and a two-digit grade on purpose. Photograph
// them on a 375 pt phone, and with `?locale=de`.

import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { formatGrade } from '@boardsesh/play-view';
import type { Climb, SessionDetailTick, SessionFeedItem } from '@boardsesh/shared-schema';
import { useCallback, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions, View } from 'react-native';
import { buildStoryAscents } from '../../dev/fixtures/ascents';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { StoryLogbookSessionRow } from '../../dev/fixtures/logbook-session-row';
import { SessionFeedStoryCard } from '../../dev/fixtures/session-feed';
import {
  renderStoryClimbContent,
  StoryClimbArtObserverProvider,
  StoryClimbThumbnail,
} from '../../dev/stories/StoryClimbRow';
import { StoryPage, StoryPageLabel, useStoryArtReadiness } from '../../dev/stories/StoryPage';
import { StoryBoardFixtureContext, type StoryBoardPresentation } from '../../dev/stories/story-board-fixture';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { spacing } from '../../theme/tokens';
import { Avatar } from '../Avatar';
import { Card } from '../Card';
import { NEW_CLIMB_THUMBNAIL_SIZE, NewClimbHeroView } from '../feed/NewClimbHeroView';
import { PressableSurface } from '../PressableSurface';
import { formatAttemptText, SessionTickRowView, type SessionTickRowViewProps } from '../session/SessionTickRowView';
import { STORY_FEED_SESSION } from '../session/workout/workout-story-fixtures';
import { LogbookSessionCardCell } from '../you/logbook-sessions/LogbookSessionCardCell';
import { LogbookRowView, type LogbookRowViewProps } from '../you/LogbookRowView';
import { gradeBadgeColor } from '../you/profile-chart-colors';
import { ClimbLaterBookmarkSpace, ClimbLaterBookmarkView } from './ClimbLaterBookmarkView';

type Look = 'before' | 'after';
const LOOKS = [
  ['before', 'Before'],
  ['after', 'After'],
] as const;

const noop = () => {};
const formatStoryGrade = (grade: string | null | undefined, board?: string | null) =>
  formatGrade(grade, 'v-grade', board);
const noDifficultyGrade = () => null;

const BASE: StoryBoardPresentation = { ...STORY_BOARDS['kilter-homewall-7x10'], label: 'Garage Board' };
const GRADES = ['8b+/V14', '7a/V6', '6c/V5'];
const NAMES = ['Left Hand First', 'The long way round to the top hold', 'Crimp ladder'];
const CLIMBS: Climb[] = BASE.climbs
  .slice(0, 3)
  .map((climb, index) => ({ ...climb, name: NAMES[index], difficulty: GRADES[index] }));
const BOARD: StoryBoardPresentation = { ...BASE, climbs: CLIMBS };
const RENDER_BOARD = {
  layoutId: BOARD.board.layoutId,
  sizeId: BOARD.board.sizeId,
  setIds: BOARD.board.setIds.split(',').map(Number),
};

/** The same climb is drawn once before and once after, so its art is waited for under two ids. */
const artId = (look: Look, uuid: string) => `${look}-${uuid}`;
const ROW_ART = LOOKS.flatMap(([look]) => CLIMBS.map((climb) => artId(look, climb.uuid)));
const CARD_ART = LOOKS.map(([look]) => artId(look, CLIMBS[0].uuid));

function BeforeAndAfter({
  art,
  onReady,
  onError,
  children,
}: Pick<StoryRenderControls, 'onReady' | 'onError'> & { art: readonly string[]; children: (look: Look) => ReactNode }) {
  const onDisplayed = useStoryArtReadiness(art, onReady);
  return (
    <StoryBoardFixtureContext.Provider value={BOARD}>
      <StoryClimbArtObserverProvider onDisplayed={onDisplayed} onError={onError}>
        <StoryPage ground="grouped">
          {LOOKS.map(([look, label]) => (
            <View key={look}>
              <StoryPageLabel>{label}</StoryPageLabel>
              {children(look)}
            </View>
          ))}
        </StoryPage>
      </StoryClimbArtObserverProvider>
    </StoryBoardFixtureContext.Provider>
  );
}

/** The first climb is saved already, the others are not. */
function rowBookmark(look: Look, index: number) {
  return look === 'after' ? <ClimbLaterBookmarkView place="row" isSaved={index === 0} onPress={noop} /> : undefined;
}

function cardBookmark(look: Look) {
  return look === 'after' ? <ClimbLaterBookmarkView place="card" isSaved={false} onPress={noop} /> : undefined;
}

// ---- Home: someone's session ----

const LENA = { userId: 'story-lena', displayName: 'Lena', avatarUrl: null, sends: 6, flashes: 2, attempts: 9 };
const FEED_SESSION: SessionFeedItem = {
  ...STORY_FEED_SESSION,
  participants: [LENA],
  hardestGrade: GRADES[0],
  hardestSend: {
    uuid: 'story-hardest',
    userId: LENA.userId,
    climbUuid: CLIMBS[0].uuid,
    climbName: CLIMBS[0].name,
    boardType: BOARD.board.boardName,
    layoutId: BOARD.board.layoutId,
    angle: BOARD.board.angle,
    status: 'send',
    attemptCount: 4,
    difficultyName: GRADES[0],
    isMirror: false,
    isBenchmark: false,
    isNoMatch: false,
    climbedAt: '2026-10-26T08:44:00.000Z',
  },
};

function SessionCardStory({ onReady, onError }: StoryRenderControls) {
  const drawn = useRef(0);
  const cardReady = useCallback(() => {
    drawn.current += 1;
    if (drawn.current === LOOKS.length) {
      onReady();
    }
  }, [onReady]);
  return (
    <StoryPage ground="grouped">
      {LOOKS.map(([look, label]) => (
        <View key={look}>
          <StoryPageLabel>{label}</StoryPageLabel>
          <SessionFeedStoryCard
            session={FEED_SESSION}
            bookmark={cardBookmark(look)}
            onReady={cardReady}
            onError={onError}
          />
        </View>
      ))}
    </StoryPage>
  );
}

// ---- Home: someone's new climb ----

function NewClimbStory(controls: StoryRenderControls) {
  const [climb] = CLIMBS;
  return (
    <BeforeAndAfter {...controls} art={CARD_ART}>
      {(look) => (
        <View style={{ marginHorizontal: spacing[4], marginTop: spacing[3] }}>
          <Card>
            <NewClimbHeroView
              climbName={climb.name}
              grade={formatStoryGrade(climb.difficulty)}
              gradeColor={gradeBadgeColor(climb.difficulty)}
              angle={`${BOARD.board.angle}°`}
              boardName="Kilter"
              onPress={noop}
              bookmark={cardBookmark(look)}
              media={
                <StoryClimbThumbnail
                  {...BOARD.board}
                  climbUuid={artId(look, climb.uuid)}
                  frames={climb.frames}
                  size={NEW_CLIMB_THUMBNAIL_SIZE}
                />
              }
            />
          </Card>
        </View>
      )}
    </BeforeAndAfter>
  );
}

// ---- A shared session, with one climb of your own ----

/** You climbed the second one. */
const YOUR_ROW = 1;
const CREW = ['Lena', 'Alex', 'Sam'];

const wrapClimbRow: SessionTickRowViewProps['wrapClimbRow'] = (children, accessibilityLabel, style) => (
  <PressableSurface onPress={noop} accessibilityLabel={accessibilityLabel} style={style}>
    {children}
  </PressableSurface>
);

function sessionTick(climb: Climb, index: number): SessionDetailTick {
  return {
    uuid: `story-tick-${index}`,
    userId: `story-${CREW[index]}`,
    climbUuid: climb.uuid,
    climbName: climb.name,
    boardType: BOARD.board.boardName,
    layoutId: BOARD.board.layoutId,
    renderBoard: RENDER_BOARD,
    frames: climb.frames,
    angle: BOARD.board.angle,
    status: 'send',
    attemptCount: index + 2,
    difficultyName: climb.difficulty,
    isMirror: false,
    isBenchmark: false,
    isNoMatch: false,
    climbedAt: '2026-10-26T08:44:00.000Z',
    upvotes: 0,
  };
}
const SESSION_TICKS = CLIMBS.map(sessionTick);

function SessionRowsStory(controls: StoryRenderControls) {
  const { t } = useTranslation('session');
  return (
    <BeforeAndAfter {...controls} art={ROW_ART}>
      {(look) =>
        SESSION_TICKS.map((tick, index) => (
          <SessionTickRowView
            key={tick.uuid}
            tick={tick}
            isMultiUser
            onPress={noop}
            gradeLabel={null}
            avatar={<Avatar uri={null} name={CREW[index]} size={28} />}
            wrapClimbRow={wrapClimbRow}
            bookmark={look === 'after' && index === YOUR_ROW ? <ClimbLaterBookmarkSpace /> : rowBookmark(look, index)}
            climbContent={renderStoryClimbContent({
              ...BOARD.board,
              climb: { ...CLIMBS[index], uuid: artId(look, tick.climbUuid) },
              subtitleDetailParts: [formatAttemptText(tick, t)].filter((part): part is string => !!part),
              showAscentStatus: false,
              primarySubtitleOverride: CREW[index],
            })}
          />
        ))
      }
    </BeforeAndAfter>
  );
}

// ---- Someone's logbook ----

const ASCENTS: AscentFeedItem[] = buildStoryAscents(BOARD);
const ascentsFor = (look: Look) => ASCENTS.map((ascent) => ({ ...ascent, climbUuid: artId(look, ascent.climbUuid) }));
const SESSION_ASCENTS: Record<Look, AscentFeedItem[]> = { before: ascentsFor('before'), after: ascentsFor('after') };
const EMPTY_MENU: LogbookRowViewProps['menu'] = {
  rows: [],
  menuKey: 'story-logbook',
  onSelectIndex: noop,
  accessibilityActions: [],
  onAccessibilityAction: noop,
};
const CARD_POSITIONS = ['first', 'middle', 'last'] as const;

function LogbookSessionRowsStory(controls: StoryRenderControls) {
  return (
    <BeforeAndAfter {...controls} art={ROW_ART}>
      {(look) =>
        SESSION_ASCENTS[look].map((ascent, index) => (
          <LogbookSessionCardCell key={ascent.uuid} position={CARD_POSITIONS[index]}>
            <StoryLogbookSessionRow ascent={ascent} bookmark={rowBookmark(look, index)} />
          </LogbookSessionCardCell>
        ))
      }
    </BeforeAndAfter>
  );
}

function LogbookRowsStory() {
  const { fontScale } = useWindowDimensions();
  return (
    <StoryPage ground="plain">
      {LOOKS.map(([look, label]) => (
        <View key={look}>
          <StoryPageLabel>{label}</StoryPageLabel>
          {ASCENTS.map((ascent, index) => (
            <LogbookRowView
              key={ascent.uuid}
              ascent={ascent}
              onActivate={noop}
              menu={EMPTY_MENU}
              boardseshActive={false}
              formatGrade={formatStoryGrade}
              formatGradeByDifficultyId={noDifficultyGrade}
              fontScale={fontScale}
              bookmark={rowBookmark(look, index)}
            />
          ))}
        </View>
      ))}
    </StoryPage>
  );
}

const page = { layout: 'fullscreen', readiness: 'explicit' } as const;

const stories: StoryModule = {
  title: "Climb later / On other climbers' climbs",
  stories: {
    'session-card': {
      ...page,
      name: "Home: someone's session, before and after",
      tab: 'home',
      render: (controls) => <SessionCardStory {...controls} />,
    },
    'new-climb': {
      ...page,
      name: "Home: someone's new climb, before and after",
      tab: 'home',
      render: (controls) => <NewClimbStory {...controls} />,
    },
    'session-rows': {
      ...page,
      name: 'A shared session with a climb of your own, before and after',
      tab: 'home',
      tabRoot: false,
      render: (controls) => <SessionRowsStory {...controls} />,
    },
    'logbook-session-rows': {
      ...page,
      name: "Someone's logbook in sessions, before and after",
      tab: 'profile',
      tabRoot: false,
      render: (controls) => <LogbookSessionRowsStory {...controls} />,
    },
    'logbook-rows': {
      name: "Someone's logbook by day, before and after",
      layout: 'fullscreen',
      tab: 'profile',
      tabRoot: false,
      render: () => <LogbookRowsStory />,
    },
  },
};
export default stories;
