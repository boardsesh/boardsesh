import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({ createMMKV: () => ({}) }));

import { task } from '../../__tests__/task-fixture';
import { createEndedNotices, FOLD_MS } from '../ended-notices';

/** The messages on the phone by identifier, as it has them: a new one takes the place of the old. */
const phone = new Map<string, string>();
const dismiss = vi.fn((identifier: string) => void phone.delete(identifier));
let time = 0;
const notices = () =>
  createEndedNotices({
    show: (identifier, { how, records }) =>
      void phone.set(identifier, `${how} ${records.map(({ id }) => id).join('+')}`),
    dismiss,
    now: () => time,
  });
const download = (id: string) => task(id, { kind: 'board-download' });
const onPhone = () => Object.fromEntries(phone);

beforeEach(() => {
  phone.clear();
  dismiss.mockClear();
  time = 0;
});

it('says the first at once, and makes one message of those that follow shortly', () => {
  const { tell } = notices();
  tell(download('a'), 'success');
  expect(onPhone()).toEqual({ 'long-task:a': 'success a' });
  time += FOLD_MS - 1;
  tell(download('b'), 'success');
  time += FOLD_MS - 1;
  tell(download('c'), 'success');
  expect(onPhone()).toEqual({ 'long-task:a': 'success a+b+c' });
});

it('keeps apart what ended later, ended otherwise or is other work', () => {
  const { tell } = notices();
  tell(download('a'), 'success');
  tell(download('b'), 'failure');
  tell(task('c', { kind: 'data-export' }), 'success');
  time += FOLD_MS;
  tell(download('d'), 'success');
  expect(onPhone()).toEqual({
    'long-task:a': 'success a',
    'long-task:b': 'failure b',
    'long-task:c': 'success c',
    'long-task:d': 'success d',
  });
});

it('puts a success in the place of the failure, without dismissing under it', () => {
  const { tell } = notices();
  tell(download('a'), 'failure');
  time += 60_000;
  tell(download('a'), 'success');
  expect(onPhone()).toEqual({ 'long-task:a': 'success a' });
  expect(dismiss).not.toHaveBeenCalled();
});

it.each([
  ['a', { 'long-task:b': 'failure b+c', 'long-task:a': 'success a' }],
  ['b', { 'long-task:a': 'failure a+c', 'long-task:b': 'success b' }],
])('takes %s out of a message about several when it goes well after all', (id, expected) => {
  const { tell } = notices();
  ['a', 'b', 'c'].forEach((each) => tell(download(each), 'failure'));
  time += 60_000;
  tell(download(id), 'success');
  expect(onPhone()).toEqual(expected);
});

it('takes back a failure, alone or among others', () => {
  const { tell, takeBack } = notices();
  tell(download('a'), 'failure');
  tell(download('b'), 'failure');
  takeBack('a');
  expect(onPhone()).toEqual({ 'long-task:b': 'failure b' });
  takeBack('b');
  takeBack('nobody');
  expect(onPhone()).toEqual({});
});
