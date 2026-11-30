// @vitest-environment jsdom
import { act, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nativeFont = vi.hoisted(() => ({
  registered: false,
  loadAsync: vi.fn(),
  mountIcon: vi.fn(),
}));

vi.mock('react-native', () => ({ processColor: (color: string) => color }));
vi.mock('expo-modules-core', () => ({
  Platform: { OS: 'android' },
  CodedError: class extends Error {},
  UnavailabilityError: class extends Error {},
  requireNativeModule: () => ({
    getLoadedFonts: () => [],
    loadAsync: nativeFont.loadAsync,
  }),
  requireOptionalNativeModule: () => null,
}));
vi.mock('expo-asset', () => ({
  Asset: class {
    downloaded = true;
    localUri = 'file:///cache/MaterialDesignIcons.ttf';
    static fromModule() {
      return new this();
    }
    async downloadAsync() {}
  },
}));
vi.mock('@react-native-vector-icons/material-design-icons/fonts/MaterialDesignIcons.ttf', () => ({ default: 7 }));
vi.mock('@react-native-vector-icons/material-design-icons', () => ({
  MaterialDesignIcons: (props: { name: string; size?: number; color?: string }) => {
    nativeFont.mountIcon(props);
    if (!nativeFont.registered) throw new Error('The pack started its dynamic loader before font registration');
    return createElement('span', { 'data-glyph': props.name });
  },
}));

beforeEach(() => {
  // Reset Expo's module-level loaded-font cache, retaining its real useFonts hook.
  vi.resetModules();
  vi.clearAllMocks();
  nativeFont.registered = false;
});

describe('MaterialDesignIcon font readiness', () => {
  it('waits for native font registration, then mounts persistent icons with their original props', async () => {
    let finishRegistration!: () => void;
    nativeFont.loadAsync.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishRegistration = resolve;
        }),
    );
    const { MaterialDesignIcon } = await import('../MaterialDesignIcon');
    const props = { name: 'home' as const, color: '#A78BFA', size: 28, accessible: false };
    const { container } = render(<MaterialDesignIcon {...props} />);

    await waitFor(() =>
      expect(nativeFont.loadAsync).toHaveBeenCalledWith('MaterialDesignIcons', 'file:///cache/MaterialDesignIcons.ttf'),
    );
    expect(nativeFont.mountIcon).not.toHaveBeenCalled();
    expect(container.querySelector('[data-glyph]')).toBeNull();

    await act(async () => {
      nativeFont.registered = true;
      finishRegistration();
    });
    expect(container.querySelector('[data-glyph="home"]')).not.toBeNull();
    expect(nativeFont.mountIcon).toHaveBeenCalledWith(props);
  });

  it('never mounts fallback glyphs when native font registration rejects', async () => {
    nativeFont.loadAsync.mockRejectedValue(new Error('Native font registration failed'));
    const { MaterialDesignIcon } = await import('../MaterialDesignIcon');
    const { container } = render(<MaterialDesignIcon name="home" size={24} />);
    await act(async () => {});

    expect(nativeFont.loadAsync).toHaveBeenCalledTimes(1);
    expect(nativeFont.mountIcon).not.toHaveBeenCalled();
    expect(container.querySelector('[data-glyph]')).toBeNull();
  });
});
