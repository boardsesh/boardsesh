import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import type { AttemptProject } from '../../lib/attempts/types';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';

/** `project`: null for the videos of every climb. */
type Visit = { owner: string; project: AttemptProject | null; generation: number };

// One handoff. Route parameters can reach telemetry, so only a throwaway key goes through the router.
let pending: { id: string; visit: Visit } | null = null;
function visit(project: AttemptProject | null, owner: string) {
  const id = randomUUID();
  pending = { id, visit: { project, owner, generation: captureAuthCredentialGeneration() } };
  router.push({ pathname: '/my-attempts', params: { id } });
}

/** The videos of one climb, from one of its logs or from the climb itself. */
export const openAttempts = (project: AttemptProject, owner: string) => visit(project, owner);
/** Every video they saved. */
export const openAllVideos = (owner: string) => visit(null, owner);

export function readVisit(id: string | undefined) {
  return pending && pending.id === id && isAuthCredentialGenerationCurrent(pending.visit.generation)
    ? pending.visit
    : null;
}

export function forgetVisit(id: string | undefined) {
  if (pending?.id === id) {
    pending = null;
  }
}
