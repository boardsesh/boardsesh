import { describe, expect, it, vi } from 'vitest';
import { FINDER_BOARD_TYPES } from '@boardsesh/gym-finder';
import type { BoardName } from '@boardsesh/shared-schema';
import type { Capsule, MenuCapsule } from '../../filter-capsules/CapsuleRow.types';
import { activeFinderFilterCount, buildGymFinderCapsules, type GymFinderCapsuleInput } from '../gym-finder-capsules';

const DEFAULT_PINS: BoardName[] = ['kilter', 'tension', 'moonboard'];

function build(overrides: Partial<GymFinderCapsuleInput> = {}) {
  return buildGymFinderCapsules({
    filter: {},
    pinned: DEFAULT_PINS,
    isBoardTypeVisible: () => true,
    labels: { filters: 'Filters', more: 'More', boardName: (boardType) => `brand:${boardType}` },
    onOpenFilters: vi.fn(),
    onToggleBoardType: vi.fn(),
    ...overrides,
  });
}

const more = (capsules: Capsule[]) => capsules.find((capsule): capsule is MenuCapsule => capsule.key === 'more');

describe('buildGymFinderCapsules (verdict §3)', () => {
  it('draws Filters, the three brands and More, in that order', () => {
    expect(build().map((capsule) => capsule.key)).toEqual(['filters', 'kilter', 'tension', 'moonboard', 'more']);
  });

  it('gives Filters the count badge and no chip a count of gyms', () => {
    const [filters, ...rest] = build({ filter: { boardTypes: ['kilter'], showHomeWalls: true } });
    expect(filters).toMatchObject({ kind: 'sheet', presentation: 'iconBadge', icon: 'filters', count: 2 });
    for (const capsule of rest) {
      expect(capsule.label).not.toMatch(/\d/);
    }
  });

  it('lights a pinned type that is picked', () => {
    const capsules = build({ filter: { boardTypes: ['tension'] } });
    expect(capsules.find((capsule) => capsule.key === 'tension')).toMatchObject({ kind: 'toggle', active: true });
    expect(capsules.find((capsule) => capsule.key === 'kilter')).toMatchObject({ active: false });
  });

  it('lists every unpinned finder type under More, never Spray, and toggles from it', () => {
    const onToggleBoardType = vi.fn();
    const menu = more(build({ onToggleBoardType }));
    const values = menu?.options.map((option) => option.value) ?? [];
    expect(values).toEqual(FINDER_BOARD_TYPES.filter((boardType) => !DEFAULT_PINS.includes(boardType)));
    expect(values).not.toContain('spray');
    expect(menu?.optionStyle).toBe('commands');
    menu?.onSelect('decoy');
    menu?.onSelect('spray');
    expect(onToggleBoardType.mock.calls).toEqual([['decoy']]);
  });

  it('names the one type picked from More, and lights it', () => {
    expect(more(build({ filter: { boardTypes: ['decoy'] } }))).toMatchObject({
      label: 'brand:decoy',
      active: true,
      selectedValues: ['decoy'],
    });
    expect(more(build({ filter: { boardTypes: ['kilter'] } }))).toMatchObject({ label: 'More', active: false });
  });

  it('checks every type picked from More, not only the first (Codex on #8995)', () => {
    const [first, second] = FINDER_BOARD_TYPES.filter((boardType) => !DEFAULT_PINS.includes(boardType));
    const menu = more(build({ filter: { boardTypes: ['kilter', first, second] } }));
    expect(menu).toMatchObject({ label: 'More', active: true, selectedValues: [first, second] });
  });

  it('gives a type whose launch flag is off no chip and no place under More', () => {
    const capsules = build({ pinned: [...DEFAULT_PINS, 'quantum'], isBoardTypeVisible: (type) => type !== 'quantum' });
    expect(capsules.map((capsule) => capsule.key)).not.toContain('quantum');
    expect(more(capsules)?.options.map((option) => option.value)).not.toContain('quantum');
    expect(more(build())?.options.map((option) => option.value)).toContain('quantum');
  });

  it('gives a pinned long-tail type its own chip and takes it out of More', () => {
    const capsules = build({ pinned: [...DEFAULT_PINS, 'decoy'] });
    expect(capsules.map((capsule) => capsule.key)).toContain('decoy');
    expect(more(capsules)?.options.map((option) => option.value)).not.toContain('decoy');
  });
});

describe('activeFinderFilterCount', () => {
  it('counts each type and each other facet once', () => {
    expect(activeFinderFilterCount({})).toBe(0);
    expect(
      activeFinderFilterCount({
        boardTypes: ['kilter'],
        layoutIds: [1, 2],
        sizeIds: [10],
        angleStates: ['adjustable'],
        multiBoardTypeOnly: true,
        showHomeWalls: true,
        includeUnconfirmed: true,
      }),
    ).toBe(6);
  });
});
