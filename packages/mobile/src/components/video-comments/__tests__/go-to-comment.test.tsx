// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  breaks,
  comeFor,
  held,
  lines,
  openComments,
  panel,
  press,
  resetComments,
  server,
  settled,
  video,
} from './comments-harness';

import { ANSWERS, ASKED, comment, COMMENTS, MINE } from '../../../dev/fixtures/comments';
import { styleOf } from '../../video-post/__tests__/fake-native';
import { scrolledTo, scrolling } from '../../video-player/__tests__/fake-sheets';
import { MOST_PAGES } from '../use-go-to-comment';

const [THANKS] = ANSWERS;
const many = (count: number) =>
  Array.from({ length: count }, (_each, index) => comment({ uuid: `c${index}`, body: `no. ${index}` }));
const offsets = () => server.reads.filter(({ parent }) => parent === null).map(({ offset }) => offset);
/** What the comment with another background says. */
const marked = () =>
  screen
    .queryAllByRole('listitem')
    .filter((line) => styleOf(line.firstElementChild).backgroundColor === 'marked')
    .map((line) => line.textContent);
const drawnAgain = () => act(() => video.redraw());
const arrives = (uuid: string) => waitFor(() => expect(scrolledTo).toEqual([uuid]));
/** Long enough for it to have scrolled, if it was going to. */
const waits = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));

beforeEach(() => {
  resetComments();
  scrolledTo.length = 0;
  server.comments = COMMENTS;
  server.replies = ANSWERS;
});
afterEach(cleanup);

describe('coming for one comment', () => {
  it('opens the comments at that one, and marks it', async () => {
    await comeFor(MINE.uuid);
    await arrives(MINE.uuid);
    expect(marked()).toEqual([expect.stringContaining('Sent it the same way')]);
    expect(offsets()).toEqual([0]);
  });

  it('tries again while the list is not ready to scroll', async () => {
    scrolling.refusals = 3;
    await comeFor(MINE.uuid);
    await arrives(MINE.uuid);
  });

  it('opens the replies that a reply is in', async () => {
    await comeFor(THANKS.uuid, ASKED.uuid);
    await arrives(THANKS.uuid);
    expect(server.reads.at(-1)).toMatchObject({ parent: ASKED.uuid });
    expect(marked()).toEqual([expect.stringContaining('Thanks! Going up tonight.')]);
  });

  it('gets the pages above one from a while ago', async () => {
    server.comments = many(70);
    await comeFor('c65');
    await arrives('c65');
    expect(offsets()).toEqual([0, 20, 40, 60]);
  });

  it('opens replies that are not on the first page', async () => {
    server.comments = [...many(30), ASKED];
    await comeFor(THANKS.uuid, ASKED.uuid);
    await arrives(THANKS.uuid);
  });

  it('only opens the comments when the notice does not say which one', async () => {
    await comeFor(null);
    await waits();
    expect([panel() !== null, scrolledTo, marked()]).toEqual([true, [], []]);
  });

  it('shows the comments when it is not there any more, and asks once', async () => {
    await comeFor('gone');
    await waits();
    expect([lines().length > 0, scrolledTo, offsets()]).toEqual([true, [], [0]]);
  });

  it('shows the comments when only the reply is gone', async () => {
    await comeFor('gone', ASKED.uuid);
    await waitFor(() => expect(lines().some((line) => line.includes('Thanks!'))).toBe(true));
    await waits();
    expect([scrolledTo, server.reads.length]).toEqual([[], 2]);
  });

  it('stops looking after a while', async () => {
    server.comments = many((MOST_PAGES + 5) * 20);
    await comeFor('gone');
    await waitFor(() => expect(offsets()).toHaveLength(MOST_PAGES + 1));
    await waits();
    expect(offsets()).toHaveLength(MOST_PAGES + 1);
  });

  it('stops when the next page is not coming', async () => {
    server.comments = many(400);
    let count = 0;
    server.read = () => {
      count += 1;
      return count === 1
        ? Promise.resolve(true)
        : new Promise((resolve) => setTimeout(resolve, 2)).then(() => breaks());
    };
    await comeFor('c25');
    await waitFor(() => expect(count).toBe(2));
    await waits();
    expect([scrolledTo, count, lines().length]).toEqual([[], 2, 20]);
  });

  it('leaves the list alone once they scroll it themselves', async () => {
    server.comments = many(40);
    const { wait, end } = held();
    let count = 0;
    server.read = () => {
      count += 1;
      return count === 2 ? wait() : Promise.resolve(true);
    };
    await comeFor('c35');
    fireEvent.touchMove(screen.getAllByRole('list')[0]);
    await end();
    await waits();
    expect([lines().length, scrolledTo, marked()]).toEqual([40, [], []]);
  });
});

describe('comments that are here from an earlier visit', () => {
  it('waits for the ones from just now before it gives up', async () => {
    const view = await openComments();
    view.unmount();
    const NEW = comment({ uuid: 'new', body: 'Just now' });
    server.comments = [COMMENTS[0], NEW, ...COMMENTS.slice(1)];
    const { wait, end } = held();
    server.read = wait;
    await comeFor(NEW.uuid);
    expect(scrolledTo).toEqual([]);
    await end();
    await arrives(NEW.uuid);
  });
});

describe('when the comments can not open at once', () => {
  it('waits until it is known that they are on for this climber', async () => {
    server.commentsOpen = false;
    await comeFor(MINE.uuid);
    expect(panel()).toBeNull();
    server.commentsOpen = true;
    drawnAgain();
    await settled();
    await arrives(MINE.uuid);
  });

  it('does not wait for a climber who went to another video', async () => {
    server.commentsOpen = false;
    await comeFor(MINE.uuid);
    video.isActive = false;
    drawnAgain();
    Object.assign(video, { isActive: true });
    server.commentsOpen = true;
    drawnAgain();
    await settled();
    expect(panel()).toBeNull();
  });

  it('goes there once: opened again, they start at the top', async () => {
    await comeFor(MINE.uuid);
    await arrives(MINE.uuid);
    video.isActive = false;
    drawnAgain();
    expect(panel()).toBeNull();
    video.isActive = true;
    drawnAgain();
    expect(panel()).toBeNull();
    await press('open the comments');
    await waits();
    expect([scrolledTo, marked()]).toEqual([[MINE.uuid], []]);
  });
});
