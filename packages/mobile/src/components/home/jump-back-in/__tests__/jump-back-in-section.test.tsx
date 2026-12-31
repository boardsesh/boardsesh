// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  View: (props: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': props.testID }, props.children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../../../../theme/tokens', () => ({ spacing: { 3: 12, 4: 16 } }));
vi.mock('../../../ShelfHeader', () => import('../../../../../test/shelf-section-stub'));
vi.mock('../HomeBoardCard', () => ({ HomeBoardCard: () => createElement('p', null, 'board card') }));
vi.mock('../HomeImportHero', () => ({ HomeImportHero: () => createElement('p', null, 'import card') }));
vi.mock('../HomeQuickTiles', () => ({ HomeQuickTiles: () => createElement('p', null, 'quick tiles') }));

const { JumpBackInSection } = await import('../JumpBackInSection');

afterEach(cleanup);

describe('JumpBackInSection', () => {
  it('leads with the board card, then the import card, then the quick tiles', () => {
    render(createElement(JumpBackInSection, { crewIsAsked: true, projectsShow: true }));
    const drawn = [...screen.getByTestId('home-section-jump-back-in').children].map((child) => child.textContent);
    expect(drawn).toEqual(['board card', 'import card', 'quick tiles']);
  });
});
