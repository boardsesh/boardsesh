import { STORY_BOARDS } from './boards';

// The MoonBoard CPP replay (84f5e9…) has Aura thumbnails for exactly these
// SearchClimbs rows. Keep the solo accessory first and the wall climb next.
const MOONBOARD_ACTIVITY = {
  renderMode: 'aura',
  climbs: [
    {
      uuid: '7fc49fa0-dcad-5977-b339-190127cb9be7',
      name: 'BIRTHDAY CAKE TRAIL MIX',
      difficulty: '6b+/V4',
      setter_username: 'Dana Rader',
      frames: 'p48r42p52r42p124r43p128r43p147r43p166r43p93r43p190r44',
    },
    {
      uuid: '62f43f16-9ac8-59d7-8803-794268fec151',
      name: 'MOON GIRL',
      difficulty: '6b+/V4',
      setter_username: 'Dana Rader',
      frames: 'p16r42p48r42p108r43p128r43p152r43p161r43p55r43p73r43p93r43p196r44',
    },
  ],
} as const;

export function nativeActivityFixture(boardId: string | undefined) {
  const fixture = STORY_BOARDS[boardId ?? ''];
  if (!fixture?.climbs.length) {
    throw new Error(`Missing native board fixture ${boardId}`);
  }
  return boardId === 'moonboard-2024'
    ? { board: fixture.board, ...MOONBOARD_ACTIVITY }
    : { ...fixture, renderMode: 'classic' as const };
}
