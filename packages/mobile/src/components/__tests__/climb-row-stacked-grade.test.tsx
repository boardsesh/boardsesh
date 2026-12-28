// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

// At large text a phone's row puts the grade on a line under the name, where a
// column beside it would leave the name too little width.

const screen = vi.hoisted(() => ({ fontScale: 2, width: 411 }));

vi.mock('react-native', async () => {
  const { flattenStyle } = await import('../../../test/flatten-style');
  return {
    useWindowDimensions: () => ({ width: screen.width, height: 914, scale: 2.6, fontScale: screen.fontScale }),
    Platform: { OS: 'android', select: () => undefined },
    PlatformColor: (name: string) => name,
    DynamicColorIOS: (appearances: { light: string }) => appearances.light,
    PixelRatio: { get: () => 2.6 },
    StyleSheet: { create: <Styles,>(styles: Styles): Styles => styles, flatten: flattenStyle, hairlineWidth: 0.5 },
    View: ({ children, style, testID }: { children?: ReactNode; style?: unknown; testID?: string }) =>
      createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flattenStyle(style)) }, children),
  };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({
    textStyles: {
      body: { fontSize: 17, lineHeight: 22 },
      title3: { fontSize: 20, lineHeight: 25 },
      footnote: { fontSize: 13, lineHeight: 18 },
    },
    systemColors: { secondaryLabel: '#8E8E93', fill: '#E5E5EA' },
  }),
}));
vi.mock('../Text', async () => {
  const { flattenStyle } = await import('../../../test/flatten-style');
  return {
    Text: ({ children, style, ...rest }: { children?: ReactNode; style?: unknown } & Record<string, unknown>) =>
      createElement(
        'span',
        {
          'data-variant': rest.variant,
          'data-lines': rest.numberOfLines,
          'data-system-scaling': String(rest.allowFontScaling ?? true),
          'data-style': JSON.stringify(flattenStyle(style)),
        },
        children,
      ),
  };
});
vi.mock('../Icon', () => ({ Icon: () => null }));
vi.mock('../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../ClimbPlaylistChips', () => ({ ClimbPlaylistChips: () => null, ClimbPlaylistChipsView: () => null }));
vi.mock('../ClimbProgressLine', () => ({ ClimbProgressLine: () => null, ClimbProgressView: () => null }));
vi.mock('../ClimbAttributeIcons', () => ({ ClimbAttributeIcons: () => createElement('i', { 'data-glyphs': 'true' }) }));
vi.mock('../DraftChip', () => ({ DraftChip: () => createElement('i', { 'data-draft': 'true' }) }));
vi.mock('../ClimbRowNameChips', () => ({ HiddenChip: () => null, LostHoldsChip: () => null }));
vi.mock('../../hooks/use-ascent-status', () => ({ useAscentStatus: () => null }));
vi.mock('../../hooks/use-climb-row-grade', () => ({ useClimbRowCrowdGrade: vi.fn(), useClimbRowGrade: vi.fn() }));
vi.mock('../../hooks/use-display-grade', () => ({ useBoardseshGradesActive: () => false }));
vi.mock('../../hooks/use-personal-grades', () => ({ usePersonalGradesActive: () => false }));
vi.mock('../../hooks/use-climb-later-saves', () => ({ useIsSavedForLater: () => false }));
vi.mock('../../lib/climb-row-display-preference', () => ({ useClimbRowDisplay: vi.fn() }));
vi.mock('@boardsesh/board-react', () => ({ useEffectiveClimbStats: vi.fn() }));

import { DEFAULT_CLIMB_ROW_DISPLAY } from '../../lib/climb-row-display';
import { ClimbListItemContentView, type ClimbListItemContentViewProps } from '../ClimbListItemContent';

const leaf = (name: string) => () => createElement('b', { 'data-leaf': name });
const leaves = {
  Thumbnail: leaf('thumbnail'),
  Subtitle: leaf('subtitle'),
  Grade: leaf('grade'),
  AscentStatus: leaf('status'),
  Progress: leaf('progress'),
  SavedForLater: leaf('saved'),
  PlaylistChips: leaf('chips'),
} as unknown as ClimbListItemContentViewProps['leaves'];

const climb = { uuid: 'c1', name: 'Moon walk', frames: 'p1r12', difficulty: 'V4', is_draft: true };

function renderRow(overrides: Partial<ClimbListItemContentViewProps> = {}) {
  const { container } = render(
    <ClimbListItemContentView
      climb={climb as unknown as ClimbListItemContentViewProps['climb']}
      boardName="kilter"
      layoutId={1}
      sizeId={10}
      setIds="1,2"
      angle={40}
      display={DEFAULT_CLIMB_ROW_DISPLAY}
      leaves={leaves}
      {...overrides}
    />,
  );
  return {
    container,
    name: container.querySelector('[data-variant="body"]') as HTMLElement,
    gradeLine: container.querySelector('[data-testid="climb-row-grade-line"]'),
    grade: container.querySelector('[data-leaf="grade"]') as HTMLElement,
  };
}

function styleOf(node: Element | null | undefined): Record<string, unknown> {
  return JSON.parse(node?.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
}

beforeEach(() => {
  screen.fontScale = 2;
  screen.width = 411;
});

describe('a climb row at 200% text', () => {
  it('puts the grade, its marks and the glyphs on a line under the name', () => {
    const { container, name, gradeLine, grade } = renderRow();
    expect(gradeLine?.contains(grade)).toBe(true);
    expect(gradeLine?.querySelector('[data-draft]')).not.toBeNull();
    expect(container.querySelectorAll('[data-leaf="grade"]')).toHaveLength(1);
    // The name has its line to itself.
    expect(name.parentElement?.children).toHaveLength(1);
    expect(name.getAttribute('data-lines')).toBe('2');
  });

  it('holds the spare name line around the text, not between the name and the grade', () => {
    const { name, gradeLine } = renderRow();
    expect(styleOf(name).minHeight).toBeUndefined();
    expect(styleOf(gradeLine?.parentElement).minHeight).toBe((44 + 25 + 18) * 2 + 4);
  });

  it('keeps the grade beside the name where the row has the width, and in a drag host', () => {
    screen.width = 800;
    expect(renderRow().gradeLine).toBeNull();
    screen.width = 411;
    const dragRow = renderRow({ allowNameWrapping: false });
    expect(dragRow.gradeLine).toBeNull();
    expect(dragRow.name.getAttribute('data-lines')).toBe('1');
  });

  it('keeps the grade beside the name at default text', () => {
    screen.fontScale = 1;
    const { gradeLine, name } = renderRow();
    expect(gradeLine).toBeNull();
    // The draft chip follows the name on its line.
    expect(name.parentElement?.querySelector('[data-draft]')).not.toBeNull();
  });
});

describe('a name whose longest word is wider than the row', () => {
  const longName = { ...climb, name: 'The Straightforwardness' } as unknown as ClimbListItemContentViewProps['climb'];

  it('stops growing where the word still fits, size and line height together', () => {
    const { name } = renderRow({ climb: longName });
    const { fontSize, lineHeight } = styleOf(name) as { fontSize: number; lineHeight: number };
    expect(name.getAttribute('data-system-scaling')).toBe('false');
    expect(fontSize).toBeGreaterThanOrEqual(17);
    expect(fontSize).toBeLessThan(34);
    expect(lineHeight / fontSize).toBeCloseTo(22 / 17, 5);
  });

  it('leaves short words to the system text size', () => {
    expect(renderRow().name.getAttribute('data-system-scaling')).toBe('true');
  });
});
