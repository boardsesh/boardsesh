export const moonAscentId = 'a4aae9ee-67d3-4a4f-aa5b-a467966ea274';
export function moonLogbookResponse(attempts = true) {
  const item = {
    uuid: moonAscentId,
    climbUuid: '62f43f16-9ac8-59d7-8803-794268fec151',
    climbName: 'MOON GIRL',
    boardType: 'moonboard',
    boardId: 1426893,
    boardDisplayName: 'MoonBoard 2024',
    layoutId: 3,
    renderBoard: { layoutId: 3, sizeId: 1, setIds: [5, 6, 7, 8, 9, 10] },
    angle: 40,
    isMirror: false,
    status: 'attempt',
    attemptCount: 1,
    difficulty: null,
    comment: 'Original genuine note',
    frames: 'p16r42p48r42p108r43',
    climbedAt: '2026-10-11 09:15:56.92',
  };
  const groups = [
    {
      key: `${item.climbUuid}-2026-10-11`,
      climbUuid: item.climbUuid,
      climbName: item.climbName,
      boardType: item.boardType,
      layoutId: item.layoutId,
      angle: item.angle,
      flashCount: 0,
      sendCount: 0,
      attemptCount: 1,
      items: [item],
    },
  ];
  if (!attempts) {
    groups.push({
      ...groups[0],
      key: 'another-climb-2026-08-25',
      climbUuid: '597462c7-a684-5b65-a989-6b2f718d32c9',
      climbName: 'An easy problem',
      sendCount: 1,
      attemptCount: 0,
      items: [
        {
          ...item,
          uuid: 'e1981968-540b-4cfc-a355-b937666ec8f9',
          climbUuid: '597462c7-a684-5b65-a989-6b2f718d32c9',
          climbName: 'An easy problem',
          status: 'send',
          comment: 'Unrelated note',
        },
      ],
    });
  }
  return { userGroupedAscentsFeed: { groups, totalCount: groups.length, hasMore: false } };
}
