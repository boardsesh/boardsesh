import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { quantumUuidsEqual, type QuantumActivePlayer } from '@boardsesh/ble-protocol/quantum';
import { BOARD_LAYER_COLORS } from '@boardsesh/board-layers';
import { QUANTUM_STORY_FIXTURES } from '../../dev/stories/QuantumAuraEvidence.stories';
import { PlayerScene } from '../../dev/stories/PlayerScene';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { FeatureFlagsProvider } from '../../providers/feature-flags-provider';
import {
  deriveQuantumLayerAction,
  quantumLayerColorNumber,
  type QuantumClimbLightTarget,
  type QuantumClimbLightTargetError,
} from '../../lib/ble/quantum-climb-lights';
import {
  QuantumBleControlSheet,
  type QuantumLayerControlRow,
  type QuantumLayerRemovalRow,
} from './QuantumBleControlSheet';
import {
  canPickQuantumLayer,
  quantumLightSubject,
  quantumSheetErrorMessage,
  type QuantumSheetFailure,
} from './quantum-ble-control-model';

const QUANTUM_FIXTURE = QUANTUM_STORY_FIXTURES.m;
const QUANTUM_FLAGS = { 'quantum-board': true };
/** This phone's device-local controller identity. */
const MY_CONTROLLER_UUID = '6b1f0c2e-4d3a-4f5b-8c6d-7e8f9a0b1c2d';
const MY_ROUTE_UUID = '0f4e3d2c-1b0a-4987-a654-3210fedcba98';
const OTHER_CLIMBER_UUID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const OTHER_ROUTE_UUID = '5c4b3a29-1807-4f6e-9d5c-4b3a29180716';
/** A color none of the four rows offer, so the removal row falls back to its colorless title. */
const OFF_PALETTE_COLOR = 0xff8000;

type Color = (typeof BOARD_LAYER_COLORS)[number];
const GREEN = BOARD_LAYER_COLORS.find((color) => color.key === 'green') as Color;
const CYAN_SLOT = BOARD_LAYER_COLORS.findIndex((color) => color.key === 'cyan');
const MAGENTA = BOARD_LAYER_COLORS.find((color) => color.key === 'magenta') as Color;

const CURRENT_CLIMB_UUID = QUANTUM_FIXTURE.climbs[0].uuid;
/** The climb the queue moved to while a pick waited, in the states where it cannot be lit. */
const NEXT_CLIMB_UUID = QUANTUM_FIXTURE.climbs[1].uuid;

/** The current queue climb resolved through the Quantum geometry: this phone's green layer lights it. */
const LIGHTABLE_TARGET: QuantumClimbLightTarget = {
  controllerRouteUuid: MY_ROUTE_UUID,
  diodeIds: [12, 48, 91, 133, 170, 204],
  placementIds: [1012, 1048, 1091, 1133, 1170, 1204],
  layoutId: QUANTUM_FIXTURE.board.layoutId,
  sizeId: QUANTUM_FIXTURE.board.sizeId,
  geometryGeneration: 1,
  climbUuid: CURRENT_CLIMB_UUID,
  angle: QUANTUM_FIXTURE.board.angle,
  geometryKnown: true,
};

/** The controller roster after a refresh: this phone's layer and one other climber's. */
function roster(myColor: number): QuantumActivePlayer[] {
  return [
    { userId: MY_CONTROLLER_UUID, routeId: MY_ROUTE_UUID, remainingSeconds: 540, color: myColor },
    {
      userId: OTHER_CLIMBER_UUID,
      routeId: OTHER_ROUTE_UUID,
      remainingSeconds: 300,
      color: quantumLayerColorNumber(MAGENTA),
    },
  ];
}

/** The rows BleControlSheetHost builds from the same roster and target (quantumRows / quantumRemovals). */
function hostRows(players: readonly QuantumActivePlayer[], target: QuantumClimbLightTarget | null) {
  const rows: QuantumLayerControlRow[] = BOARD_LAYER_COLORS.map((color, slot) => {
    const action = deriveQuantumLayerAction(MY_CONTROLLER_UUID, color, players, target);
    return {
      slot,
      colorKey: color.key,
      colorHex: color.hex,
      action,
      canPick: canPickQuantumLayer(action, target !== null),
    };
  });
  const removals: QuantumLayerRemovalRow[] = players.flatMap((player) => {
    if (!quantumUuidsEqual(MY_CONTROLLER_UUID, player.userId)) {
      return [];
    }
    const color = BOARD_LAYER_COLORS.find((candidate) => quantumLayerColorNumber(candidate) === player.color);
    return [
      {
        controllerUserUuid: player.userId,
        controllerRouteUuid: player.routeId,
        colorKey: color?.key,
        colorHex: '#' + player.color.toString(16).padStart(6, '0'),
      },
    ];
  });
  return { rows, removals };
}

type SheetState = {
  /** The climb a pick would light now; null when the queue has no climb. */
  climbUuid: string | null;
  /** Null when there is no climb (the host then has no reason either) or it cannot be lit. */
  target: QuantumClimbLightTarget | null;
  targetError: QuantumClimbLightTargetError | null;
  busyAction: number | null;
  /** The action that last failed. A pick records the climb state it failed on, as the host does. */
  failed: QuantumSheetFailure['action'] | null;
  myColor?: number;
};

/** The player behind the sheet, as when the climber opens it from the wall button. */
function QuantumSheetScene({ state, onReady, onError }: StoryRenderControls & { state: SheetState }) {
  const { t } = useTranslation('common');
  const [backdropReady, setBackdropReady] = useState(false);
  const [visible, setVisible] = useState(true);
  const handleBackdropReady = useCallback(() => setBackdropReady(true), []);
  const close = useCallback(() => setVisible(false), []);
  const noop = useCallback(() => {}, []);
  const { rows, removals } = useMemo(
    () => hostRows(roster(state.myColor ?? quantumLayerColorNumber(GREEN)), state.target),
    [state.myColor, state.target],
  );
  const subject = quantumLightSubject(state.climbUuid, state.target !== null, state.targetError);
  // The host reads the subject key when the pick rejects, after the queue move that caused it.
  let failure: QuantumSheetFailure | null = null;
  if (state.failed === 'pick') {
    failure = { action: 'pick', lightSubjectKey: subject.key };
  } else if (state.failed) {
    failure = { action: state.failed };
  }
  return (
    <FeatureFlagsProvider flags={QUANTUM_FLAGS}>
      <PlayerScene fixture={QUANTUM_FIXTURE} onReady={handleBackdropReady} onError={onError} />
      <QuantumBleControlSheet
        visible={backdropReady && visible}
        rows={rows}
        targetError={state.targetError}
        removals={removals}
        busyAction={state.busyAction}
        actionError={quantumSheetErrorMessage(failure, subject, t)}
        onLayerPress={noop}
        onRemove={noop}
        onDisconnect={noop}
        onClose={close}
        onPresented={onReady}
      />
    </FeatureFlagsProvider>
  );
}

const READY: SheetState = {
  climbUuid: CURRENT_CLIMB_UUID,
  target: LIGHTABLE_TARGET,
  targetError: null,
  busyAction: null,
  failed: null,
};

function sheetStory(name: string, state: SheetState) {
  return {
    name,
    layout: 'fullscreen' as const,
    readiness: 'explicit' as const,
    render: (controls: StoryRenderControls) => <QuantumSheetScene {...controls} state={state} />,
  };
}

const stories: StoryModule = {
  title: 'Bluetooth / Quantum color sheet',
  stories: {
    ready: sheetStory('Green is mine on the wall, magenta is taken, two colors free', READY),
    busy: sheetStory('A cyan pick is in flight', { ...READY, busyAction: CYAN_SLOT }),
    failedClimbStillThere: sheetStory('A pick failed while the climb could still be lit', {
      ...READY,
      failed: 'pick',
    }),
    // #8558: the queue moved to no climb while the pick waited, so the pick fails.
    // With no climb the host has no target and no reason: my green row stays
    // "On the wall" and magenta stays taken; only the free colors change.
    failedQueueEmptied: sheetStory('The pick failed because the queue now has no climb', {
      ...READY,
      climbUuid: null,
      target: null,
      failed: 'pick',
    }),
    failedClimbCannotBeLit: sheetStory('The pick failed because the new climb has too many holds', {
      ...READY,
      climbUuid: NEXT_CLIMB_UUID,
      target: null,
      targetError: 'too-many-diodes',
      failed: 'pick',
    }),
    failedClimbHasNoRoute: sheetStory('The pick failed because the new climb has no controller route', {
      ...READY,
      climbUuid: NEXT_CLIMB_UUID,
      target: null,
      targetError: 'missing-route',
      failed: 'pick',
    }),
    // The host lists only this phone's own layer for removal. A layer in a color
    // outside the four rows takes the colorless "Turn off my lights" title.
    withRemoval: sheetStory('My layer is in an off-palette color; turning it off failed', {
      ...READY,
      failed: 'remove',
      myColor: OFF_PALETTE_COLOR,
    }),
    refreshFailed: sheetStory('The roster refresh on opening failed', { ...READY, failed: 'refresh' }),
  },
};

export default stories;
