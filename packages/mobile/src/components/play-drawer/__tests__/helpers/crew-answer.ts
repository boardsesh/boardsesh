/** What the climbers you follow did on one climb: some senders at 40°, always two at 45°. */
export const crewAnswer = (sendersAt40: number) => ({
  items: [],
  hasMore: false,
  summary: {
    climberCount: 5,
    senderCount: 4,
    byAngle: [
      { angle: 40, climberCount: 4, senderCount: sendersAt40 },
      { angle: 45, climberCount: 2, senderCount: 2 },
    ],
  },
});
