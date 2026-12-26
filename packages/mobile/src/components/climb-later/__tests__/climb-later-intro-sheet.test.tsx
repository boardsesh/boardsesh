// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };
const latest = vi.hoisted(() => ({ sheet: {} as Props, page: {} as Props }));
const size = vi.hoisted(() => ({ snapPoints: [542], onPageLayout: () => {}, bottomInset: 34 }));

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: object) => styles },
  View: (props: Props) => {
    if (props.testID === 'climb-later-intro') {
      latest.page = props;
    }
    return (
      <div role={props.accessibilityRole as string} aria-label={props.accessibilityLabel as string}>
        {props.children}
      </div>
    );
  },
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 6: 24 } }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: Props) => <p>{children}</p> }));
vi.mock('../../SheetTopBar', () => import('../../../../test/sheet-top-bar-stub'));
vi.mock('../use-climb-later-intro-size', async () => ({
  ...(await import('./intro-size-stub')),
  useClimbLaterIntroSize: () => size,
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: (props: Props) => {
    latest.sheet = props;
    return (
      <div role="dialog">
        {props.header as ReactNode}
        {props.children}
      </div>
    );
  },
}));

import { ClimbLaterIntroSheet } from '../ClimbLaterIntroSheet';

const onClose = vi.fn();
const onSeeList = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  render(
    <ClimbLaterIntroSheet visible content={{ kind: 'counted', climbs: 23 }} onClose={onClose} onSeeList={onSeeList} />,
  );
});
afterEach(cleanup);

it('is sized by its own text, which scrolls when there is too much of it', () => {
  expect(latest.sheet).toMatchObject({ snapPoints: [542], scrollable: true, androidContentSized: true });
  expect(latest.page.onLayout).toBe(size.onPageLayout);
});

it('lets long text run on under its edge, and keeps the last line clear of the home indicator', () => {
  expect(latest.sheet.bodyClearsBottomInset).toBe(true);
  expect(latest.page.style).toContainEqual({ paddingBottom: 24 + 34 });
});

it('has a name for a screen reader and no title on show in its bar', () => {
  expect(latest.sheet.accessibilityLabel).toBe('Favorites are now Climb later');
  const name = screen.getByRole('header', { name: 'Climb later' });
  expect(name.textContent).toBe('');
});

it('has the X before "See your list"', () => {
  const [first, second, ...others] = screen.getAllByRole('button');
  expect(others).toEqual([]);
  fireEvent.click(first);
  expect(onClose).toHaveBeenCalledOnce();
  expect(onSeeList).not.toHaveBeenCalled();
  expect(second.textContent).toBe('See your list');
  fireEvent.click(second);
  expect(onSeeList).toHaveBeenCalledOnce();
});
