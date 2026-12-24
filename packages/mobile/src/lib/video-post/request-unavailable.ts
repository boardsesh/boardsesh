/** What a refused request looks like from the GraphQL client, for the requests that are not connected yet. */
export const unavailable = (operation: string) => {
  const message = `${operation}: not available`;
  return Object.assign(new Error(message), {
    response: { status: 200, errors: [{ message, extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } }] },
  });
};
