// @vitest-environment jsdom
//
// Both wrappers share one sheet background rule (useSheetBackgroundStyle). On
// iOS the native Apple presentation shows unless Material or Reduce
// Transparency picks an opaque plain-string colour. On Android and web every
// sheet paints the opaque `sheetSurface`: an unset colour lets Android's
// Compose sheet fall back to the phone wallpaper's colours. The iOS resolver's mode selection is
// tested separately in use-ios-sheet-background-style.test.tsx.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, forwardRef, type ComponentType, type ReactNode, type Ref } from 'react';

// What the wrappers hand the native sheet: the background style, the chrome column's style (the #3330 detent bound), the
// scroll body's style, and every plain View style (the footer bar is found
// among them by its hairline top border).
const captures = vi.hoisted(() => ({
  backgroundStyle: undefined as unknown,
  columnRendered: false,
  columnStyle: undefined as unknown,
  scrollStyle: undefined as unknown,
  viewStyles: [] as unknown[],
}));
const iosBackground = vi.hoisted(() => ({ style: undefined as { backgroundColor: string } | undefined }));
// Read on every render, so a test can switch platform after the imports.
const platform = vi.hoisted(() => ({ OS: 'ios' as 'ios' | 'android' | 'web' }));

type SheetMockProps = { children?: ReactNode; backgroundStyle?: unknown };
type ViewMockProps = { children?: ReactNode; style?: unknown; testID?: string };

// Faithful recursive flatten (nested arrays merge left-to-right) so the tests
// read the effective style the way React Native would.
function flattenStyle(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  if (style && typeof style === 'object') {
    return style as Record<string, unknown>;
  }
  return {};
}

vi.mock('@expo/ui/community/bottom-sheet', () => ({
  default: forwardRef(({ children, backgroundStyle }: SheetMockProps, ref: Ref<unknown>) => {
    captures.backgroundStyle = backgroundStyle;
    return createElement('div', { 'data-sheet': 'true', ref }, children);
  }),
  BottomSheetModal: forwardRef(({ children, backgroundStyle }: SheetMockProps, ref: Ref<unknown>) => {
    captures.backgroundStyle = backgroundStyle;
    return createElement('div', { 'data-sheet': 'true', ref }, children);
  }),
  BottomSheetScrollView: ({ children, style }: ViewMockProps) => {
    captures.scrollStyle = style;
    return createElement('div', { 'data-scroll': 'true' }, children);
  },
  BottomSheetView: ({ children }: ViewMockProps) =>
    createElement('div', { 'data-bottom-sheet-view': 'true' }, children),
}));

vi.mock('react-native', () => ({
  // iOS 26.1 + these window dimensions are what make useSheetColumnStyle emit a
  // numeric detent bound, which is the thing the header test checks lands on a
  // single in-flow child.
  Platform: {
    get OS() {
      return platform.OS;
    },
    Version: '26.1',
    select: (options: Record<string, unknown>) => options[platform.OS] ?? options.default,
  },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children, style, testID }: ViewMockProps) => {
    if (testID === 'sheet-chrome-column') {
      captures.columnRendered = true;
      captures.columnStyle = style;
    }
    captures.viewStyles.push(style);
    return createElement('div', null, children);
  },
  // The keyboard stays down here; sheet-keyboard-inset.test.tsx drives it.
  Keyboard: { addListener: () => ({ remove: () => {} }), isVisible: () => false, metrics: () => undefined },
  LayoutAnimation: { configureNext: () => {} },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  StyleSheet: {
    create: (styles: Record<string, unknown>) => styles,
    hairlineWidth: 1,
    // Consumed by the #3922 detent probe (sheet-detent-probe.ts).
    absoluteFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
    flatten: function flatten(style: unknown): Record<string, unknown> | undefined {
      if (style == null || style === false) {
        return undefined;
      }
      if (Array.isArray(style)) {
        const out: Record<string, unknown> = {};
        for (const entry of style) {
          const flat = flatten(entry);
          if (flat) {
            Object.assign(out, flat);
          }
        }
        return out;
      }
      return style as Record<string, unknown>;
    },
  },
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}));

vi.mock('../../lib/haptics', () => ({ hapticMedium: vi.fn(), hapticSelection: vi.fn() }));

vi.mock('../use-ios-sheet-background-style', () => ({
  useIosSheetBackgroundStyle: () => iosBackground.style,
}));

// The coordinator's serialization is covered by sheet-presentation-provider.test.tsx.
vi.mock('../../providers/sheet-presentation-provider', () => ({
  useManagedSheet: () => ({
    onChange: vi.fn(),
    onFullyDismissed: vi.fn(),
    handle: {
      present: vi.fn(),
      dismiss: vi.fn(),
      close: vi.fn(),
      forceClose: vi.fn(),
      snapToIndex: vi.fn(),
      snapToPosition: vi.fn(),
      expand: vi.fn(),
      collapse: vi.fn(),
    },
  }),
}));

// The real token factory, not a hand-rolled partial: `sheetSurface` has to be
// the value production resolves, or the `typeof === 'string'` assertion below
// would be testing the mock rather than the theme.
const uiVariant = vi.hoisted(() => ({ current: 'liquidGlass' as 'liquidGlass' | 'material' }));

vi.mock('../../providers/theme-provider', async () => {
  const { makeThemeMock } = await import('../../test/theme-mock');
  const themes = { liquidGlass: makeThemeMock(), material: makeThemeMock({ variant: 'material' }) };
  return { useTheme: () => themes[uiVariant.current] };
});

import { Sheet } from '../Sheet';
import { ModalSheet } from '../ModalSheet';
import { makeThemeMock } from '../../test/theme-mock';

const theme = makeThemeMock();

// Both wrappers expose the same props; the ref types differ (BottomSheetMethods
// vs ManagedSheetHandle), which is irrelevant here — none of these tests take a ref.
type SheetLikeProps = {
  children?: ReactNode;
  footerSurface?: 'plate' | 'flush';
  footer?: ReactNode;
  header?: ReactNode;
  scrollable?: boolean;
};

const sheetWrappers: [name: string, Component: ComponentType<SheetLikeProps>][] = [
  ['Sheet', Sheet as unknown as ComponentType<SheetLikeProps>],
  ['ModalSheet', ModalSheet as unknown as ComponentType<SheetLikeProps>],
];

/** The pinned footer bar, identified by the hairline top border only it carries. */
function footerBarStyle(): Record<string, unknown> {
  const bars = captures.viewStyles.map(flattenStyle).filter((style) => style.borderTopWidth !== undefined);
  expect(bars).toHaveLength(1);
  return bars[0];
}

beforeEach(() => {
  platform.OS = 'ios';
  uiVariant.current = 'liquidGlass';
  iosBackground.style = undefined;
  captures.backgroundStyle = undefined;
  captures.columnRendered = false;
  captures.columnStyle = undefined;
  captures.scrollStyle = undefined;
  captures.viewStyles = [];
});

describe('ModalSheet footer seam on Material', () => {
  it('drops the hairline on a flush footer', () => {
    uiVariant.current = 'material';
    render(
      <ModalSheet footerSurface="flush" footer={<div>save</div>}>
        <div>body</div>
      </ModalSheet>,
    );

    expect(footerBarStyle().borderTopWidth).toBe(0);
  });

  it('keeps the hairline on a plate footer', () => {
    uiVariant.current = 'material';
    render(
      <ModalSheet footer={<div>save</div>}>
        <div>body</div>
      </ModalSheet>,
    );

    expect(footerBarStyle().borderTopWidth).toBe(1);
  });
});

describe.each(sheetWrappers)('%s surface props', (_name, SheetLike) => {
  describe('background', () => {
    it('leaves the native Apple background untouched by default', () => {
      render(
        <SheetLike>
          <div>body</div>
        </SheetLike>,
      );

      expect(captures.backgroundStyle).toBeUndefined();
    });

    it('uses an opaque plain-string iOS override', () => {
      // The real resolver selects this override for Material or Reduce
      // Transparency. @expo/ui silently ignores non-string colours.
      iosBackground.style = { backgroundColor: theme.sheetSurface };

      render(
        <SheetLike>
          <div>body</div>
        </SheetLike>,
      );

      const background = flattenStyle(captures.backgroundStyle);
      expect(background.backgroundColor).toBe(theme.sheetSurface);
      expect(typeof background.backgroundColor).toBe('string');
    });

    describe.each(['android', 'web'] as const)('on %s', (os) => {
      beforeEach(() => {
        platform.OS = os;
      });

      it('paints the opaque sheet surface', () => {
        // Left unset, @expo/ui's Android sheet hands Compose no container
        // colour and the sheet takes the phone wallpaper's colours.
        render(
          <SheetLike>
            <div>body</div>
          </SheetLike>,
        );

        const background = flattenStyle(captures.backgroundStyle);
        expect(background.backgroundColor).toBe(theme.sheetSurface);
        expect(typeof background.backgroundColor).toBe('string');
      });

      it('ignores the iOS-only override', () => {
        iosBackground.style = { backgroundColor: '#123456' };

        render(
          <SheetLike>
            <div>body</div>
          </SheetLike>,
        );

        expect(flattenStyle(captures.backgroundStyle).backgroundColor).toBe(theme.sheetSurface);
      });
    });
  });

  describe('footerSurface', () => {
    it('keeps the raised plate by default', () => {
      render(
        <SheetLike footer={<div>save</div>}>
          <div>body</div>
        </SheetLike>,
      );

      const footer = footerBarStyle();
      expect(footer.backgroundColor).toBe(theme.systemColors.secondaryBackground);
      expect(footer.borderTopWidth).toBe(1);
      expect(footer.borderTopColor).toBe(theme.systemColors.separator);
    });

    it('goes transparent when flush, keeping the hairline top border', () => {
      // Flush footers sit on an opaque sheet: the plate would read as a second
      // ground, but the seam still needs its hairline.
      render(
        <SheetLike footerSurface="flush" footer={<div>save</div>}>
          <div>body</div>
        </SheetLike>,
      );

      const footer = footerBarStyle();
      expect(footer.backgroundColor).toBe('transparent');
      expect(footer.borderTopWidth).toBe(1);
      expect(footer.borderTopColor).toBe(theme.systemColors.separator);
    });
  });

  describe('header', () => {
    it('renders the header above the body', () => {
      const { getByTestId } = render(
        <SheetLike header={<div data-testid="header">title</div>}>
          <div data-testid="body">body</div>
        </SheetLike>,
      );

      const header = getByTestId('header');
      const body = getByTestId('body');
      expect(header).toBeTruthy();
      // DOCUMENT_POSITION_FOLLOWING (4) — the body comes after the header.
      expect(header.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('wraps a header-only body in the chrome column, which fills the sheet (#8382)', () => {
      // A header alone (no footer) must still wrap the body: the native sheet
      // takes exactly ONE in-flow child. With no footer to keep on screen that
      // column fills the sheet instead of taking the short #3330 detent bound,
      // so a list reaches the sheet's edge and follows a drag (#8382).
      render(
        <SheetLike scrollable header={<div data-testid="header">title</div>}>
          <div>body</div>
        </SheetLike>,
      );

      expect(captures.columnRendered).toBe(true);
      expect(flattenStyle(captures.columnStyle)).toEqual({ flex: 1 });
      expect(flattenStyle(captures.scrollStyle)).toEqual({ flex: 1 });
    });

    it('leaves a header-less, footer-less sheet with the bound on the body itself', () => {
      // The control for the test above: with no chrome there is no wrapper, so
      // the body IS the single child and carries the detent bound directly.
      render(
        <SheetLike scrollable>
          <div>body</div>
        </SheetLike>,
      );

      expect(captures.columnRendered).toBe(false);
      expect(flattenStyle(captures.scrollStyle)).toEqual({ height: 390 });
    });

    it('keeps the #3330 detent bound on the column when a footer is pinned', () => {
      // A pinned footer has to stay on screen, so the column keeps the short
      // bound: round((844 − 24pt card gap) * 0.5) − 20pt top chrome = 390.
      render(
        <SheetLike scrollable header={<div data-testid="header">title</div>} footer={<div>save</div>}>
          <div>body</div>
        </SheetLike>,
      );

      expect(flattenStyle(captures.columnStyle)).toEqual({ height: 390 });
    });

    it('renders header, body and footer together in that order', () => {
      const { getByTestId } = render(
        <SheetLike header={<div data-testid="header">title</div>} footer={<div data-testid="footer">save</div>}>
          <div data-testid="body">body</div>
        </SheetLike>,
      );

      const header = getByTestId('header');
      const body = getByTestId('body');
      const footer = getByTestId('footer');
      expect(header.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(body.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });
});
