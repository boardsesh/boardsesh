// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => ({
  platform: 'android',
  version: '2.8.3' as string | null,
  embedded: true,
  createdAt: null as Date | null,
  getInstallSource: vi.fn(),
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return state.platform;
    },
  },
  View: ({ children }: { children?: ReactNode }) => createElement('div', {}, children),
}));
vi.mock('expo-application', () => ({
  get nativeApplicationVersion() {
    return state.version;
  },
}));
vi.mock('expo-updates', () => ({
  get isEmbeddedLaunch() {
    return state.embedded;
  },
  get createdAt() {
    return state.createdAt;
  },
}));
vi.mock('../../../modules/install-source/src', () => ({ getInstallSource: state.getInstallSource }));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: '#777' } }),
}));
vi.mock('../../lib/format-relative-time', () => ({ formatRelativeTime: () => '2 hours ago' }));
vi.mock('../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => createElement('span', {}, children) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { version?: string; date?: string }) => {
      switch (key) {
        case 'mobile.changelog.currentBuildVersion':
          return `Version ${params?.version}`;
        case 'mobile.changelog.currentBuild':
          return `Updated ${params?.date}`;
        case 'mobile.changelog.installSource.googlePlay':
          return 'Google Play';
        case 'mobile.changelog.installSource.sideloadedApk':
          return 'Sideloaded APK';
        default:
          return key;
      }
    },
  }),
}));

import { CurrentBuildDetails } from '../CurrentBuildDetails';

beforeEach(() => {
  state.platform = 'android';
  state.version = '2.8.3';
  state.embedded = true;
  state.createdAt = null;
  state.getInstallSource.mockReset().mockResolvedValue(null);
});
afterEach(cleanup);

describe('Current build details', () => {
  it.each(['android', 'ios'])('keeps the installed %s version visible after an OTA', async (platform) => {
    state.platform = platform;
    state.embedded = false;
    state.createdAt = new Date('2026-12-16T01:00:00Z');
    render(createElement(CurrentBuildDetails));
    expect(screen.getByText('Version 2.8.3')).toBeTruthy();
    expect(screen.getByText('Updated 2 hours ago')).toBeTruthy();
    await waitFor(() => expect(state.getInstallSource).toHaveBeenCalledTimes(platform === 'android' ? 1 : 0));
  });

  it.each(['android', 'ios'])('shows the installed %s version on an embedded launch', async (platform) => {
    state.platform = platform;
    // Embedded timestamps must not be presented as OTA publish dates.
    state.createdAt = new Date('2026-12-16T01:00:00Z');
    render(createElement(CurrentBuildDetails));
    expect(screen.getByText('Version 2.8.3')).toBeTruthy();
    expect(screen.queryByText(/Updated/)).toBeNull();
    await waitFor(() => expect(state.getInstallSource).toHaveBeenCalledTimes(platform === 'android' ? 1 : 0));
  });

  it.each([
    ['google-play', 'Google Play'],
    ['sideloaded-apk', 'Sideloaded APK'],
  ])('adds the detected %s label on Android', async (source, label) => {
    state.getInstallSource.mockResolvedValue(source);
    render(createElement(CurrentBuildDetails));
    await waitFor(() => expect(screen.getByText(`Version 2.8.3 · ${label}`)).toBeTruthy());
  });

  it('keeps just the version when the installation source is unknown', async () => {
    render(createElement(CurrentBuildDetails));
    await waitFor(() => expect(state.getInstallSource).toHaveBeenCalledOnce());
    expect(screen.getByText('Version 2.8.3').textContent).toBe('Version 2.8.3');
  });

  it('keeps the version when the optional source lookup fails', async () => {
    state.getInstallSource.mockRejectedValue(new Error('module unavailable'));
    render(createElement(CurrentBuildDetails));
    await waitFor(() => expect(state.getInstallSource).toHaveBeenCalledOnce());
    expect(screen.getByText('Version 2.8.3').textContent).toBe('Version 2.8.3');
  });

  it('does not query or show Android metadata on iOS', () => {
    state.platform = 'ios';
    state.getInstallSource.mockResolvedValue('sideloaded-apk');
    render(createElement(CurrentBuildDetails));
    expect(screen.getByText('Version 2.8.3').textContent).toBe('Version 2.8.3');
    expect(state.getInstallSource).not.toHaveBeenCalled();
  });

  it('keeps the OTA date when the native version is unavailable', () => {
    state.version = null;
    state.embedded = false;
    state.createdAt = new Date('2026-12-16T01:00:00Z');
    render(createElement(CurrentBuildDetails));
    expect(screen.queryByText(/Version/)).toBeNull();
    expect(screen.getByText('Updated 2 hours ago')).toBeTruthy();
    expect(state.getInstallSource).not.toHaveBeenCalled();
  });

  it.each(['android', 'ios', 'web'])('omits unavailable native details on %s', (platform) => {
    state.platform = platform;
    state.version = platform === 'web' ? 'browser-host-version' : null;
    const view = render(createElement(CurrentBuildDetails));
    expect(view.container.textContent).toBe('');
    expect(state.getInstallSource).not.toHaveBeenCalled();
  });

  it('ignores an installation-source result after unmount', async () => {
    let resolveSource: (source: string) => void = () => {};
    state.getInstallSource.mockReturnValue(
      new Promise<string>((resolve) => {
        resolveSource = resolve;
      }),
    );
    const view = render(createElement(CurrentBuildDetails));
    view.unmount();
    resolveSource('google-play');
    await Promise.resolve();
    expect(view.container.textContent).toBe('');
  });
});
