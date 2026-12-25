// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  breaks,
  field,
  has,
  held,
  lineOf,
  lines,
  openComments,
  panel,
  press,
  pressOn,
  profiles,
  resetComments,
  server,
  settled,
  types,
  video,
} from './comments-harness';

import { ANSWERS, ASKED, comment, COMMENTS } from '../../../dev/fixtures/comments';
import { finger } from '../../video-player/__tests__/fake-gestures';
import { native, pressBack, styleOf } from '../../video-post/__tests__/fake-native';

const HALF = 400;
const MOST = 720;
/** How much of it stands above the bottom of the screen. Nothing is drawn again here when a shared value changes. */
const height = () => {
  act(() => video.redraw());
  const { height: whole, transform } = styleOf(panel());
  return Number(whole) - (transform as { translateY: number }[])[0].translateY;
};
const videoScale = () => {
  act(() => video.redraw());
  return (styleOf(screen.getByTestId('video')).transform as Record<string, number>[]).find((each) => 'scale' in each)
    ?.scale;
};

beforeEach(() => {
  resetComments();
  server.comments = COMMENTS;
  server.replies = ANSWERS;
});
afterEach(cleanup);

describe('opening the comments', () => {
  it('shows them at half height, newest first, under a smaller video that goes on', async () => {
    await openComments();
    expect(height()).toBe(HALF);
    expect(videoScale()).toBeLessThan(0.6);
    expect([lines()[0].includes('That heel at '), lines()[1].includes('Is the left foot')]).toEqual([true, true]);
    expect([video.did, server.reads]).toEqual([[], [{ parent: null, limit: 20, offset: 0 }]]);
  });

  it('spins until they are there, and says so when they are not coming', async () => {
    const { wait, end } = held();
    server.read = wait;
    await openComments();
    expect(screen.queryByLabelText('Getting the video ready')).not.toBeNull();
    server.read = async () => true;
    await end(breaks());
    expect(panel()?.textContent).toContain('The comments didn’t load.');
    await press('Try again');
    expect(lines().length).toBeGreaterThan(COMMENTS.length - 1);
  });

  it('asks for the first one while there is none', async () => {
    server.comments = [];
    await openComments();
    expect(panel()?.textContent).toContain('No comments yet');
  });

  it('gets more when they ask for more, from where it was', async () => {
    server.comments = Array.from({ length: 25 }, (_each, index) =>
      comment({ uuid: `c${index}`, body: `no. ${index}` }),
    );
    await openComments();
    expect(lines().length).toBe(20);
    await press('Show more');
    expect([lines().length, has('Show more')]).toEqual([25, false]);
    expect(server.reads.map(({ offset }) => offset)).toEqual([0, 20]);
  });

  it('opens the replies under a comment, and closes them again', async () => {
    await openComments();
    await press('Show 2 replies');
    expect(server.reads.at(-1)).toEqual({ parent: ASKED.uuid, limit: 100, offset: 0 });
    const [first, second] = ['Yes, right on the edge', 'Thanks! Going up'].map((words) =>
      lines().findIndex((line) => line.includes(words)),
    );
    expect([first, second]).toEqual([2, 3]);
    await press('Hide replies');
    expect(lines().some((line) => line.includes('Thanks!'))).toBe(false);
  });

  it('opens a climber from their face', async () => {
    await openComments();
    await pressOn('Is the left foot', 'face of Robin');
    expect(profiles).toEqual(['story-robin']);
  });

  it('keeps what people wrote out of recordings of the app', async () => {
    await openComments();
    expect(screen.getByTestId('masked').textContent).toContain('That heel');
  });
});

describe('its two heights', () => {
  it('goes up and down with the handle, for a screen reader as well', async () => {
    await openComments();
    expect(screen.getByTestId('comments-handle').dataset.value).toBe('Half the screen');
    await press('swipe up on comments-handle');
    expect([height(), screen.getByTestId('comments-handle').dataset.value]).toEqual([MOST, 'Most of the screen']);
    await press('swipe down on comments-handle');
    expect(height()).toBe(HALF);
  });

  it('follows a finger, and lands at the nearest one', async () => {
    await openComments();
    const pan = finger.settings('swipe');
    const does = (step: string, event: object) => act(() => (pan.get(step) as (event: object) => void)(event));
    does('onStart', {});
    does('onEnd', { translationY: 0, velocityY: -4000 });
    expect(height()).toBe(MOST);
  });

  it('closes when it is pulled down, or thrown', async () => {
    await openComments();
    const pan = finger.settings('swipe');
    act(() => (pan.get('onStart') as () => void)());
    act(() => (pan.get('onEnd') as (event: object) => void)({ velocityY: 4000 }));
    await settled();
    expect(panel()).toBeNull();
  });

  it('is beside the video where there is room, as high as the screen', async () => {
    native.window = { width: 1194, height: 834 };
    await openComments();
    expect([styleOf(panel()).height, videoScale(), screen.queryByTestId('comments-handle')]).toEqual([834, 1, null]);
  });

  it('stands on top of the keyboard, with something to read above it', async () => {
    server.keyboard = 336;
    await openComments();
    expect(height()).toBe(636);
  });
});

describe('the way out', () => {
  it.each<[string, () => void | Promise<void>]>([
    ['✕', () => press('Close')],
    ['Android’s Back', () => pressBack()],
  ])('is %s, and puts the video back', async (_what, leave) => {
    await openComments();
    await leave();
    await settled();
    expect([panel(), videoScale()]).toEqual([null, 1]);
  });

  it('keeps what they were writing for the next time', async () => {
    await openComments();
    await pressOn('Is the left foot', 'Reply, Robin');
    await types('Yes it is');
    await press('Close');
    await press('open the comments');
    expect([field().value, panel()?.textContent?.includes('Replying to Robin')]).toEqual(['Yes it is', true]);
  });
});

describe('a time in a comment', () => {
  it('goes to that moment and stops there', async () => {
    await openComments();
    await press('0:12', 'link');
    expect([video.did, video.at]).toEqual([['pause', 'go to 12'], 12]);
  });

  it('is an action for a screen reader', async () => {
    await openComments();
    await pressOn('is where I always fell', 'Go to 0:12');
    expect(video.at).toBe(12);
  });

  it('is only words past the end of the video', async () => {
    server.comments = [comment({ body: 'Opens at 7:30, see 0:24' })];
    await openComments();
    expect(screen.getAllByRole('link').map((each) => each.textContent)).toEqual(['0:24']);
  });
});

describe('the video while they type', () => {
  it('stops, goes on after, and has its time in reach', async () => {
    await openComments();
    expect(has('Add 0:07')).toBe(false);
    await types('Left foot at');
    expect([video.did, has('Add 0:07')]).toEqual([['pause'], true]);
    await press('Add 0:07');
    expect(field().value).toBe('Left foot at 0:07 ');
    act(() => field().blur());
    expect([video.did, has('Add 0:07')]).toEqual([['pause', 'play'], false]);
  });

  it('stays at the time they went to', async () => {
    await openComments();
    await types('Do you mean');
    await press('0:12', 'link');
    act(() => field().blur());
    expect([video.phase, video.at, has('Add 0:12')]).toEqual(['paused', 12, true]);
  });

  it('stops from the start with a screen reader, which begins at the title', async () => {
    server.screenReader = true;
    await openComments();
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));
    expect([video.did, server.focused]).toEqual([['pause'], ['Comments']]);
    await press('Close');
    expect(video.did).toEqual(['pause', 'play']);
  });
});

it('says whose comment a reply answers, where only the buttons are read', async () => {
  await openComments();
  expect(lineOf('Is the left foot').queryByRole('button', { name: 'Reply, Robin' })).not.toBeNull();
});
