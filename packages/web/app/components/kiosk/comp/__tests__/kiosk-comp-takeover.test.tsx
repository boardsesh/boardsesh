// The kiosk's comp wiring end to end over a fake socket: a live comp takes the
// screen, a comp that has not started adds its card beside the boards, and a
// dropped stream or a kiosk that hides comps leaves the normal boards alone
// (a kiosk that hides comps still follows them, for the session rail).

import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, render, screen } from '@testing-library/react';
import React from 'react';
import { buildCompScreenFixture, type CompScreenFixtureName } from '@boardsesh/kiosk/comp-fixtures';
import type { Client } from '@/app/lib/realtime/graphql-client';

type CapturedSink = {
  next: (data: { boardComp: unknown }) => void;
  error: (error: unknown) => void;
  complete: () => void;
};

const sinks: CapturedSink[] = [];

vi.mock('@/app/lib/realtime/graphql-client', () => ({
  subscribe: vi.fn((_client: unknown, _operation: unknown, sink: CapturedSink) => {
    sinks.push(sink);
    return () => {};
  }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));

import { KioskWsClientContext } from '../../presence/kiosk-ws-client-context';
import { createKioskPresenceStore, KioskPresenceStoreContext } from '../../presence/use-kiosk-board-presence';
import { KioskCompFeeds } from '../kiosk-comp-feeds';
import KioskCompLayout from '../kiosk-comp-layout';
import KioskCompTakeover from '../kiosk-comp-takeover';

const BOARD = {
  boardId: 7,
  boardUuid: 'wall-a',
  identity: { board_name: 'tension' as const, layout_id: 10, size_id: 6, set_ids: [12, 13] },
};

function renderKiosk(hideComps = false) {
  return render(
    <KioskWsClientContext.Provider value={{} as Client}>
      <KioskPresenceStoreContext.Provider value={createKioskPresenceStore()}>
        <KioskCompFeeds boardUuids={[BOARD.boardUuid]} hideComps={hideComps}>
          <KioskCompLayout preset="single" rail={null}>
            <p>normal boards</p>
          </KioskCompLayout>
          <KioskCompTakeover boards={[BOARD]} gym={{ name: 'Sandbox', logoUrl: null }} theme="dark" />
        </KioskCompFeeds>
      </KioskPresenceStoreContext.Provider>
    </KioskWsClientContext.Provider>,
  );
}

function send(name: CompScreenFixtureName | null) {
  act(() => {
    sinks[0].next({ boardComp: name === null ? null : buildCompScreenFixture(name).snapshot });
  });
}

describe('kiosk comp takeover', () => {
  beforeEach(() => {
    sinks.length = 0;
  });

  it('shows the normal boards until a snapshot says otherwise', () => {
    renderKiosk();
    expect(screen.getByText('normal boards')).toBeTruthy();
    send(null);
    expect(screen.queryByText('comp.status.climbLive')).toBeNull();
    expect(screen.queryByText('comp.leadUp.title')).toBeNull();
  });

  it('takes over the screen while a category is live and keeps the boards mounted underneath', () => {
    renderKiosk();
    send('climb-live');
    expect(screen.getByText('comp.status.climbLive')).toBeTruthy();
    expect(screen.getByText('normal boards')).toBeTruthy();
  });

  it('puts the lead-up card beside the boards before the comp starts', () => {
    renderKiosk();
    send('lead-up');
    expect(screen.getByText('comp.leadUp.title')).toBeTruthy();
    expect(screen.queryByText('comp.status.climbLive')).toBeNull();
  });

  it('falls back to the normal kiosk when the stream drops', () => {
    renderKiosk();
    send('climb-live');
    act(() => {
      sinks[0].error(new Error('socket gone'));
    });
    expect(screen.queryByText('comp.status.climbLive')).toBeNull();
    expect(screen.getByText('normal boards')).toBeTruthy();
  });

  it('keeps the normal kiosk on a kiosk that hides comps, while still following the comp', () => {
    renderKiosk(true);
    // Still subscribed: the session rail needs the comp window.
    expect(sinks).toHaveLength(1);
    send('climb-live');
    expect(screen.queryByText('comp.status.climbLive')).toBeNull();
    send('lead-up');
    expect(screen.queryByText('comp.leadUp.title')).toBeNull();
    expect(screen.getByText('normal boards')).toBeTruthy();
  });
});
