// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PagedAttemptProps } from '../PagedAttempt';

// The editor of a private attempt has a player of its own. It only gets one when no other page has a player
// (`isAlone`), so there are never more than two. Under `act` React draws the pager's answer in the same pass as
// the tap, so the pager and the page are each held to their half here.

const seen = vi.hoisted(() => ({ isAlone: [] as boolean[], forced: null as boolean | null }));
vi.mock('../PagedAttempt', async (real) => {
  const { PagedAttempt } = await real<typeof import('../PagedAttempt')>();
  return {
    PagedAttempt: (props: PagedAttemptProps) => {
      if (props.isActive) {
        seen.isAlone.push(props.isAlone);
      }
      return <PagedAttempt {...props} isAlone={seen.forced ?? props.isAlone} />;
    },
  };
});

import { has, hasRead, openPlayer, starts, startLibrary } from './attempt-harness';
import { alive, settled } from './watching';

const edit = async () => {
  const rail = within(screen.getByTestId('page 0')).getAllByRole('button', { name: 'Trim and crop' }).at(-1);
  fireEvent.click(rail ?? document.body);
  await settled();
  await settled();
};
const editor = () => screen.queryByTestId('editor');

beforeEach(() => {
  startLibrary();
  seen.isAlone = [];
  seen.forced = null;
});
afterEach(cleanup);

it('tells the page in front that it is not alone while the next one has a player, and that it is once that went', async () => {
  await openPlayer([has('one'), has('two')]);
  await starts('one');
  await hasRead('one');
  await starts('two');
  expect([alive().length, seen.isAlone.at(-1)]).toEqual([2, false]);
  await edit();
  expect([editor() !== null, seen.isAlone.at(-1)]).toEqual([true, true]);
});

it('keeps the editor waiting for as long as another page has a player', async () => {
  const view = await openPlayer([has('one')]);
  await starts('one');
  seen.forced = false;
  await edit();
  await settled();
  expect(editor()).toBeNull();
  seen.forced = null;
  await view.again();
  await settled();
  expect(editor()).not.toBeNull();
});
