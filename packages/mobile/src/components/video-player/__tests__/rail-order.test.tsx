// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { app } from './fake-app';
import { finger } from './fake-gestures';
import { list } from './fake-list';
import { alive, has, player, plays, press, settled, startOver, watch } from './watching';

import { myRow, post, row, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import { shownPost, shownRow } from '../../../lib/climb-videos/shown-video';
import { videoCommentCounts } from '../../../lib/climb-videos/video-comment-counts';
import { RAIL_BUTTON_IDS, videoRailStore, type RailButtonId } from '../../../lib/video-rail';
import { players } from '../../video-compare/__tests__/fake-video';
import { native, styleOf } from '../../video-post/__tests__/fake-native';
import { openVideo } from '../open-video';
import { VideoScreen } from '../VideoScreen';

const page = () => screen.getByTestId('page-words');
const RAIL_WORDS: Record<string, string> = {
  '12': 'like',
  '13': 'like',
  '3': 'comments',
  Compare: 'compare',
  '': 'climb',
};
/** What is on the rail, from the top. */
const rail = () => {
  const slots = page().lastElementChild?.firstElementChild?.children ?? [];
  return [...slots].map(({ textContent }) => RAIL_WORDS[textContent] ?? textContent);
};
/** The rows of ⋯. */
const menu = () => {
  const group = screen.queryByRole('group');
  return group
    ? within(group)
        .getAllByRole('button')
        .map(({ textContent }) => textContent)
    : [];
};
const video = shownRow(row({ likeCount: 12, commentCount: 3 }));
const hide = (...ids: RailButtonId[]) => act(() => ids.forEach((id) => videoRailStore.setVisible(id, false)));
const nameBox = (root: HTMLElement) => {
  const { left, width } = styleOf([...within(root).getByTestId('page-words').children].at(-2) ?? null);
  return { left, width };
};

beforeEach(() => {
  startOver();
  videoCommentCounts.clear();
  videoRailStore.restoreDefaults();
  app.commentsOpen = true;
  app.compare = () => app.done.push('compare');
});
afterEach(cleanup);

describe('the rail nobody changed', () => {
  it('draws exactly what it drew before there was a choice', async () => {
    await watch(video);
    expect(page().lastElementChild?.outerHTML).toMatchInlineSnapshot(
      `"<div data-style="{&quot;position&quot;:&quot;absolute&quot;,&quot;pointerEvents&quot;:&quot;box-none&quot;,&quot;left&quot;:324,&quot;width&quot;:72,&quot;bottom&quot;:114}"><div data-style="{&quot;alignItems&quot;:&quot;center&quot;,&quot;gap&quot;:4,&quot;pointerEvents&quot;:&quot;box-none&quot;}"><button role="button" aria-label="Like, 12 likes" data-style="{&quot;width&quot;:&quot;100%&quot;,&quot;minHeight&quot;:56,&quot;alignItems&quot;:&quot;center&quot;,&quot;justifyContent&quot;:&quot;center&quot;}" aria-selected="false"><div data-style="{&quot;shadowColor&quot;:&quot;#000&quot;,&quot;shadowOpacity&quot;:0.8,&quot;shadowRadius&quot;:5,&quot;shadowOffset&quot;:{&quot;width&quot;:0,&quot;height&quot;:0}}"></div><span data-lines="1" data-shrinks="true" data-largest="1.2">12</span></button><button role="button" aria-label="3 comments" data-style="{&quot;width&quot;:&quot;100%&quot;,&quot;minHeight&quot;:56,&quot;alignItems&quot;:&quot;center&quot;,&quot;justifyContent&quot;:&quot;center&quot;}"><div data-style="{&quot;shadowColor&quot;:&quot;#000&quot;,&quot;shadowOpacity&quot;:0.8,&quot;shadowRadius&quot;:5,&quot;shadowOffset&quot;:{&quot;width&quot;:0,&quot;height&quot;:0}}"></div><span data-lines="1" data-shrinks="true" data-largest="1.2">3</span></button><button role="button" aria-label="Compare" data-style="{&quot;width&quot;:&quot;100%&quot;,&quot;minHeight&quot;:56,&quot;alignItems&quot;:&quot;center&quot;,&quot;justifyContent&quot;:&quot;center&quot;}"><div data-style="{&quot;shadowColor&quot;:&quot;#000&quot;,&quot;shadowOpacity&quot;:0.8,&quot;shadowRadius&quot;:5,&quot;shadowOffset&quot;:{&quot;width&quot;:0,&quot;height&quot;:0}}"></div><span data-lines="1" data-shrinks="true" data-largest="1.2">Compare</span></button><i data-testid="climb picture"></i></div></div>"`,
    );
    const names = [...page().children].at(-2);
    expect(names?.outerHTML.slice(0, 200)).toMatchInlineSnapshot(
      `"<div data-style="{&quot;position&quot;:&quot;absolute&quot;,&quot;pointerEvents&quot;:&quot;box-none&quot;,&quot;alignItems&quot;:&quot;stretch&quot;,&quot;gap&quot;:8,&quot;left&quot;:16,&quot;width&"`,
    );
    expect([rail(), menu()]).toEqual([['like', 'comments', 'compare', 'climb'], ['Share link']]);
  });
});

describe('an order of their own', () => {
  it('shows at once in a player that is open, and goes back in one step', async () => {
    await watch(video);
    // Past Climb later, which is not there for whoever is signed out, and past Compare.
    act(() => videoRailStore.move('climb', -1));
    act(() => videoRailStore.move('climb', -1));
    act(() => videoRailStore.move('comments', -1));
    expect(rail()).toEqual(['comments', 'like', 'climb', 'compare']);
    act(() => videoRailStore.restoreDefaults());
    expect(rail()).toEqual(['like', 'comments', 'compare', 'climb']);
  });

  it('never starts the video again', async () => {
    await watch(video);
    await plays();
    const [playing, made, pageBefore] = [player(), players.length, page()];
    const changes = [
      () => videoRailStore.move('climb', -1),
      () => videoRailStore.setVisible('like', false),
      () => videoRailStore.setAllVisible(false),
      () => videoRailStore.restoreDefaults(),
    ];
    for (const change of changes) {
      act(change);
      await settled();
      // The same page with the same player in it, and no other was made on the way.
      expect([page() === pageBefore, alive().includes(playing), playing.playing]).toEqual([true, true, true]);
      expect(players).toHaveLength(made);
    }
  });
});

describe('a button they hid', () => {
  it('is on top in ⋯, once and in their order, and does there what it did', async () => {
    hide('comments', 'compare');
    act(() => videoRailStore.move('compare', -1));
    await watch(video);
    const others = ['Share link'];
    expect([rail(), menu()]).toEqual([
      ['like', 'climb'],
      ['Compare', '3 comments', ...others],
    ]);
    press('Compare');
    expect(app.done).toEqual(['compare']);
    press('3 comments');
    expect(screen.getByRole('region').getAttribute('aria-label')).toBe('Comments on video-1');
    press('close the comments');
    act(() => videoRailStore.setVisible('compare', true));
    expect([rail(), menu()]).toEqual([
      ['like', 'compare', 'climb'],
      ['3 comments', ...others],
    ]);
  });

  it('gives the climb no row there, because its name opens it', async () => {
    hide('climb');
    await watch(video);
    expect([rail(), menu()]).toEqual([['like', 'comments', 'compare'], ['Share link']]);
    act(() =>
      within(page())
        .getByRole('button', { name: /^Floats Your Boat/ })
        .click(),
    );
    expect(app.done).toEqual(['open the climb']);
  });

  it('still likes with two taps, and ⋯ can take that back', async () => {
    app.vote = async (wantVoted) => ({ userVote: wantVoted ? 1 : null, upvotes: wantVoted ? 13 : 12 });
    hide('like');
    await watch(video);
    await plays();
    expect([rail(), menu()[0]]).toEqual([['comments', 'compare', 'climb'], 'Like, 12 likes']);
    finger.tapsTwice();
    await settled();
    expect([app.votes, screen.queryByTestId('like-burst') !== null]).toEqual([[true], true]);
    press('Remove like, 13 likes');
    await settled();
    expect([app.votes, menu()[0]]).toEqual([[true, false], 'Like, 12 likes']);
  });

  it('says how many likes there are after one from ⋯, and nothing after one on the rail', async () => {
    await watch(video);
    press('Like, 12 likes');
    press('Remove like, 13 likes');
    expect(native.said).toEqual([]);
    hide('like');
    press('Like, 12 likes');
    expect(native.said).toEqual(['13 likes']);
    press('Remove like, 13 likes');
    expect(native.said).toEqual(['13 likes', '12 likes']);
  });

  it('says no number for a like that can’t go out', async () => {
    app.isOffline = true;
    hide('like');
    await watch(video);
    press('Like, 12 likes');
    await settled();
    expect([native.said, menu()[0]]).toEqual([[], 'Like, 12 likes']);
  });

  it('opens no comments later for a tap that came in after the page went', async () => {
    hide('comments');
    const videos = [video, shownRow(row({ id: 'video-2', commentCount: 1 }))];
    openVideo({ video, list: { videos, from: { kind: 'climber', userId: 'kim' } } });
    render(<VideoScreen id="video-1" onClose={() => {}} />);
    await settled();
    const oldRow = screen.getByRole('button', { name: '3 comments' });
    await list.dragsTo(1);
    act(() => oldRow.click());
    await list.dragsTo(0);
    expect(screen.queryByRole('region')).toBeNull();
    press('3 comments');
    expect(screen.getByRole('region').getAttribute('aria-label')).toBe('Comments on video-1');
  });
});

describe('a button this video can’t have', () => {
  it('stays away on one of their own that is going up, shown or hidden', async () => {
    app.compare = null;
    await watch(shownPost(post({ status: UPLOADING })));
    const before = menu();
    expect(rail()).toEqual(['climb']);
    hide('like', 'comments', 'compare');
    expect([rail(), menu()]).toEqual([['climb'], before]);
    expect(before.join()).not.toMatch(/Like|Comments|Compare/);
  });

  it('stays away while the server has comments off, shown or hidden', async () => {
    app.commentsOpen = false;
    await watch(video);
    expect(rail()).toEqual(['like', 'compare', 'climb']);
    hide('comments');
    expect([rail(), menu()]).toEqual([['like', 'compare', 'climb'], ['Share link']]);
  });

  it('leaves nothing on a video they reported', async () => {
    app.isReported = true;
    hide('like', 'comments', 'compare');
    await watch(video);
    expect([has('3 comments'), has('Compare'), menu()]).toEqual([false, false, []]);
  });
});

describe('the names beside the rail', () => {
  const videos = [video, shownRow(myRow({ id: 'video-2', state: 'PROCESSING' })), shownRow(row({ id: 'video-3' }))];
  const boxes = async () => {
    openVideo({ video: videos[0], list: { videos, from: { kind: 'climber', userId: 'kim' } } });
    render(<VideoScreen id="video-1" onClose={() => {}} />);
    await settled();
    await list.dragsTo(1);
    return [0, 1, 2].map((index) => nameBox(screen.getByTestId(`page ${index}`)));
  };

  it('keep their width while anything is on the rail, also on a video that has nothing for it', async () => {
    app.knowsClimb = false;
    hide('like', 'comments', 'climb');
    const [first, ...others] = await boxes();
    expect(others).toEqual([first, first]);
    // 72 points of rail, 4 of air beside it, and 8 between that and the names.
    expect(Number(first.left) + Number(first.width)).toBe(400 - 72 - 4 - 8);
  });

  it('get all of it on every video once the whole rail is hidden', async () => {
    hide(...RAIL_BUTTON_IDS);
    const [first, ...others] = await boxes();
    expect(others).toEqual([first, first]);
    expect(Number(first.left) + Number(first.width)).toBeCloseTo(400 - Number(first.left));
  });

  it('get it too when what is left is on no video of theirs', async () => {
    Object.assign(app, { commentsOpen: false, compare: null });
    hide('like', 'climb');
    await watch(video);
    expect(rail()).toEqual([]);
    const { left, width } = nameBox(document.body);
    expect(Number(left) + Number(width)).toBeCloseTo(400 - Number(left));
  });
});
