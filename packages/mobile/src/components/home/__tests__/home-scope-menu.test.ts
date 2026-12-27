import { describe, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import { buildHomeScopeMenu, type HomeScopeMenuInput } from '../home-scope-menu';

const HOME = { uuid: 'home', name: 'Home wall', gymName: 'The Arch' } as unknown as UserBoard;
const OTHER = { uuid: 'other', name: 'Garage', gymName: null } as unknown as UserBoard;

function input(overrides: Partial<HomeScopeMenuInput> = {}): HomeScopeMenuInput {
  return {
    visible: true,
    labels: { home: 'Home', myCrew: 'My crew', everyone: 'Everyone', findGym: 'Find a gym near you' },
    mode: 'crew',
    homeBoard: HOME,
    ownedBoards: [HOME, OTHER],
    selectedBoard: null,
    findGymFirst: false,
    onSelectCrew: vi.fn(),
    onSelectBoard: vi.fn(),
    onSelectEveryone: vi.fn(),
    onFindGym: vi.fn(),
    ...overrides,
  };
}

const labels = (menu: ReturnType<typeof buildHomeScopeMenu>) => menu.actions.map((action) => action.label);

describe('buildHomeScopeMenu', () => {
  it('lists crew, the home board, other boards, Everyone, then Find a gym near you', () => {
    expect(labels(buildHomeScopeMenu(input()))).toEqual([
      'My crew',
      'The Arch',
      'Garage',
      'Everyone',
      'Find a gym near you',
    ]);
  });

  it('puts Find a gym near you first with the full-screen map, and the tap still finds the gym', () => {
    const onFindGym = vi.fn();
    const menu = buildHomeScopeMenu(input({ findGymFirst: true, onFindGym }));
    expect(labels(menu)).toEqual(['Find a gym near you', 'My crew', 'The Arch', 'Garage', 'Everyone']);
    menu.onSelectIndex(0);
    expect(onFindGym).toHaveBeenCalledOnce();
  });

  it('checks the active scope and titles the menu with it', () => {
    const onSelectBoard = vi.fn();
    const menu = buildHomeScopeMenu(input({ mode: 'gym', selectedBoard: OTHER, onSelectBoard, findGymFirst: true }));
    expect(menu.title).toBe('Garage');
    expect(menu.actions.filter((action) => action.selected).map((action) => action.label)).toEqual(['Garage']);
    menu.onSelectIndex(3);
    expect(onSelectBoard).toHaveBeenCalledWith(OTHER);
  });

  it('is a plain Home title with nothing to scope', () => {
    const menu = buildHomeScopeMenu(input({ visible: false }));
    expect(menu).toMatchObject({ title: 'Home', actions: [] });
  });
});
