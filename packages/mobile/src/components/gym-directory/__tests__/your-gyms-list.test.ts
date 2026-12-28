import { describe, expect, it } from 'vitest';
import type { Gym } from '@boardsesh/shared-schema';
import { buildYourGymsItems, runsGym, yourGymsHasGyms, yourGymsSections, type YourGymsSource } from '../your-gyms-list';

const VIEWER = 'viewer-1';

function gym(uuid: string, overrides: Partial<Gym> = {}): Gym {
  return {
    uuid,
    name: uuid,
    ownerId: 'someone-else',
    myRole: null,
    canEdit: false,
    isFollowedByMe: false,
    ...overrides,
  } as unknown as Gym;
}

function source(gyms: Gym[][], hasMore = false): YourGymsSource {
  return { pages: gyms.map((page) => ({ gyms: page })), hasMore };
}

const owned = gym('owned', { ownerId: VIEWER, myRole: 'admin', canEdit: true });
const member = gym('member', { myRole: 'member' });
const covered = gym('covered', { canEdit: true });
const followed = gym('followed', { isFollowedByMe: true });

describe('runsGym', () => {
  it('counts ownership, any member role and community edit access', () => {
    expect(runsGym(gym('a', { ownerId: VIEWER }), VIEWER)).toBe(true);
    expect(runsGym(member, VIEWER)).toBe(true);
    expect(runsGym(covered, VIEWER)).toBe(true);
    expect(runsGym(followed, VIEWER)).toBe(false);
    // No viewer id: an owner match can't be made, the other two still count.
    expect(runsGym(gym('b', { ownerId: VIEWER }), undefined)).toBe(false);
  });
});

describe('yourGymsSections', () => {
  it('keeps the run list as the server sent it, without repeats across pages', () => {
    const sections = yourGymsSections(
      source([
        [owned, member],
        [member, covered],
      ]),
      source([]),
      VIEWER,
    );
    expect(sections.run.map((entry) => entry.uuid)).toEqual(['owned', 'member', 'covered']);
  });

  it("drops the run gyms the followed read always returns, and gyms you don't follow", () => {
    const notFollowed = gym('stranger');
    const sections = yourGymsSections(source([[owned]]), source([[owned, member, followed, notFollowed]]), VIEWER);
    expect(sections.followed.map((entry) => entry.uuid)).toEqual(['followed']);
  });

  it('lists a gym you run and follow once, under the gyms you run', () => {
    const ownedAndFollowed = { ...owned, isFollowedByMe: true } as Gym;
    const sections = yourGymsSections(source([[ownedAndFollowed]]), source([[ownedAndFollowed, followed]]), VIEWER);
    expect(sections.run.map((entry) => entry.uuid)).toEqual(['owned']);
    expect(sections.followed.map((entry) => entry.uuid)).toEqual(['followed']);
  });

  it('keeps a followed gym you run out of the followed section before its run page loads', () => {
    const laterRunPage = gym('later', { canEdit: true, isFollowedByMe: true });
    const sections = yourGymsSections(source([[owned]], true), source([[laterRunPage, followed]]), VIEWER);
    expect(sections.followed.map((entry) => entry.uuid)).toEqual(['followed']);
  });

  it('leaves out a followed gym that went private, which would open on not found', () => {
    const wentPrivate = gym('went-private', { isFollowedByMe: true, isPublic: false });
    const sections = yourGymsSections(source([]), source([[wentPrivate, followed]]), VIEWER);
    expect(sections.followed.map((entry) => entry.uuid)).toEqual(['followed']);
  });

  it('is empty before either read answers', () => {
    expect(
      yourGymsSections({ pages: undefined, hasMore: false }, { pages: undefined, hasMore: false }, VIEWER),
    ).toEqual({ run: [], followed: [] });
  });
});

describe('buildYourGymsItems', () => {
  it('heads each section, then its gyms, run first', () => {
    const items = buildYourGymsItems(source([[owned]]), source([[followed]]), VIEWER);
    expect(items.map((item) => item.key)).toEqual(['header:run', 'run:owned', 'header:followed', 'followed:followed']);
  });

  it('draws no heading for an empty section', () => {
    expect(buildYourGymsItems(source([]), source([[followed]]), VIEWER).map((item) => item.key)).toEqual([
      'header:followed',
      'followed:followed',
    ]);
    expect(buildYourGymsItems(source([[owned]]), source([[owned]]), VIEWER).map((item) => item.key)).toEqual([
      'header:run',
      'run:owned',
    ]);
  });

  it('gives each section its own "more" row while its read has another page', () => {
    const items = buildYourGymsItems(source([[owned]], true), source([[followed]], true), VIEWER);
    expect(items.map((item) => item.key)).toEqual([
      'header:run',
      'run:owned',
      'more:run',
      'header:followed',
      'followed:followed',
      'more:followed',
    ]);
  });

  it('keeps the followed heading and next page when its first page held only gyms you run', () => {
    const items = buildYourGymsItems(source([[owned]]), source([[owned]], true), VIEWER);
    expect(items.map((item) => item.key)).toEqual(['header:run', 'run:owned', 'header:followed', 'more:followed']);
  });

  it('offers Try again under a section whose read failed before holding anything', () => {
    const items = buildYourGymsItems(source([[owned]]), { pages: undefined, hasMore: false, failed: true }, VIEWER);
    expect(items.map((item) => item.key)).toEqual(['header:run', 'run:owned', 'header:followed', 'error:followed']);
    expect(yourGymsHasGyms(items)).toBe(true);
  });

  it('holds no gym when the only rows are a failed section', () => {
    const items = buildYourGymsItems(source([[]]), { pages: undefined, hasMore: false, failed: true }, VIEWER);
    expect(items.map((item) => item.key)).toEqual(['header:followed', 'error:followed']);
    expect(yourGymsHasGyms(items)).toBe(false);
  });

  it('is empty when you neither run nor follow a gym', () => {
    expect(buildYourGymsItems(source([[]]), source([[]]), VIEWER)).toEqual([]);
  });
});
