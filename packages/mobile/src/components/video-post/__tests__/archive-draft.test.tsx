// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import type { VideoDraft } from '../open-post-video';

const phone = vi.hoisted(() => ({
  flags: { 'attempt-publish': true, 'hosted-beta': true },
  canPost: true,
  drop: vi.fn(),
  letGo: vi.fn(),
  archive: { owner: 'alex', films: { hold: vi.fn() } },
}));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => phone.archive }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: keyof typeof phone.flags) => phone.flags[key],
}));
vi.mock('../open-post-video', () => ({ dropVideoDraft: phone.drop }));
vi.mock('../use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: true, canPost: phone.canPost }),
}));

import ArchiveDraft from '../ArchiveDraft';

beforeEach(() => {
  phone.canPost = true;
  phone.flags['attempt-publish'] = true;
  phone.flags['hosted-beta'] = true;
  phone.drop.mockClear();
  phone.letGo.mockClear();
  phone.archive.films.hold.mockReset().mockReturnValue(phone.letGo);
});
afterEach(cleanup);

it.each(['attempt-publish', 'hosted-beta', 'canPost'] as const)(
  'closes the editor and revokes pending callbacks when %s turns off',
  (gate) => {
    const onClose = vi.fn();
    const source = { owner: 'alex', edit: defaultEdit(30000), current: () => true, onQueued: vi.fn() };
    const editor = vi.fn((_guarded: NonNullable<VideoDraft['archive']>) => <div>Review</div>);
    const show = () => (
      <ArchiveDraft id="draft" source={source} onClose={onClose}>
        {editor}
      </ArchiveDraft>
    );
    const page = render(show());
    const [pending] = editor.mock.calls[0];
    expect(pending.current()).toBe(true);
    if (gate === 'canPost') {
      phone.canPost = false;
    } else {
      phone.flags[gate] = false;
    }
    page.rerender(show());
    expect(pending.current()).toBe(false);
    expect(screen.queryByText('Review')).toBeNull();
    expect(phone.drop).toHaveBeenCalledWith('draft');
    expect(onClose).toHaveBeenCalledOnce();
  },
);

it('closes a linked video that they may not post any more', () => {
  const release = vi.fn();
  const linked = { isSame: async () => true, release };
  const source = { owner: 'alex', edit: defaultEdit(30000), current: () => true, onQueued: vi.fn(), linked };
  phone.canPost = false;
  render(
    <ArchiveDraft id="draft" source={source} onClose={vi.fn()}>
      {() => <div>Review</div>}
    </ArchiveDraft>,
  );
  expect(release).toHaveBeenCalled();
});

it('keeps a filmed video in Boardsesh for as long as the editor cuts from its file', () => {
  const source = { owner: 'alex', edit: defaultEdit(30000), current: () => true, onQueued: vi.fn() };
  const show = () => (
    <ArchiveDraft id="draft" source={source} onClose={vi.fn()}>
      {() => <div>Review</div>}
    </ArchiveDraft>
  );
  const page = render(show());
  page.rerender(show());
  expect(phone.archive.films.hold).toHaveBeenCalledOnce();
  expect(phone.letGo).not.toHaveBeenCalled();
  page.unmount();
  expect(phone.letGo).toHaveBeenCalledOnce();
});
