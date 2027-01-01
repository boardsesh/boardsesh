import { expect, it, vi } from 'vitest';
import { mediaWork } from '../media-work.android';
import { shareWork } from '../share-work';

const native = vi.hoisted(() => ({
  begin: vi.fn(),
  end: vi.fn(),
  update: vi.fn(),
  isAvailable: () => true,
  addListener: vi.fn(() => ({ remove: vi.fn() })),
  registerHeadlessTask: vi.fn(),
}));
vi.mock('react-native', () => ({ AppRegistry: native }));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => native }));

it('keeps timers only during a granted local scan and ignores expiry for another request', async () => {
  const request = {
    title: 'Scanning',
    subtitle: '1 of 4',
    channel: 'Background work',
    tapUrl: 'com.boardsesh.app://my-attempts',
  };
  const expired = vi.fn();
  const unsubscribe = mediaWork.onExpired(expired);
  const expire = (native.addListener.mock.lastCall as unknown as [string, (event: { id: number }) => void])[1];
  const task = native.registerHeadlessTask.mock.calls[0][1]();
  native.begin.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect(mediaWork.isAvailable()).toBe(true);
  expect(await mediaWork.begin(request)).toBe(false);
  await task();
  expect(await mediaWork.begin(request)).toBe(true);
  expect(native.begin).toHaveBeenLastCalledWith(2, request.title, request.subtitle, request.channel, request.tapUrl);
  const done = vi.fn();
  const held = task().then(done);
  expire({ id: 1 });
  expect(expired).not.toHaveBeenCalled();
  mediaWork.update({ ...request, fraction: 0.25 });
  expect(native.update).toHaveBeenCalledWith(2, request.title, request.subtitle, 0.25, request.tapUrl);
  await Promise.resolve();
  expect(done).not.toHaveBeenCalled();
  expire({ id: 2 });
  await held;
  expect(expired).toHaveBeenCalledWith('system');
  unsubscribe();
});

it('does not resurrect a grant after cancellation', async () => {
  let answer!: (ok: boolean) => void;
  native.begin.mockReturnValueOnce(
    new Promise<boolean>((resolve) => {
      answer = resolve;
    }),
  );
  const pending = mediaWork.begin({ title: 'Scanning', subtitle: '1 of 3' });
  mediaWork.end(false);
  answer(true);
  expect(await pending).toBe(false);
  expect(native.end).toHaveBeenCalledOnce();
});

it('reports a scan on its own card only while Android grants the service', async () => {
  const scan = shareWork(mediaWork).source('scan');
  const expired = vi.fn();
  scan.onExpired(expired);
  const request = { title: 'Scanning', subtitle: '1 of 3' };
  native.begin.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect(await scan.begin(request)).toBe(false);
  expect(scan.isOnCard()).toBe(false);
  const grant = scan.begin(request);
  expect(scan.isBeginning()).toBe(true);
  expect(scan.isOnCard()).toBe(false);
  expect(await grant).toBe(true);
  expect(scan.isOnCard()).toBe(true);
  const expire = (native.addListener.mock.lastCall as unknown as [string, (event: { id: number }) => void])[1];
  expire({ id: native.begin.mock.lastCall![0] });
  expect(expired).toHaveBeenCalledWith('system');
  expect(scan.isOnCard()).toBe(false);
});
