// @vitest-environment jsdom
// Home's notices draw one at a time (lib/home-notices.ts). Each notice's decision is faked here;
// the cards are stand-ins that count their mounts, so a card that loses the slot is proven never to
// mount, and with it never to run its own effects (an impression, a month's slot, a store read).
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { HomeNoticeDecision } from '../../../lib/home-notices';

type Decision = HomeNoticeDecision<Record<string, unknown>>;

const fake = vi.hoisted(() => ({
  logbookImport: { status: 'hidden' } as { status: string; notice?: unknown },
  yearRecap: { status: 'hidden' } as { status: string; notice?: unknown },
  support: { status: 'hidden' } as { status: string; notice?: unknown },
  mounted: [] as string[],
  hasArrivalCard: false,
}));

function card(name: string) {
  return (props: Record<string, unknown>) => {
    fake.mounted.push(name);
    return createElement('div', { 'data-testid': name, 'data-props': JSON.stringify(props) });
  };
}

vi.mock('../../logbook-arrival/HomeLogbookImportCard', () => ({
  useHomeLogbookImportNotice: () => fake.logbookImport,
  HomeLogbookImportCard: card('logbook-import'),
}));
vi.mock('../use-home-year-recap-notice', () => ({ useHomeYearRecapNotice: () => fake.yearRecap }));
vi.mock('../HomeYearRecapCard', () => ({ HomeYearRecapCard: card('year-recap') }));
vi.mock('../HomeSupportCard', () => ({
  useHomeSupportNotice: () => fake.support,
  HomeSupportCard: card('support'),
}));
vi.mock('../../gym-arrival/use-home-arrival', () => ({ useHomeArrival: () => (fake.hasArrivalCard ? {} : null) }));
// Its own component, with its own gate; not one of the one-at-a-time notices.
vi.mock('../../task-progress/HomeRunningNow', () => ({
  HomeRunningNow: () => createElement('div', { 'data-testid': 'running-now' }),
}));
vi.mock('../../AppStorePrompt', () => ({ AppStorePrompt: card('store-prompt') }));

import { HomeNotices } from '../HomeNotices';

const COPYING = { status: 'show', notice: { kind: 'copying', boardType: 'kilter', startedAt: null, stale: false } };
const YEAR = { status: 'show', notice: { year: 2026, sends: 174, climbingDays: 52 } };
const SUPPORT = { status: 'show', notice: {} };

function drawn(): string[] {
  render(<HomeNotices />);
  return [...fake.mounted];
}

beforeEach(() => {
  fake.logbookImport = { status: 'hidden' };
  fake.yearRecap = { status: 'hidden' };
  fake.support = { status: 'hidden' };
  fake.mounted = [];
  fake.hasArrivalCard = false;
});

afterEach(() => {
  cleanup();
});

describe('HomeNotices', () => {
  it('shows only the logbook import when it and the year recap both apply', () => {
    fake.logbookImport = COPYING;
    fake.yearRecap = YEAR;
    fake.support = SUPPORT;
    expect(drawn()).toEqual(['logbook-import']);
  });

  it('shows only the year recap when it and the support card both apply', () => {
    fake.yearRecap = YEAR;
    fake.support = SUPPORT;
    expect(drawn()).toEqual(['year-recap']);
    expect(JSON.parse(screen.getByTestId('year-recap').getAttribute('data-props') ?? '{}')).toEqual({
      year: 2026,
      sends: 174,
      climbingDays: 52,
    });
  });

  it('shows the support card when neither notice above it applies, and never the store prompt with it', () => {
    fake.support = SUPPORT;
    expect(drawn()).toEqual(['support']);
  });

  it('gives the store prompt its turn only when no other notice applies', () => {
    expect(drawn()).toEqual(['store-prompt']);
  });

  it('draws nothing while the year recap is still reading, rather than a support card it would replace', () => {
    fake.yearRecap = { status: 'waiting' };
    fake.support = SUPPORT;
    expect(drawn()).toEqual([]);
  });

  it('draws nothing while the import list is first read', () => {
    fake.logbookImport = { status: 'waiting' } satisfies Decision;
    fake.yearRecap = YEAR;
    expect(drawn()).toEqual([]);
  });

  it('waits under the gym arrival card, which asks something too, and keeps work in progress', () => {
    fake.logbookImport = COPYING;
    fake.hasArrivalCard = true;
    expect(drawn()).toEqual([]);
    expect(screen.getByTestId('running-now')).toBeTruthy();
  });
});
