import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import type { AttemptProject } from '../../lib/attempts/types';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';

type Visit = { owner: string; project: AttemptProject; generation: number };

// One handoff. Route parameters can reach telemetry, so only a throwaway key goes through the router.
let pending: { id: string; visit: Visit } | null = null;
export function openAttempts(project: AttemptProject, owner: string) {
  const id = randomUUID();
  pending = { id, visit: { project, owner, generation: captureAuthCredentialGeneration() } };
  router.push({ pathname: '/my-attempts', params: { id } });
}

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
