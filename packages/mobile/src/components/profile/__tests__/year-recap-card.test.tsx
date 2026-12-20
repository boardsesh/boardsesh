// @vitest-environment jsdom
// The year card (#8682): which words it carries for a played year, a thin one and an empty one,
// and what each button hands back.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type InviteProps = {
  icon: string;
  title: string;
  body: string;
  actionLabel: string;
  onAction: () => void;
  dismissLabel: string;
  onDismiss: () => void;
};

const invite = vi.hoisted(() => ({ last: null as InviteProps | null }));

vi.mock('../ProfileInviteCard', () => ({
  ProfileInviteCard: (props: InviteProps) => {
    invite.last = props;
    return null;
  },
}));
vi.mock('../use-profile-format', () => ({
  useProfileFormat: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
    count: (unit: string, value: number) => `${value} ${unit}`,
  }),
}));

import { YearRecapCard } from '../YearRecapCard';

function shown(): InviteProps {
  if (!invite.last) {
    throw new Error('the card did not render');
  }
  return invite.last;
}

afterEach(() => {
  cleanup();
  invite.last = null;
});

describe('YearRecapCard', () => {
  it('plays the year it names', () => {
    const onPlay = vi.fn();
    const onDismiss = vi.fn();
    render(
      <YearRecapCard
        promo={{ kind: 'play', year: 2026, sends: 314, climbingDays: 97 }}
        onPlay={onPlay}
        onImport={vi.fn()}
        onDismiss={onDismiss}
      />,
    );
    expect(shown().title).toContain('yearRecap.promoTitle');
    // One short line, so Play fits beside it.
    expect(shown().body).toBe('314 sends · 97 days');
    expect(shown().dismissLabel).toBe('mobile.profileSummary.yearRecap.dismiss');
    shown().onAction();
    shown().onDismiss();
    expect(onPlay).toHaveBeenCalledWith(2026);
    expect(onDismiss).toHaveBeenCalledWith(2026);
  });

  it('offers the import on the board for a thin year', () => {
    const onImport = vi.fn();
    render(
      <YearRecapCard
        promo={{ kind: 'import', year: 2026, sends: 6, boardType: 'kilter' }}
        onPlay={vi.fn()}
        onImport={onImport}
        onDismiss={vi.fn()}
      />,
    );
    expect(shown().title).toContain('yearRecap.thinTitle');
    expect(shown().actionLabel).toBe('mobile.profileSummary.yearRecap.importAction');
    shown().onAction();
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it("says the year isn't here yet when it has no sends at all", () => {
    render(
      <YearRecapCard
        promo={{ kind: 'import', year: 2026, sends: 0, boardType: 'kilter' }}
        onPlay={vi.fn()}
        onImport={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect(shown().title).toContain('yearRecap.emptyTitle');
  });
});
