/** What the account may do with climb videos, in the query cache. `generation` is `useAuthGeneration`'s. */
export const videoAccessKey = (generation: number) => ['climbVideoAccess', generation] as const;
