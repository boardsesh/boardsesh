// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../Text', () => ({
  Text: ({ children, numberOfLines }: { children?: ReactNode; numberOfLines?: number }) => (
    <p data-lines={numberOfLines ?? 'all'}>{children}</p>
  ),
}));

import { ClimbRowDetailText } from '../ClimbRowDetailText';

const lines = () =>
  screen.queryAllByRole('paragraph').map((line) => [line.textContent, line.getAttribute('data-lines')]);
afterEach(cleanup);

it('cuts the details, and never the words under them', () => {
  render(<ClimbRowDetailText parts={['40°', '', '2 tries', 'A long note']} whole="2 likes · 1 comment" />);
  expect(lines()).toEqual([
    ['40° · 2 tries · A long note', '1'],
    ['2 likes · 1 comment', 'all'],
  ]);
});

it('has no line for nothing', () => {
  render(<ClimbRowDetailText parts={['']} whole={null} />);
  render(<ClimbRowDetailText />);
  expect(lines()).toEqual([]);
});
