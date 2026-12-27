// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { bars } = vi.hoisted(() => ({ bars: [] as Record<string, unknown>[] }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../AppMenu', () => ({ AppMenu: () => <button>menu</button> }));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: (props: { trailingAccessory?: ReactNode }) => {
    bars.push(props);
    return <div>{props.trailingAccessory}</div>;
  },
}));

import { CompareTopBar } from '../CompareTopBar';

afterEach(() => {
  cleanup();
  bars.length = 0;
});

describe("the bar over a comparison is the sheets' bar", () => {
  it('has the way out leading, share and the menu trailing, and a subtitle that may wrap', () => {
    const onClose = vi.fn();
    render(
      <CompareTopBar
        title="Moon Landing"
        subtitle="V4 · 40°"
        menu={[{ label: 'one', onSelect: vi.fn() }]}
        share={<button>share</button>}
        onClose={onClose}
      />,
    );
    expect(bars.at(-1)).toMatchObject({
      title: 'Moon Landing',
      subtitle: 'V4 · 40°',
      wrapSubtitle: true,
      leading: { kind: 'close', onPress: onClose },
    });
    expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['share', 'menu']);
  });

  it('keeps the trailing side empty with nothing to put there', () => {
    render(<CompareTopBar title="Moon Landing" subtitle={null} menu={[]} onClose={vi.fn()} />);
    expect(bars.at(-1)?.trailingAccessory).toBeUndefined();
  });

  it('has Cancel in place of the close while there is something to stop', () => {
    const onCancel = vi.fn();
    render(<CompareTopBar title="Moon Landing" subtitle={null} menu={[]} onClose={vi.fn()} onCancel={onCancel} />);
    expect(bars.at(-1)?.leading).toEqual({ kind: 'cancel', onPress: onCancel });
  });
});
