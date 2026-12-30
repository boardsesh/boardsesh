// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../use-archive';

const app = vi.hoisted(() => ({
  isOn: true,
  archive: null as unknown,
  deleted: new Set<string>(),
  request: vi.fn(),
  resume: vi.fn(async () => 'nothing'),
  readNames: vi.fn(),
  keep: vi.fn(),
  follow: vi.fn(() => () => {}),
}));
vi.mock('../../../../providers/logbook-delete-provider', () => ({ usePendingLogbookDeletes: () => app.deleted }));
// Another function on each render, as in the app.
vi.mock('../../../graphql/hooks/use-session-artwork-request', () => ({
  useSessionArtworkRequest:
    () =>
    (...sent: unknown[]) =>
      app.request(...sent),
}));
vi.mock('../../../graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: undefined }) }));
vi.mock('../../../long-tasks/use-keep-launch-flag', () => ({ useKeepLaunchFlag: app.keep }));
vi.mock('../../session-log-names', () => ({ readSessionLogNames: app.readNames }));
vi.mock('../../use-archive', () => ({ useArchive: () => app.archive }));
vi.mock('../flag', () => ({ importWizardFlag: {}, isImportWizardOn: () => app.isOn }));
vi.mock('../pipeline', () => ({ importPipeline: { resume: app.resume } }));
vi.mock('../../follow-new-imports', () => ({ followNewImports: app.follow }));

import { bridgeFor, subscribeBridge } from '../bridge';
import { ImportPipelineRuntime } from '../ImportPipelineRuntime';

const archive = { key: 'key', owner: 'me' } as unknown as Archive;
const draw = () => {
  const client = new QueryClient();
  const tree = () => (
    <QueryClientProvider client={client}>
      <ImportPipelineRuntime />
    </QueryClientProvider>
  );
  const screen = render(tree());
  return { ...screen, again: () => screen.rerender(tree()) };
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(app, { isOn: true, archive, deleted: new Set() });
});
afterEach(cleanup);

it('hands over what the providers know, then takes up what the last launch left', async () => {
  app.resume.mockImplementationOnce(async () => {
    expect(bridgeFor(archive)).not.toBeNull();
    return 'nothing';
  });
  const { unmount } = draw();
  expect(app.resume).toHaveBeenCalledOnce();
  app.request.mockResolvedValue({ userAscentsFeed: { hasMore: false, items: [] } });
  expect(await bridgeFor(archive)?.readFeedPages()).toHaveLength(1);
  expect(app.request.mock.calls[0][1]).toMatchObject({ userId: 'me', input: { statusMode: 'both', offset: 0 } });
  unmount();
  expect(bridgeFor(archive)).toBeNull();
});

it('keeps names that arrived for when there is no signal', async () => {
  draw();
  app.readNames.mockResolvedValue([{ uuid: 'tick' }]);
  const bridge = bridgeFor(archive);
  expect(bridge?.readKnownLogNames('evening')).toBeUndefined();
  await bridge?.readSessionLogNames('evening');
  expect(bridge?.readKnownLogNames('evening')).toEqual([{ uuid: 'tick' }]);
  await bridge?.readSessionLogNames('evening');
  expect(app.readNames).toHaveBeenCalledOnce();
});

it('tells the pipeline only when something changed', () => {
  const { again } = draw();
  const heard = vi.fn();
  const stop = subscribeBridge(heard);
  again();
  expect(heard).not.toHaveBeenCalled();
  app.deleted = new Set(['tick']);
  act(again);
  expect(heard).toHaveBeenCalledOnce();
  expect(bridgeFor(archive)?.deletedTicks.has('tick')).toBe(true);
  stop();
});

it('only keeps the flag for the next launch while it is off', () => {
  app.isOn = false;
  draw();
  expect(app.keep).toHaveBeenCalledWith('video-import-wizard', expect.anything());
  expect([app.resume.mock.calls, bridgeFor(archive)]).toEqual([[], null]);
  // The review of today brings in videos too, and the card on Home comes back with them.
  expect(app.follow).toHaveBeenCalledExactlyOnceWith(archive);
});
