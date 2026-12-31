import { memo } from 'react';
import { hadRingsLastTime } from '../../lib/crew-rings-memory';
import { rememberedQuickTiles } from '../../lib/home-quick-tiles-memory';
import type { HomeTopSectionId } from '../../lib/home-sections';
import { CrewRingsRow } from './CrewRingsRow';
import { QUICK_TILE_KEYS, type QuickTileSlots } from './jump-back-in/home-quick-tile-slots';
import { HomeBoardCardView } from './jump-back-in/HomeBoardCardView';
import { HomeQuickTilesView } from './jump-back-in/HomeQuickTilesView';
import { JumpBackInColumn } from './jump-back-in/JumpBackInSection';

const noop = () => {};
const LOADING = { kind: 'loading' } as const;

/**
 * Home's top before its first focus. The native tab bar draws the hidden tab, and that frame is the first thing a tap
 * on Home shows. It has the crew rings, the board card and the quick tiles as boxes where they are about to be, from
 * what this phone kept of last time. It subscribes to nothing and asks for nothing, so a launch on another tab costs
 * no request.
 */
export const HomeSectionPlaces = memo(function HomeSectionPlaces({
  sectionIds,
}: {
  sectionIds: readonly HomeTopSectionId[];
}) {
  return sectionIds.map((sectionId) => {
    if (sectionId === 'rings') {
      return hadRingsLastTime() === false ? null : (
        <CrewRingsRow key={sectionId} rings={[]} isHoldingPlace onPress={noop} />
      );
    }
    return sectionId === 'jumpBackIn' ? <JumpBackInPlaces key={sectionId} /> : null;
  });
});

function JumpBackInPlaces() {
  const remembered = rememberedQuickTiles(null);
  const slots: QuickTileSlots = {};
  for (const key of QUICK_TILE_KEYS) {
    if (remembered[key] !== false) {
      slots[key] = 'placeholder';
    }
  }
  return (
    <JumpBackInColumn>
      <HomeBoardCardView
        state={LOADING}
        onClimb={noop}
        onSwitchBoard={noop}
        onFindBoard={noop}
        onStartSession={noop}
        onOpenSession={noop}
        onJoinHere={noop}
        onRetry={noop}
      />
      <HomeQuickTilesView
        slots={slots}
        project={null}
        climbLaterCount={null}
        onOpenProject={noop}
        onOpenClimbLater={noop}
        onOpenAtLevel={noop}
        onOpenVideos={noop}
      />
    </JumpBackInColumn>
  );
}
