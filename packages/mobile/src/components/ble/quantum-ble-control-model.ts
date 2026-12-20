import type { TFunction } from 'i18next';
import type { QuantumClimbLightTargetError, QuantumLayerAction } from '../../lib/ble/quantum-climb-lights';

/**
 * The sheet action that last failed. A pick also keeps the climb it failed to
 * light (`lightSubjectKey`), so its message can go stale once that climb changes.
 */
export type QuantumSheetFailure =
  | Readonly<{ action: 'pick'; lightSubjectKey: string }>
  | Readonly<{ action: 'refresh' | 'remove' }>;

/** What a pick would light right now: the climb, and whether it can be lit. */
export type QuantumLightSubject = Readonly<{
  /** Changes when the climb changes, or when it becomes lightable or stops being so. */
  key: string;
  lightable: boolean;
  /** Why the climb cannot be lit; null with no climb at all, or when it can be lit. */
  targetError: QuantumClimbLightTargetError | null;
}>;

export function quantumLightSubject(
  climbUuid: string | null,
  lightable: boolean,
  targetError: QuantumClimbLightTargetError | null,
): QuantumLightSubject {
  const state = lightable ? 'ready' : (targetError ?? 'none');
  return { key: `${climbUuid ?? ''}|${state}`, lightable, targetError };
}

/** The row subtitle for a color that cannot light the current climb, and the failed pick's reason. */
export function targetErrorLabel(reason: QuantumClimbLightTargetError | null, t: TFunction<'common'>): string {
  if (reason === 'missing-route') {
    return t('lightControl.quantum.routeMissing');
  }
  if (reason === 'missing-geometry' || reason === 'missing-led-position') {
    return t('lightControl.quantum.geometryMissing');
  }
  if (reason === 'multi-frame-unsupported') {
    return t('lightControl.quantum.multiFrameUnsupported');
  }
  if (reason === 'invalid-frames') {
    return t('lightControl.quantum.invalidFrames');
  }
  if (reason === 'too-many-diodes') {
    return t('lightControl.quantum.tooManyHolds');
  }
  return t('lightControl.quantum.noClimb');
}

/**
 * A color row does something only when picking it lights a climb: a free color,
 * a move to another color, or the active color re-lit. With nothing to light,
 * the active color's row is not a button.
 */
export function canPickQuantumLayer(action: QuantumLayerAction, lightable: boolean): boolean {
  return action.kind !== 'unavailable' && lightable;
}

/**
 * The sheet's error line. A pick that failed because there is nothing to light
 * now (the queue moved to no climb, or to one that cannot be lit) says why, in
 * the words its rows use. Every other failure gets the generic line. A pick's
 * line is stale, so hidden, once the climb it was shown for changes.
 */
export function quantumSheetErrorMessage(
  failure: QuantumSheetFailure | null,
  subject: QuantumLightSubject,
  t: TFunction<'common'>,
): string | null {
  if (!failure) {
    return null;
  }
  if (failure.action !== 'pick') {
    return t('lightControl.quantum.actionFailed');
  }
  if (failure.lightSubjectKey !== subject.key) {
    return null;
  }
  if (!subject.lightable) {
    return targetErrorLabel(subject.targetError, t);
  }
  return t('lightControl.quantum.actionFailed');
}
