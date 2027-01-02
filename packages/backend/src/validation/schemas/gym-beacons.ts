import { z } from 'zod';
import { UUIDSchema } from './primitives';

export const GymBeaconBoardSchema = UUIDSchema.nullish();

/** Bounds only. `parseBeaconIdentity` decides whether the identity can be used. */
export const AddGymBeaconInputSchema = z.object({
  gymUuid: UUIDSchema,
  boardUuid: GymBeaconBoardSchema,
  kind: z.enum(['EDDYSTONE', 'NAME']),
  identity: z.string().max(256),
  deviceName: z.string().max(256).nullish(),
});
