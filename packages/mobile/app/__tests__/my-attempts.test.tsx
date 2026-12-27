// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { params, close, page } = vi.hoisted(() => ({
  /** What the app put in the address, which is only a throwaway key. */
  params: {} as { id?: string },
  close: vi.fn(),
  page: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'single-use' }));
vi.mock('expo-router', () => ({
  router: { push: (to: { params: { id: string } }) => Object.assign(params, to.params) },
  useLocalSearchParams: () => params,
  useIsFocused: () => true,
  useRouter: () => ({ canGoBack: () => true, back: close }),
}));
vi.mock('../../src/components/launch-update/hold-until-launch-ready', () => ({
  holdUntilLaunchReady: <Screen,>(Screen: Screen) => Screen,
}));
vi.mock('../../src/lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === 1,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../src/providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));
vi.mock('../../src/components/your-videos/YourVideosFrame', () => ({
  YourVideosFrame: ({ children }: { children?: ReactNode }) => createElement('p', null, 'frame', children),
}));
vi.mock('../../src/components/your-videos/YourVideos', () => ({
  YourVideos: (props: object) => {
    page(props);
    return createElement('p', null, 'your videos');
  },
}));

import { openAllVideos, openAttempts, openSessionVideos } from '../../src/components/attempts/open-attempts';
import type { AttemptProject } from '../../src/lib/attempts/types';
import { publishArchive, type Archive } from '../../src/lib/attempts/use-archive';
import MyAttemptsRoute from '../my-attempts';

const archive = { owner: 'me', current: () => true } as unknown as Archive;
const visit = { session: { id: 'evening', startedAt: 1_000, endedAt: 9_000 }, title: 'Tuesday crew' };
const project = { boardName: 'kilter', climbUuid: 'climb' } as AttemptProject;

/** What the page is about, after the app opened it. */
async function opened() {
  render(createElement(MyAttemptsRoute));
  await screen.findByText('your videos');
  return page.mock.lastCall?.[0] as object;
}

beforeEach(() => {
  vi.clearAllMocks();
  delete params.id;
  publishArchive(archive);
});
afterEach(() => {
  cleanup();
  publishArchive(null);
});

it('hands the session they came from over to the page', async () => {
  openSessionVideos(visit, 'me');
  expect(params).toEqual({ id: 'single-use' });
  expect(await opened()).toMatchObject({ archive, project: null, session: visit });
  expect(close).not.toHaveBeenCalled();
});

it('has no session for one climb, for all of them, or from a link', async () => {
  openAttempts(project, 'me');
  expect(await opened()).toMatchObject({ project, session: null });
  cleanup();
  openAllVideos('me');
  expect(await opened()).toMatchObject({ project: null, session: null });
  cleanup();
  delete params.id;
  expect(await opened()).toMatchObject({ project: null, session: null });
});
