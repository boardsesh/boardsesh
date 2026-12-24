// @vitest-environment jsdom
// CardActionRow: a card's buttons at its trailing edge (the right left to right,
// the left right to left), stacked full width with the primary on top at a
// large text size or when the labels don't fit, every Button prop passed
// through. Laid out with Yoga, React Native's layout engine.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { LayoutChangeEvent } from 'react-native';

const ctrl = vi.hoisted(() => ({
  fontScale: 1,
  os: 'ios' as 'ios' | 'android' | 'web',
  layoutHandlers: new Map<Element, (event: LayoutChangeEvent) => void>(),
}));

vi.mock('react-native', async () => {
  const { flattenStyle } = await import('../../../test/flatten-style');
  return {
    Platform: {
      get OS() {
        return ctrl.os;
      },
    },
    StyleSheet: { create: <T,>(styles: T): T => styles },
    useWindowDimensions: () => ({ width: 393, height: 852, scale: 3, fontScale: ctrl.fontScale }),
    View: ({
      children,
      style,
      testID,
      onLayout,
    }: {
      children?: ReactNode;
      style?: unknown;
      testID?: string;
      onLayout?: (event: LayoutChangeEvent) => void;
    }) =>
      createElement(
        'div',
        {
          'data-testid': testID,
          'data-style': JSON.stringify(flattenStyle(style)),
          ref: (element: Element | null) => {
            if (element && onLayout) {
              ctrl.layoutHandlers.set(element, onLayout);
            }
          },
        },
        children,
      ),
  };
});

vi.mock('../Button', async () => {
  const { flattenStyle } = await import('../../../test/flatten-style');
  return {
    Button: ({
      title,
      onPress,
      accessibilityLabel,
      variant,
      minHeight,
      style,
      testID,
    }: {
      title: string;
      onPress: () => void;
      accessibilityLabel?: string;
      variant?: string;
      minHeight?: number;
      style?: unknown;
      testID?: string;
    }) =>
      createElement(
        'button',
        {
          onClick: onPress,
          'aria-label': accessibilityLabel ?? title,
          'data-testid': testID,
          'data-title': title,
          'data-variant': variant ?? 'filled',
          'data-min-height': minHeight === undefined ? 'unset' : String(minHeight),
          'data-style': JSON.stringify(flattenStyle(style)),
        },
        title,
      ),
  };
});

import { CardActionRow, type CardAction } from '../CardActionRow';
import { layOutRendered } from '../../../test/yoga-rendered-layout';

/** A card's content width on a 393pt phone: 16pt gutters and 16pt card padding. */
const CARD_WIDTH = 329;
/** Each label's width in the row, as the native button would measure it. */
const LABEL_WIDTHS: Record<string, number> = {
  'Bring my Kilter logbook': 196,
  'Not now': 82,
  'Mein MoonBoard-Routenbuch importieren': 268,
  'Jetzt nicht': 96,
  'Play your year': 108,
  'Compare tries': 112,
  'Add video': 86,
  'Versuche vergleichen': 157,
  'Video hinzufügen': 133,
};
/** A leading line's own width on one line, and its height. */
const LINE_HEIGHT = 20;

const bring: CardAction = { title: 'Bring my Kilter logbook', onPress: () => {}, testID: 'bring' };
const notNow: CardAction = { title: 'Not now', variant: 'text', onPress: () => {}, testID: 'not-now' };

function layOut(root: Element, direction: 'ltr' | 'rtl' = 'ltr') {
  return layOutRendered(
    root,
    CARD_WIDTH,
    (element) => {
      if (element.tagName === 'P') {
        const height = Number(element.getAttribute('data-height') ?? LINE_HEIGHT);
        return { width: Number(element.getAttribute('data-width')), height };
      }
      if (element.tagName !== 'BUTTON') {
        return null;
      }
      return { width: LABEL_WIDTHS[element.getAttribute('data-title') ?? ''] ?? 120, height: 44 };
    },
    direction,
  );
}

function fireLayout(element: Element, width: number, height = 44) {
  const handler = ctrl.layoutHandlers.get(element);
  if (!handler) {
    throw new Error('That element has no onLayout');
  }
  act(() => handler({ nativeEvent: { layout: { x: 0, y: 0, width, height } } } as LayoutChangeEvent));
}

/** The row reports the card's width and each button its label's, as native layout would. */
function measureRow(row: HTMLElement, containerWidth: number, height?: number) {
  fireLayout(row, containerWidth, height);
  for (const button of Array.from(row.querySelectorAll('button'))) {
    fireLayout(button.parentElement as Element, LABEL_WIDTHS[button.getAttribute('data-title') ?? ''] ?? 120);
  }
}

const buttonTitles = (row: HTMLElement) =>
  Array.from(row.querySelectorAll('button')).map((button) => button.getAttribute('data-title'));
const styleOf = (element: Element) => JSON.parse(element.getAttribute('data-style') ?? '{}') as Record<string, unknown>;

beforeEach(() => {
  ctrl.fontScale = 1;
  ctrl.os = 'ios';
  ctrl.layoutHandlers.clear();
});
afterEach(cleanup);

describe('CardActionRow', () => {
  it('puts one action at the trailing edge', () => {
    const { getByTestId } = render(<CardActionRow primary={bring} testID="row" />);
    const row = getByTestId('row');
    const layout = layOut(row);
    const box = layout.boxOf(getByTestId('bring'));
    expect(box.right).toBe(CARD_WIDTH);
    expect(box.left).toBe(CARD_WIDTH - 196);
    layout.free();
  });

  it('puts the primary last and the quieter action just before it, left to right', () => {
    const { getByTestId } = render(<CardActionRow primary={bring} secondary={notNow} testID="row" />);
    const row = getByTestId('row');
    expect(buttonTitles(row)).toEqual(['Not now', 'Bring my Kilter logbook']);
    const layout = layOut(row);
    const primary = layout.boxOf(getByTestId('bring'));
    const secondary = layout.boxOf(getByTestId('not-now'));
    expect(primary.right).toBe(CARD_WIDTH);
    expect(secondary.right).toBe(primary.left - 8);
    expect(primary.top).toBe(secondary.top);
    layout.free();
  });

  it('mirrors right to left: the primary takes the left edge, the quieter action sits to its right', () => {
    const { getByTestId } = render(<CardActionRow primary={bring} secondary={notNow} testID="row" />);
    const layout = layOut(getByTestId('row'), 'rtl');
    const primary = layout.boxOf(getByTestId('bring'));
    const secondary = layout.boxOf(getByTestId('not-now'));
    expect(primary.left).toBe(0);
    expect(secondary.left).toBe(primary.right + 8);
    layout.free();
  });

  it('never hard-codes a side: trailing comes from the row direction alone', () => {
    const { getByTestId } = render(<CardActionRow primary={bring} secondary={notNow} testID="row" />);
    const style = styleOf(getByTestId('row'));
    expect(style).toMatchObject({ flexDirection: 'row', justifyContent: 'flex-end' });
    expect(Object.keys(style).some((key) => /left|right/i.test(key))).toBe(false);
  });

  it('stacks at a large text size, the primary on top and both the card’s full width', () => {
    ctrl.fontScale = 1.35;
    const { getByTestId } = render(<CardActionRow primary={bring} secondary={notNow} testID="row" />);
    const row = getByTestId('row');
    // A screen reader reaches the primary first, as it is drawn.
    expect(buttonTitles(row)).toEqual(['Bring my Kilter logbook', 'Not now']);
    expect(styleOf(getByTestId('bring'))).toEqual({ alignSelf: 'stretch' });
    expect(styleOf(getByTestId('not-now'))).toEqual({ alignSelf: 'stretch' });
    const layout = layOut(row);
    const primarySlot = layout.boxOf(getByTestId('bring').parentElement as Element);
    const secondarySlot = layout.boxOf(getByTestId('not-now').parentElement as Element);
    expect(primarySlot.width).toBe(CARD_WIDTH);
    expect(secondarySlot.width).toBe(CARD_WIDTH);
    expect(secondarySlot.top).toBe(primarySlot.bottom + 8);
    layout.free();
  });

  it('keeps the row just under the large text step', () => {
    ctrl.fontScale = 1.29;
    const { getByTestId } = render(<CardActionRow primary={bring} secondary={notNow} testID="row" />);
    expect(styleOf(getByTestId('row'))).toMatchObject({ flexDirection: 'row' });
  });

  it('stacks when the two labels don’t fit side by side, and goes back once they do', () => {
    const german: CardActionRowPropsPair = {
      primary: { title: 'Mein MoonBoard-Routenbuch importieren', onPress: () => {}, testID: 'import' },
      secondary: { title: 'Jetzt nicht', variant: 'text', onPress: () => {}, testID: 'later' },
    };
    const { getByTestId } = render(<CardActionRow {...german} testID="row" />);
    const row = getByTestId('row');
    expect(styleOf(row)).toMatchObject({ flexDirection: 'row' });
    const rowButton = getByTestId('import');

    // 268 + 8 + 96 = 372 points side by side, on a 329-point card.
    measureRow(row, CARD_WIDTH);
    expect(styleOf(row)).toMatchObject({ flexDirection: 'column' });
    expect(buttonTitles(row)).toEqual(['Mein MoonBoard-Routenbuch importieren', 'Jetzt nicht']);
    expect(styleOf(getByTestId('import'))).toEqual({ alignSelf: 'stretch' });
    // A fresh button: a native one that hugged its label would keep that width.
    expect(getByTestId('import')).not.toBe(rowButton);

    // Stretched, a button reports the card's width; that is not its label's.
    fireLayout(getByTestId('import').parentElement as Element, CARD_WIDTH);
    expect(styleOf(row)).toMatchObject({ flexDirection: 'column' });

    // A wider card (landscape, iPad) fits them again.
    fireLayout(row, 420);
    expect(styleOf(row)).toMatchObject({ flexDirection: 'row', justifyContent: 'flex-end' });
    expect(buttonTitles(row)).toEqual(['Jetzt nicht', 'Mein MoonBoard-Routenbuch importieren']);
  });

  it('stays in the row when the measured labels fit', () => {
    const { getByTestId } = render(<CardActionRow primary={bring} secondary={notNow} testID="row" />);
    const row = getByTestId('row');
    measureRow(row, CARD_WIDTH);
    expect(styleOf(row)).toMatchObject({ flexDirection: 'row' });
  });

  it('measures a new label again', () => {
    const long: CardAction = { title: 'Mein MoonBoard-Routenbuch importieren', onPress: () => {}, testID: 'import' };
    const later: CardAction = { title: 'Jetzt nicht', variant: 'text', onPress: () => {}, testID: 'later' };
    const { getByTestId, rerender } = render(<CardActionRow primary={long} secondary={later} testID="row" />);
    measureRow(getByTestId('row'), CARD_WIDTH);
    expect(styleOf(getByTestId('row'))).toMatchObject({ flexDirection: 'column' });

    rerender(<CardActionRow primary={bring} secondary={notNow} testID="row" />);
    expect(styleOf(getByTestId('row'))).toMatchObject({ flexDirection: 'row' });
    measureRow(getByTestId('row'), CARD_WIDTH);
    expect(styleOf(getByTestId('row'))).toMatchObject({ flexDirection: 'row' });
  });

  it('passes every label, test id and press through untouched', () => {
    const onBring = vi.fn();
    const onNotNow = vi.fn();
    const { getByTestId } = render(
      <CardActionRow
        primary={{ ...bring, onPress: onBring, accessibilityLabel: 'Bring my Kilter logbook to Boardsesh' }}
        secondary={{ ...notNow, onPress: onNotNow }}
        testID="row"
      />,
    );
    const primary = getByTestId('bring');
    expect(primary.textContent).toBe('Bring my Kilter logbook');
    expect(primary.getAttribute('aria-label')).toBe('Bring my Kilter logbook to Boardsesh');
    expect(getByTestId('not-now').getAttribute('data-variant')).toBe('text');
    fireEvent.click(primary);
    fireEvent.click(getByTestId('not-now'));
    expect(onBring).toHaveBeenCalledTimes(1);
    expect(onNotNow).toHaveBeenCalledTimes(1);
  });

  describe('with a leading line', () => {
    const play: CardAction = { title: 'Play your year', size: 'small', onPress: () => {}, testID: 'play' };
    /** A line of copy the suite sizes: `width` is its own width on one line. */
    const line = (text: string, width: number, height = LINE_HEIGHT) =>
      createElement('p', { 'data-testid': 'line', 'data-width': width, 'data-height': height }, text);

    /** The row reports the card's width, the line its own and the button its label's. */
    function measureLeading(row: HTMLElement, lineWidth: number) {
      measureRow(row, CARD_WIDTH);
      const wrapper = row.querySelector('p')?.parentElement;
      if (wrapper && wrapper !== row) {
        fireLayout(wrapper, lineWidth);
      }
    }

    it('shares the row with a short line: the line leading, the button trailing, the row the line’s height', () => {
      const { getByTestId } = render(
        <CardActionRow primary={play} leading={line('174 sends · 52 days', 140)} leadingKey="a" testID="row" />,
      );
      const row = getByTestId('row');
      measureLeading(row, 140);
      expect(styleOf(row)).toMatchObject({ flexDirection: 'row', justifyContent: 'space-between' });
      const layout = layOut(row);
      const lineBox = layout.boxOf(getByTestId('line'));
      const slot = layout.boxOf(getByTestId('play').parentElement as Element);
      expect(lineBox.left).toBe(0);
      expect(slot.right).toBe(CARD_WIDTH);
      // iOS: the 44pt target hangs 8pt past a 28pt row, around a capsule about 26pt tall.
      expect(layout.boxOf(row).height).toBe(28);
      expect(slot.top).toBe(-8);
      expect(lineBox.top).toBe(4);
      layout.free();
    });

    it('puts the line above the button when the two don’t fit side by side', () => {
      const { getByTestId } = render(
        <CardActionRow primary={play} leading={line('A much longer line of copy', 260)} leadingKey="b" testID="row" />,
      );
      const row = getByTestId('row');
      // 260 + 12 + 108 = 380 points on a 329-point card.
      measureLeading(row, 260);
      expect(styleOf(row)).toMatchObject({ flexDirection: 'column', gap: 12 });
      const layout = layOut(row);
      const lineBox = layout.boxOf(getByTestId('line'));
      const slot = layout.boxOf(getByTestId('play').parentElement as Element);
      // 12pt to the target, less the 8pt it hangs: about 13pt to the drawn capsule.
      expect(slot.top).toBe(lineBox.bottom + 12 - 8);
      expect(slot.right).toBe(CARD_WIDTH);
      expect(layout.boxOf(row).bottom).toBe(slot.bottom - 8);
      layout.free();
    });

    it('measures a new line again', () => {
      const { getByTestId, rerender } = render(
        <CardActionRow primary={play} leading={line('A much longer line of copy', 260)} leadingKey="b" testID="row" />,
      );
      measureLeading(getByTestId('row'), 260);
      expect(styleOf(getByTestId('row'))).toMatchObject({ flexDirection: 'column' });
      rerender(<CardActionRow primary={play} leading={line('Short', 60)} leadingKey="c" testID="row" />);
      expect(styleOf(getByTestId('row'))).toMatchObject({ flexDirection: 'row' });
    });

    it('stacks at a large text size, the line above a full-width button', () => {
      ctrl.fontScale = 1.35;
      const { getByTestId } = render(
        <CardActionRow primary={play} leading={line('174 sends · 52 days', 140)} leadingKey="a" testID="row" />,
      );
      expect(styleOf(getByTestId('row'))).toMatchObject({ flexDirection: 'column' });
      expect(styleOf(getByTestId('play'))).toEqual({ alignSelf: 'stretch' });
    });

    describe('that is about one of the buttons for now', () => {
      // Far more than one line on this card. Its box takes what the button leaves.
      const long = { leading: line('A long video can take a minute.', 380), leadingKey: 'b' };

      it.each([
        ['primary', 'Play your year', 108],
        ['secondary', 'Not now', 82],
      ] as const)('wraps beside the %s, and the other one makes way', (leadingBeside, title, width) => {
        const { getByTestId } = render(
          <CardActionRow primary={play} secondary={notNow} {...long} leadingBeside={leadingBeside} testID="row" />,
        );
        const row = getByTestId('row');
        fireLayout(row, CARD_WIDTH);
        expect(styleOf(row)).toMatchObject({ flexDirection: 'row' });
        expect(buttonTitles(row)).toEqual([title]);
        const layout = layOut(row);
        const words = layout.boxOf(getByTestId('line').parentElement as Element);
        expect([words.left, words.right]).toEqual([0, CARD_WIDTH - width - 12]);
        expect(layout.boxOf(row.querySelector('button')?.parentElement as Element).right).toBe(CARD_WIDTH);
        layout.free();
      });

      describe.each([
        // 66 + 12 + 112 + 8 + 86 = 284 points on a 329-point card.
        { where: 'beside the line', compare: 'Compare tries', add: 'Add video', question: 66, top: -8, height: 28 },
        // 57 + 12 + 157 + 8 + 133 = 367 points: the line is above.
        {
          where: 'under the line',
          compare: 'Versuche vergleichen',
          add: 'Video hinzufügen',
          question: 57,
          top: 24,
          height: 60,
        },
      ])('$where', ({ compare, add, question, top, height }) => {
        const buttons = {
          primary: { title: add, size: 'small', onPress: () => {}, testID: 'add' },
          secondary: { title: compare, size: 'small', onPress: () => {} },
          testID: 'row',
        } as const;
        const asked = <CardActionRow {...buttons} leading={line('?', question)} leadingKey="?" />;
        const saying = (lines: number) => (
          <CardActionRow
            {...buttons}
            leading={line(`${lines}`, 184, 18 * lines)}
            leadingKey={`${lines}`}
            leadingBeside="primary"
          />
        );
        /** Where the button and the words are, and how tall the row is. The phone tells the row its sizes. */
        const look = (row: HTMLElement) => {
          const layout = layOut(row);
          const button = layout.boxOf(row.querySelector('[data-testid="add"]')?.parentElement as Element);
          const words = layout.boxOf(row.querySelector('p') as Element);
          const own = layout.boxOf(row);
          layout.free();
          measureRow(row, CARD_WIDTH, own.height);
          return { button: [button.top, button.right], words: words.top, height: own.height };
        };

        it('keeps the button and the row where they are, before, during and after', () => {
          const { getByTestId, rerender } = render(asked);
          const row = getByTestId('row');
          measureLeading(row, question);
          const before = look(row);
          expect(before).toMatchObject({ button: [top, CARD_WIDTH], height });
          // The words are where the line was, or in the middle beside the button.
          for (const lines of height === 28 ? [1, 2] : [1, 2, 3]) {
            rerender(saying(lines));
            expect(look(row)).toEqual({ ...before, words: height === 28 ? (28 - 18 * lines) / 2 : 0 });
          }
          rerender(asked);
          expect(look(row)).toEqual(before);
        });

        it('gets taller for words that would run into something else', () => {
          const { getByTestId, rerender } = render(asked);
          const row = getByTestId('row');
          measureLeading(row, question);
          look(row);
          rerender(saying(5));
          // 90 points, less what hangs over the room around the row.
          expect(look(row).height).toBe(height === 28 ? 90 - 2 * 8 : 90 - 8);
          // That is not how tall it was.
          rerender(saying(1));
          expect(look(row).height).toBe(height);
        });
      });

      it('changes nothing about stacked buttons', () => {
        ctrl.fontScale = 1.35;
        const { getByTestId } = render(
          <CardActionRow primary={play} secondary={notNow} {...long} leadingBeside="secondary" testID="row" />,
        );
        expect(buttonTitles(getByTestId('row'))).toEqual(['Play your year', 'Not now']);
      });
    });

    it('hangs 4dp on Android, nothing in the browser, and nothing for a larger button', () => {
      const overhangOf = (row: HTMLElement) =>
        styleOf(row.querySelector('button')?.parentElement?.parentElement as Element);
      ctrl.os = 'android';
      const android = render(<CardActionRow primary={play} leading={line('Short', 60)} testID="row" />);
      expect(overhangOf(android.getByTestId('row'))).toMatchObject({ marginVertical: -4 });
      android.unmount();

      ctrl.os = 'web';
      const web = render(<CardActionRow primary={play} leading={line('Short', 60)} testID="row" />);
      expect(overhangOf(web.getByTestId('row'))).toMatchObject({ marginVertical: 0 });
      web.unmount();

      ctrl.os = 'ios';
      const medium = render(
        <CardActionRow primary={{ ...play, size: 'medium' }} leading={line('Short', 60)} testID="row" />,
      );
      expect(overhangOf(medium.getByTestId('row'))).toMatchObject({ marginVertical: 0 });
    });
  });

  it('lifts the browser’s 40px button to a 44pt target, and leaves native to its own floor', () => {
    const { getByTestId, unmount } = render(<CardActionRow primary={bring} testID="row" />);
    expect(getByTestId('bring').getAttribute('data-min-height')).toBe('unset');
    unmount();

    ctrl.os = 'web';
    const web = render(<CardActionRow primary={bring} secondary={{ ...notNow, minHeight: 48 }} testID="row" />);
    expect(web.getByTestId('bring').getAttribute('data-min-height')).toBe('44');
    expect(web.getByTestId('not-now').getAttribute('data-min-height')).toBe('48');
  });
});

type CardActionRowPropsPair = { primary: CardAction; secondary: CardAction };
