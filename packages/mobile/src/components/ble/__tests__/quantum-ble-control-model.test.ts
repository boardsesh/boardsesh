import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import type { QuantumClimbLightTargetError, QuantumLayerAction } from '../../../lib/ble/quantum-climb-lights';
import {
  canPickQuantumLayer,
  quantumLightSubject,
  quantumSheetErrorMessage,
  targetErrorLabel,
  type QuantumSheetFailure,
} from '../quantum-ble-control-model';

const t = ((key: string) => key) as unknown as TFunction<'common'>;
const GENERIC = 'lightControl.quantum.actionFailed';

const lightable = quantumLightSubject('climb-a', true, null);
const noClimb = quantumLightSubject(null, false, null);
const tooManyLights = quantumLightSubject('climb-b', false, 'too-many-diodes');

function pickFailedAt(subject: { key: string }): QuantumSheetFailure {
  return { action: 'pick', lightSubjectKey: subject.key };
}

describe('quantumSheetErrorMessage', () => {
  it.each([
    ['nothing failed', null, lightable, null],
    ['a refresh failed', { action: 'refresh' } as const, lightable, GENERIC],
    ['a refresh failed with nothing to light', { action: 'refresh' } as const, noClimb, GENERIC],
    ['a remove failed', { action: 'remove' } as const, lightable, GENERIC],
    ['a remove failed with a climb that cannot be lit', { action: 'remove' } as const, tooManyLights, GENERIC],
    ['a pick failed with the climb still lightable', pickFailedAt(lightable), lightable, GENERIC],
    ['a pick failed because the queue has no climb', pickFailedAt(noClimb), noClimb, 'lightControl.quantum.noClimb'],
    [
      'a pick failed because the climb cannot be lit',
      pickFailedAt(tooManyLights),
      tooManyLights,
      'lightControl.quantum.tooManyHolds',
    ],
    ['a pick failure once the queue moved on to a climb', pickFailedAt(noClimb), lightable, null],
    ['a pick failure once the climb to light changed', pickFailedAt(lightable), tooManyLights, null],
    // Refresh and remove are not about the climb, so a new climb leaves them.
    ['a remove failure after the climb changed', { action: 'remove' } as const, noClimb, GENERIC],
  ] as const)('%s', (_case, failure, subject, expected) => {
    expect(quantumSheetErrorMessage(failure, subject, t)).toBe(expected);
  });

  it('uses the rows’ own words for every reason a climb cannot be lit', () => {
    const reasons: QuantumClimbLightTargetError[] = [
      'wrong-board',
      'missing-route',
      'missing-geometry',
      'missing-led-position',
      'multi-frame-unsupported',
      'invalid-frames',
      'too-many-diodes',
    ];
    for (const reason of reasons) {
      const subject = quantumLightSubject('climb-c', false, reason);
      expect(quantumSheetErrorMessage(pickFailedAt(subject), subject, t)).toBe(targetErrorLabel(reason, t));
    }
  });
});

describe('quantumLightSubject', () => {
  it.each([
    ['another climb', quantumLightSubject('climb-b', true, null)],
    ['the same climb, no longer lightable', quantumLightSubject('climb-a', false, 'missing-geometry')],
    ['no climb', quantumLightSubject(null, false, null)],
  ])('changes its key for %s', (_case, changed) => {
    expect(changed.key).not.toBe(quantumLightSubject('climb-a', true, null).key);
  });

  it('keeps its key for the same climb in the same state', () => {
    expect(quantumLightSubject('climb-a', false, 'too-many-diodes').key).toBe(
      quantumLightSubject('climb-a', false, 'too-many-diodes').key,
    );
  });
});

describe('canPickQuantumLayer', () => {
  it.each<[QuantumLayerAction, boolean, boolean]>([
    [{ kind: 'light' }, true, true],
    [{ kind: 'replace', activeRouteUuid: 'route' }, true, true],
    [{ kind: 'active' }, true, true],
    // The climber's own color with nothing to light: a tap would do nothing.
    [{ kind: 'active' }, false, false],
    [{ kind: 'unavailable', reason: 'color-in-use' }, true, false],
    [{ kind: 'unavailable', reason: 'board-full' }, true, false],
    [{ kind: 'unavailable', reason: 'no-target' }, false, false],
  ])('%j with a target: %s → %s', (action, hasTarget, expected) => {
    expect(canPickQuantumLayer(action, hasTarget)).toBe(expected);
  });
});
