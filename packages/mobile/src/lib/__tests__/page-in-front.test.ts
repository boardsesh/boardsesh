import { describe, expect, it } from 'vitest';
import { pageInFront } from '../page-in-front';

const tab = (page: string) => ({
  name: '(tabs)',
  key: 'tabs',
  state: { key: 'home', index: 0, routes: [{ name: page, key: page }] },
});
const app = (...routes: object[]) => ({ key: 'app', index: routes.length - 1, routes });
const PLAY = { name: 'play', key: 'play-1' };

describe('pageInFront', () => {
  it('tells the pages of a tab apart, and looks under the one in front', () => {
    expect(pageInFront(app(tab('home')))).toBe('tabs home');
    expect(pageInFront(app(tab('gym')))).toBe('tabs gym');
    expect(pageInFront(app(tab('home'), PLAY))).toBe('play-1');
    expect(pageInFront(app(tab('home'), PLAY), 1)).toBe('tabs home');
  });

  it('has no answer under the first page, or before there is a stack', () => {
    expect([pageInFront(app(PLAY), 1), pageInFront(null), pageInFront({})]).toEqual([null, null, null]);
  });
});
