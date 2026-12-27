// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, fireEvent } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { MONOGRAM_PALETTE, monogramHueIndex } from '@boardsesh/velvet-tokens';

const themeState = vi.hoisted(() => ({
  theme: null as null | {
    variant: 'liquidGlass' | 'material';
    colorScheme: 'light' | 'dark';
  },
}));

vi.mock('react-native', async () => {
  const { flattenStyle } = await import('../../../test/flatten-style');
  return {
    Image: ({
      source,
      fadeDuration,
      onLoad,
      onError,
      accessibilityLabel,
      style,
    }: {
      source: { uri: string; cache?: string };
      fadeDuration?: number;
      onLoad?: () => void;
      onError?: () => void;
      accessibilityLabel?: string;
      style?: unknown;
    }) =>
      createElement('img', {
        src: source.uri,
        'data-cache': source.cache,
        'data-fade-duration': fadeDuration,
        onLoad,
        onError,
        'aria-label': accessibilityLabel,
        'data-style': JSON.stringify(flattenStyle(style)),
      }),
    PixelRatio: { get: () => 3 },
    Platform: { OS: 'ios' },
    DynamicColorIOS: (appearances: { light: string }) => appearances.light,
    PlatformColor: (name: string) => name,
    StyleSheet: { create: (styles: unknown) => styles },
    View: ({
      children,
      accessibilityLabel,
      style,
    }: {
      children?: ReactNode;
      accessibilityLabel?: string;
      style?: unknown;
    }) =>
      createElement(
        'div',
        { 'data-fallback': true, 'aria-label': accessibilityLabel, 'data-style': JSON.stringify(flattenStyle(style)) },
        children,
      ),
  };
});

vi.mock('../Text', () => ({
  Text: ({ children, color }: { children?: ReactNode; color?: string }) =>
    createElement('span', { 'data-initials': true, 'data-color': color }, children),
}));

vi.mock('../../providers/theme-provider', () => ({
  useOptionalTheme: () => themeState.theme,
}));

import { Avatar } from '../Avatar';

const AVATAR_URI = 'https://ws.example.com/static/avatars/user-1.jpg?v=upload-1';

function styleOf(element: Element | null): Record<string, unknown> {
  return JSON.parse(element?.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
}

function setTheme(variant: 'liquidGlass' | 'material', colorScheme: 'light' | 'dark') {
  themeState.theme = { variant, colorScheme };
}

function initialsColor(container: HTMLElement): string | null | undefined {
  return container.querySelector('[data-initials]')?.getAttribute('data-color');
}

beforeEach(() => {
  themeState.theme = null;
});
afterEach(cleanup);

describe('Avatar image-error fallback', () => {
  it('renders the image while it loads fine', () => {
    const { container } = render(<Avatar uri={AVATAR_URI} name="Alex Honnold" />);
    expect(container.querySelector('img')).not.toBeNull();
    expect(container.querySelector('[data-initials]')).toBeNull();
  });

  it('falls back to initials when the image fails to load', () => {
    const { container } = render(<Avatar uri={AVATAR_URI} name="Alex Honnold" />);
    fireEvent.error(container.querySelector('img') as HTMLImageElement);

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-initials]')?.textContent).toBe('AH');
  });

  it('retries the image when a re-upload produces a new versioned uri', () => {
    const { container, rerender } = render(<Avatar uri={AVATAR_URI} name="Alex Honnold" />);
    fireEvent.error(container.querySelector('img') as HTMLImageElement);
    expect(container.querySelector('img')).toBeNull();

    rerender(<Avatar uri="https://ws.example.com/static/avatars/user-1.jpg?v=upload-2" name="Alex Honnold" />);
    expect(container.querySelector('img')).not.toBeNull();
  });

  it('renders initials directly when there is no uri', () => {
    const { container } = render(<Avatar uri={null} name="Alex Honnold" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-initials]')?.textContent).toBe('AH');
  });

  it('shows a question mark when there is no name either', () => {
    const { container } = render(<Avatar uri={null} name={null} />);
    expect(container.querySelector('[data-initials]')?.textContent).toBe('?');
  });
});

describe('Avatar immediate', () => {
  const imageOf = (uri: string, immediate?: boolean) =>
    render(<Avatar uri={uri} name="Alex Honnold" immediate={immediate} />).container.querySelector('img');

  it('skips the fade and uses the saved copy of a versioned photo', () => {
    const image = imageOf(AVATAR_URI, true);
    expect(image?.getAttribute('data-fade-duration')).toBe('0');
    expect(image?.getAttribute('data-cache')).toBe('force-cache');
  });

  it('keeps the normal cache rules for a photo whose url does not change with its content', () => {
    for (const uri of [
      'https://ws.example.com/static/avatars/user-1.jpg',
      'https://lh3.googleusercontent.com/a/avatar?v=1',
    ]) {
      expect(imageOf(uri, true)?.getAttribute('data-cache')).toBeNull();
    }
  });

  it('leaves every other avatar as it was', () => {
    const image = imageOf(AVATAR_URI);
    expect(image?.getAttribute('data-fade-duration')).toBeNull();
    expect(image?.getAttribute('data-cache')).toBeNull();
  });
});

describe('Avatar initials fallback colours', () => {
  it('is a dark neutral grey with secondary-label initials in dark mode, never the brand violet', () => {
    setTheme('liquidGlass', 'dark');
    const { container } = render(<Avatar uri={null} name="Alex Honnold" />);
    expect(styleOf(container.querySelector('[data-fallback]')).backgroundColor).toBe('#2C2C2E');
    expect(initialsColor(container)).toBe('#9F9FA5');
  });

  it('is the matching light grey in light mode, with initials dark enough to read at 10pt', () => {
    setTheme('liquidGlass', 'light');
    const { container } = render(<Avatar uri={null} name="Alex Honnold" />);
    expect(styleOf(container.querySelector('[data-fallback]')).backgroundColor).toBe('#E5E5EA');
    // Not iOS secondaryLabel: that is 3.14:1 on this grey.
    expect(initialsColor(container)).toBe('#5A5A5F');
  });

  it("takes M3's highest surface container and the Graphite secondary label on Material", () => {
    setTheme('material', 'dark');
    const { container } = render(<Avatar uri={null} name="Alex Honnold" />);
    expect(styleOf(container.querySelector('[data-fallback]')).backgroundColor).toBe('#2E2E2E');
    expect(initialsColor(container)).toBe('#B0B0B0');
  });

  it('puts the same grey behind a photo while it loads', () => {
    setTheme('liquidGlass', 'dark');
    const { container } = render(<Avatar uri={AVATAR_URI} name="Alex Honnold" />);
    expect(styleOf(container.querySelector('img')).backgroundColor).toBe('#2C2C2E');
  });

  it('falls back to the light pair with no theme provider mounted', () => {
    const { container } = render(<Avatar uri={null} name="Alex Honnold" />);
    expect(styleOf(container.querySelector('[data-fallback]')).backgroundColor).toBe('#E5E5EA');
    expect(initialsColor(container)).toBe('#5A5A5F');
  });
});

describe('Avatar monogram fallback', () => {
  it('splits a setter username into two letters on its own hue', () => {
    const { container } = render(<Avatar uri={null} name="crimp_lord" fallback="monogram" />);
    const palette = MONOGRAM_PALETTE[monogramHueIndex('crimp_lord')];
    expect(container.querySelector('[data-initials]')?.textContent).toBe('CL');
    expect(container.querySelector('[data-initials]')?.getAttribute('data-color')).toBe(palette.ink);
    const style = styleOf(container.querySelector('[data-fallback]'));
    expect(style.backgroundColor).toBe(palette.fillBottom);
    expect(style.experimental_backgroundImage).toBe(
      `linear-gradient(to bottom, ${palette.fillTop}, ${palette.fillBottom})`,
    );
  });

  it('is the same in light and dark mode', () => {
    setTheme('liquidGlass', 'light');
    const light = render(<Avatar uri={null} name="crimp_lord" fallback="monogram" />);
    const lightStyle = styleOf(light.container.querySelector('[data-fallback]'));
    cleanup();
    setTheme('liquidGlass', 'dark');
    const dark = render(<Avatar uri={null} name="crimp_lord" fallback="monogram" />);
    expect(styleOf(dark.container.querySelector('[data-fallback]'))).toEqual(lightStyle);
  });

  it('takes a de-duped hue from the caller', () => {
    const hueIndex = (monogramHueIndex('crimp_lord') + 4) % 8;
    const { container } = render(
      <Avatar uri={null} name="crimp_lord" fallback="monogram" monogramHueIndex={hueIndex} />,
    );
    expect(styleOf(container.querySelector('[data-fallback]')).backgroundColor).toBe(
      MONOGRAM_PALETTE[hueIndex].fillBottom,
    );
  });

  it('still shows the photo when there is one, and the monogram once it fails', () => {
    const { container } = render(<Avatar uri={AVATAR_URI} name="crimp_lord" fallback="monogram" />);
    expect(container.querySelector('img')).not.toBeNull();
    fireEvent.error(container.querySelector('img') as HTMLImageElement);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-initials]')?.textContent).toBe('CL');
  });

  it('keeps the monogram under a loading photo instead of the grey', () => {
    setTheme('liquidGlass', 'dark');
    const hueIndex = monogramHueIndex('crimp_lord');
    const { container } = render(<Avatar uri={AVATAR_URI} name="crimp_lord" fallback="monogram" />);
    const circle = container.querySelector('[data-fallback]');
    expect(styleOf(circle).backgroundColor).toBe(MONOGRAM_PALETTE[hueIndex].fillBottom);
    expect(container.querySelector('[data-initials]')?.textContent).toBe('CL');
    // The photo sits on top with nothing behind it of its own: no grey to flash.
    const photo = container.querySelector('img');
    expect(circle?.contains(photo)).toBe(true);
    expect(styleOf(photo).backgroundColor).toBeUndefined();
    expect(styleOf(photo)).toMatchObject({ position: 'absolute', width: 40, height: 40, borderRadius: 20 });
    // Android fades a remote photo in after `onLoad`; with the monogram gone by
    // then, the circle would flash the page behind it.
    expect(photo?.getAttribute('data-fade-duration')).toBe('0');
    // One labelled element: the circle, not the photo inside it.
    expect(circle?.getAttribute('aria-label')).toBe('crimp_lord');
    expect(photo?.hasAttribute('aria-label')).toBe(false);
  });

  it('drops the monogram once the photo has painted, keeping the same image', () => {
    const { container } = render(<Avatar uri={AVATAR_URI} name="crimp_lord" fallback="monogram" />);
    const photo = container.querySelector('img');
    fireEvent.load(photo as HTMLImageElement);
    expect(container.querySelector('[data-initials]')).toBeNull();
    expect(styleOf(container.querySelector('[data-fallback]')).backgroundColor).toBeUndefined();
    expect(container.querySelector('img')).toBe(photo);
  });

  it('shows the monogram again under a new photo until that one paints', () => {
    const { container, rerender } = render(<Avatar uri={AVATAR_URI} name="crimp_lord" fallback="monogram" />);
    fireEvent.load(container.querySelector('img') as HTMLImageElement);
    expect(container.querySelector('[data-initials]')).toBeNull();
    rerender(
      <Avatar
        uri="https://ws.example.com/static/avatars/user-1.jpg?v=upload-2"
        name="crimp_lord"
        fallback="monogram"
      />,
    );
    expect(container.querySelector('[data-initials]')?.textContent).toBe('CL');
  });
});
