// @vitest-environment jsdom
import { act, render, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nativeFont = vi.hoisted(() => ({
  registered: false,
  loadAsync: vi.fn(),
  downloadAsset: vi.fn(),
  mountIcon: vi.fn(),
}));

vi.mock('react-native', () => ({ processColor: (color: string) => color }));
vi.mock('expo-modules-core', () => ({
  Platform: { OS: 'android' },
  CodedError: class extends Error {},
  UnavailabilityError: class extends Error {},
  requireNativeModule: () => ({
    getLoadedFonts: () => (nativeFont.registered ? ['MaterialDesignIcons'] : []),
    loadAsync: nativeFont.loadAsync,
  }),
  requireOptionalNativeModule: () => null,
}));
vi.mock('@react-native-vector-icons/common', () => ({ setDynamicLoadingErrorCallback: vi.fn() }));
vi.mock('expo-asset', () => ({
  Asset: class {
    downloaded = true;
    localUri = 'file:///cache/MaterialDesignIcons.ttf';
    static fromModule() {
      return new this();
    }
    async downloadAsync() {
      nativeFont.downloadAsset();
    }
  },
}));
vi.mock('@react-native-vector-icons/material-design-icons/fonts/MaterialDesignIcons.ttf', () => ({ default: 7 }));
vi.mock('@react-native-vector-icons/material-design-icons', () => ({
  MaterialDesignIcons: (props: { name: string; size?: number; color?: string }) => {
    nativeFont.mountIcon(props);
    if (!nativeFont.registered) {
      throw new Error('The pack started its dynamic loader before font registration');
    }
    return createElement('span', { 'data-glyph': props.name });
  },
}));

beforeEach(() => {
  // Reset shared readiness and Expo's loaded-font cache, retaining its real asset loader.
  vi.resetModules();
  vi.clearAllMocks();
  nativeFont.registered = false;
});

describe('MaterialDesignIcon font readiness', () => {
  it('renders an embedded glyph immediately without downloading or registering its font', async () => {
    nativeFont.registered = true;
    const { MaterialDesignIcon } = await import('../MaterialDesignIcon');
    const props = { name: 'home' as const, color: '#A78BFA', size: 28, accessible: false };
    const { container } = render(<MaterialDesignIcon {...props} />);

    expect(container.querySelector('[data-glyph="home"]')).not.toBeNull();
    expect(nativeFont.mountIcon).toHaveBeenCalledWith(props);
    expect(nativeFont.downloadAsset).not.toHaveBeenCalled();
    expect(nativeFont.loadAsync).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'does not load or mount glyphs during server rendering with embedded font readiness %s',
    async (registered) => {
      nativeFont.registered = registered;
      const { renderToString } = await vi.importActual<{ renderToString: (node: ReactNode) => string }>(
        'react-dom/server',
      );
      const { MaterialDesignIcon } = await import('../MaterialDesignIcon');
      expect(renderToString(<MaterialDesignIcon name="home" />)).toBe('');
      expect(nativeFont.downloadAsset).not.toHaveBeenCalled();
      expect(nativeFont.loadAsync).not.toHaveBeenCalled();
      expect(nativeFont.mountIcon).not.toHaveBeenCalled();
    },
  );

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

  it('shares a pending registration between concurrently mounted icons', async () => {
    let finishRegistration!: () => void;
    nativeFont.loadAsync.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishRegistration = resolve;
        }),
    );
    const { MaterialDesignIcon } = await import('../MaterialDesignIcon');
    const { container } = render(
      <>
        <MaterialDesignIcon name="home" />
        <MaterialDesignIcon name="magnify" />
      </>,
    );
    await waitFor(() => expect(nativeFont.loadAsync).toHaveBeenCalledTimes(1));
    expect(nativeFont.mountIcon).not.toHaveBeenCalled();
    await act(async () => {
      nativeFont.registered = true;
      finishRegistration();
    });
    expect(container.querySelectorAll('[data-glyph]')).toHaveLength(2);
    expect(nativeFont.loadAsync).toHaveBeenCalledTimes(1);
  });

  it('restores an existing tab when a later icon retries a failed registration', async () => {
    let finishRetry!: () => void;
    nativeFont.loadAsync.mockRejectedValueOnce(new Error('Transient font registration failure')).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishRetry = resolve;
        }),
    );
    const { MaterialDesignIcon } = await import('../MaterialDesignIcon');
    const existingTab = render(<MaterialDesignIcon name="home" />);
    await act(async () => {});
    expect(nativeFont.loadAsync).toHaveBeenCalledTimes(1);
    expect(nativeFont.mountIcon).not.toHaveBeenCalled();

    const laterIcon = render(<MaterialDesignIcon name="magnify" />);
    await waitFor(() => expect(nativeFont.loadAsync).toHaveBeenCalledTimes(2));
    await act(async () => {
      nativeFont.registered = true;
      finishRetry();
    });
    // The original render stays mounted: no parent rerender or replacement key.
    expect(existingTab.container.querySelector('[data-glyph="home"]')).not.toBeNull();
    expect(laterIcon.container.querySelector('[data-glyph="magnify"]')).not.toBeNull();
  });

  it('restores an existing tab when the root preload succeeds on a later retry', async () => {
    nativeFont.loadAsync.mockRejectedValueOnce(new Error('Transient registration failure'));
    const { MaterialDesignIcon } = await import('../MaterialDesignIcon');
    const { container } = render(<MaterialDesignIcon name="home" />);
    await act(async () => {});
    expect(nativeFont.mountIcon).not.toHaveBeenCalled();

    nativeFont.loadAsync.mockImplementationOnce(async () => {
      nativeFont.registered = true;
    });
    const { loadRequiredFonts } = await import('../../lib/required-fonts');
    await act(async () => {
      await loadRequiredFonts();
    });
    expect(nativeFont.loadAsync).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-glyph="home"]')).not.toBeNull();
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

  it('restores an existing tab when another loader registers the font after a failed attempt', async () => {
    nativeFont.loadAsync.mockRejectedValueOnce(new Error('Transient registration failure'));
    const { MaterialDesignIcon } = await import('../MaterialDesignIcon');
    const { container } = render(<MaterialDesignIcon name="home" />);
    await act(async () => {});
    expect(container.querySelector('[data-glyph]')).toBeNull();

    nativeFont.registered = true;
    const { loadRequiredFonts } = await import('../../lib/required-fonts');
    await act(async () => {
      await loadRequiredFonts();
    });

    expect(container.querySelector('[data-glyph="home"]')).not.toBeNull();
    expect(nativeFont.loadAsync).toHaveBeenCalledTimes(1);
    expect(nativeFont.downloadAsset).toHaveBeenCalledTimes(1);
  });
});
