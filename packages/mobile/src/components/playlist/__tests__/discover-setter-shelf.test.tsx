// @vitest-environment jsdom
//
// The setter row joins `setterAvatars` onto its circles through one lookup:
// a name with a photo gets it, every other name keeps its monogram, and a
// photo arriving for one setter re-renders only that setter's circle.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { monogramHueIndexes } from '@boardsesh/velvet-tokens';

type Children = { children?: ReactNode };
type AvatarProps = { uri?: string | null; name?: string | null; fallback?: string; monogramHueIndex?: number };

const avatarRenders = vi.hoisted(() => ({ calls: [] as AvatarProps[] }));

vi.mock('react-native', () => ({
  View: ({ children }: Children) => createElement('div', null, children),
  ScrollView: ({ children }: Children) => createElement('div', { 'data-row': true }, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../../Avatar', () => ({
  Avatar: (props: AvatarProps) => {
    avatarRenders.calls.push(props);
    return createElement('span', {
      'data-avatar': props.name,
      'data-uri': props.uri ?? '',
      'data-fallback': props.fallback,
      'data-hue': props.monogramHueIndex,
    });
  },
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => createElement('progress') }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress }: Children & { onPress: () => void }) =>
    createElement('button', { onClick: onPress }, children),
}));
vi.mock('../../ShelfHeader', () => ({
  ShelfSection: ({ children, title }: Children & { title: string }) =>
    createElement('section', { 'data-title': title }, children),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('p', null, children) }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 4: 16 } }));

import { DiscoverSetterShelf } from '../DiscoverSetterShelf';

const SETTERS = [
  { username: 'kilterjackie', climbCount: 471 },
  { username: 'jwilder', climbCount: 449 },
  { username: 'briancarlson', climbCount: 447 },
];
const countLabel = (count: number) => `${count} climbs`;

function circle(container: HTMLElement, username: string): Element | null {
  return container.querySelector(`[data-avatar="${username}"]`);
}

function renderShelf(props: {
  avatars?: { setterUsername: string; avatarUrl?: string | null }[];
  onOpen?: () => void;
}) {
  return render(
    <DiscoverSetterShelf
      title="Setters on Kilter Homewall"
      setters={SETTERS}
      loading={false}
      countLabel={countLabel}
      avatars={props.avatars}
      onOpen={props.onOpen ?? (() => {})}
    />,
  );
}

beforeEach(() => {
  avatarRenders.calls = [];
});
afterEach(cleanup);

describe('DiscoverSetterShelf photos', () => {
  it('gives a setter with a Boardsesh photo that photo, over their monogram', () => {
    const { container } = renderShelf({
      avatars: [{ setterUsername: 'jwilder', avatarUrl: 'https://cdn.example/wilder.jpg' }],
    });
    expect(circle(container, 'jwilder')?.getAttribute('data-uri')).toBe('https://cdn.example/wilder.jpg');
    // Still a monogram circle underneath, in its de-duped hue.
    expect(circle(container, 'jwilder')?.getAttribute('data-fallback')).toBe('monogram');
    const hues = monogramHueIndexes(SETTERS.map((setter) => setter.username));
    expect(circle(container, 'jwilder')?.getAttribute('data-hue')).toBe(String(hues[1]));
  });

  it('keeps the monogram for every name the answer left out or blanked', () => {
    const { container } = renderShelf({
      avatars: [
        { setterUsername: 'jwilder', avatarUrl: 'https://cdn.example/wilder.jpg' },
        { setterUsername: 'briancarlson', avatarUrl: null },
        { setterUsername: 'not-on-this-row', avatarUrl: 'https://cdn.example/other.jpg' },
      ],
    });
    expect(circle(container, 'kilterjackie')?.getAttribute('data-uri')).toBe('');
    expect(circle(container, 'briancarlson')?.getAttribute('data-uri')).toBe('');
    expect(container.querySelectorAll('[data-avatar]')).toHaveLength(3);
  });

  it('is all monograms before the answer, offline or after an error', () => {
    const { container } = renderShelf({ avatars: undefined });
    for (const { username } of SETTERS) {
      expect(circle(container, username)?.getAttribute('data-uri')).toBe('');
    }
  });

  it("re-renders only the circle whose photo arrived, so each row's memo holds", () => {
    const onOpen = vi.fn();
    const view = renderShelf({ onOpen });
    avatarRenders.calls = [];
    view.rerender(
      <DiscoverSetterShelf
        title="Setters on Kilter Homewall"
        setters={SETTERS}
        loading={false}
        countLabel={countLabel}
        avatars={[{ setterUsername: 'jwilder', avatarUrl: 'https://cdn.example/wilder.jpg' }]}
        onOpen={onOpen}
      />,
    );
    expect(avatarRenders.calls.map((call) => call.name)).toEqual(['jwilder']);
  });

  it('still opens the setter when the circle shows a photo', () => {
    const onOpen = vi.fn();
    const { container } = renderShelf({
      avatars: [{ setterUsername: 'jwilder', avatarUrl: 'https://cdn.example/wilder.jpg' }],
      onOpen,
    });
    fireEvent.click(circle(container, 'jwilder')?.closest('button') as HTMLElement);
    expect(onOpen).toHaveBeenCalledWith('jwilder');
  });
});
