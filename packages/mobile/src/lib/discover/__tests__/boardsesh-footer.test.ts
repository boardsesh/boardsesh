import { describe, expect, it } from 'vite-plus/test';
import { boardseshFooterInput, boardseshFooterLists } from '../boardsesh-footer';

const KILTER_ORIGINAL = 'Kilter Board Original';
const KILTER_ANGLES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70];

function list(uuid: string, name: string, icon: string, layoutId = 1) {
  return { uuid, name, icon, boardType: 'kilter', layoutId, isGeneratedRecommendation: true };
}
const newBenchmarks = (angle: number) =>
  list(`new-${angle}`, `New benchmarks · ${KILTER_ORIGINAL} @ ${angle}°`, 'StarOutlined');
const crowd = (angle: number) =>
  list(`crowd-${angle}`, `Crowd Favorites · ${KILTER_ORIGINAL} @ ${angle}°`, 'LocalFireDepartmentOutlined');
const gems = (angle: number) =>
  list(`gems-${angle}`, `Hidden Gems · ${KILTER_ORIGINAL} @ ${angle}°`, 'DiamondOutlined');
const fresh = (angle: number) =>
  list(`fresh-${angle}`, `Fresh · ${KILTER_ORIGINAL} @ ${angle}°`, 'EnergySavingsLeafOutlined');
const ids = (lists: readonly { uuid: string }[]) => lists.map((entry) => entry.uuid);

describe('boardseshFooterInput', () => {
  it("asks for every Boardsesh list on the playlist's layout, new benchmarks included", () => {
    expect(boardseshFooterInput('kilter', 1)).toEqual({
      generatedRecommendation: true,
      sortBy: 'popular',
      boardType: 'kilter',
      layoutId: 1,
    });
    expect(boardseshFooterInput('kilter', null)).toEqual({
      generatedRecommendation: true,
      sortBy: 'popular',
      boardType: 'kilter',
    });
  });
});

describe('boardseshFooterLists', () => {
  const onScreen = crowd(40);

  it('shows one New benchmarks list, not one per angle, at the climber’s angle and first', () => {
    const lists = [crowd(40), gems(40), ...KILTER_ANGLES.map(newBenchmarks), fresh(40)];
    expect(ids(boardseshFooterLists(lists, { angle: 45 }, onScreen))).toEqual(['new-45', 'gems-40', 'fresh-40']);
  });

  it('keeps a kind with nothing at the climber’s angle, through its best other list', () => {
    const lists = [newBenchmarks(25), newBenchmarks(30), gems(40)];
    expect(ids(boardseshFooterLists(lists, { angle: 45 }, onScreen))).toEqual(['new-25', 'gems-40']);
  });

  it('leaves out the playlist on screen and the other angles of its kind', () => {
    const lists = [crowd(40), crowd(45), gems(45), newBenchmarks(45)];
    expect(ids(boardseshFooterLists(lists, { angle: 45 }, onScreen))).toEqual(['new-45', 'gems-45']);
  });

  it('on a New benchmarks list, fills the shelf with the other kinds', () => {
    const lists = [...KILTER_ANGLES.map(newBenchmarks), crowd(40), gems(40), fresh(40)];
    expect(ids(boardseshFooterLists(lists, { angle: 40 }, newBenchmarks(40)))).toEqual([
      'crowd-40',
      'gems-40',
      'fresh-40',
    ]);
  });

  it('picks one list per kind and layout when the server sends another layout too', () => {
    const homewall = list('gems-homewall', 'Hidden Gems · Kilter Homewall @ 40°', 'DiamondOutlined', 8);
    expect(ids(boardseshFooterLists([gems(40), homewall], { angle: 40 }, onScreen))).toEqual([
      'gems-40',
      'gems-homewall',
    ]);
  });
});
