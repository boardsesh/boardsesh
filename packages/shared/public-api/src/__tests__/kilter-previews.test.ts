import { describe, expect, it } from 'vite-plus/test';
import { KilterPreviewQuerySchema, KilterPreviewSchema } from '../kilter-previews';

const uuid = '9c148ce710184d489401fc7c17caee4c';
const query = { uuid, angle: '35' };
const preview = {
  uuid,
  angle: 35,
  layoutId: 8,
  sizeId: 25,
  setIds: [26, 27, 28, 29],
  setup: 'Homewall · 10×12 · Main + Aux + both kickers',
  name: 'Example',
  setter: 'Alex',
  title: 'Example at 35°',
  description: 'Example on Kilter Homewall at 35°.',
  url: `https://www.boardsesh.com/kilter/homewall/10x12-full-ride/main-kicker_main_aux-kicker_aux/35/view/example-${uuid}`,
  image: `https://api.boardsesh.com/v1/previews/kilter.jpg?uuid=${uuid}&angle=35`,
};

describe('Kilter preview contract', () => {
  it.each([uuid, 'e5de1310-b226-42f8-a2e0-96c32454f2f4'])('preserves the shared UUID %s', (id) => {
    for (let angle = 0; angle <= 70; angle += 5) {
      const params = { uuid: id, angle: String(angle) };
      expect(KilterPreviewQuerySchema.parse(params)).toEqual(params);
    }
  });
  it.each([
    { ...query, uuid: uuid.toUpperCase() },
    { ...query, uuid: 'invalid' },
    { ...query, url: 'example' },
    { uuid },
    { angle: '5' },
  ])('rejects malformed or additional parameters %o', (params) => {
    expect(KilterPreviewQuerySchema.safeParse(params).success).toBe(false);
  });
  it.each(['00', '5.0', ' 5', '8', '75', '-5', '1e1'])('rejects an invalid angle %s', (angle) => {
    expect(KilterPreviewQuerySchema.safeParse({ ...query, angle }).success).toBe(false);
  });
  it('only sends the public summary', () => {
    expect(KilterPreviewSchema.parse(preview)).toEqual(preview);
    expect(KilterPreviewSchema.parse({ ...preview, image: null }).image).toBeNull();
    for (const invalid of [
      { title: '' },
      { description: '' },
      { image: 'https://ws.boardsesh.com/og/climb' },
      { url: 'https://example.org/kilter/' },
      { frames: 'p1r1' },
      { userId: '123' },
      { name: 'x'.repeat(101) },
      { setter: '' },
      { angle: 7 },
      { layoutId: 2 },
      { sizeId: 0 },
      { setIds: [] },
      { setup: '' },
    ]) {
      expect(KilterPreviewSchema.safeParse({ ...preview, ...invalid }).success).toBe(false);
    }
  });
});
