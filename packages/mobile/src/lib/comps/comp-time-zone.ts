import { createContext, useContext } from 'react';

/**
 * The time zone comp times are shown in (epic #8916). Undefined, the default,
 * is the phone's own zone: what every climber sees. The comp stories pin it,
 * so a shot reads "Sat 6 PM" on every machine and in CI.
 */
export const CompTimeZoneContext = createContext<string | undefined>(undefined);

export function useCompTimeZone(): string | undefined {
  return useContext(CompTimeZoneContext);
}
