// The gym screens live in three stacks: the root (`app/gyms/`), the board
// picker's sheet (`app/boards/gym/`, `app/boards/gyms/`) and the full-screen
// gym map that covers the picker (`app/gym-map/`, #8961 pick B1). A push from
// the cover must land inside the cover: a page missing from one stack's copy
// opens in another navigator, under the cover or as a second sheet, which only
// shows up on a phone. Every href the gym-page helpers build must be a file in
// that stack, and every copy a one-line re-export of the real root route.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  gymAnalyticsHref,
  gymEditHref,
  gymMapHref,
  gymPageHref,
  gymPicksHref,
  type GymPageStack,
} from '../../../src/components/gym-page/gym-page-route';

const appRoot = fileURLToPath(new URL('../..', import.meta.url));
const STACKS: GymPageStack[] = ['root', 'boards', 'gym-map'];
const GYM = '00000000-0000-4000-8000-000000000000';

/** The route file an Expo Router pathname resolves to. */
function routeFile(pathname: string): string {
  const relative = pathname.replace(/^\//, '');
  const direct = join(appRoot, `${relative}.tsx`);
  return existsSync(direct) ? direct : join(appRoot, relative, 'index.tsx');
}

function hrefsIn(stack: GymPageStack): string[] {
  return [
    gymMapHref(stack).pathname,
    gymPageHref(GYM, stack).pathname,
    gymEditHref(GYM, stack).pathname,
    gymAnalyticsHref(GYM, stack).pathname,
    gymPicksHref(GYM, stack).pathname,
  ];
}

describe('gym route mirrors', () => {
  it.each(STACKS)('every gym screen the %s stack opens is a route file there', (stack) => {
    for (const pathname of hrefsIn(stack)) {
      expect(existsSync(routeFile(pathname)), pathname).toBe(true);
    }
  });

  it.each(['boards', 'gym-map'] as const)('the %s copies re-export the real root routes', (stack) => {
    const copies = hrefsIn(stack).slice(1);
    const roots = hrefsIn('root').slice(1);
    copies.forEach((pathname, index) => {
      const source = readFileSync(routeFile(pathname), 'utf8');
      const target = roots[index].replace(/^\//, '').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
      expect(source.trim(), pathname).toMatch(
        new RegExp(`^(//.*\\n)*export \\{ default \\} from '(\\.\\./)+${target}';$`),
      );
    });
  });

  it('opens the cover itself as the root /gym-map, not the copy inside the picker', () => {
    expect(gymMapHref('gym-map').pathname).toBe('/gym-map');
    expect(routeFile('/gym-map')).toBe(join(appRoot, 'gym-map', 'index.tsx'));
  });
});
