// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ListedAnswer } from '../AnswerList';

type List = {
  data: readonly { answer: ListedAnswer; position: string }[];
  renderItem: (row: { item: List['data'][number] }) => ReactElement;
  keyExtractor: (item: List['data'][number]) => string;
  getItemType: (item: List['data'][number]) => string;
  onContentSizeChange: (width: number, height: number) => void;
  ListHeaderComponent: ReactNode;
};
const phone = vi.hoisted(() => ({ list: null as unknown, heights: [] as unknown[] }));
/** Draws the first two rows, as a list with no room for more does. */
vi.mock('@shopify/flash-list', () => ({
  FlashList: (list: List) => {
    phone.list = list;
    return (
      <>
        {list.ListHeaderComponent}
        {list.data.slice(0, 2).map((item) => (
          <div key={list.keyExtractor(item)}>{list.renderItem({ item })}</div>
        ))}
      </>
    );
  },
}));
vi.mock('react-native', () => ({
  View: ({ children, style }: { children?: ReactNode; style?: unknown }) => {
    if (Array.isArray(style)) {
      phone.heights.push(style[1]);
    }
    return <div>{children}</div>;
  },
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
}));
vi.mock('../../InsetGroupedCell', () => ({
  InsetGroupedCell: ({ children }: { children: ReactNode }) => <>{children}</>,
  insetGroupedPosition: (index: number, count: number) => `${index + 1}/${count}`,
}));

import { AnswerList } from '../AnswerList';

afterEach(cleanup);
const climb = { climbUuid: 'tall' } as ListedAnswer['climb'];
const answers: ListedAnswer[] = [
  { id: 'a', climb, line: 'A' },
  { id: 'b', climb, line: 'B' },
  { id: 'c', climb, line: 'C' },
  { id: 'other', climb: null, line: 'Other' },
];

it('mounts only the climbs that the list has room for, under the question', () => {
  const renderAnswer = vi.fn(({ line }: ListedAnswer) => <p>{line}</p>);
  render(<AnswerList answers={answers} renderAnswer={renderAnswer} head={<p>Which climb?</p>} paddingBottom={0} />);
  expect(screen.getByText('Which climb?')).toBeTruthy();
  expect(renderAnswer.mock.calls.map(([{ id }]) => id)).toEqual(['a', 'b']);
  const { data, getItemType } = phone.list as List;
  expect(data.map(({ position }) => position)).toEqual(['1/4', '2/4', '3/4', '4/4']);
  expect(data.map(getItemType)).toEqual(['climb', 'climb', 'climb', 'other']);
});

it('has a height from the start, and that of its rows once they are measured', () => {
  render(<AnswerList answers={answers} renderAnswer={({ line }) => <p>{line}</p>} head={null} paddingBottom={20} />);
  expect(phone.heights.at(-1)).toEqual({ height: 64 + 4 * 80 + 20 });
  act(() => (phone.list as List).onContentSizeChange(300, 410));
  expect(phone.heights.at(-1)).toEqual({ height: 410 });
});
