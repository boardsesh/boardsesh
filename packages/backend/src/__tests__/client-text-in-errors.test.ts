import { describe, expect, it, vi } from 'vite-plus/test';
import { z } from 'zod';
import { SUPPORTED_BOARDS, type ConnectionContext } from '@boardsesh/shared-schema';

// No request below gets as far as the channel or the database.
vi.mock('../pubsub/index', () => ({ pubsub: {} }));
vi.mock('../db/client', () => ({ db: {}, dbRead: {} }));

import { invalidBoardNameError } from '../db/queries/util/table-select';
import { resolveCncConfig } from '../graphql/resolvers/cnc-packs/config';
import { socialCommentSubscriptions } from '../graphql/resolvers/social/comment-subscriptions';
import { newClimbFeedSubscription } from '../graphql/resolvers/social/new-climb-feed-subscription';
import { climbStatsSubscriptions } from '../graphql/resolvers/ticks/climb-stats-subscriptions';
import { assertAllowedImageHost } from '../lib/safe-image-fetch';
import { resolveSnapshotDay } from '../services/active-users-snapshot';
import { findCatalogEntry, validateCatalogOptions } from '../services/cnc/catalog';
import { sanitiseSvg } from '../services/cnc/svg-sanitiser';
import {
  validateBoardSerial,
  validateConnectionId,
  validateParticipantId,
  validateSessionId,
} from '../services/distributed-state/constants';
import { parseArrayTolerant, validateInput } from '../validation/schemas';

const LONG_NAME = 'a long name '.repeat(50);
const TWO_LINE_NAME = 'first line\nsecond line';

const context = {
  connectionId: 'client-text-in-errors',
  isAuthenticated: true,
  userId: 'client-text-in-errors-user',
} as ConnectionContext;

async function messageOf(run: () => unknown): Promise<string> {
  try {
    await run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('expected an error');
}

describe('invalidBoardNameError', () => {
  it('names the board that was asked for and the ones there are', () => {
    expect(invalidBoardNameError('kiltr').message).toBe(
      `Invalid board name: kiltr. Must be one of: ${SUPPORTED_BOARDS.join(', ')}`,
    );
    expect(invalidBoardNameError('kiltr', 'board type').message).toMatch(
      /^Invalid board type: kiltr\. Must be one of: /,
    );
  });

  it('repeats the start of a long name, on one line', () => {
    expect(invalidBoardNameError(LONG_NAME).message).toContain(`Invalid board name: ${LONG_NAME.slice(0, 64)}…. Must`);
    expect(invalidBoardNameError(TWO_LINE_NAME).message).toContain('Invalid board name: first line second line. Must');
  });
});

describe('errors of the live updates', () => {
  const subscriptions: [start: string, subscribe: (name: string) => unknown][] = [
    [
      'Invalid entity type: ',
      (name) =>
        socialCommentSubscriptions.commentUpdates
          .subscribe(undefined, { entityType: name, entityId: 'climb-1' }, context)
          .next(),
    ],
    [
      'Invalid boardType: ',
      (name) =>
        newClimbFeedSubscription.newClimbCreated.subscribe(undefined, { boardType: name, layoutId: 1 }, context).next(),
    ],
    [
      'Invalid board type: ',
      (name) =>
        climbStatsSubscriptions.climbStatsUpdated.subscribe(undefined, { boardType: name, layoutId: 1 }, context),
    ],
  ];

  it.each(subscriptions)('%s repeats the start of the name, on one line', async (start, subscribe) => {
    expect(await messageOf(() => subscribe('kiltr'))).toMatch(new RegExp(`^${start}kiltr`));

    const forLongName = await messageOf(() => subscribe(LONG_NAME));
    expect(forLongName).toContain(`${start}${LONG_NAME.slice(0, 64)}…`);
    expect(forLongName).not.toContain(LONG_NAME.slice(0, 65));

    expect(await messageOf(() => subscribe(TWO_LINE_NAME))).toContain(`${start}first line second line`);
  });
});

describe('other errors that name what was sent', () => {
  const longWord = LONG_NAME.replaceAll(' ', '-');
  const wall = { boardName: 'kilter', layoutId: 8, sizeId: 25 };

  /** The message of a check that returns what is wrong instead of throwing it. */
  function throwMessage(result: { ok: true } | { ok: false; message: string }): void {
    if (!result.ok) {
      throw new Error(result.message);
    }
  }
  const drawing = (content: string) =>
    throwMessage(sanitiseSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${content}</svg>`));

  it.each<[start: string, run: (word: string) => unknown]>([
    ['Invalid image URL: ', (word) => assertAllowedImageHost(word, 'avatar')],
    ['Refusing non-https image URL: http://', (word) => assertAllowedImageHost(`http://${word}`, 'avatar')],
    ['Host ', (word) => assertAllowedImageHost(`https://${word}`, 'avatar')],
    [
      'Unknown manufacturing option "',
      (word) => {
        const checked = validateCatalogOptions(findCatalogEntry(wall)!, { [word]: 1 });
        throwMessage(checked.ok ? checked : { ok: false, message: checked.errors[0].message });
      },
    ],
    ['<g> carries the event handler "on', (word) => drawing(`<g on${word}="1"/>`)],
    ['<', (word) => drawing(`<${word}/>`)],
    ['day must be a UTC date as YYYY-MM-DD, got "', (word) => resolveSnapshotDay(new Date(), word)],
    ['Invalid connectionId format: ', validateConnectionId],
    ['Invalid sessionId format: ', validateSessionId],
    ['Invalid participantId format: ', validateParticipantId],
    ['Invalid boardSerial format: ', validateBoardSerial],
  ])('%s repeats the start of it', async (start, run) => {
    const message = await messageOf(() => run(longWord));
    expect(message).toContain(`${start}${longWord.slice(0, 50)}`);
    expect(message).toContain('…');
    expect(message).not.toContain(longWord.slice(0, 65));
  });

  it('keeps the message about many options short', async () => {
    const options = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`option ${index}`, index]));
    const message = await messageOf(() => resolveCncConfig({ ...wall, setIds: '26,27', options }));
    expect(message).toMatch(/^Unknown manufacturing option "option 0"\. .*…$/);
    expect(message).toHaveLength(1001);
  });
});

describe('errors of an input that fails its schema', () => {
  it('says what is wrong with each field', async () => {
    const schema = z.object({ name: z.string('Name is missing'), angle: z.number('Angle is missing') });
    expect(await messageOf(() => validateInput(schema, {}, 'climb'))).toBe(
      'Invalid climb: Name is missing, Angle is missing',
    );
  });

  it('names the first ten issues of a long list', async () => {
    const names = Array.from({ length: 30 }, () => 1);
    expect(await messageOf(() => validateInput(z.array(z.string('Not a name')), names, 'names'))).toBe(
      `Invalid names: ${Array.from({ length: 10 }, () => 'Not a name').join(', ')}`,
    );
  });

  it('repeats an unknown field on one line and at most in part', async () => {
    const schema = z.strictObject({});
    expect(await messageOf(() => validateInput(schema, { [TWO_LINE_NAME]: 1 }))).toContain('first line second line');
    const fields = Object.fromEntries(Array.from({ length: 200 }, (_, index) => [`field number ${index}`, index]));
    const message = await messageOf(() => validateInput(schema, fields));
    expect(message).toHaveLength('Invalid input: '.length + 1001);
    expect(message).toMatch(/…$/);
  });

  it('keeps the message for a list that is too large', async () => {
    expect(await messageOf(() => parseArrayTolerant(z.string(), ['a', 'b'], 'queue', 1))).toBe(
      'Invalid queue: too large',
    );
  });
});
