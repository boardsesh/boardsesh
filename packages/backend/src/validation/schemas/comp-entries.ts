import { z } from 'zod';
import { AddCompEntrantInputSchema } from './comps';

/**
 * Input rules for a climber's own comp entry (docs/product/gym-comps.md,
 * "Joining a comp"). Joining takes what a host types for one climber: a
 * division, a screen name of at most 16 characters, and whether that name may
 * show on the gym's screens.
 */
export const JoinCompInputSchema = AddCompEntrantInputSchema;

/** A claim token is about 200 characters; anything far longer is not one. */
export const CompEntryClaimTokenSchema = z
  .string()
  .trim()
  .min(1, 'Scan the code again')
  .max(1024, 'Scan the code again');
