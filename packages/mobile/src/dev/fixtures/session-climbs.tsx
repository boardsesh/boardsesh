import type { SessionFeedParticipant } from '@boardsesh/shared-schema';
import type { ReactNode } from 'react';
import { ClimbLaterBookmarkView } from '../../components/climb-later/ClimbLaterBookmarkView';
import { PressableSurface } from '../../components/PressableSurface';
import { stillsByTick } from '../../components/session/beta/use-session-beta';
import { ClimbRowGrade } from '../../components/session/climbs/ClimbRowGrade';
import { climbRowBody } from '../../components/session/climbs/ClimbRowLayout';
import { ClimbRowStills } from '../../components/session/climbs/ClimbRowStills';
import { ClimbsHeading } from '../../components/session/climbs/ClimbsHeading';
import { PlannedClimbRow } from '../../components/session/climbs/PlannedClimbRow';
import type { SessionClimbsRow } from '../../components/session/climbs/session-climb-rows';
import { SessionClimbRowView } from '../../components/session/climbs/SessionClimbRowView';
import { StoryClimbThumbnail } from '../stories/StoryClimbRow';
import { STORY_BOARD, STORY_CLIMBS } from './climbs';

const noop = () => {};
const VIDEO_ACTIONS = { onOpenVideo: noop, onOpenLink: noop, onPosterError: noop };
const NO_STILLS: ReturnType<typeof stillsByTick> = new Map();
export const renderStoryClimbPress = (accessibilityLabel: string, children: ReactNode) => (
  <PressableSurface onPress={noop} feedback="opacity" accessibilityLabel={accessibilityLabel} style={climbRowBody}>
    {children}
  </PressableSurface>
);

/** The same picture for the same climb. The workout's own fixtures have none. */
const framesOf = (climbUuid: string) =>
  STORY_CLIMBS[Array.from(climbUuid).reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % STORY_CLIMBS.length]
    .frames;
const BOARD_OF_ART = {
  boardType: STORY_BOARD.boardType,
  layoutId: STORY_BOARD.layoutId,
  renderBoard: {
    layoutId: STORY_BOARD.layoutId,
    sizeId: STORY_BOARD.sizeId,
    setIds: STORY_BOARD.setIds.split(',').map(Number),
  },
};
const withStoryArt = <Drawn extends { climbUuid: string; frames?: string | null }>(climb: Drawn) =>
  climb.frames ? climb : { ...climb, ...BOARD_OF_ART, frames: framesOf(climb.climbUuid) };

type SessionClimbsStoryItemProps = {
  row: SessionClimbsRow;
  /** Null in a session of one. */
  participantById?: ReadonlyMap<string, SessionFeedParticipant> | null;
  stills?: ReturnType<typeof stillsByTick>;
  /** Somebody else's session. */
  hasBookmarks?: boolean;
};

/** `SessionClimbsItem` without its menus and its server. */
export function SessionClimbsStoryItem({
  row,
  participantById = null,
  stills = NO_STILLS,
  hasBookmarks = false,
}: SessionClimbsStoryItemProps) {
  if (row.type === 'heading') {
    return <ClimbsHeading heading={row.heading} isFirst={row.isFirst} />;
  }
  if (row.type === 'planned') {
    return <PlannedClimbRow climb={withStoryArt(row.climb)} set={row.set} Thumbnail={StoryClimbThumbnail} />;
  }
  const { entry, set, isVariant } = row;
  const items = entry.ticks.flatMap(({ uuid }) => stills.get(uuid) ?? []);
  return (
    <SessionClimbRowView
      entry={{ ...entry, lead: { ...entry.lead, tick: withStoryArt(entry.lead.tick) } }}
      set={set}
      isVariant={isVariant}
      participantById={participantById}
      grade={<ClimbRowGrade graded={entry.lead} />}
      stills={
        items.length > 0 ? (
          <ClimbRowStills
            {...VIDEO_ACTIONS}
            items={items}
            room={hasBookmarks ? 1 : 2}
            participantById={participantById}
          />
        ) : null
      }
      bookmark={hasBookmarks ? <ClimbLaterBookmarkView place="row" isSaved={false} onPress={noop} /> : null}
      renderPress={renderStoryClimbPress}
      Thumbnail={StoryClimbThumbnail}
    />
  );
}

/** What the list waits for before its picture is taken. */
export const sessionRowAssetId = (row: SessionClimbsRow) => {
  if (row.type === 'heading') {
    return null;
  }
  return row.type === 'climb' ? row.entry.lead.tick.climbUuid : row.climb.climbUuid;
};
