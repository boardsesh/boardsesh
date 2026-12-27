// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';

const phone = vi.hoisted(() => ({
  canPost: true,
  canWatch: true,
  drop: vi.fn(),
  letGo: vi.fn(),
  archive: { owner: 'alex', films: { hold: vi.fn() } },
}));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => phone.archive }));
vi.mock('../open-post-video', () => ({ dropVideoDraft: phone.drop }));
vi.mock('../use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: phone.canWatch, canPost: phone.canPost }),
}));

import ArchiveDraft from '../ArchiveDraft';
import { video } from '../../../lib/video-post/__tests__/approved-send';

beforeEach(() => {
  phone.canPost = true;
  phone.canWatch = true;
  phone.drop.mockClear();
  phone.letGo.mockClear();
  phone.archive.films.hold.mockReset().mockReturnValue(phone.letGo);
});
afterEach(cleanup);

it.each(['canWatch', 'canPost'] as const)('closes the editor when %s turns off', (gate) => {
  const onClose = vi.fn();
  const source = {
    owner: 'alex',
    attempt: video('a'),
    edit: defaultEdit(30000),
    current: () => true,
    saveCrop: () => {},
    onQueued: vi.fn(),
  };
  const editor = () => <div>Editor</div>;
  const show = () => (
    <ArchiveDraft id="draft" source={source} onClose={onClose}>
      {editor}
    </ArchiveDraft>
  );
  const page = render(show());
  expect(screen.getByText('Editor')).toBeTruthy();
  phone[gate] = false;
  page.rerender(show());
  expect(screen.queryByText('Editor')).toBeNull();
  expect(phone.drop).toHaveBeenCalledWith('draft');
  expect(onClose).toHaveBeenCalledOnce();
});

it('closes a linked video that they may not post any more', () => {
  const release = vi.fn();
  const linked = { isSame: async () => true, release };
  const source = {
    owner: 'alex',
    attempt: video('a'),
    edit: defaultEdit(30000),
    current: () => true,
    saveCrop: () => {},
    onQueued: vi.fn(),
    linked,
  };
  phone.canPost = false;
  render(
    <ArchiveDraft id="draft" source={source} onClose={vi.fn()}>
      {() => <div>Editor</div>}
    </ArchiveDraft>,
  );
  expect(release).toHaveBeenCalled();
});

it('keeps a filmed video in Boardsesh for as long as the editor cuts from its file', () => {
  const source = {
    owner: 'alex',
    attempt: video('a'),
    edit: defaultEdit(30000),
    current: () => true,
    saveCrop: () => {},
    onQueued: vi.fn(),
  };
  const show = () => (
    <ArchiveDraft id="draft" source={source} onClose={vi.fn()}>
      {() => <div>Editor</div>}
    </ArchiveDraft>
  );
  const page = render(show());
  page.rerender(show());
  expect(phone.archive.films.hold).toHaveBeenCalledOnce();
  expect(phone.letGo).not.toHaveBeenCalled();
  page.unmount();
  expect(phone.letGo).toHaveBeenCalledOnce();
});
