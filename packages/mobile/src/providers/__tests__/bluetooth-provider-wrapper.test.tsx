// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { createElement, useEffect, type ReactNode } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';

// Controllable active-board read. The whole point of the regression is the
// async undefined -> board transition, so the test drives it explicitly.
const activeBoard = vi.hoisted(() => ({ data: undefined as UserBoard | undefined }));
const quantumProvider = vi.hoisted(() => ({
  props: null as null | { selectedBoardUuid?: string | null; preferredSerial?: string | null },
}));
const provider = vi.hoisted(() => ({ props: undefined as { boardSerialNumber?: string | null } | undefined }));
// The gym roster behind this is a React Query hook reaching the GraphQL client,
// which pulls react-native's Flow source into a harness that mocks it narrowly.
// An empty set is "no other board in reach" — the behaviour these tests describe.
vi.mock('../queue/use-reachable-board-keys', () => ({ useReachableBoardKeys: () => new Set<string>() }));

vi.mock('../../lib/graphql/use-active-board', () => ({
  getActiveBoardWriteGeneration: () => 0,
  useActiveBoard: () => ({ data: activeBoard.data }),
}));

// BluetoothProvider is stubbed to a passthrough so the test exercises only the
// wrapper's element-stability decision, not the real BLE provider's internals.
vi.mock('../bluetooth-provider', () => ({
  BluetoothProvider: (props: { children: ReactNode; boardSerialNumber?: string | null }) => {
    provider.props = props;
    return createElement('div', { 'data-testid': 'bluetooth-provider' }, props.children);
  },
}));

vi.mock('../quantum-bluetooth-provider', () => ({
  QuantumBluetoothProvider: (props: {
    children: ReactNode;
    selectedBoardUuid?: string | null;
    preferredSerial?: string | null;
  }) => {
    quantumProvider.props = props;
    return createElement('div', { 'data-testid': 'quantum-bluetooth-provider' }, props.children);
  },
}));

vi.mock('../../lib/live-activity/live-activity-bridge', () => ({
  LiveActivityBridge: () => createElement('div', { 'data-testid': 'live-activity-bridge' }),
}));

const flags = vi.hoisted(() => ({ enabled: true, resolved: true }));
vi.mock('../feature-flags-provider', () => ({
  useFeatureFlag: () => flags.enabled,
  useFeatureFlagsResolved: () => flags.resolved,
}));

// The comp runtime and the root Comp sheet are covered by their own suites.
vi.mock('../../components/comp-climber/CompBoardHoldRuntime', () => ({ CompBoardHoldRuntime: () => null }));
vi.mock('../../components/comp-climber/CompSheetHost', () => ({ CompSheetHost: () => null }));

import { BluetoothProviderWrapper } from '../bluetooth-provider-wrapper';

const mountCounter = vi.fn();

// A child that records each mount. If the wrapper swaps the element at its
// position when the board resolves, React unmounts and remounts this subtree,
// so the mount count climbs past 1.
function MountProbe() {
  useEffect(() => {
    mountCounter();
  }, []);
  return createElement('div', { 'data-testid': 'mount-probe' });
}

const board = {
  uuid: 'board-1',
  boardType: 'kilter',
  layoutId: 1,
  sizeId: 2,
  setIds: '3,4',
} as unknown as UserBoard;

describe('BluetoothProviderWrapper', () => {
  beforeEach(() => {
    activeBoard.data = undefined;
    provider.props = undefined;
    mountCounter.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it('keeps the child subtree mounted across the undefined -> board transition', () => {
    const { rerender } = render(createElement(BluetoothProviderWrapper, null, createElement(MountProbe)));

    // First commit: no stored board yet (async AsyncStorage read pending).
    expect(mountCounter).toHaveBeenCalledTimes(1);

    // The stored board resolves a tick later.
    activeBoard.data = board;
    rerender(createElement(BluetoothProviderWrapper, null, createElement(MountProbe)));

    // The child must NOT remount: BluetoothProvider stays at the same tree
    // position, so the navigation subtree below it is untouched.
    expect(mountCounter).toHaveBeenCalledTimes(1);
  });

  it('passes the active saved board controller serial to the Bluetooth provider', () => {
    activeBoard.data = { ...board, serialNumber: 'roster-B' };
    render(createElement(BluetoothProviderWrapper, null, createElement(MountProbe)));
    expect(provider.props?.boardSerialNumber).toBe('roster-B');
  });

  it('keeps Quantum inactive across ordinary saved-board serial changes', () => {
    activeBoard.data = { ...board, serialNumber: 'KILTER-A' };
    const view = render(createElement(BluetoothProviderWrapper, null, createElement(MountProbe)));
    expect(quantumProvider.props?.selectedBoardUuid).toBeNull();
    expect(quantumProvider.props?.preferredSerial).toBeUndefined();
    activeBoard.data = { ...board, uuid: 'board-2', serialNumber: 'KILTER-B' };
    view.rerender(createElement(BluetoothProviderWrapper, null, createElement(MountProbe)));
    expect(quantumProvider.props?.selectedBoardUuid).toBeNull();
    expect(quantumProvider.props?.preferredSerial).toBeUndefined();
    expect(mountCounter).toHaveBeenCalledOnce();
  });

  it('passes the selected saved Quantum board identity independently of its model', () => {
    activeBoard.data = { ...board, boardType: 'quantum', layoutId: 9101, sizeId: 9201, uuid: 'board-A' };
    const view = render(createElement(BluetoothProviderWrapper, null, createElement(MountProbe)));
    expect(quantumProvider.props?.selectedBoardUuid).toBe('board-A');
    activeBoard.data = { ...activeBoard.data, uuid: 'board-B' };
    view.rerender(createElement(BluetoothProviderWrapper, null, createElement(MountProbe)));
    expect(quantumProvider.props?.selectedBoardUuid).toBe('board-B');
    expect(mountCounter).toHaveBeenCalledOnce();
  });

  it('only mounts the LiveActivityBridge once a board is present', () => {
    const { queryByTestId, rerender } = render(
      createElement(BluetoothProviderWrapper, null, createElement(MountProbe)),
    );
    expect(queryByTestId('live-activity-bridge')).toBeNull();

    activeBoard.data = board;
    rerender(createElement(BluetoothProviderWrapper, null, createElement(MountProbe)));
    expect(queryByTestId('live-activity-bridge')).not.toBeNull();
  });
});
