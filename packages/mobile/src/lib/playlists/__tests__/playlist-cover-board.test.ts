import { describe, expect, it } from 'vitest';
import type { PlaylistCoverClimb } from '@boardsesh/graphql/operations/playlists';
import { getBoardConfigForClimb } from '../board-details-for-playlist';
import { resolvePlaylistCoverRender } from '../playlist-cover-board';
import type { PlaylistRenderBoard } from '../use-playlist-render-board';

// Kilter Homewall 7x10 at 40°, the board of the Discover fixtures.
const HOMEWALL: PlaylistRenderBoard = { boardName: 'kilter', layoutId: 8, sizeId: 17, setIds: '26,27', angle: 40 };
// "Even Keel", a real Homewall climb.
const EVEN_KEEL: PlaylistCoverClimb = {
  uuid: '9E74A82E3E894F5EB38E12918A710048',
  frames: 'p4131r44p4180r45p4186r43p4246r43p4298r43p4301r43p4352r42p4361r43p4378r45p4382r42p4408r45p4413r43',
  layoutId: 8,
  compatibleSizeIds: [17],
};

describe('resolvePlaylistCoverRender', () => {
  it('draws on the climber’s own board when the climb fits it', () => {
    expect(resolvePlaylistCoverRender('kilter', EVEN_KEEL, HOMEWALL)).toEqual({
      climbUuid: EVEN_KEEL.uuid,
      frames: EVEN_KEEL.frames,
      boardName: 'kilter',
      layoutId: 8,
      sizeId: 17,
      setIds: '26,27',
    });
  });

  it('draws a climb that needs another size at the size closest to the climber’s board', () => {
    // Fits only the Homewall 10x10, and the climber is on the 7x10.
    const climb = { ...EVEN_KEEL, compatibleSizeIds: [21] };
    expect(resolvePlaylistCoverRender('kilter', climb, HOMEWALL)).toMatchObject({
      layoutId: 8,
      sizeId: 21,
      // The 10x10's own sets, not the biggest size's.
      setIds: '26,27',
    });
  });

  it('draws a climb from another layout on that layout, and with no board of theirs at the biggest size', () => {
    const original = { ...EVEN_KEEL, layoutId: 1, compatibleSizeIds: null };
    const originalDefault = getBoardConfigForClimb('kilter', 1, null);
    expect(resolvePlaylistCoverRender('kilter', original, HOMEWALL)).toMatchObject({
      layoutId: 1,
      sizeId: originalDefault?.sizeId,
      setIds: originalDefault?.setIds.join(','),
    });
    const homewallDefault = getBoardConfigForClimb('kilter', 8, [17]);
    expect(resolvePlaylistCoverRender('kilter', EVEN_KEEL, null)).toMatchObject({
      layoutId: 8,
      sizeId: homewallDefault?.sizeId,
      setIds: homewallDefault?.setIds.join(','),
    });
  });

  it('draws a climb whose holds the climber’s wall lacks on its layout with every set', () => {
    // Every Even Keel hold is on the mainline set (26); a wall with only set 27 lacks them all.
    const boltOnsOnly: PlaylistRenderBoard = { ...HOMEWALL, setIds: '27' };
    const homewallDefault = getBoardConfigForClimb('kilter', 8, [17]);
    expect(homewallDefault?.setIds).toContain(26);
    expect(resolvePlaylistCoverRender('kilter', EVEN_KEEL, boltOnsOnly)).toMatchObject({
      sizeId: homewallDefault?.sizeId,
      setIds: homewallDefault?.setIds.join(','),
    });
  });

  it('draws nothing it cannot draw truthfully', () => {
    expect(resolvePlaylistCoverRender('kilter', null, HOMEWALL)).toBeNull();
    expect(resolvePlaylistCoverRender('kilter', { ...EVEN_KEEL, frames: '' }, HOMEWALL)).toBeNull();
    expect(resolvePlaylistCoverRender('not-a-board', EVEN_KEEL, HOMEWALL)).toBeNull();
    // Woods with no sizes: a guessed size would draw a different climb, on the
    // climber's own Woods board as well.
    expect(
      resolvePlaylistCoverRender(
        'woods',
        { ...EVEN_KEEL, layoutId: 1, compatibleSizeIds: null },
        { boardName: 'woods', layoutId: 1, sizeId: 1, setIds: '1', angle: 40 },
      ),
    ).toBeNull();
    // An empty size list (Postgres `{}`) knows no more than a missing one.
    expect(
      resolvePlaylistCoverRender(
        'woods',
        { ...EVEN_KEEL, layoutId: 1, compatibleSizeIds: [] },
        { boardName: 'woods', layoutId: 1, sizeId: 1, setIds: '1', angle: 40 },
      ),
    ).toBeNull();
    expect(resolvePlaylistCoverRender('woods', { ...EVEN_KEEL, layoutId: 1, compatibleSizeIds: [] }, null)).toBeNull();
  });
});
