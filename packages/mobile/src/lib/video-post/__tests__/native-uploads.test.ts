import { beforeEach, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import type { VideoPost } from '../video-post';

type Listener = (upload: { postId: string }) => void;
const native = vi.hoisted(() => ({
  listeners: new Set<Listener>(),
  handOver: vi.fn(async (_request: Record<string, unknown>) => {}),
  read: vi.fn<(postId: string, owner: string) => Record<string, unknown> | null>(() => null),
  posts: vi.fn(() => ['one', 'two']),
  cancel: vi.fn(),
  clear: vi.fn(),
  addListener: (_event: 'onUpload', listener: Listener) => {
    native.listeners.add(listener);
    return { remove: () => native.listeners.delete(listener) };
  },
}));
const flag = vi.hoisted(() => ({ isOn: true }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => native }));
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));
vi.mock('../kept-videos', () => ({
  keptVideo: (owner: string, file: string) => ({ uri: `file:///documents/video-posts/${owner}/${file}` }),
}));
vi.mock('../native-upload-flag', () => ({ nativeUploadFlag: { isOn: () => flag.isOn } }));
// The real module file: the runner's alias only catches the path without its ending.
vi.mock('../../../../modules/background-work/src/part-upload', () =>
  vi.importActual('../../../../modules/background-work/src/part-upload.ts'),
);

import { nativeUploads, stopNativeUploads } from '../native-uploads';

const post: VideoPost = {
  version: 1,
  id: 'one',
  owner: 'alex',
  climb: { boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat', angle: 40, isMirror: false },
  boardUuid: null,
  wallSizeId: null,
  logUuid: null,
  isBoundToLog: false,
  edit: defaultEdit(20_000),
  clipMs: 20_000,
  file: 'one.mp4',
  bytes: 20,
  isCut: false,
  stage: { kind: 'uploading' },
  percent: 0,
  landed: 0,
  asked: true,
  handedOver: false,
  isSentNatively: true,
  startedOver: false,
  earlierIds: [],
  mobileData: 'unasked',
};

beforeEach(() => void vi.clearAllMocks());

it('hands over the kept video with everything the phone needs without the app', async () => {
  await nativeUploads.handOver(post, {
    partSize: 8,
    parts: [{ number: 2, offset: 8, length: 8, url: 'https://parts/2', isLost: true }],
    network: 'unmetered',
    expiresAt: 5,
  });
  const [request] = native.handOver.mock.calls[0] ?? [];
  expect(request).toMatchObject({
    postId: 'one',
    owner: 'alex',
    file: 'file:///documents/video-posts/alex/one.mp4',
    bytes: 20,
    partSize: 8,
    parts: [{ number: 2, url: 'https://parts/2', isLost: true }],
    network: 'unmetered',
    expiresAt: 5,
    tapUrl: 'com.boardsesh.app://my-attempts',
  });
  const pauses = request?.retryAfter as number[];
  expect(pauses).toEqual([...pauses].sort((one, other) => one - other));
  expect(pauses.at(-1)).toBe(60 * 60_000);
});

it('reads for the account of the post, and says null for a trouble there is none of', () => {
  native.read.mockReturnValueOnce({ landed: [1], inTheAir: 0, network: 'any', failedTries: 0, goesOnAlone: true });
  expect(nativeUploads.read(post)).toMatchObject({ landed: [1], trouble: null, waitsFor: null });
  expect(native.read).toHaveBeenCalledWith('one', 'alex');
  expect(nativeUploads.read(post)).toBeNull();
});

it('is on only with the flag', () => {
  expect(nativeUploads.isOn()).toBe(true);
  flag.isOn = false;
  expect(nativeUploads.isOn()).toBe(false);
  expect(nativeUploads.isThere()).toBe(true);
});

it('cancels what is not wanted, and everything of an account that left', () => {
  nativeUploads.sweep((id) => id === 'one');
  expect(native.cancel.mock.calls).toEqual([['two']]);
  stopNativeUploads(null);
  expect(native.clear.mock.calls).toEqual([[null]]);
});

it('hears about changes until it leaves', () => {
  const heard: string[] = [];
  const leave = nativeUploads.onChange((id) => heard.push(id));
  native.listeners.forEach((tell) => tell({ postId: 'one' }));
  leave();
  native.listeners.forEach((tell) => tell({ postId: 'two' }));
  expect(heard).toEqual(['one']);
});

it('takes a broken bridge for an uploader with nothing', () => {
  const broken = () => {
    throw new Error('bridge');
  };
  native.read.mockImplementationOnce(broken);
  native.posts.mockImplementationOnce(broken);
  expect(nativeUploads.read(post)).toBeNull();
  nativeUploads.sweep(() => false);
  expect(native.cancel).not.toHaveBeenCalled();
});
