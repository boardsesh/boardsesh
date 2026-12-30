// @vitest-environment jsdom
// The trailing chevron of rows that open a screen: drawn on Liquid Glass, absent
// on Material, where the ripple carries the affordance.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const ctrl = vi.hoisted(() => ({ variant: 'liquidGlass' as 'liquidGlass' | 'material' }));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({ variant: ctrl.variant, systemColors: { tertiaryLabel: '#tertiary', separator: '#separator' } }),
}));
vi.mock('../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../Icon', () => ({
  Icon: ({ name, size, color }: { name: string; size?: number; color?: string }) =>
    createElement('i', { 'data-icon': name, 'data-size': size, 'data-color': color }),
}));
vi.mock('../PressableSurface', () => ({
  PressableSurface: ({ children }: { children?: ReactNode }) => createElement('button', null, children),
}));

import { ListRow } from '../ListRow';
import { NavigationChevron } from '../NavigationChevron';

const icon = (container: HTMLElement) => container.querySelector('[data-icon="chevron.right"]');

beforeEach(() => {
  ctrl.variant = 'liquidGlass';
});
afterEach(cleanup);

describe('NavigationChevron', () => {
  it('draws a 16pt tertiary chevron on Liquid Glass, and takes a colour of its own', () => {
    const { container, rerender } = render(<NavigationChevron />);
    expect(icon(container)?.getAttribute('data-size')).toBe('16');
    expect(icon(container)?.getAttribute('data-color')).toBe('#tertiary');
    rerender(<NavigationChevron size={12} color="#accent" />);
    expect(icon(container)?.getAttribute('data-size')).toBe('12');
    expect(icon(container)?.getAttribute('data-color')).toBe('#accent');
  });

  it('draws nothing on Material', () => {
    ctrl.variant = 'material';
    const { container } = render(<NavigationChevron />);
    expect(container.childElementCount).toBe(0);
  });

  it('marks a tap that leaves the app with the outward arrow on Material only', () => {
    const { container, rerender } = render(<NavigationChevron leavesApp />);
    expect(icon(container)).not.toBeNull();
    ctrl.variant = 'material';
    rerender(<NavigationChevron leavesApp />);
    expect(icon(container)).toBeNull();
    expect(container.querySelector('[data-icon="open.external"]')).not.toBeNull();
  });
});

describe('ListRow showChevron', () => {
  it.each([
    ['liquidGlass', 1],
    ['material', 0],
  ] as const)('on %s draws %i chevrons and no empty slot', (variant, count) => {
    ctrl.variant = variant;
    render(<ListRow title="Row" showChevron showSeparator={false} onPress={vi.fn()} />);
    const row = screen.getByRole('button').firstElementChild;
    expect(row?.querySelectorAll('[data-icon="chevron.right"]')).toHaveLength(count);
    expect(row?.childElementCount).toBe(1 + count);
  });
});

/** Chevrons that are not a row's disclosure accessory, so they stay on both platforms. */
const DRAWS_ITS_OWN = [
  'src/components/NavigationChevron.tsx',
  // The glyph a See all tile is made of.
  'src/components/climb-later/ClimbLaterShelfView.tsx',
  // Neutral tappable Cards: Paper's Card has no ripple, so the chevron is the cue.
  'src/components/attempts/SessionVideosView.tsx',
  'src/components/board-discovery/FirstBoardChoice.tsx',
  'src/components/home/gym/ClimbedHereToday.tsx',
  'src/components/logbook-arrival/HomeLogbookImportCardView.tsx',
  'src/components/you/LogbookImportCardView.tsx',
  // Marks who is on the mat.
  'src/components/comp-climber/WallDisplayField.tsx',
  // Names over a video, where no row shows they can be tapped.
  'src/components/video-player/VideoNames.tsx',
];

describe('disclosure chevrons', () => {
  it('go through NavigationChevron', () => {
    const root = join(__dirname, '../../..');
    const offenders = ['app', 'src'].flatMap((folder) =>
      readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__'))
        .map((file) => join(root, folder, file))
        .filter((path) => /<Icon\b[^>]*name="chevron\.right"/.test(readFileSync(path, 'utf8')))
        .map((path) => relative(root, path).replaceAll('\\', '/')),
    );
    expect(offenders.sort()).toEqual([...DRAWS_ITS_OWN].sort());
  });
});
