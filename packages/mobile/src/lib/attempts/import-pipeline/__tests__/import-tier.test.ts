import { beforeEach, expect, it, vi } from 'vitest';

const android = vi.hoisted(() => ({
  service: 'none' as 'none' | 'starting' | 'running',
  isBegun: true,
  tell: () => {},
}));
vi.mock('../../../../../modules/background-work/src/index', () => ({
  isAvailable: () => true,
  begin: async () => android.isBegun,
  update: () => {},
  end: () => {
    android.service = 'none';
  },
  keeperOf: (mode: string) => (mode === 'local' ? android.service : 'running'),
  onKeeperChange: (listener: () => void) => {
    android.tell = listener;
    return () => {};
  },
  retry: () => {},
  onExpiring: () => () => {},
  onExpired: () => () => {},
  onAction: () => () => {},
}));

import { importWork, postingWork } from '../../../background-work/shared-work';
import { importTier, subscribeImportTier } from '../import-tier';

const importing = { title: 'Importing 12 videos', subtitle: '0 of 12', mode: 'local', localKind: 'data' } as const;
const needsApp = { is: 'needs-app-open' };

beforeEach(() => {
  importWork.end(false);
  postingWork.end(false);
  Object.assign(android, { service: 'none', isBegun: true });
});

it('promises to go on only while the service runs for the import', async () => {
  const heard = vi.fn();
  const stop = subscribeImportTier(heard);
  expect(importTier()).toEqual(needsApp);
  android.service = 'starting';
  const beginning = importWork.begin(importing);
  await Promise.resolve();
  expect(importTier()).toEqual(needsApp);
  android.service = 'running';
  android.tell();
  await beginning;
  expect(importTier()).toEqual({ is: 'keeps-going', via: 'foreground-service' });
  expect(heard).toHaveBeenCalled();
  importWork.end(true);
  expect(importTier()).toEqual(needsApp);
  stop();
});

it('promises nothing when the service is refused, also while a post keeps the app running', async () => {
  await postingWork.begin({ title: 'Posting to Boardsesh', subtitle: 'Posting 1 of 2' });
  expect(postingWork.isOnCard()).toBe(true);
  expect(await importWork.begin(importing)).toBe(false);
  expect(importTier()).toEqual(needsApp);
});
