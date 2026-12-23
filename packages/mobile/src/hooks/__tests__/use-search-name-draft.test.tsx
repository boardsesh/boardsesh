// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDebouncedSearchName } from '../use-debounced-search-name';
import { useSearchNameDraft } from '../use-search-name-draft';

type Pacing = 'debounce' | 'throttle';
type LateKey = { whenCommitted: string; text: string };

/**
 * A sheet's name field and the list that owns the committed name. `lateKey` types
 * once a given name has rendered but before its effects run, which is where a key
 * lands on a phone while the list is busy rendering.
 */
function renderNameField(pacing: Pacing, { initialName = '', lateKey }: { initialName?: string; lateKey?: LateKey }) {
  return renderHook(() => {
    const [name, setName] = useState(initialName);
    const search = useDebouncedSearchName({ scopeKey: 'board', name, onCommit: setName, pacing });
    const { nameDraft, setNameDraft } = useSearchNameDraft({ name, readPendingName: search.read });
    const type = (text: string) => {
      setNameDraft(text);
      search.schedule(text);
    };
    const lateKeyTypedRef = useRef(false);
    useLayoutEffect(() => {
      if (lateKey && name === lateKey.whenCommitted && !lateKeyTypedRef.current) {
        lateKeyTypedRef.current = true;
        type(lateKey.text);
      }
    });
    return { name, setName, search, nameDraft, type };
  });
}

const advance = (milliseconds: number) =>
  act(() => {
    vi.advanceTimersByTime(milliseconds);
  });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useSearchNameDraft', () => {
  it.each<Pacing>(['throttle', 'debounce'])('keeps a key typed while an older %s commit renders', (pacing) => {
    const { result } = renderNameField(pacing, { lateKey: { whenCommitted: 'magi', text: 'magic' } });
    act(() => result.current.type('magi'));
    if (pacing === 'debounce') {
      advance(300);
    }
    // "magi" has rendered and "magic" is still waiting. Putting "magi" back in the
    // field would type the next key onto the shorter text.
    expect(result.current.name).toBe('magi');
    expect(result.current.nameDraft).toBe('magic');
    advance(300);
    expect(result.current.name).toBe('magic');
    expect(result.current.nameDraft).toBe('magic');
  });

  it('follows a name set from outside, even while a typed one is waiting', () => {
    const { result } = renderNameField('debounce', { initialName: 'crimp' });
    expect(result.current.nameDraft).toBe('crimp');
    act(() => result.current.setName('jugs'));
    expect(result.current.nameDraft).toBe('jugs');

    act(() => result.current.type('jugs a'));
    // A recent search: the waiting name is dropped and the saved one put in force.
    act(() => {
      result.current.search.replace('slab');
      result.current.setName('slab');
    });
    advance(300);
    expect(result.current.nameDraft).toBe('slab');
    expect(result.current.name).toBe('slab');
  });

  it('keeps a trailing space the commit trims off', () => {
    const { result } = renderNameField('throttle', {});
    act(() => result.current.type('crimp '));
    expect(result.current.name).toBe('crimp');
    expect(result.current.nameDraft).toBe('crimp ');
  });

  it('follows the name when nothing reports a pending one', () => {
    const view = renderHook(({ name }) => useSearchNameDraft({ name }), { initialProps: { name: 'crimp' } });
    view.rerender({ name: '' });
    expect(view.result.current.nameDraft).toBe('');
  });
});
