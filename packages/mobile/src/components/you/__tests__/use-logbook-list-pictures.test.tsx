// @vitest-environment jsdom
// Whose logbook it is decides which pictures the rows get: on somebody else's, the attempts saved on this phone
// must stay out of it.
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { phone, extrasOf } = vi.hoisted(() => ({
  phone: { owners: [] as boolean[], pictures: 'saved' as string, social: false },
  extrasOf: vi.fn(),
}));
vi.mock('react-native', () => ({ useWindowDimensions: () => ({ fontScale: 1 }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/playlists/use-tick-list-activation', () => ({ useTickListActivation: () => vi.fn() }));
vi.mock('../../climb-videos/use-log-extras', () => ({ useLogExtras: extrasOf }));
vi.mock('../../climb-videos/use-log-videos', () => ({
  useLogPictures: (isOwner: boolean) => {
    phone.owners.push(isOwner);
    return isOwner ? phone.pictures : 'off';
  },
}));
const { play } = vi.hoisted(() => ({ play: vi.fn() }));
vi.mock('../../climb-videos/use-play-logbook', () => ({ usePlayLogbook: () => play }));
vi.mock('../LogbookDayDivider', () => ({ LogbookDayDivider: () => null, LogbookWallSubDivider: () => null }));
vi.mock('../LogbookGradeReminder', () => ({ LogbookGradeReminder: () => null }));
vi.mock('../LogbookEditSheet', () => ({ LogbookEditSheet: () => null }));
vi.mock('../LogbookEntryChooserSheet', () => ({ LogbookEntryChooserSheet: () => null }));
vi.mock('../LogbookFilterSheet', () => ({ LogbookFilterSheet: () => null }));
vi.mock('../LogbookRow', () => ({ LogbookRow: () => null }));
vi.mock('../use-logbook-social', () => import('../../../../test/logbook-social-stub'));
vi.mock('../../../lib/logbook-view-options', () => ({ useLogbookViewOptions: () => [{ social: phone.social }] }));
vi.mock('../use-logbook-entry-actions', () => ({ useLogbookEntryActions: () => ({}) }));

import type { LogbookScreenListRow } from '../logbook-list-rows';
import { useLogbookList, type UseLogbookListOptions } from '../use-logbook-list';

const item = { uuid: 'one' };
const list = (viewerIsOwner: boolean) => {
  const options = {
    userId: 'kim',
    viewerIsOwner,
    logbookFilters: {},
    surfaces: {},
    logbookFeed: { feed: {}, entryRows: [item] },
    gradeScale: {},
    boardOptions: [],
    today: '2026-12-26',
    sheetNameField: false,
  } as unknown as UseLogbookListOptions;
  const { result } = renderHook(() => useLogbookList(options));
  return result.current.renderItem({ item: { type: 'entry', item } as unknown as LogbookScreenListRow });
};

beforeEach(() => {
  extrasOf.mockClear();
  Object.assign(phone, { owners: [], pictures: 'saved', social: false });
});
afterEach(cleanup);

it('never asks for the pictures of the owner on the logbook of somebody else', () => {
  expect(list(false)).toMatchObject({
    props: { pictures: 'off', climberId: 'kim', onEdit: undefined, onPlayVideos: undefined },
  });
  expect(new Set(phone.owners)).toEqual(new Set([false]));
  expect(list(true)).toMatchObject({ props: { pictures: 'saved', onPlayVideos: play } });
});

it('asks the server only for one who can watch posted videos, for a page of rows at once', () => {
  list(true);
  expect(extrasOf).toHaveBeenLastCalledWith(['one'], false);
  phone.pictures = 'all';
  list(true);
  expect(extrasOf).toHaveBeenLastCalledWith(['one'], true);
});

it('asks for the likes and comments of anybody’s logs, in the same one request, unless both are off', () => {
  phone.social = true;
  expect(list(false)).toMatchObject({ props: { showSocial: true, pictures: 'off' } });
  expect(extrasOf).toHaveBeenLastCalledWith(['one'], true);
  phone.pictures = 'all';
  extrasOf.mockClear();
  list(true);
  expect(extrasOf.mock.calls).toEqual([[['one'], true]]);
  Object.assign(phone, { pictures: 'off', social: false });
  expect(list(true)).toMatchObject({ props: { showSocial: false } });
  expect(extrasOf).toHaveBeenLastCalledWith(['one'], false);
});
