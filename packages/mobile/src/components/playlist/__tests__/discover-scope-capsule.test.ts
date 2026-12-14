import { describe, expect, it, vi } from 'vitest';

vi.mock('../../filter-capsules/CapsuleRow', () => ({ CapsuleRow: () => null }));

import { buildDiscoverScopeCapsules } from '../DiscoverScopeCapsule';
import type { MenuCapsule } from '../../filter-capsules/CapsuleRow.types';

const t = (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key);
const KILTER = { boardType: 'kilter', layoutId: 1 };

function capsule(input: Parameters<typeof buildDiscoverScopeCapsules>[0]): MenuCapsule {
  const [only] = buildDiscoverScopeCapsules(input, t);
  if (only?.kind !== 'menu') {
    throw new Error('expected one menu capsule');
  }
  return only;
}

describe('the Discover scope capsule', () => {
  it("names the board's layout and stays unfilled by default", () => {
    const menu = capsule({ board: KILTER, width: 'layout', widths: ['layout', 'brand', 'all'], onChange: vi.fn() });
    expect(menu.label).toBe('Kilter Original');
    expect(menu.active).toBe(false);
    // A chevron: it picks what Discover shows, it isn't a filter that is off.
    expect(menu.chevron).toBe(true);
    expect(menu.options.map((option) => option.label)).toEqual([
      'Kilter Original',
      'library.scope.allBrand:{"brand":"Kilter"}',
      'library.scope.allBoards',
    ]);
  });

  it('fills and names the width once widened', () => {
    const onChange = vi.fn();
    const menu = capsule({ board: KILTER, width: 'all', widths: ['layout', 'brand', 'all'], onChange });
    expect(menu.label).toBe('library.scope.allBoards');
    expect(menu.active).toBe(true);
    menu.onSelect('brand');
    menu.onSelect('nonsense');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('brand');
  });

  it('reads All boards, unfilled, with no active board', () => {
    const menu = capsule({ board: null, width: 'all', widths: ['all'], onChange: vi.fn() });
    expect(menu.label).toBe('library.scope.allBoards');
    expect(menu.active).toBe(false);
  });
});
