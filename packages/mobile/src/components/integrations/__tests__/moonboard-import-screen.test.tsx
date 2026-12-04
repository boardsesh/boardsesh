// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MoonBoardImportViewProps } from '../MoonBoardImportView';

const view = vi.hoisted(() => ({ props: null as MoonBoardImportViewProps | null }));
const api = vi.hoisted(() => ({
  fetchStatus: vi.fn(),
  link: vi.fn(),
  request: vi.fn(),
  unlink: vi.fn(),
}));
const ctrl = vi.hoisted(() => ({ enabled: true, authenticated: true }));
const confirmMock = vi.hoisted(() => vi.fn());
const showToastMock = vi.hoisted(() => vi.fn());
const routerMock = vi.hoisted(() => ({ back: vi.fn(), replace: vi.fn(), canGoBack: vi.fn(() => true) }));

vi.mock('../MoonBoardImportView', () => ({
  MoonBoardImportView: (props: MoonBoardImportViewProps) => {
    view.props = props;
    return null;
  },
}));
vi.mock('../../../lib/auth-interceptor', () => ({ authenticatedFetch: vi.fn() }));
vi.mock('../../../lib/env', () => ({ BACKEND_URL: 'https://backend.test' }));
vi.mock('../../../lib/moonboard-import/moonboard-import-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/moonboard-import/moonboard-import-api')>();
  return {
    ...actual,
    fetchMoonBoardImportStatus: api.fetchStatus,
    linkMoonBoardAccount: api.link,
    requestMoonBoardImport: api.request,
    unlinkMoonBoardAccount: api.unlink,
  };
});
vi.mock('expo-router', () => ({ router: routerMock, useLocalSearchParams: () => ({ source: 'invite' }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: ctrl.authenticated }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useMoonBoardLogbookImportEnabled: () => ctrl.enabled,
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => confirmMock }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: showToastMock }) }));
vi.mock('../../../lib/integrations/board-import-completion', () => ({ invalidateOwnDataAfterImport: vi.fn() }));

const { MoonBoardImportError } = await import('../../../lib/moonboard-import/moonboard-import-api');
const { MoonBoardImportScreen } = await import('../MoonBoardImportScreen');

const FAKE_PASSWORD = 'fake-password-for-tests';
const unlinked = { linked: false, importOpen: true, import: null };
const linked = { linked: true, importOpen: true, import: null };
const queued = {
  linked: true,
  importOpen: true,
  import: {
    requestId: 'request-1',
    status: 'pending',
    requestedAt: '2026-12-01T10:00:00.000Z',
    completedAt: null,
    reason: null,
  },
};
const rejectedLogin = {
  linked: true,
  importOpen: true,
  import: { ...queued.import, status: 'needs-attention', reason: 'credentials_rejected' },
};

function props(): MoonBoardImportViewProps {
  if (!view.props) throw new Error('view not rendered');
  return view.props;
}

function renderScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MoonBoardImportScreen />
    </QueryClientProvider>,
  );
}

async function typeLogin() {
  await act(async () => props().onChangeUsername('climber@example.test'));
  await act(async () => props().onChangePassword(FAKE_PASSWORD));
}

beforeEach(() => {
  view.props = null;
  ctrl.enabled = true;
  ctrl.authenticated = true;
  api.fetchStatus.mockReset().mockResolvedValue(unlinked);
  api.link.mockReset().mockResolvedValue(linked);
  api.request.mockReset().mockResolvedValue(queued);
  api.unlink.mockReset().mockResolvedValue(unlinked);
  confirmMock.mockReset().mockResolvedValue(true);
  showToastMock.mockReset();
});

describe('MoonBoardImportScreen', () => {
  it('asks for the login while nothing is linked, as the invite', async () => {
    renderScreen();
    await waitFor(() => expect(props().step).toBe('connect'));
    expect(props().source).toBe('invite');
    expect(props().canConnect).toBe(false);
  });

  it('links without asking for an import, and forgets the password once it answers', async () => {
    renderScreen();
    await waitFor(() => expect(props().step).toBe('connect'));
    await typeLogin();
    expect(props().canConnect).toBe(true);

    await act(async () => props().onConnect());
    await waitFor(() => expect(props().step).toBe('ready'));
    expect(api.link).toHaveBeenCalledWith('climber@example.test', FAKE_PASSWORD);
    expect(api.request).not.toHaveBeenCalled();
    expect(props().password).toBe('');
  });

  it('asks for the import only when the climber taps Copy', async () => {
    api.fetchStatus.mockResolvedValue(linked);
    renderScreen();
    await waitFor(() => expect(props().step).toBe('ready'));
    await act(async () => props().onRequest());
    await waitFor(() => expect(props().step).toBe('in-progress'));
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(props().progress).toBe('queued');
  });

  it('keeps the form, says the login was wrong, and holds Connect for the minute', async () => {
    api.link.mockRejectedValue(new MoonBoardImportError({ kind: 'wrong-login' }));
    renderScreen();
    await waitFor(() => expect(props().step).toBe('connect'));
    await typeLogin();
    await act(async () => props().onConnect());
    await waitFor(() => expect(props().failure).toEqual({ kind: 'wrong-login' }));
    expect(props().step).toBe('connect');
    expect(props().password).toBe('');
    // A quick retype would hit the backend's one-a-minute limit.
    await act(async () => props().onChangePassword(FAKE_PASSWORD));
    expect(props().canConnect).toBe(false);
    expect(props().failure).toEqual({ kind: 'wrong-login' });
  });

  it('says "not switched on yet" before any login form while the backend is closed', async () => {
    api.fetchStatus.mockResolvedValue({ ...unlinked, importOpen: false });
    renderScreen();
    await waitFor(() => expect(props().step).toBe('closed'));
    expect(props().linked).toBe(false);
    expect(api.link).not.toHaveBeenCalled();
  });

  it('turns to "not switched on yet" when a link is refused as closed', async () => {
    api.link.mockRejectedValue(new MoonBoardImportError({ kind: 'not-open' }));
    renderScreen();
    await waitFor(() => expect(props().step).toBe('connect'));
    api.fetchStatus.mockResolvedValue({ ...unlinked, importOpen: false });
    await typeLogin();
    await act(async () => props().onConnect());
    await waitFor(() => expect(props().step).toBe('closed'));
  });

  it('asks for the login again after a rejected saved login, then copies once it links', async () => {
    api.fetchStatus.mockResolvedValue(rejectedLogin);
    api.link.mockResolvedValue({ ...linked, import: { ...rejectedLogin.import, status: 'cancelled', reason: null } });
    renderScreen();
    await waitFor(() => expect(props().step).toBe('relink'));
    await typeLogin();
    await act(async () => props().onConnect());
    await waitFor(() => expect(props().step).toBe('in-progress'));
    expect(api.link).toHaveBeenCalledWith('climber@example.test', FAKE_PASSWORD);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(props().password).toBe('');
  });

  it('does not ask for a copy when the login is wrong again', async () => {
    api.fetchStatus.mockResolvedValue(rejectedLogin);
    api.link.mockRejectedValue(new MoonBoardImportError({ kind: 'wrong-login' }));
    renderScreen();
    await waitFor(() => expect(props().step).toBe('relink'));
    await typeLogin();
    await act(async () => props().onConnect());
    await waitFor(() => expect(props().failure).toEqual({ kind: 'wrong-login' }));
    expect(api.request).not.toHaveBeenCalled();
    expect(props().step).toBe('relink');
  });

  it('holds Connect through a rate limit', async () => {
    api.link.mockRejectedValue(new MoonBoardImportError({ kind: 'rate-limited', retryAfterSeconds: 120 }));
    renderScreen();
    await waitFor(() => expect(props().step).toBe('connect'));
    await typeLogin();
    await act(async () => props().onConnect());
    await waitFor(() => expect(props().failure).toEqual({ kind: 'rate-limited', retryAfterSeconds: 120 }));
    await act(async () => props().onChangePassword(FAKE_PASSWORD));
    expect(props().canConnect).toBe(false);
  });

  it('says the import is not switched on, and asks nothing, while the flag is off', async () => {
    ctrl.enabled = false;
    renderScreen();
    expect(props().step).toBe('load-failed');
    expect(props().failure).toEqual({ kind: 'not-open' });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(api.fetchStatus).not.toHaveBeenCalled();
  });

  it('shows a finished copy as done, without the login form, once the server has deleted the login', async () => {
    api.fetchStatus.mockResolvedValue({
      linked: false,
      importOpen: true,
      import: { ...queued.import, status: 'complete', completedAt: '2026-12-01T11:00:00.000Z' },
    });
    renderScreen();
    await waitFor(() => expect(props().step).toBe('done'));
    expect(props().linked).toBe(false);
    expect(api.link).not.toHaveBeenCalled();
    expect(api.request).not.toHaveBeenCalled();
  });

  it('unlinks only after the climber confirms', async () => {
    api.fetchStatus.mockResolvedValue(linked);
    confirmMock.mockResolvedValueOnce(false);
    renderScreen();
    await waitFor(() => expect(props().step).toBe('ready'));

    await act(async () => props().onUnlink());
    expect(api.unlink).not.toHaveBeenCalled();

    await act(async () => props().onUnlink());
    await waitFor(() => expect(props().step).toBe('connect'));
    expect(api.unlink).toHaveBeenCalledTimes(1);
    expect(showToastMock).toHaveBeenCalledWith('aurora.moonboard.logbookImport.unlinked', 'success');
  });

  it('offers a retry when the status cannot be read', async () => {
    // The status query retries once before it gives up.
    api.fetchStatus
      .mockRejectedValueOnce(new MoonBoardImportError({ kind: 'network' }))
      .mockRejectedValueOnce(new MoonBoardImportError({ kind: 'network' }));
    renderScreen();
    await waitFor(() => expect(props().step).toBe('load-failed'), { timeout: 4000 });
    expect(props().failure).toEqual({ kind: 'network' });
    await act(async () => props().onRetryLoad());
    await waitFor(() => expect(props().step).toBe('connect'));
  });
});
