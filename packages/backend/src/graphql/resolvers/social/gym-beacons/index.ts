import { gymBeaconsQuery } from './read';

export { gymBeaconFieldResolvers } from './read';
export { gymBeaconMutations } from './write';
export const gymBeaconQueries = { gymBeacons: gymBeaconsQuery };
