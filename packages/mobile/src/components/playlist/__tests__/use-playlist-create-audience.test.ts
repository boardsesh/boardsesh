// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrivacySettings } from '@boardsesh/graphql/operations/privacy';

const state = vi.hoisted(() => ({
  settings: undefined as PrivacySettings | undefined,
  isLoading: false,
}));
// The real usePublicationAudience reads the same mocked settings, so the
// default under test is the one every other publication uses.
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: state.settings, isLoading: state.isLoading }),
}));

import { usePlaylistCreateAudience } from '../use-playlist-create-audience';

function settings(overrides: Partial<PrivacySettings>): PrivacySettings {
  return {
    enabled: true,
    isPrivate: false,
    privacyRevision: 3,
    defaultSessionAudience: 'public',
    anonymousOnForeignBoards: false,
    ...overrides,
  };
}

beforeEach(() => {
  state.settings = undefined;
  state.isLoading = false;
});

describe('new playlist audience with the privacy controls on', () => {
  it('starts public for a public account and sends it', () => {
    state.settings = settings({ enabled: true });
    const { result } = renderHook(() => usePlaylistCreateAudience('new', true));
    expect(result.current.audience).toBe('public');
    expect(result.current.publication).toEqual({ audience: 'public', privacyRevision: 3 });
    expect(result.current.options).toEqual(['public', 'followers', 'only_me']);
    expect(result.current.canChange).toBe(true);
  });

  it('starts on approved followers for a private account, asking before going public', () => {
    state.settings = settings({ enabled: true, isPrivate: true });
    const { result } = renderHook(() => usePlaylistCreateAudience('new', true));
    expect(result.current.audience).toBe('followers');
    expect(result.current.publication).toEqual({ audience: 'followers', privacyRevision: 3 });
    expect(result.current.confirmPublic).toBe(true);
  });

  it('sends the audience the climber chose', () => {
    state.settings = settings({ enabled: true });
    const { result } = renderHook(() => usePlaylistCreateAudience('new', true));
    act(() => result.current.chooseAudience('only_me'));
    expect(result.current.publication).toEqual({ audience: 'only_me', privacyRevision: 3 });
  });
});

describe('new playlist audience with the privacy controls off', () => {
  it('still starts public and sends it, so the server stores it public', () => {
    state.settings = settings({ enabled: false });
    const { result } = renderHook(() => usePlaylistCreateAudience('new', true));
    expect(result.current.audience).toBe('public');
    expect(result.current.publication).toEqual({ audience: 'public', privacyRevision: 3 });
    expect(result.current.options).toEqual(['public', 'only_me']);
    expect(result.current.enabled).toBe(false);
  });

  it('sends no audience for Only me, the same private playlist the edit switch makes', () => {
    state.settings = settings({ enabled: false });
    const { result } = renderHook(() => usePlaylistCreateAudience('new', true));
    act(() => result.current.chooseAudience('only_me'));
    expect(result.current.audience).toBe('only_me');
    expect(result.current.publication).toBeUndefined();
  });

  it('ignores a followers choice it never offered', () => {
    state.settings = settings({ enabled: false });
    const { result } = renderHook(() => usePlaylistCreateAudience('new', true));
    act(() => result.current.chooseAudience('followers'));
    expect(result.current.audience).toBe('public');
  });

  it('starts a private account on Only me', () => {
    state.settings = settings({ enabled: false, isPrivate: true });
    const { result } = renderHook(() => usePlaylistCreateAudience('new', true));
    expect(result.current.audience).toBe('only_me');
    expect(result.current.publication).toBeUndefined();
    // Public would outrank the private account, so choosing it asks first.
    expect(result.current.confirmPublic).toBe(true);
  });

  it('forgets the choice when the form closes', () => {
    state.settings = settings({ enabled: false });
    const { result, rerender } = renderHook(({ open }) => usePlaylistCreateAudience('new', open), {
      initialProps: { open: true },
    });
    act(() => result.current.chooseAudience('only_me'));
    rerender({ open: false });
    rerender({ open: true });
    expect(result.current.audience).toBe('public');
  });
});

describe('new playlist audience without settings', () => {
  it('says Only me and sends nothing when the settings could not be read', () => {
    const { result } = renderHook(() => usePlaylistCreateAudience('new', true));
    expect(result.current.loading).toBe(false);
    expect(result.current.audience).toBe('only_me');
    expect(result.current.canChange).toBe(false);
    expect(result.current.publication).toBeUndefined();
  });

  it('reports loading while the settings are on their way', () => {
    state.isLoading = true;
    const { result } = renderHook(() => usePlaylistCreateAudience('new', true));
    expect(result.current.loading).toBe(true);
  });
});
