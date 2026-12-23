// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

type ListProps = { maintainVisibleContentPosition?: { disabled?: boolean } };

const list = vi.hoisted(() => ({ props: null as ListProps | null }));

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('react-native-gesture-handler', () => ({ ScrollView: () => null }));
vi.mock('@shopify/flash-list', () => ({
  FlashList: (props: ListProps) => {
    list.props = props;
    return null;
  },
}));

const { PreSessionPresentation } = await import('../PreSessionPresentation');

// The scroll itself is native, so this only guards the setting (#9016).
it('turns off the position keeping that scrolled a fresh launch down', () => {
  render(
    <PreSessionPresentation
      rows={[]}
      renderItem={() => null}
      header={null}
      footer={null}
      automaticInsets={false}
      paddingTop={0}
      paddingBottom={0}
      indicatorTop={0}
    />,
  );

  expect(list.props?.maintainVisibleContentPosition).toEqual({ disabled: true });
});
