import { act, fireEvent, screen, within } from '@testing-library/react';

// How the tests of the admins' queues use the page, and what their server answers.

/** Long enough for an answer to come in, and for the query to tell the page about it. */
export const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 3; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
export const tap = async (name: string, within_ = screen as Pick<typeof screen, 'getByRole'>) => {
  fireEvent.click(within_.getByRole('button', { name }));
  await settled();
};
export const text = () => document.body.textContent ?? '';
export const sheet = () => within(screen.getByRole('dialog'));
/** Picks from the "Decide" menu of one of the cards, counted from the top. */
export const decideOn = (card: number, choice: string) =>
  tap(choice, within(screen.getAllByRole('group', { name: 'Decide' })[card]!));

/** One page of a queue. */
export const pageOf = <Item>(items: Item[], nextCursor: string | null = null) => ({
  items,
  nextCursor,
  totalCount: items.length,
});
/** The server says no, and why. */
export const refused = (code: string) => {
  const errors = [{ message: code, extensions: { code } }];
  return Object.assign(new Error(code), { response: { status: 200, errors } });
};
/** An answer that is on its way until the test lets it arrive. */
export function onItsWay<Answer>() {
  let resolve = (_answer: Answer) => {};
  const answer = new Promise<Answer>((give) => (resolve = give));
  return {
    answer,
    arrive: async (given: Answer) => {
      resolve(given);
      await settled();
    },
  };
}
