import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { NativeReleasePolicy } from '@boardsesh/graphql/operations/native-release-policies';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import NativeReleasePoliciesPanel from '../native-release-policies-panel';

const auth = vi.hoisted(() => ({ token: 'first-admin-token' as string | null }));
const request = vi.hoisted(() => vi.fn());

vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => ({ token: auth.token }) }));
vi.mock('@/app/lib/graphql/client', () => ({
  createGraphQLHttpClient: (token: string) => ({
    request: (document: unknown, variables?: unknown) => request(token, document, variables),
  }),
}));
vi.mock('@boardsesh/graphql/operations/native-release-policies', () => ({
  ADMIN_NATIVE_RELEASE_POLICIES: 'ADMIN_NATIVE_RELEASE_POLICIES',
  ADMIN_SET_NATIVE_RELEASE_POLICY: 'ADMIN_SET_NATIVE_RELEASE_POLICY',
}));

const policy: NativeReleasePolicy = {
  platform: 'ios',
  nativeVersion: '2.8.2',
  bad: true,
  firstFixedVersion: '2.8.3',
  reason: 'Bluetooth cannot connect after an interrupted launch',
  setBy: 'admin-user',
  createdAt: '2026-12-09T00:00:00.000Z',
  updatedAt: '2026-12-09T01:00:00.000Z',
};

function list(policies: NativeReleasePolicy[] = []) {
  return { adminNativeReleasePolicies: policies };
}
function saved(overrides: Partial<NativeReleasePolicy> = {}) {
  return { adminSetNativeReleasePolicy: { ...policy, ...overrides } };
}
function deferred<Response>() {
  let resolvePromise!: (response: Response) => void;
  const promise = new Promise<Response>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
}
function field(label: string) {
  return screen.getByRole('textbox', { name: label });
}

beforeEach(() => {
  auth.token = 'first-admin-token';
  request.mockReset();
});

describe('NativeReleasePoliciesPanel', () => {
  it('waits for authoritative rows before allowing writes', async () => {
    const pending = deferred<ReturnType<typeof list>>();
    request.mockReturnValueOnce(pending.promise);
    render(<NativeReleasePoliciesPanel />);
    expect(screen.getByRole('progressbar', { name: 'Loading native releases' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mark bad' }).hasAttribute('disabled')).toBe(true);
    await act(async () => pending.resolve(list()));
    expect(await screen.findByText('No native releases have been flagged.')).toBeTruthy();
    expect(field('Native version').hasAttribute('disabled')).toBe(false);
  });

  it('marks an exact version bad before a fixed version is known', async () => {
    request
      .mockResolvedValueOnce(list())
      .mockResolvedValueOnce(saved({ firstFixedVersion: null, reason: 'Known crash' }));
    render(<NativeReleasePoliciesPanel />);
    await screen.findByText('No native releases have been flagged.');
    fireEvent.change(field('Native version'), { target: { value: ' 2.8.2 ' } });
    fireEvent.change(field('Internal reason (optional)'), { target: { value: ' Known crash ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark bad' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('first-admin-token', 'ADMIN_SET_NATIVE_RELEASE_POLICY', {
        input: { platform: 'ios', nativeVersion: '2.8.2', bad: true, firstFixedVersion: null, reason: 'Known crash' },
      }),
    );
    expect(await screen.findByText('Waiting for a fixed version')).toBeTruthy();
    expect(screen.getByText('Bad')).toBeTruthy();
  });

  it('validates versions and writes the selected platform', async () => {
    request.mockResolvedValueOnce(list()).mockResolvedValueOnce(saved({ platform: 'android' }));
    render(<NativeReleasePoliciesPanel />);
    await screen.findByText('No native releases have been flagged.');
    fireEvent.change(field('Native version'), { target: { value: '2.8' } });
    expect(screen.getByText('Enter a version like 2.8.3.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mark bad' }).hasAttribute('disabled')).toBe(true);
    fireEvent.change(field('Native version'), { target: { value: '2.8.2' } });
    fireEvent.change(field('First fixed version (optional)'), { target: { value: '2.8.2' } });
    expect(screen.getByText('The fixed version must be newer than the native version.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mark bad' }).hasAttribute('disabled')).toBe(true);
    fireEvent.change(field('First fixed version (optional)'), { target: { value: '2.8.3' } });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Platform' }));
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Android' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark bad' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('first-admin-token', 'ADMIN_SET_NATIVE_RELEASE_POLICY', {
        input: { platform: 'android', nativeVersion: '2.8.2', bad: true, firstFixedVersion: '2.8.3', reason: null },
      }),
    );
  });

  it('adds a fixed version to an existing bad release without changing its identity or note', async () => {
    request.mockResolvedValueOnce(list([{ ...policy, firstFixedVersion: null }])).mockResolvedValueOnce(saved());
    render(<NativeReleasePoliciesPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(field('Native version').hasAttribute('disabled')).toBe(true);
    fireEvent.change(field('First fixed version (optional)'), { target: { value: '2.8.3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('first-admin-token', 'ADMIN_SET_NATIVE_RELEASE_POLICY', {
        input: {
          platform: 'ios',
          nativeVersion: policy.nativeVersion,
          bad: true,
          firstFixedVersion: '2.8.3',
          reason: policy.reason,
        },
      }),
    );
    expect(await screen.findByText('2.8.3')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel edit' })).toBeNull();
  });

  it('clears bad status while retaining the release, fixed version and internal reason', async () => {
    request.mockResolvedValueOnce(list([policy])).mockResolvedValueOnce(saved({ bad: false }));
    render(<NativeReleasePoliciesPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Clear bad status' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('first-admin-token', 'ADMIN_SET_NATIVE_RELEASE_POLICY', {
        input: {
          platform: policy.platform,
          nativeVersion: policy.nativeVersion,
          bad: false,
          firstFixedVersion: policy.firstFixedVersion,
          reason: policy.reason,
        },
      }),
    );
    expect(await screen.findByText('Cleared')).toBeTruthy();
    expect(screen.getByText(policy.nativeVersion)).toBeTruthy();
    expect(screen.getByText(policy.reason!)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear bad status' })).toBeNull();
  });

  it('keeps a failed write visible as bad and allows retrying', async () => {
    request.mockResolvedValueOnce(list([policy])).mockRejectedValueOnce(new Error('forbidden'));
    render(<NativeReleasePoliciesPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Clear bad status' }));
    expect(await screen.findByText('Could not save the release status. Try again.')).toBeTruthy();
    expect(screen.getByText('Bad')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear bad status' }).hasAttribute('disabled')).toBe(false);
    expect(screen.queryByText('Cleared')).toBeNull();
  });

  it('disables writes after a load failure and recovers through retry', async () => {
    request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(list());
    render(<NativeReleasePoliciesPanel />);
    expect(await screen.findByText('Could not load native releases. Try again.')).toBeTruthy();
    expect(field('Native version').hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No native releases have been flagged.')).toBeTruthy();
    expect(field('Native version').hasAttribute('disabled')).toBe(false);
  });

  it('drops a previous account’s delayed read when the token changes', async () => {
    const previousRead = deferred<ReturnType<typeof list>>();
    request.mockReturnValueOnce(previousRead.promise).mockResolvedValueOnce(list());
    const panel = render(<NativeReleasePoliciesPanel />);
    auth.token = 'second-admin-token';
    panel.rerender(<NativeReleasePoliciesPanel />);
    await screen.findByText('No native releases have been flagged.');
    await act(async () => previousRead.resolve(list([policy])));
    expect(screen.queryByText(policy.reason!)).toBeNull();
    expect(screen.queryByText(policy.nativeVersion)).toBeNull();
    expect(request).toHaveBeenCalledWith('second-admin-token', 'ADMIN_NATIVE_RELEASE_POLICIES', undefined);
  });

  it('drops a previous account’s delayed mutation response', async () => {
    const previousWrite = deferred<ReturnType<typeof saved>>();
    request
      .mockResolvedValueOnce(list([policy]))
      .mockReturnValueOnce(previousWrite.promise)
      .mockResolvedValueOnce(list());
    const panel = render(<NativeReleasePoliciesPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Clear bad status' }));
    auth.token = 'second-admin-token';
    panel.rerender(<NativeReleasePoliciesPanel />);
    await screen.findByText('No native releases have been flagged.');
    await act(async () => previousWrite.resolve(saved({ bad: false })));
    expect(screen.queryByText(policy.reason!)).toBeNull();
    expect(screen.queryByText('Cleared')).toBeNull();
    expect(screen.queryByText('Native release status saved')).toBeNull();
  });

  it('clears rows and the editing reason immediately on sign-out', async () => {
    request.mockResolvedValueOnce(list([policy]));
    const panel = render(<NativeReleasePoliciesPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect((field('Internal reason (optional)') as HTMLTextAreaElement).value).toBe(policy.reason);
    auth.token = null;
    panel.rerender(<NativeReleasePoliciesPanel />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText(policy.reason!)).toBeNull();
  });
});
