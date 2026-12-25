// @vitest-environment jsdom
// Another climber's Points section, connected (#8409): it draws only for their
// rung, reads your own standing only then, builds the sheet's "You" row from
// your standing and profile (none when signed out or your standing is null),
// and reports the shelf tap and the You row as the points section on someone
// else's profile.
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicPointsSectionProps } from '../PublicPointsSection';

const state = vi.hoisted(() => ({
  viewerStanding: undefined as { rung: number | null; lifetimePoints: number } | null | undefined,
  standingCalls: [] as Array<[string | undefined, boolean | undefined]>,
  profileEnabled: [] as Array<boolean | undefined>,
  section: undefined as PublicPointsSectionProps | undefined,
  pushed: [] as string[],
  tracked: [] as Array<[string, string]>,
}));

vi.mock('../../../contributions/use-contribution-points', () => ({
  useContributionStanding: (userId: string | undefined, enabled?: boolean) => {
    state.standingCalls.push([userId, enabled]);
    return { data: enabled && userId ? state.viewerStanding : undefined };
  },
}));
vi.mock('../../../../lib/graphql/hooks', () => ({
  useProfile: (options?: { enabled?: boolean }) => {
    state.profileEnabled.push(options?.enabled);
    return { data: { id: 'viewer', displayName: 'Sam Okafor', avatarUrl: 'https://example.test/sam.png' } };
  },
}));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({
  useScopedRouter: () => ({ push: (href: string) => state.pushed.push(href) }),
}));
vi.mock('../../../../lib/profile-summary/profile-summary-analytics', () => ({
  trackProfileSectionTapped: (section: string, mode: string) => state.tracked.push([section, mode]),
}));
vi.mock('../PublicPointsSection', () => ({
  PublicPointsSection: (props: PublicPointsSectionProps) => {
    state.section = props;
    return createElement('div', { 'data-testid': 'public-points-section' });
  },
}));

import { PublicProfilePoints } from '../PublicProfilePoints';

const PRIYA = { name: 'Priya Raman', avatarUri: null };
const PRIYA_STANDING = { rung: 6, lifetimePoints: 1240 };

beforeEach(() => {
  state.viewerStanding = { rung: 4, lifetimePoints: 260 };
  state.standingCalls = [];
  state.profileEnabled = [];
  state.section = undefined;
  state.pushed = [];
  state.tracked = [];
});
afterEach(cleanup);

function renderPoints(standing: typeof PRIYA_STANDING | null, { signedOut = false } = {}) {
  return render(
    createElement(PublicProfilePoints, { standing, owner: PRIYA, viewerId: signedOut ? undefined : 'viewer' }),
  );
}

describe('PublicProfilePoints', () => {
  it('draws nothing and reads nothing of yours without their rung', () => {
    const { container } = renderPoints(null);
    expect(container.innerHTML).toBe('');
    expect(state.standingCalls.every(([, enabled]) => enabled === false)).toBe(true);
    expect(state.profileEnabled.every((enabled) => enabled === false)).toBe(true);
    cleanup();
    renderPoints({ rung: 0, lifetimePoints: 12 });
    expect(state.section).toBeUndefined();
  });

  it('sets your standing, name and avatar beside theirs', () => {
    renderPoints(PRIYA_STANDING);
    expect(state.section?.standing).toEqual(PRIYA_STANDING);
    expect(state.section?.owner).toEqual(PRIYA);
    expect(state.section?.viewer).toEqual({
      name: 'Sam Okafor',
      avatarUri: 'https://example.test/sam.png',
      standing: { rung: 4, lifetimePoints: 260 },
    });
  });

  it('leaves the You row out when you are signed out or your standing is null', () => {
    renderPoints(PRIYA_STANDING, { signedOut: true });
    expect(state.section?.viewer).toBeNull();
    cleanup();
    state.viewerStanding = null;
    renderPoints(PRIYA_STANDING);
    expect(state.section?.viewer).toBeNull();
  });

  it('reports the shelf tap, and the You row before opening Your points', () => {
    renderPoints(PRIYA_STANDING);
    state.section?.onSheetOpen?.();
    expect(state.tracked).toEqual([['points', 'other']]);
    expect(state.pushed).toEqual([]);
    state.section?.onOpenYourPoints();
    expect(state.tracked).toEqual([
      ['points', 'other'],
      ['points', 'other'],
    ]);
    expect(state.pushed).toEqual(['/contributions']);
  });
});
