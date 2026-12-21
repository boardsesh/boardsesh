// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogbookParent } from '../logbook-session-labels';

const router = { push: vi.fn(), navigate: vi.fn() };
const queue = { sessionId: null as string | null };
const track = vi.fn();
const shareLink = vi.fn(() => Promise.resolve('shared'));

vi.mock('expo-router', () => ({ useRouter: () => router }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../lib/analytics', () => ({ track: (...args: unknown[]) => track(...args) }));
vi.mock('../../../../lib/env', () => ({ WEB_BASE_URL: 'https://www.boardsesh.com' }));
vi.mock('../../../../lib/share-link', () => ({ shareLink: (...args: unknown[]) => shareLink(...(args as [])) }));
vi.mock('../../../../lib/share-prewarm', () => ({
  buildSessionRecapOgImageUrl: () => null,
  prewarmShareCaches: vi.fn(),
}));
vi.mock('../../../../lib/routing/session-detail-href', () => ({
  sessionDetailHref: (sessionId: string) => ({ pathname: '/(tabs)/you/session/[sessionId]', params: { sessionId } }),
}));
vi.mock('../../../../lib/graphql/hooks/use-session-detail', () => ({ useSessionDetail: () => ({ data: undefined }) }));
vi.mock('../../../../providers/queue-provider', () => ({ useQueueSessionId: () => queue }));
vi.mock('../../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../session/SessionEditSheet', () => ({ SessionEditSheet: () => null }));

import { isRunningHere, useLogbookSessionActions } from '../use-logbook-session-actions';

function parent(overrides: Partial<LogbookParent> = {}, live = false): LogbookParent {
  return {
    parentKey: 'session:s1',
    kind: 'session',
    sessionId: 's1',
    summary: { sessionId: 's1', isLive: live },
    openable: true,
    ...overrides,
  } as LogbookParent;
}

/** A session the viewer created (`viewerCanEdit`). */
function editable(): LogbookParent {
  return parent({ summary: { sessionId: 's1', isLive: false, viewerCanEdit: true } as LogbookParent['summary'] });
}

describe('useLogbookSessionActions', () => {
  beforeEach(() => {
    router.push.mockClear();
    router.navigate.mockClear();
    track.mockClear();
    shareLink.mockClear();
    queue.sessionId = null;
  });

  it('opens session detail in the current stack and tracks where it was tapped', () => {
    const { result } = renderHook(() => useLogbookSessionActions({ viewerIsOwner: true }));
    act(() => result.current.actions.open(parent(), 'summary'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(tabs)/you/session/[sessionId]',
      params: { sessionId: 's1' },
    });
    expect(track).toHaveBeenCalledWith('Logbook Session Opened', { source: 'summary', own: true, live: false });
  });

  it('opens the running session screen for your live session on this phone', () => {
    queue.sessionId = 's1';
    const { result } = renderHook(() => useLogbookSessionActions({ viewerIsOwner: true }));
    act(() => result.current.actions.open(parent({}, true), 'header'));
    expect(router.navigate).toHaveBeenCalledWith('/(tabs)/record');
    expect(router.push).not.toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith('Logbook Session Opened', { source: 'header', own: true, live: true });
  });

  it('opens detail for a live session running on another phone', () => {
    queue.sessionId = 'other';
    expect(isRunningHere(parent({}, true), queue.sessionId)).toBe(false);
    const { result } = renderHook(() => useLogbookSessionActions({ viewerIsOwner: true }));
    act(() => result.current.actions.open(parent({}, true), 'header'));
    expect(router.push).toHaveBeenCalled();
  });

  it("opens detail for a crew-mate's live session you share, seen on their logbook", () => {
    queue.sessionId = 's1';
    const { result } = renderHook(() => useLogbookSessionActions({ viewerIsOwner: false }));
    act(() => result.current.actions.open(parent({}, true), 'header'));
    expect(router.navigate).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith('Logbook Session Opened', { source: 'header', own: false, live: false });
  });

  it('does nothing for a day group', () => {
    const { result } = renderHook(() => useLogbookSessionActions({ viewerIsOwner: true }));
    act(() => result.current.actions.open(parent({ kind: 'day', sessionId: null, openable: false }), 'header'));
    expect(router.push).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });

  it("offers no long-press menu on another climber's logbook", () => {
    const { result } = renderHook(() => useLogbookSessionActions({ viewerIsOwner: false }));
    expect(result.current.actions.menuActionsFor(editable())).toEqual([]);
  });

  it('offers only Share on a session in your logbook that someone else created', () => {
    const { result } = renderHook(() => useLogbookSessionActions({ viewerIsOwner: true }));
    const hosted = parent();
    expect(result.current.actions.menuActionsFor(hosted)).toEqual([
      { label: 'mobile.logbook.session.shareRecap', systemIcon: 'square.and.arrow.up' },
    ]);
    act(() => result.current.actions.selectMenuAction(hosted, 0));
    expect(shareLink).toHaveBeenCalledTimes(1);
    expect(result.current.overlay).toBeNull();
  });

  it('offers Rename, Edit and Share on a session you created; Share sends the public session link', () => {
    const { result } = renderHook(() => useLogbookSessionActions({ viewerIsOwner: true }));
    const own = editable();
    expect(result.current.actions.menuActionsFor(own)).toHaveLength(3);
    // The same list object every time, so a header's props stay stable.
    expect(result.current.actions.menuActionsFor(own)).toBe(result.current.actions.menuActionsFor(editable()));
    act(() => result.current.actions.selectMenuAction(own, 2));
    expect(shareLink).toHaveBeenCalledWith({
      url: 'https://www.boardsesh.com/session/s1',
      message: 'detail.shareText',
    });
    expect(result.current.overlay).toBeNull();
    act(() => result.current.actions.selectMenuAction(own, 0));
    expect(result.current.overlay).not.toBeNull();
  });
});
