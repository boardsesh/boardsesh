// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { LinkState } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';

const phone = vi.hoisted(() => ({
  confirm: vi.fn(async (_question: { title: string; message: string; destructive: boolean }) => true),
  look: vi.fn(),
  copy: { exists: false, size: 0 },
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, fields?: object) => [key, ...Object.values(fields ?? {})].join(' ') };
  return { useTranslation: () => words };
});
vi.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirm }));
vi.mock('../../../lib/format-storage-size', () => ({ formatStorageSize: (bytes: number) => `${bytes}B` }));

import { useAskRemove } from '../use-remove-video';

const archive = { movie: () => phone.copy, links: { look: phone.look } } as unknown as Archive;
beforeEach(() => {
  vi.clearAllMocks();
  phone.copy = { exists: false, size: 0 };
  phone.look.mockResolvedValue(new Set(['a']));
});
async function asked(link?: LinkState, bytes = 1) {
  const { result } = renderHook(() => useAskRemove(archive));
  await act(async () => void (await result.current({ id: 'a', link, bytes })));
  return phone.confirm.mock.lastCall![0];
}

it('says that a video from Files, or a copy whose original nobody knows, is the only one that Boardsesh has', async () => {
  expect(await asked(undefined, 700)).toMatchObject({
    title: 'storage.removeTitle 1',
    message: 'storage.removeOne.gone 700B',
    destructive: true,
  });
});

it('says that a video stays in their photos only while it is there', async () => {
  expect((await asked('here')).message).toBe('storage.removeOne.stays');
  expect((await asked('gone')).message).toBe('storage.removeLinked 1');
});

it('says that our copy may be the last one when the video is no longer in their photos', async () => {
  phone.copy = { exists: true, size: 900 };
  expect((await asked('here')).message).toBe('storage.removeOne.stays');
  expect((await asked('gone')).message).toBe('storage.removeOne.last 900B');
  phone.look.mockResolvedValue(new Set());
  expect((await asked('here')).message).toBe('storage.removeOne.last 900B');
  phone.look.mockRejectedValue(new Error('no answer'));
  expect((await asked('here')).message).toBe('storage.removeOne.last 900B');
});
