// @vitest-environment jsdom
vi.mock('../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

// Yoga doesn't run under the test renderer, so these assert the header's flex
// CONTRACT rather than measured pixels — the title's `flex: 1` (basis 0) let a
// long summary take all the shrink and wrap "Logbook" one letter per line.

type StyleProp = Record<string, unknown> | Array<Record<string, unknown> | undefined | false> | undefined;

function flattenStyle(style: StyleProp): Record<string, unknown> {
  if (!style) {
    return {};
  }
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map((entry) => (entry ? flattenStyle(entry) : {})));
  }
  return style;
}

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));
vi.mock('react-native', () => ({
  View: ({ children, style }: { children?: ReactNode; style?: StyleProp }) =>
    createElement('div', { 'data-style': JSON.stringify(flattenStyle(style)) }, children),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => createElement('button', { onClick: () => onPress?.(), 'aria-label': accessibilityLabel }, children),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: unknown) => styles,
  },
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: { children?: ReactNode }) => createElement('div', null, children) },
  useSharedValue: (value: number) => ({ value }),
  useAnimatedStyle: (factory: () => Record<string, unknown>) => factory(),
  withTiming: (value: number) => value,
}));
// Forwards the resolved style so the assertions can read the flex contract off
// the rendered title/summary instead of reaching into module-private styles.
vi.mock('../Text', () => ({
  Text: ({ children, style }: { children?: ReactNode; style?: StyleProp }) =>
    createElement('span', { 'data-style': JSON.stringify(flattenStyle(style)) }, children),
}));
vi.mock('../Icon', () => ({
  Icon: ({ name, color }: { name: string; color?: string }) =>
    createElement('i', { 'data-icon': name, 'data-color': color }),
}));
vi.mock('../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({ systemColors: { tertiaryFill: 'theme-tertiary-fill', tertiaryLabel: 'theme-tertiary-label' } }),
}));

const TITLE = 'Logbook';
const LONG_SUMMARY = '40° · not tried yet · sent at 3 angles · tried at 45°';

async function renderHeader() {
  const { CollapsibleSection } = await import('../CollapsibleSection');
  const { container } = render(
    <CollapsibleSection title={TITLE} summary={LONG_SUMMARY}>
      <div>SECTION_BODY</div>
    </CollapsibleSection>,
  );
  const spans = Array.from(container.querySelectorAll('span'));
  const styleOf = (text: string) => {
    const node = spans.find((span) => span.textContent === text);
    if (!node) {
      throw new Error(`No <span> rendered for ${JSON.stringify(text)}`);
    }
    return JSON.parse(node.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
  };
  const chevron = container.querySelector('i[data-icon="chevron.down"]');
  const card = container.firstElementChild;
  return {
    title: styleOf(TITLE),
    summary: styleOf(LONG_SUMMARY),
    chevronColor: chevron?.getAttribute('data-color'),
    cardStyle: JSON.parse(card?.getAttribute('data-style') ?? '{}') as Record<string, unknown>,
  };
}

describe('CollapsibleSection collapsed header layout', () => {
  it('sizes the title by its own text so a long summary cannot shrink it to zero', async () => {
    const { title } = await renderHeader();

    // `flex` (any value) and an explicit `flexBasis` both take the base size
    // away from the text, which is what let the summary starve the title.
    // `flexGrow` unset keeps the spare width with the summary.
    expect(title.flex).toBeUndefined();
    expect(title.flexBasis).toBeUndefined();
    expect(title.flexGrow).toBeUndefined();
    expect(title.flexShrink).toBe(1);
  });

  it('gives the summary the spare width instead of its own text width', async () => {
    const { summary } = await renderHeader();

    // Base size 0 means the summary never contributes to the row's overflow —
    // it grows into what's left and ellipsizes there (numberOfLines={1}).
    expect(summary.flexBasis).toBe(0);
    expect(summary.flexGrow).toBe(1);
    expect(summary.flexShrink).toBe(1);
  });

  it('paints the card and chevron from the scheme-aware theme roles', async () => {
    const { chevronColor, cardStyle } = await renderHeader();

    // The static #8E8E93 never adapted to dark mode; the theme roles do.
    expect(chevronColor).toBe('theme-tertiary-label');
    expect(cardStyle.backgroundColor).toBe('theme-tertiary-fill');
  });
});

describe('CollapsibleSection with a summary that draws itself', () => {
  it('puts it in the summary slot as given, with the same share of the row as text', async () => {
    const { CollapsibleSection } = await import('../CollapsibleSection');
    const { container } = render(
      <CollapsibleSection title={TITLE} summary={<b data-testid="marker-line">● I4 ● G8</b>}>
        <div>SECTION_BODY</div>
      </CollapsibleSection>,
    );
    const line = container.querySelector('[data-testid="marker-line"]');
    expect(line?.textContent).toBe('● I4 ● G8');
    // Not wrapped in the dimmed footnote: it brings its own colours.
    expect(line?.closest('span')).toBeNull();
    const slot = JSON.parse(line?.parentElement?.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
    expect(slot).toMatchObject({ flexGrow: 1, flexBasis: 0, flexShrink: 1, overflow: 'hidden' });
  });

  it('shows nothing for an empty summary', async () => {
    const { CollapsibleSection } = await import('../CollapsibleSection');
    const { container } = render(
      <CollapsibleSection title={TITLE} summary="">
        <div>SECTION_BODY</div>
      </CollapsibleSection>,
    );
    expect(Array.from(container.querySelectorAll('span')).map((span) => span.textContent)).toEqual([TITLE]);
  });
});

describe('CollapsibleSection spoken summary', () => {
  it('reads the summary words after the title while collapsed, and only the title once open', async () => {
    const { CollapsibleSection } = await import('../CollapsibleSection');
    const { container } = render(
      <CollapsibleSection title="Active holds" summary={<b>● B5</b>} summaryAccessibilityLabel="Start: B5.">
        <div>SECTION_BODY</div>
      </CollapsibleSection>,
    );
    const header = container.querySelector('button[aria-label]');
    expect(header?.getAttribute('aria-label')).toBe('Active holds. Start: B5.');
    (header as HTMLButtonElement).click();
    await Promise.resolve();
    expect(container.querySelector('button[aria-label]')?.getAttribute('aria-label')).toBe('Active holds');
  });

  it('reads just the title when the section gives no summary words', async () => {
    const { CollapsibleSection } = await import('../CollapsibleSection');
    const { container } = render(
      <CollapsibleSection title={TITLE} summary={LONG_SUMMARY}>
        <div>SECTION_BODY</div>
      </CollapsibleSection>,
    );
    expect(container.querySelector('button[aria-label]')?.getAttribute('aria-label')).toBe(TITLE);
  });
});

describe("CollapsibleSection with a summary in the title's place", () => {
  it('draws only the summary across the row while collapsed, and the title once open', async () => {
    const { CollapsibleSection } = await import('../CollapsibleSection');
    const { container } = render(
      <CollapsibleSection
        title="Active holds"
        summary={<b data-testid="marker-line">● B5</b>}
        summaryAccessibilityLabel="Start: B5."
        hideTitleWhenCollapsed
      >
        <div>SECTION_BODY</div>
      </CollapsibleSection>,
    );
    expect(Array.from(container.querySelectorAll('span')).map((span) => span.textContent)).not.toContain(
      'Active holds',
    );
    const line = container.querySelector('[data-testid="marker-line"]');
    const row = JSON.parse(line?.parentElement?.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
    expect(row).toMatchObject({ flexGrow: 1, flexBasis: 0, alignItems: 'flex-start', overflow: 'hidden' });
    expect(row.marginStart).toBeUndefined();
    // Screen readers still hear the title first.
    const header = container.querySelector('button[aria-label]');
    expect(header?.getAttribute('aria-label')).toBe('Active holds. Start: B5.');
    (header as HTMLButtonElement).click();
    await Promise.resolve();
    expect(Array.from(container.querySelectorAll('span')).map((span) => span.textContent)).toContain('Active holds');
    expect(container.querySelector('[data-testid="marker-line"]')).toBeNull();
  });

  it('keeps the title beside a text summary, and when there is no summary', async () => {
    const { CollapsibleSection } = await import('../CollapsibleSection');
    const withText = render(
      <CollapsibleSection title={TITLE} summary={LONG_SUMMARY} hideTitleWhenCollapsed>
        <div>SECTION_BODY</div>
      </CollapsibleSection>,
    );
    expect(Array.from(withText.container.querySelectorAll('span')).map((span) => span.textContent)).toContain(TITLE);
    withText.unmount();
    const withoutSummary = render(
      <CollapsibleSection title={TITLE} summary={null} hideTitleWhenCollapsed>
        <div>SECTION_BODY</div>
      </CollapsibleSection>,
    );
    expect(Array.from(withoutSummary.container.querySelectorAll('span')).map((span) => span.textContent)).toEqual([
      TITLE,
    ]);
  });
});
