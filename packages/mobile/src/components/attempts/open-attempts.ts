import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { AttemptProject } from '../../lib/attempts/types';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';

/** One session, and what the screen they came from calls it. */
export type SessionVisit = { session: ReviewSession; title: string };
/** What Your videos is about: one climb, or one session, or every video when both are null. */
type About = { project: AttemptProject; session: null } | { project: null; session: SessionVisit | null };
type Visit = About & { owner: string; generation: number };

// One handoff. Route parameters can reach telemetry, so only a throwaway key goes through the router.
let pending: { id: string; visit: Visit } | null = null;
function visit(about: About, owner: string) {
  const id = randomUUID();
  pending = { id, visit: { ...about, owner, generation: captureAuthCredentialGeneration() } };
  router.push({ pathname: '/my-attempts', params: { id } });
}

/** The videos of one climb, from one of its logs or from the climb itself. */
export const openAttempts = (project: AttemptProject, owner: string) => visit({ project, session: null }, owner);
/** Every video they saved. */
export const openAllVideos = (owner: string) => visit({ project: null, session: null }, owner);
/** What they filmed during one session, on whichever climb. */
export const openSessionVideos = (session: SessionVisit, owner: string) => visit({ project: null, session }, owner);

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
